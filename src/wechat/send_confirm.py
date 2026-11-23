"""SEND_CONFIRM: did a text the bot typed into the WeChat window really show in the chat?

The window controller sends by typing (search the chat, paste, Enter) and can only say that the keys went through.  On
2026-11-20 two texts the bot counted as sent were in no chat, both typed while a person was typing in WeChat on the
same PC (the admin's notices: a 中转 notice and a 微信里审批草稿 notification; every draft sent to a creator arrived).
The WCDB backend reads every chat it polls back, this account's own lines too, so a text it typed can be awaited until
its own line with those words is read back from that chat (``SendConfirm``).  One that is not, while the chat was read
for SEND_CONFIRM_SEC, is reported (the backend's ``set_unconfirmed_hook``): the admin's own chat's texts are sent
again by the backend itself (SEND_CONFIRM_RESENDS), anything else is told to the admin once (``UnshownTeller``),
never sent again (a duplicate to a creator is worse than a question to the admin).

What is awaited: text sends only (not files, pictures, stickers), to a chat the poll reads, while this account's wxid
is known (own lines are told by it).  The clock of a send only runs while its chat is read: two successful reads of
that chat further apart than CONFIRM_GAP_SEC (the database erroring or re-opening, the chat unreadable, a long stop)
add nothing, and a send is reported only after CONFIRM_READS_AFTER successful reads past its deadline.  A restart
forgets what was awaited (memory only).  In doubt a text counts as shown (``same_text``): a false "it showed" costs
nothing, a false "it did not" a duplicate or a question.

No Windows calls here: the backend feeds it (``await_read_back`` from the sending thread, ``saw_own_line`` and
``chat_read`` from the poll thread), so it is tested on any platform with a fake clock.
"""

from __future__ import annotations

import logging
import threading
import time
import unicodedata
from collections import OrderedDict
from dataclasses import dataclass
from typing import Callable, Optional

logger = logging.getLogger(__name__)

SEND_CONFIRM_SEC = 45.0         # a text not read back within this much healthy reading of its chat is reported
SEND_CONFIRM_RESENDS = 2        # a text for the admin's own chat that did not show is sent again at most this often
CONFIRM_READS_AFTER = 2         # successful reads of the chat past the deadline before a text is reported
CONFIRM_GAP_SEC = 20.0          # two successful reads of a chat further apart: the time between does not count
OWN_LINES_KEPT = 300            # per chat: this account's text lines seen (by id), what a send is matched against
PENDING_MAX = 50                # per chat: texts awaiting their read-back (beyond: the oldest is forgotten, unreported)
MATCH_PREFIX = 40               # a longer text matches a line starting with its first this many characters ...
MATCH_SLACK = 0.2               # ... whose length is within this share of it (at least MATCH_SLACK_MIN characters)
MATCH_SLACK_MIN = 8
UNSHOWN_TELLS_PER_HOUR = 3      # the admin's chat is told at most this many texts that did not show, in any hour

# The admin's line about a text that did not show (a PRM draft's says its number: PrmService.unconfirmed_line)
UNSHOWN_TAIL = "可能没发出去：聊天里没看到这条消息，请在微信里看一眼，需要的话手动发"
UNSHOWN_PRIVATE = "刚才发给 {name} 的一条消息" + UNSHOWN_TAIL
UNSHOWN_GROUP = "刚才发到群「{name}」里的一条消息" + UNSHOWN_TAIL

_DROPPED = {"︎", "️"}  # emoji variation selectors (WeChat may keep or drop them)


def text_key(text) -> str:
    """What a text is compared by: NFKC, without whitespace, format characters (zero-width ones) and the emoji variation
    selectors: a paste WeChat stored with other line breaks, or with its ends stripped, is the same text."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    return "".join(ch for ch in text
                   if not ch.isspace() and ch not in _DROPPED and unicodedata.category(ch) != "Cf")


def same_text(sent: str, read: str) -> bool:
    """Is ``read`` (a line read back, ``text_key``) the text ``sent`` (``text_key``)?  The same; for a text longer than
    MATCH_PREFIX also its first piece (WeChat splitting a long text: a line of at least MATCH_PREFIX characters it
    starts with), or a line with the same first MATCH_PREFIX characters and a length within MATCH_SLACK of it (what
    WeChat stores of a long paste may differ a little).  A short text has to be the same."""
    if not sent or not read:
        return False
    if sent == read:
        return True
    if len(sent) <= MATCH_PREFIX:
        return False
    if len(read) >= MATCH_PREFIX and sent.startswith(read):
        return True
    slack = max(MATCH_SLACK_MIN, int(len(sent) * MATCH_SLACK))
    return read[:MATCH_PREFIX] == sent[:MATCH_PREFIX] and abs(len(read) - len(sent)) <= slack


@dataclass
class Pending:
    """A text typed into ``chat`` awaiting its read-back.  ``sent_at``: this PC's time of its first send (the hook's);
    ``tries``: how many times it was typed so far (1: the first send); ``since``: when this try went out (the
    monotonic clock); ``healthy``: seconds its chat was read since (CONFIRM_GAP_SEC); ``reads_after``: successful
    reads past the deadline."""

    chat: str
    text: str
    key: str
    sent_at: float
    tries: int
    since: float
    healthy: float = 0.0
    last_ok: float = 0.0
    reads_after: int = 0


class SendConfirm:
    """The texts awaiting their read-back, per chat, and this account's text lines seen, per chat (id -> [key, first
    seen, used]).  A line confirms the oldest awaited text with its words (``same_text``) and only one: two identical
    texts sent in a row each need a line of their own.  A text whose line was read before the send returned (WeChat
    shows it before the window controller is done) is confirmed by a line first seen since its send began, never by an
    older one."""

    def __init__(self, *, wait_sec: float = SEND_CONFIRM_SEC, clock: Callable[[], float] = time.monotonic):
        self._wait_sec = float(wait_sec)
        self._clock = clock
        self._lock = threading.Lock()
        self._pending: dict[str, list[Pending]] = {}
        self._seen: dict[str, OrderedDict] = {}

    def now(self) -> float:
        """The clock a send's beginning is taken on (``await_read_back``'s ``started``)."""
        return self._clock()

    def await_read_back(self, chat: str, text: str, started: float, *, sent_at: float, tries: int = 1,
                        key_text: Optional[str] = None) -> bool:
        """A text the window typed into ``chat`` (its send began at ``started``, this object's clock): awaited until a
        line of this account's with its words (``key_text``: what the read-back would show of it, default ``text``) is
        read back.  False when such a line was seen already since ``started`` (it showed while the send went on: done),
        or there is nothing to compare; True when it is awaited now."""
        key = text_key(text if key_text is None else key_text)
        if not chat or not key:
            return False
        now = self._clock()
        with self._lock:
            for entry in (self._seen.get(chat) or {}).values():
                if not entry[2] and entry[1] >= started and same_text(key, entry[0]):
                    entry[2] = True
                    return False
            pending = self._pending.setdefault(chat, [])
            pending.append(Pending(chat, str(text), key, float(sent_at), int(tries), now, last_ok=now))
            while len(pending) > PENDING_MAX:
                pending.pop(0)
                logger.info("SEND_CONFIRM: more than %d texts await their read-back in %s…; the oldest is forgotten",
                            PENDING_MAX, chat[:8])
        return True

    def saw_own_line(self, chat: str, message_id: str, text: str) -> None:
        """A text line of this account's read from ``chat`` (any poll, seen before or not): the first time its id is
        seen it confirms the oldest awaited text with its words; one that confirms nothing is kept (OWN_LINES_KEPT) for
        a send still going on."""
        message_id = str(message_id or "")
        if not chat or not message_id:
            return
        with self._lock:
            seen = self._seen.setdefault(chat, OrderedDict())
            if message_id in seen:
                return
            key = text_key(text)
            entry = seen[message_id] = [key, self._clock(), False]
            while len(seen) > OWN_LINES_KEPT:
                seen.popitem(last=False)
            pending = self._pending.get(chat)
            if not pending or not key:
                return
            for p in pending:
                if same_text(p.key, key):
                    pending.remove(p)
                    entry[2] = True
                    if not pending:
                        del self._pending[chat]
                    logger.debug("SEND_CONFIRM: %d chars to %s… read back (try %d)", len(p.text), chat[:8], p.tries)
                    return

    def chat_read(self, chat: str) -> list[Pending]:
        """``chat`` was read successfully just now (after ``saw_own_line`` for its rows): its awaited texts' clocks run
        (the time since its last successful read, unless that is more than CONFIRM_GAP_SEC: not read meanwhile).  The
        ones past SEND_CONFIRM_SEC for CONFIRM_READS_AFTER reads are given back (and forgotten): not shown."""
        with self._lock:
            pending = self._pending.get(chat)
            if not pending:
                return []
            now = self._clock()
            due = []
            for p in list(pending):
                gap = now - p.last_ok
                if 0 <= gap <= CONFIRM_GAP_SEC:
                    p.healthy += gap
                p.last_ok = now
                if p.healthy >= self._wait_sec:
                    p.reads_after += 1
                    if p.reads_after >= CONFIRM_READS_AFTER:
                        pending.remove(p)
                        due.append(p)
            if not pending:
                del self._pending[chat]
            return due

    def keep_chats(self, chats) -> None:
        """Only these chats are read now: what was awaited in any other is forgotten (it can never be read back:
        never reported), and so are its lines."""
        with self._lock:
            for store in (self._pending, self._seen):
                for chat in [c for c in store if c not in chats]:
                    del store[chat]

    def clear(self) -> None:
        with self._lock:
            self._pending.clear()
            self._seen.clear()

    def awaited(self, chat: Optional[str] = None) -> int:
        """How many texts await their read-back (in ``chat``; all chats: None)."""
        with self._lock:
            if chat is not None:
                return len(self._pending.get(chat) or ())
            return sum(len(p) for p in self._pending.values())


class UnshownTeller:
    """The backend's unconfirmed hook (src/bot.py ``_wire_send_confirm``): a text for anyone but the admin that did not
    show is told to the admin's own chat in one line, never sent again: a PRM draft's by its number (``draft_line``:
    PrmService.unconfirmed_line), anything else (a relay result, a route reply, a 「稍等」) by the chat's name as the
    bot knows it (``name_of``; numbers in it masked).  At most UNSHOWN_TELLS_PER_HOUR lines in any hour (a read-back
    that broke never floods the chat; the rest are only logged).  Nothing for the admin's own chat (the backend sends
    those again itself), nor without an admin's chat to tell (``admin_ok``)."""

    def __init__(self, admin: str, send: Callable[[str, str], object], *,
                 name_of: Optional[Callable[[str], str]] = None,
                 draft_line: Optional[Callable[[str, str, float], Optional[str]]] = None,
                 admin_ok: Optional[Callable[[], bool]] = None,
                 clock: Callable[[], float] = time.monotonic):
        self._admin = str(admin or "").strip()
        self._send = send
        self._name_of = name_of
        self._draft_line = draft_line
        self._admin_ok = admin_ok
        self._clock = clock
        self._lock = threading.Lock()
        self._told: list[float] = []

    def tell(self, chat: str, text: str, sent_at: float) -> None:
        chat = str(chat or "")
        admin = self._admin
        if not admin or admin.endswith("@chatroom") or chat == admin:
            return
        if self._admin_ok is not None:
            try:
                if not self._admin_ok():
                    return
            except Exception:
                logger.exception("SEND_CONFIRM: could not tell whether there is an admin's chat; not told")
                return
        line = None
        if self._draft_line is not None:
            try:
                line = self._draft_line(chat, text, sent_at)
            except Exception:
                logger.exception("SEND_CONFIRM: the draft of a text that did not show could not be looked for")
        if not line:
            line = self._plain(chat)
        now = self._clock()
        with self._lock:
            self._told = [at for at in self._told if now - at < 3600]
            if len(self._told) >= UNSHOWN_TELLS_PER_HOUR:
                logger.warning("SEND_CONFIRM: a text to %s… that did not show is not told to the admin: %d such lines "
                               "in the last hour already", chat[:8], len(self._told))
                return
            self._told.append(now)
        try:
            if not self._send(admin, line):
                logger.warning("SEND_CONFIRM: the admin could not be told that a text to %s… did not show", chat[:8])
        except Exception:
            logger.exception("SEND_CONFIRM: the admin could not be told that a text to %s… did not show", chat[:8])

    def _plain(self, chat: str) -> str:
        from ..prm.contact import clean_name
        name = ""
        if self._name_of is not None:
            try:
                name = str(self._name_of(chat) or "")
            except Exception:
                name = ""
        name = clean_name(name, 20) if name and name != chat else f"{chat[:8]}…"
        return (UNSHOWN_GROUP if chat.endswith("@chatroom") else UNSHOWN_PRIVATE).format(name=name)
