"""老板在群里 @ 我们没人管时提醒管理员 (PRM_BOSS_AT_TELL, default off; 2026-11-25, from a real case, every detail invented).

The real case (2026-11-24): a boss @-mentioned this account twice in a group the bot had not linked yet (his 老板拉的群
was still ``pending``: two people there could be her).  No draft job was made, nothing was said in the group, nobody was
told; the operator learned of it a day later.  The operator approves everything in WeChat and never opens the console,
and the PC runs unattended: "the boss asked and nothing happened" has to reach the admin's own chat by itself.

With the switch on:

1. The ask (``heard``, PrmService ``_group_message`` before anything else: every group line that reaches the PRM
   service, whatever the group is: linked to a deal, a 老板拉的群 in any state, a deal's read-only 三方群, one the bot
   knows nothing of).  A text line (a quote reply's words count) that @-mentions this account, by none of the admin
   and the cc users (``PrmService.at_us``: the very test PRM_BOSS_ASKS uses), by a boss (``BossGroups.is_boss``: his
   wxid as last read from PRM_GROUP_WITH, or a member named like one; while the bosses' wxids were never read the ask
   is kept as ``maybe`` and the sweep reads them, ``boss_wxids``, before it counts), read on time (at most MAX_AGE_SEC
   after it was written: a line read late is none).  Never a line of the boss's private chat (PRM_BOSS_DM has its own
   way), never one heard twice (the route and a takeover's replay: by message id, ``done``).  It works whatever
   PRM_BOSS_ASKS says (with it off there is simply never a job for the ask).  The route carries the lines the WeChat
   backend reads (src/wechat/wcdb_backend.py): the groups the bot watches (linked to a deal, her 三方群) at once; with
   WECHAT_GROUPS=* every group of WeChat's session list as it was when the bot started (or the database was opened
   again); with WECHAT_GROUPS naming groups, those only; in a group it does not watch a line with a word of
   GROUP_FILTER_KEYWORDS (「邀请」 …) is dropped before the route.  So the 老板拉的群 rows the bot does not read and draft
   in (pending, waiting, ignored, gone, a row linked once and not read now: a group made after the start, the 11-24
   case) are looked into as well (``_look_into``, the sweep's thread): the newest LOOK_GROUPS with something within
   LOOK_DAYS, each at most every LOOK_SEC, LOOK_PER_ROUND a round and none started after LOOK_BUDGET_SEC, LOOK_LINES of
   their latest lines through the read-only reader of 读聊天 (``chat_lines`` with ``senders`` and ``mentions``: each
   line's sender and the poller's own ``at_me``; an older reader without ``mentions``: 「@」 + BOT_DISPLAY_NAME as a
   whole name), only the lines from the group's high-water mark on (``marks``, WeChat's time; the first look starts
   MAX_AGE_SEC before now); an @ found there is an ask exactly as a routed one (``_hear``), heard once by its message
   id (the reader gives the poller's own; a burst the backend merged carries the ids of its lines).  A group that is
   neither watched, nor named by WECHAT_GROUPS (nor read since the start with it *), nor a 老板拉的群 row is still not
   seen.

2. The check (``sweep``, PRM's sender thread), PRM_BOSS_AT_TELL_MIN minutes (MIN_LOW..MIN_HIGH, default DEFAULT_MIN)
   after his line (this PC's clock: ``PrmService._local`` of WeChat's time).  The ask is answered (``_answered``) once,
   since it, this account wrote in that group anything but the bot's own ack (PRM_BOSS_ASK_ACK): a line of ours the
   backend hands the own-message hook (a group the bot reads: ``own_line``), or one the read-only reader of 读聊天 finds
   there (``chat_lines``: any group, ours by the bot or by hand); or a draft or a platform step of that group's deal
   (its packet in that group, or one following a boss's ask) was made since and went out, is going out, was approved,
   or a person decided on it (``DONE_STATES``), or waits for a person: told to the admin's chat already (PRM_WECHAT_REVIEW
   on and able: its notification row), or, with that off, in the console (the goal: no draft waits for a person).
   Answered: forgotten, silently.  A draft job of that group still being written, a draft that waits and whose
   notification has not gone yet: looked at again RECHECK_SEC later, until WAIT_MAX_SEC after his line (never sooner
   than the check itself), then told.  Several asks in one group before the check are one line (N 条); asks after the
   newest answer wait their own minutes (``due`` moves on); one line per group per round, a new line only for an ask
   after it.

3. The line (``tell_text``, laid out as the groups' notices: ``notice_lines``; plain text, no 「@」): which group (群「…」
   as the other notices name one, NO_GROUP_NAME and who is in it for one with no name; names masked as
   ``WechatReview.shown`` masks them), when he wrote (WeChat's HH:MM), his first WORDS_CHARS characters (the @ of us
   left out, masked as well), why nothing happened as far as the bot knows (``_why``: the group not linked and its own
   ``why``, the draft that failed or came back with nothing, a person having her deal, PRM_BOSS_ASKS off, a group the
   bot does not know …), and 「请到群里看一眼」.  Nothing goes to the boss or a creator: the admin's own chat only.

4. The line goes through the queue of the bot's own lines for the admin's chat (BossGroups ``owe`` with TAG:
   AUTO_TELL_MAX a round, one WeChat did not take tried again, kept across a restart while this switch is on, dropped at
   a start with it off).  What is kept (STATE in prm_meta: the asks of each group, when it is looked at) survives a
   restart with the switch on and is dropped at a start with it off.  With no admin's own chat
   (``PrmService.admin_chat_ok``) nothing is kept and nothing sent; on the Mac's edge side nothing of it at all.  The
   log has group ids (their first 8 characters) and counts only.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
from collections import OrderedDict
from typing import Callable, Optional

from ..edge import text as edge_text
from ..relay.service import MAX_AGE_SEC, job_meta
from .store import APPROVED, COPILOT, DROPPED, EXECUTING, HUMAN, NO_REPLY, PAUSED, PENDING, SENDING, SENT, SUPERSEDED

logger = logging.getLogger(__name__)

SWITCH = "prm_boss_at_tell"            # the config's fields (PRM_BOSS_AT_TELL, PRM_BOSS_AT_TELL_MIN)
MIN_SWITCH = "prm_boss_at_tell_min"
DEFAULT_MIN, MIN_LOW, MIN_HIGH = 10, 2, 120
STATE = "boss_at_tell"                 # prm_meta: {"groups": {chat: {"asks", "due", "name", "party"}}, "done": [...],
#                                        "marks": {chat: WeChat's time of the newest line looked at}}
TAG = "boss_at_tell"                   # BossGroups ``owe``: the lines of this feature (kept while it is on)
WAIT_MAX_SEC = 30 * 60                 # a draft still being written: looked at again until this long after his line
RECHECK_SEC = 60                       # ... this often
WORDS_CHARS = 40                       # his words the line quotes
ASKS_KEPT = 20                         # asks a group keeps for one line (the newest)
ASKS_SHOWN = 3                         # ... and the line quotes at most
PEOPLE_SHOWN = 6                       # who is in a group with no name (the line names at most)
LINES_READ = 200                       # the group's latest lines read for one of ours (``chat_lines``; PEEK_LAST_MAX)
OWN_KEPT = 10                          # our lines in a group remembered this run (``own_line``)
SEEN_KEPT = 500                        # asks heard this run, by message (the route and a replay hand one on once)
DONE_SEC = 2 * MAX_AGE_SEC             # an ask told or answered is remembered this long (one heard again: none)
# The boss groups the route may not deliver (``_look_into``): a 老板拉的群 row the bot does not read and draft in, looked
# into with the read-only reader of 读聊天 (``chat_lines``)
LOOK_SEC = 60                          # ... each one at most this often
LOOK_ROUND_SEC = 10                    # ... the look runs at most this often (the sender thread's rounds are 5 s apart)
LOOK_GROUPS = 20                       # ... the newest this many rows
LOOK_PER_ROUND = 4                     # ... at most this many read a round
LOOK_BUDGET_SEC = 2.0                  # ... and no read started once a round took this long (a slow database)
LOOK_LINES = 30                        # ... each read: the group's latest this many lines
LOOK_DAYS = 14                         # ... only a row found, made, written in or updated this recently
# what a person or a gate decided on, or what went out: the group is not left alone with it
DONE_STATES = (SENT, SENDING, APPROVED, EXECUTING, DROPPED)

HEAD = "老板在{where}里艾特了我们（{when}），{minutes} 分钟了群里没人回，也没有草稿等你看"
WHEN_MORE = "{count} 条，最新一条 {at}"
SAID = "他说：「{words}」"
SAID_AT = "{at} 他说：「{words}」"
SAID_NOTHING = "他只艾特了我们，没写别的"
SAID_NOTHING_AT = "{at} 他只艾特了我们，没写别的"
SAID_MORE = "还有 {count} 条没列出来"
PEOPLE = "群里有：{people}"
WHY = "原因：{why}"
LOOK = "请到群里看一眼"
NO_GROUP_NAME = "一个没有群名的群"     # (service.NO_GROUP_NAME: the other notices' words for one)

WHY_UNKNOWN = "机器人不认识这个群：没接手，也不在「老板拉的群」里"
WHY_PENDING = "机器人还没接手这个群：{why}"
WHY_PENDING_BARE = "机器人还没接手这个群：在等你在控制台「合作单」页顶上的「老板拉的群」里选谁是达人"
WHY_WAITING = "机器人还没接手这个群：群里还没有能当达人的人，在等她进群"
WHY_NOT_TAKEN = "机器人没接这个群（{why}）"
WHY_NOT_TAKEN_BARE = "机器人没接这个群"
WHY_GROUPS_OFF = "「接手老板拉的群」关着：这个群机器人不看"
WHY_THREE_PARTY = "这是她的三方群（合作单上「拉三方群」建的）：机器人只读，不在里面起草"
WHY_STOPPED = "这个群接给的达人停用了：群里的话机器人不起草"
WHY_HUMAN = "她的合作单在人工接管：群里的话只记下，不起草"
WHY_PAUSED = "她的合作单暂停了：群里的话只记下，不起草"
WHY_ASKS_OFF = "机器人在这个群里起草，但老板的话只当背景，不单独起草（PRM_BOSS_ASKS 没开）"
WHY_FAILED = "草稿没写成（Mac 那边出错了，或者一直没回）"
WHY_CANCELLED = "草稿任务被取消了"
WHY_NOTHING = "草稿写回来了，但没有要发的话"
WHY_NO_DRAFT = "草稿没写成（Mac 交回来的不是能用的草稿）"
WHY_NOT_SENT = "草稿没发出去"
WHY_SUPERSEDED = "草稿被后来的消息顶掉了，新的还没写出来"
WHY_UNTOLD = "草稿在「待审批」里等着，还没发到你的微信里"
WHY_SLOW = "草稿写了 {minutes} 分钟还没写好（Mac 可能不在线）"
WHY_NO_JOB = "机器人没有为这句起草（原因不清楚，日志里有记录）"

_MENTIONS = re.compile("^(?:\\s*[@\uff20][^\\s\u2005@\uff20]{1,40}[\u2005\\s]*)+")   # (U+2005: after a WeChat @)
_PREFIX = re.compile(r"^\s*wxid_[a-zA-Z0-9]+:\s*")      # (a group line's sender prefix: src/edge/text.py)


def switch_on(config) -> bool:
    """PRM_BOSS_AT_TELL on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def minutes_of(config) -> int:
    """PRM_BOSS_AT_TELL_MIN as used: MIN_LOW..MIN_HIGH (a config object without it, or a bad value: DEFAULT_MIN)."""
    try:
        value = int(getattr(config, MIN_SWITCH, DEFAULT_MIN))
    except (TypeError, ValueError):
        return DEFAULT_MIN
    return min(max(value, MIN_LOW), MIN_HIGH)


def words_of(text) -> str:
    """His words as the line quotes them: the @ of us (and any other mention) at their start left out, white space
    folded, any other 「@」 as 「＠」 (the admin's chat is told, nobody is mentioned); "" when nothing else is there."""
    text = " ".join(_MENTIONS.sub("", str(text or "")).split())
    return text.replace("@", "＠")


def names_mentioned(text, names) -> bool:
    """Does ``text`` hold 「@」 + one of ``names`` as a whole name (src/wechat/wcdb_backend.py ``_names_mentioned``, the
    backend's own test of a line with no message source: what follows the name is no letter or digit)?"""
    text = str(text or "")
    for name in names:
        name = str(name or "")
        if not name:
            continue
        at = text.find("@" + name)
        while at >= 0:
            after = text[at + 1 + len(name):at + 2 + len(name)]
            if not after or not after.isalnum():
                return True
            at = text.find("@" + name, at + 1)
    return False


def msg_keys(msg: dict) -> list:
    """The ids an ask is known by: its message id and, a burst merged by the backend (src/wechat/burst.py), the ids of
    the lines merged (``_burst_message_ids``: the reader of 读聊天 gives each line by its own id, the poller's); a
    line with no id: its sender, WeChat's time and a hash of its words."""
    keys = [str(msg.get("message_id") or "")] + [str(i) for i in msg.get("_burst_message_ids") or [] if i]
    keys = [k for k in dict.fromkeys(keys) if k]
    if keys:
        return keys
    said = f"{msg.get('sender_id')}|{int(_num(msg.get('timestamp')) or 0)}|{msg.get('content')}"
    return [hashlib.sha1(said.encode("utf-8", "replace")).hexdigest()[:16]]


def cut(text: str, limit: int = WORDS_CHARS) -> str:
    text = str(text or "")
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def hm(at) -> str:
    return time.strftime("%H:%M", time.localtime(float(at)))


def tell_text(where: str, asks: list, minutes: int, why: str, people=()) -> str:
    """The admin's line (``notice_lines``): the group, when he wrote (one ask: HH:MM; several: 「N 条，最新一条
    HH:MM」), how long it is, his words (each ask's, the oldest ASKS_SHOWN), who is in a group with no name, why
    nothing happened, and 「请到群里看一眼」.  ``asks``: ``{"wat", "words"}`` oldest first (their words masked)."""
    from .service import notice_lines                  # (service imports this module)
    newest = hm(asks[-1]["wat"])
    when = newest if len(asks) == 1 else WHEN_MORE.format(count=len(asks), at=newest)
    points = []
    for ask in asks[:ASKS_SHOWN]:
        words, at = str(ask.get("words") or ""), hm(ask["wat"])
        if len(asks) == 1:
            points.append(SAID.format(words=words) if words else SAID_NOTHING)
        else:
            points.append(SAID_AT.format(at=at, words=words) if words else SAID_NOTHING_AT.format(at=at))
    if len(asks) > ASKS_SHOWN:
        points.append(SAID_MORE.format(count=len(asks) - ASKS_SHOWN))
    if people:
        shown = "、".join(list(people)[:PEOPLE_SHOWN]) + (f"等 {len(people)} 人" if len(people) > PEOPLE_SHOWN else "")
        points.append(PEOPLE.format(people=shown))
    points.append(WHY.format(why=why))
    return notice_lines(HEAD.format(where=where, when=when, minutes=max(1, int(minutes))), points, [LOOK])


def _num(value) -> Optional[float]:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


class BossAtTell:
    """老板在群里 @ 我们没人管时提醒管理员 of one PRM service (see the module's doc).  ``service``: the PrmService (its store,
    relay, ``boss_groups``, ``three_party``, ``wechat_review``, ``admin_chat_ok``, ``at_us``, ``_local``, the ack)."""

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.on = switch_on(config)
        self._min_sec = minutes_of(config) * 60
        self._lock = threading.Lock()
        self._state: Optional[dict] = None
        self._seen: OrderedDict = OrderedDict()       # (chat, key) of the asks heard this run
        self._own: dict[str, list] = {}               # group -> when our lines there were written (this PC's clock)
        self._looked: dict[str, float] = {}           # boss group -> when it was last looked into (``_look_into``)
        self._look_round = 0.0                        # ... when the look last ran
        self._reader_kw: Optional[dict] = None        # ... what the reader takes (``_read``; None: not asked yet)
        self._said: set = set()                       # what the log said once (a reader missing, failing)
        store = service.store
        if store.meta_value(STATE) and not self._active():
            store.set_meta_value(STATE, "")            # (switched off, no admin's chat: what an earlier run kept goes)

    def _active(self) -> bool:
        return self.on and self._service.admin_chat_ok()

    # ── the route's thread: his line, our lines ──────────────────────────

    def heard(self, msg: dict) -> None:
        """A group line reached the PRM service (``_group_message``, before anything else).  A boss's @ of this account
        read on time opens (or joins) the group's round (``_hear``).  Never raises."""
        if self.on:
            self._hear(msg)

    def _hear(self, msg: dict, group_name: str = "", how: str = "the route") -> bool:
        """A boss's @ of this account read on time (the route's line, or one ``_look_into`` found) opens or joins its
        group's round: its check is due PRM_BOSS_AT_TELL_MIN minutes after his line.  An ask is heard once, by any of
        its ids (``msg_keys``: the route and the reader give a line the same id).  True when it is a new ask.  Never
        raises."""
        try:
            chat = str(msg.get("chat_id") or "")
            if not msg.get("is_group") or not chat.endswith("@chatroom") or not self._service.at_us(msg):
                return False
            now = self._clock()
            written = _num(msg.get("timestamp")) or 0.0
            at = self._service._local(written) if written else now
            if now - at > MAX_AGE_SEC:
                return False                           # (read late: the bot was not reading WeChat then)
            sender, name = str(msg.get("sender_id") or ""), str(msg.get("sender_name") or "")
            boss = self._service.boss_groups.is_boss(chat, sender, name)
            if boss is False or not self._active():
                return False
            keys = msg_keys(msg)
            row = self._service.boss_groups.linked(chat)
            party = self._service.store.party(int(row["party_id"])) if row and row.get("party_id") else None
            review = self._service.wechat_review
            words = cut(review.shown(words_of(edge_text.message_text(msg)), party))
            group_name = str(group_name or msg.get("group_name") or "")
            with self._lock:
                if any((chat, k) in self._seen for k in keys):
                    return False
                for k in keys:
                    self._seen[(chat, k)] = now
                while len(self._seen) > SEEN_KEPT:
                    self._seen.popitem(last=False)
                state = self._load()
                done = {d[1] for d in state["done"] if d[0] == chat}
                entry = state["groups"].get(chat) or {"asks": [], "due": at + self._min_sec}
                heard = {k for a in entry["asks"] for k in a.get("ids") or [a.get("key")]}
                if done & set(keys) or heard & set(keys):
                    return False
                ask = {"key": keys[0], "ids": keys, "at": at, "wat": written or now, "words": words}
                if boss is None:
                    ask["maybe"] = {"sender": sender, "name": name}   # (the bosses' wxids not read yet: the sweep)
                entry["asks"] = sorted([*entry["asks"], ask], key=lambda a: a["at"])[-ASKS_KEPT:]
                entry["due"] = min(float(entry.get("due") or at + self._min_sec), at + self._min_sec)
                if group_name and group_name != chat and not group_name.endswith("@chatroom"):
                    entry["name"] = review.shown(group_name, party)
                if party is not None:
                    entry["party"] = int(party["id"])
                state["groups"][chat] = entry
                count = len(entry["asks"])
                self._save()
            logger.info("PRM: 老板艾特提醒: group %s…: the boss @-mentions us (%s; %d in this round%s); looked at in "
                        "%d min", chat[:8], how, count, ", the bosses not read yet" if boss is None else "",
                        self._min_sec // 60)
            return True
        except Exception:
            logger.exception("PRM: 老板艾特提醒: a group line could not be looked at")
            return False

    def own_line(self, msg: dict) -> None:
        """A line of this account in a group the backend reads (PrmService ``on_own_message``): when it was written, unless
        it is the bot's own ack (PRM_BOSS_ASK_ACK: the ack alone is no answer).  Never raises."""
        if not self.on:
            return
        try:
            chat = str(msg.get("chat_id") or "")
            if not chat.endswith("@chatroom") or self._is_ack(msg.get("content")):
                return
            written = _num(msg.get("timestamp")) or 0.0
            at = self._service._local(written) if written else self._clock()
            with self._lock:
                self._own[chat] = [*self._own.get(chat, []), at][-OWN_KEPT:]
        except Exception:
            logger.exception("PRM: 老板艾特提醒: a line of ours could not be noted")

    def _is_ack(self, text) -> bool:
        ack = str(getattr(self._service, "_boss_ask_ack", "") or "")
        return bool(ack) and " ".join(_PREFIX.sub("", str(text or "")).split()) == ack

    # ── the sender thread (PrmService.tick) ───────────────────────────────

    def sweep(self, now: Optional[float] = None) -> int:
        """Each round: the boss groups the route may not deliver are looked into (``_look_into``, every LOOK_ROUND_SEC),
        then every group whose check is due is looked at (``_look``).  Returns how many lines were queued.  Never
        raises."""
        if not self.on:
            return 0
        now = self._clock() if now is None else now
        try:
            if not self._look_round or now - self._look_round >= LOOK_ROUND_SEC:
                self._look_round = now
                if self._active():
                    self._look_into(now)
            with self._lock:
                state = self._load()
                self._prune(state, now)
                due = [chat for chat, entry in state["groups"].items() if float(entry.get("due") or 0) <= now]
            if not due:
                return 0
            if not self._active():
                return 0
            told = 0
            for chat in due:
                try:
                    told += self._look(chat, now)
                except Exception:
                    logger.exception("PRM: 老板艾特提醒: group %s… could not be looked at; again next round", chat[:8])
            return told
        except Exception:
            logger.exception("PRM: 老板艾特提醒: the rounds due could not be looked at")
            return 0

    # ── the boss groups the route may not deliver ─────────────────────────

    def _look_into(self, now: float) -> int:
        """The 老板拉的群 rows the bot does not read and draft in (any state: pending, waiting, ignored, gone, and a row
        linked once that is not read now; ``BossGroups.is_linked`` no), found, made, written in, updated or looked into
        with lines within LOOK_DAYS, the newest LOOK_GROUPS: each one at most every LOOK_SEC, the longest unlooked
        first, LOOK_PER_ROUND a round and none started after LOOK_BUDGET_SEC, through the read-only reader of 读聊天
        (``_read``: its latest LOOK_LINES lines).  Only the lines from its high-water mark on (``marks``: WeChat's time of
        the newest line looked at; the first look starts MAX_AGE_SEC before now, never the whole history) are taken; a
        boss's @ of this account among them is an ask as the route's would be (``_hear``: the same tests, heard once by
        its message id).  A reader missing or failing changes nothing (the log says so once).  Returns how many asks
        were new.  Never raises."""
        svc = self._service
        groups = svc.boss_groups
        read = getattr(groups.backend, "chat_lines", None)
        if not callable(read):
            self._once("reader", "PRM: 老板艾特提醒: the WeChat backend has no reader of 读聊天: the boss groups it does "
                                 "not read are not looked into")
            return 0
        try:
            rows = self._look_rows(now)
        except Exception:
            logger.exception("PRM: 老板艾特提醒: the boss groups could not be listed")
            return 0
        due = sorted((r for r in rows if now - self._looked.get(r["chat"], 0.0) >= LOOK_SEC),
                     key=lambda r: self._looked.get(r["chat"], 0.0))
        started, found = time.monotonic(), 0
        for n, row in enumerate(due[:LOOK_PER_ROUND]):
            if n and time.monotonic() - started > LOOK_BUDGET_SEC:
                break                                  # (a slow database: the rest at the next rounds)
            chat = row["chat"]
            self._looked[chat] = now
            lines = self._read(read, chat)
            if lines is None:
                continue
            with self._lock:
                mark = _num(self._load()["marks"].get(chat))
            if mark is None:
                mark = groups.wechat_time(now) - MAX_AGE_SEC
            newest = mark
            for line in lines:
                at = _num(line.get("at")) if isinstance(line, dict) else None
                if at is None or at < mark:
                    continue
                newest = max(newest, at)
                msg = self._line_msg(chat, line)
                if msg is not None and self._hear(msg, group_name=str(row.get("name") or ""), how="looked into"):
                    found += 1
            with self._lock:
                marks = self._load()["marks"]
                if marks.get(chat) != newest:
                    marks[chat] = newest
                    self._save()
        with self._lock:
            marks = self._load()["marks"]
            kept = {r["chat"] for r in rows}
            if any(c not in kept for c in marks):
                self._load()["marks"] = {c: at for c, at in marks.items() if c in kept}
                self._save()
        return found

    def _look_rows(self, now: float) -> list:
        """The rows ``_look_into`` looks into: not read and drafted in by the bot now, something of them within
        LOOK_DAYS (found, made, its last line, updated; or a line the look saw: its mark), the newest LOOK_GROUPS."""
        svc = self._service
        since = now - LOOK_DAYS * 86400
        with self._lock:
            marks = dict(self._load()["marks"])
        out = []
        for row in svc.store.boss_groups():
            chat = str(row.get("chat") or "")
            if not chat.endswith("@chatroom") or svc.boss_groups.is_linked(chat):
                continue
            seen = _num(marks.get(chat))
            times = [_num(row.get(k)) for k in ("found_at", "made_at", "last_line_at", "updated_at")]
            times.append(svc._local(seen) if seen else None)
            if max([t for t in times if t is not None] or [0.0]) >= since:
                out.append(row)
            if len(out) >= LOOK_GROUPS:
                break
        return out

    def _read(self, read, chat: str) -> Optional[list]:
        """A group's latest LOOK_LINES lines through the reader (with each line's sender and its ``at_me``:
        ``senders``, ``mentions``; a reader without ``mentions``: with senders only, the @ told by the words; one
        without ``senders`` either: none of it, said once).  None when it cannot be read now (said once)."""
        if self._reader_kw == {}:
            return None                                # (a reader that gives no senders: never looked into this run)
        tries = [self._reader_kw] if self._reader_kw else [{"senders": True, "mentions": True}, {"senders": True}]
        for kw in tries:
            try:
                got = read(chat, last=LOOK_LINES, **kw)
            except TypeError:
                continue                               # (an older reader: the next way of asking)
            except Exception:
                self._once("read", "PRM: 老板艾特提醒: a boss group could not be read (the reader failed); again later",
                           warning=True)
                return None
            self._reader_kw = kw
            if not isinstance(got, dict) or not isinstance(got.get("lines"), list):
                self._once("none", "PRM: 老板艾特提醒: a boss group could not be read now (the database); again later")
                return None
            return got["lines"]
        self._reader_kw = {}                           # (never again this run)
        self._once("senders", "PRM: 老板艾特提醒: the reader of 读聊天 gives no senders: the boss groups it does not read "
                              "are not looked into")
        return None

    def _line_msg(self, chat: str, line: dict) -> Optional[dict]:
        """A line of the reader as the route hands a group line on, for ``_hear``: a text line (a quote reply's words
        too) with its sender; its @ of this account the reader's ``at_me`` (the backend's own test), else 「@」 + this
        account's BOT_DISPLAY_NAME as a whole name (the backend's test of a line with no message source; this
        account's own nickname is the backend's to know).  None for anything else (ours, WeChat's, a picture …)."""
        if not isinstance(line, dict) or line.get("kind") != "text" or line.get("who") in ("me", ""):
            return None
        sender = str(line.get("sender") or "")
        if not sender:
            return None
        text = str(line.get("text") or "")
        if "at_me" in line:
            at_me = bool(line.get("at_me"))
        else:
            name = str(getattr(self._service._config, "bot_display_name", "") or "").strip()
            at_me = names_mentioned(text, {name} if name else set())
        return {"message_id": str(line.get("id") or ""), "chat_id": chat, "is_group": True, "sender_id": sender,
                "sender_name": str(line.get("who") or ""), "content": text, "msg_type": 1, "at_me": at_me,
                "timestamp": _num(line.get("at")) or 0.0}

    def _once(self, key: str, text: str, warning: bool = False) -> None:
        if key not in self._said:
            self._said.add(key)
            (logger.warning if warning else logger.info)(text)

    def _look(self, chat: str, now: float) -> int:
        """One group's check: its asks a boss's (the ``maybe`` ones looked at again), answered or not, looked at again
        later, or told (``tell_text`` queued; the round forgotten, its asks remembered as done)."""
        svc = self._service
        with self._lock:
            entry = self._load()["groups"].get(chat)
            read = [dict(a) for a in (entry or {}).get("asks") or []]
        asks = self._bosses_only(chat, read) if any(a.get("maybe") for a in read) else read
        if not asks:
            self._settle(chat, read, [], now)
            return 0
        answered, waiting = self._answered(chat, min(a["at"] for a in asks), now)
        left = [a for a in asks if a["at"] > answered]
        if not left:
            self._settle(chat, read, [], now)
            logger.info("PRM: 老板艾特提醒: group %s…: the boss's %d ask(s) were answered; not told", chat[:8], len(asks))
            return 0
        first = min(a["at"] for a in left)
        due = first + self._min_sec
        until = first + max(WAIT_MAX_SEC, self._min_sec)
        maybe = any(a.get("maybe") for a in left)
        if maybe and now >= until:
            self._settle(chat, read, [], now)          # (still not known as a boss's: never told)
            return 0
        if due > now or (waiting and now < until) or maybe:
            self._settle(chat, read, left, now, due if due > now else min(now + RECHECK_SEC, until))
            return 0
        why = self._why(chat, left, now, waiting)
        where, people = self._where(chat)
        text = tell_text(where, left, (now - first) / 60, why, people)
        self._settle(chat, read, [], now)              # (forgotten before it is queued: a restart never tells it twice)
        svc.boss_groups.owe(f"boss_at:{chat}", text, TAG)
        owed = getattr(svc, "owed_tell", None)         # (PRM_OWED_TELL on: a promise of ours in this group is this
        if owed is not None and owed.on:               # matter now, told once; off: nothing of it, as before)
            owed.told_elsewhere(None, now, chat=chat)
        logger.info("PRM: 老板艾特提醒: group %s…: %d ask(s) of the boss unanswered for %d min; the admin's chat is told",
                    chat[:8], len(left), int((now - first) // 60))
        return 1

    def _bosses_only(self, chat: str, asks: list) -> list:
        """The asks kept while the bosses' wxids were never read (``maybe``): read them now (``boss_wxids``: when due)
        and keep the boss's only; one still not known stays ``maybe``."""
        groups = self._service.boss_groups
        try:
            groups.boss_wxids()
        except Exception:
            logger.warning("PRM: 老板艾特提醒: the bosses could not be read", exc_info=True)
        kept = []
        for ask in asks:
            maybe = ask.get("maybe")
            if not maybe:
                kept.append(ask)
                continue
            boss = groups.is_boss(chat, str(maybe.get("sender") or ""), str(maybe.get("name") or ""))
            if boss is True:
                kept.append({k: v for k, v in ask.items() if k != "maybe"})
            elif boss is None:
                kept.append(ask)
        return kept

    def _answered(self, chat: str, since: float, now: float) -> tuple:
        """``(when the newest answer since ``since`` came, this PC's clock (0.0: none), waiting)``: our lines in the group
        (but the ack), a packet of its deal (``_packet_seen``); ``waiting``: a draft job of the group is still being
        written, or a draft waits whose notification has not gone yet."""
        svc = self._service
        latest, waiting = 0.0, False
        with self._lock:
            own = list(self._own.get(chat, []))
        latest = max([t for t in own if t >= since] or [0.0])
        read = getattr(svc.boss_groups.backend, "chat_lines", None)
        if callable(read):
            try:
                got = read(chat, last=LINES_READ)
            except Exception:
                logger.warning("PRM: 老板艾特提醒: group %s…: its lines could not be read", chat[:8], exc_info=True)
                got = None
            lines = (got.get("lines") or []) if isinstance(got, dict) else []
            for line in lines:
                if not isinstance(line, dict) or line.get("who") != "me" or self._is_ack(line.get("text")):
                    continue
                at = _num(line.get("at"))
                if at is not None and svc._local(at) >= since:
                    latest = max(latest, svc._local(at))
        deal_id = self._deal_id(chat)
        if deal_id is not None:
            from .service import BOSS_ASK                  # (service imports this module)
            telling = svc.wechat_review.ready
            for packet in svc.store.deal_packets(deal_id, since=since):
                if packet["chat_id"] != chat and not (packet.get("meta") or {}).get(BOSS_ASK):
                    continue
                made = float(packet.get("created_at") or 0)
                if packet["status"] in DONE_STATES:
                    latest = max(latest, made)
                elif packet["status"] == PENDING:
                    if not telling or svc.store.wechat_review(int(packet["id"])) is not None:
                        latest = max(latest, made)
                    else:
                        waiting = True                 # (its notification is on its way: looked at again)
        if svc._relay.store.latest_open(chat, drafts_only=True) is not None:
            waiting = True
        return latest, waiting

    def _deal_id(self, chat: str) -> Optional[int]:
        """The deal a group the bot drafts in is linked to (None: not one)."""
        row = self._service.boss_groups.linked(chat)
        return int(row["deal_id"]) if row and row.get("deal_id") else None

    def _why(self, chat: str, asks: list, now: float, waiting: bool) -> str:
        """Why nothing happened, as far as the bot knows (the module's doc, part 3)."""
        from .boss_groups import GONE, IGNORED, LINKED, PENDING as GROUP_PENDING, WAITING
        from .deals import effective_mode
        svc = self._service
        groups, store = svc.boss_groups, svc.store
        first = min(a["at"] for a in asks)
        row = groups.linked(chat)
        if row is not None:
            party = store.party(int(row["party_id"])) if row.get("party_id") else None
            if party is None or not party.get("active"):
                return WHY_STOPPED
            deal = store.deal(int(row["deal_id"])) if row.get("deal_id") else store.deal_of(party["id"], now)
            mode = effective_mode(deal, now) if deal else COPILOT
            job = self._job_of(chat, first)
            if job is not None and job.get("status") in ("pending", "running"):
                return WHY_SLOW.format(minutes=max(1, int((now - first) // 60)))
            if waiting:
                return WHY_UNTOLD
            if mode == HUMAN:
                return WHY_HUMAN
            if mode == PAUSED:
                return WHY_PAUSED
            if job is not None:
                return self._job_why(job)
            if not getattr(svc, "_boss_asks", False):
                return WHY_ASKS_OFF
            return WHY_NO_JOB
        if svc.three_party.deal_of_chat(chat) is not None:
            return WHY_THREE_PARTY
        kept = store.boss_group(chat)
        if kept is None:
            return WHY_UNKNOWN
        state = kept.get("state")
        why = svc.wechat_review.shown(str(kept.get("why") or "").strip())
        if state in (GROUP_PENDING, WAITING, LINKED) and not groups.on and not kept.get("manual"):
            return WHY_GROUPS_OFF
        if state == GROUP_PENDING:
            from .group_link import _why_core
            core = svc.wechat_review.shown(_why_core(groups.waiting_why(kept)))
            return WHY_PENDING.format(why=core) if core else WHY_PENDING_BARE
        if state == WAITING:
            return WHY_PENDING.format(why=why) if why else WHY_WAITING
        if state in (IGNORED, GONE):
            return WHY_NOT_TAKEN.format(why=why) if why else WHY_NOT_TAKEN_BARE
        return WHY_UNKNOWN

    def _job_of(self, chat: str, since: float) -> Optional[dict]:
        """The group's newest draft job that may carry the ask: still open, made since his line, or one a boss's ask
        joined (``meta.boss_ask``, PRM_BOSS_ASKS: her job made a moment before his line) that ended since it."""
        from .service import BOSS_ASK                  # (service imports this module)
        for job in self._service._relay.store.recent(chat, limit=10):
            meta = job_meta(job)
            if job.get("kind") != "prm" or meta.get("op"):
                continue
            if (job.get("status") in ("pending", "running") or float(job.get("created_at") or 0) >= since
                    or (isinstance(meta.get(BOSS_ASK), dict) and float(job.get("finished_at") or 0) >= since)):
                return job
        return None

    def _job_why(self, job: dict) -> str:
        status = job.get("status")
        if status in ("failed", "lost"):
            return WHY_FAILED
        if status == "cancelled":
            return WHY_CANCELLED
        packet = self._service.store.packet_for_job(int(job["id"]))
        if packet is None:
            return WHY_NO_DRAFT
        if packet["status"] == NO_REPLY:
            return WHY_NOTHING
        if packet["status"] == SUPERSEDED:
            return WHY_SUPERSEDED
        if packet["status"] == PENDING:
            return WHY_UNTOLD
        return WHY_NOT_SENT

    def _where(self, chat: str) -> tuple:
        """``(the group as the line names it, who is in it when it has no name)``: 群「<名字>」 (the backend's name now,
        else the one its line came with, else its row's), masked; NO_GROUP_NAME and its members (a boss as
        PRM_BOSS_CALL, this account left out) for one with none."""
        svc = self._service
        groups, review = svc.boss_groups, svc.wechat_review
        kept = svc.store.boss_group(chat) or {}
        with self._lock:
            entry = self._load()["groups"].get(chat) or {}
        party = svc.store.party(int(entry["party"])) if entry.get("party") else None
        named = groups.group_named(chat)
        name = (review.shown(named, party) if named else "") or str(entry.get("name") or "") or review.shown(
            str(kept.get("name") or ""), party)
        if name:
            return f"群「{name}」", ()
        members = kept.get("members") or []
        if not members and callable(getattr(groups.backend, "group_members", None)):
            try:
                members = groups.backend.group_members(chat) or []
            except Exception:
                members = []
        from ..wechat.new_friends import is_me
        try:
            own = str(groups.backend.own_wxid() or "") if callable(getattr(groups.backend, "own_wxid", None)) else ""
        except Exception:
            own = ""
        people = []
        for m in members:
            wxid = str((m or {}).get("wxid") or "")
            if not wxid or (own and is_me(wxid, own)):
                continue
            shown = groups.call if groups.is_boss(chat, wxid, str(m.get("name") or "")) else review.shown(
                str(m.get("name") or ""), party)
            if shown and shown not in people:
                people.append(shown)
        return NO_GROUP_NAME, tuple(people)

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _settle(self, chat: str, read: list, keep: list, now: float, due: Optional[float] = None) -> None:
        """What a check made of a group's round: the asks it ``read`` are done (remembered, ``done``) but the ones it
        ``keep``s, looked at again at ``due``; an ask heard meanwhile (not read) stays, due its own minutes after it.
        No ask left: the round is forgotten."""
        with self._lock:
            state = self._load()
            entry = state["groups"].get(chat) or {}
            looked = {a["key"] for a in read}
            fresh = [a for a in entry.get("asks") or [] if a.get("key") not in looked]
            kept_keys = {a["key"] for a in keep}
            state["done"].extend([chat, k, a["at"]] for a in read if a["key"] not in kept_keys
                                 for k in a.get("ids") or [a["key"]])
            asks = sorted([*keep, *fresh], key=lambda a: a["at"])[-ASKS_KEPT:]
            if asks:
                times = ([due] if keep and due is not None else []) + [a["at"] + self._min_sec for a in fresh]
                state["groups"][chat] = {**entry, "asks": asks, "due": min(times) if times else now + RECHECK_SEC}
            else:
                state["groups"].pop(chat, None)
            self._prune(state, now)
            self._save()

    @staticmethod
    def _prune(state: dict, now: float) -> None:
        state["done"] = [d for d in state["done"] if float(d[2]) >= now - DONE_SEC][-SEEN_KEPT:]

    def _load(self) -> dict:
        """The rounds, read once a run (under ``_lock``)."""
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        groups = raw.get("groups") if isinstance(raw.get("groups"), dict) else {}
        kept = {}
        for chat, entry in groups.items():
            if not str(chat).endswith("@chatroom") or not isinstance(entry, dict):
                continue
            asks = [a for a in entry.get("asks") or [] if isinstance(a, dict) and _num(a.get("at")) is not None
                    and _num(a.get("wat")) is not None and a.get("key")]
            if asks and _num(entry.get("due")) is not None:
                kept[str(chat)] = {**entry, "asks": asks}
        done = [d for d in raw.get("done") or [] if isinstance(d, list) and len(d) == 3 and _num(d[2]) is not None]
        marks = raw.get("marks") if isinstance(raw.get("marks"), dict) else {}
        marks = {str(c): float(at) for c, at in marks.items() if str(c).endswith("@chatroom") and _num(at) is not None}
        self._state = {"groups": kept, "done": done, "marks": marks}
        return self._state

    def _save(self) -> None:
        state = self._state or {}
        self._service.store.set_meta_value(STATE, json.dumps(state, ensure_ascii=False, sort_keys=True)
                                           if state.get("groups") or state.get("done") or state.get("marks") else "")

    def status(self) -> dict:
        """``{"groups": {chat: {"asks": how many, "due"}}, "marks": {chat: WeChat's time}}``: the rounds kept now and the
        boss groups' high-water marks (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {"groups": {}, "marks": {}}
            return {"groups": {c: {"asks": len(e["asks"]), "due": e.get("due")} for c, e in state["groups"].items()},
                    "marks": dict(state["marks"])}
