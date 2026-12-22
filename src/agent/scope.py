"""Which chats the WeChat door looks at (``marks[ref]["scope"]`` of ``watch.json``) and what it tells the operator about them.

The account sits in many groups and the bot reads all of them; most have nothing to do with our creators, and every look is a
model run.  So every chat has a scope, found by ``Scopes.of`` in this order:

1. a dossier links it (any live creator of ``dossiers.db`` has a link with this ref; read-only, cached for 60 seconds, and read again
   at once after any ``dossier_update`` of this process) -> ``ours``;
2. marked ``ours`` -> ``ours``;
3. marked ``ignore`` less than 30 days ago -> ``ignore``: its events are dropped at once (no look, no settle, nothing told, but they are
   counted for the daily line to the operator); after 30 days the mark is void and the chat is unknown again;
4. the dossiers cannot be read (never read successfully in this process, or the read fails now): a chat without a mark is looked at
   like an ``ours`` one, and no ``ignore`` is made until they can be read (K4: an unreadable file must not hide every linked chat);
5. unknown and its first look was less than 24 hours ago, with no mark made by it -> ``wait`` (the event is dropped; the next event
   after the 24 hours starts another first look);
6. else unknown -> ``first``: ONE look whose first message asks the agent to decide first whether the chat concerns us at all
   (``watch.first_message``); the agent marks it (``chat_scope``) or links it in the dossier, or leaves it and says so.

The 24 hours of rest follow only a first look that ended normally with nothing proposed, asked or marked (K3).  A first look that failed
or ran out of steps leaves the chat unknown and is tried again ``FIRST_RETRY_SEC`` later, ``FIRST_TRIES`` times at most; one that proposed
or asked the operator something is marked ``ours`` by the door (it evidently concerns us).

A mark is only ever QUEUED by the tool and applied by the watcher after the look (or after the operator's turn): the operator's
own chat is never marked, ``ignore`` is refused for a chat a dossier links, in a look at one chat only that chat can be marked.
The operator is told once per chat when it was marked ``ignore`` (by a look or in his own session), batched: at most one message per 30
minutes, the newly ignored chats by their framed names (``words.framed``) and the last 4 characters of their refs, with their reasons;
a chat a look unlinked from a dossier is in the same message.  Once a day he is told which ignored chats still had events (``drops``).

Marks are saved with the door's state: a mark that is not what it should be (a wrong type, a scope that is none of the two, an
``ignore`` without its day) is dropped by ``clean_mark`` and the rest of the file stays.  Nothing of a chat's words is logged.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Callable, Dict, Optional

from . import dossier

OURS, IGNORE = "ours", "ignore"
FIRST = "first"             # (what ``of`` says for an unknown chat that is due for its first look)
WAIT = "wait"               # (... and for an unknown chat that was looked at lately and left unmarked)
SNOOZE_SEC = 24 * 3600.0
IGNORE_SEC = 30 * 86400.0
LINKS_CACHE_SEC = 60.0
NOTICE_EVERY_SEC = 1800.0
WHY_MAX = 60
PLAIN_KEPT = 200            # marks that carry no scope (the day of the last look, "we spoke") of the newest this many are kept
SCOPED_KEPT = 3000
NOTICE_ROWS = 25
FIRST_TRIES = 3             # a first look that failed is tried this often, then the chat rests 24 hours
FIRST_RETRY_SEC = 600.0
NUMBERS = ("friend_link_at", "last_run", "spoke_at", "scope_at", "first_at", "first_tries", "retry_at", "acked_at")
DROPS_KEPT = 300
END_LINE = "标错了就跟我说「把 … 重新看起来」"
IGNORE_HEAD = "下面这些聊天我看了以后觉得跟我们的达人和合作没有关系，以后它们有新消息我就不看了："
UNLINK_HEAD = "下面这些聊天我在看的时候从达人的档案里断开了（档案不再连着它们）："
UNLINK_END = "断错了就跟我说「把 … 重新连上」"


def _num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and abs(value) != float("inf")


def clean_mark(mark: Any) -> dict:
    """One saved mark as it can be trusted: its numbers, a scope that is ``ours`` / ``ignore`` (an ``ignore`` only with the day it
    was made: without it the mark is void), a reason as a short string; everything else is dropped.  Never raises."""
    if not isinstance(mark, dict):
        return {}
    out: Dict[str, Any] = {k: float(mark[k]) for k in NUMBERS if _num(mark.get(k))}
    scope = mark.get("scope")
    if scope == OURS or (scope == IGNORE and "scope_at" in out):
        out["scope"] = scope
        out["why"] = " ".join(str(mark.get("why") or "").split())[:WHY_MAX] if isinstance(mark.get("why"), str) else ""
    else:
        out.pop("scope_at", None)
    return out


class Scopes:
    def __init__(self, state: dict, dossiers_path: Any, log: Callable[[str], Any], reader: Callable[[Any], Any] = dossier.linked_refs) -> None:
        self.state, self.path, self.log, self._read = state, Path(dossiers_path), log, reader
        self._links: set = set()
        self._links_at: Optional[float] = None
        self._generation = -1
        self.told_refs: list = []                       # the refs of the last notice (for the operator session's history)
        self.outage = ""                                # why the dossiers cannot be read now ("": they can)
        self._outage_told = False

    @property
    def marks(self) -> Dict[str, dict]:
        return self.state["marks"]

    # ── the dossiers' links ──
    def _refresh(self, now: float) -> None:
        generation = dossier.generation()                # (a dossier_update anywhere in this process: read again at once)
        if self._links_at is None or generation != self._generation or now < self._links_at or now - self._links_at >= LINKS_CACHE_SEC:
            self._links_at, self._generation = now, generation
            try:
                self._links = set(self._read(self.path))
                self.outage, self._outage_told = "", False
            except Exception as e:                      # (cannot be read: what was known stays, and nothing is ignored meanwhile)
                self.outage = type(e).__name__
                self.log(f"读不了档案里连着的聊天（{self.outage}）：这段时间没标记的聊天都照常看")

    def linked(self, ref: str, now: float) -> bool:
        self._refresh(now)
        return ref in self._links

    def readable(self, now: float) -> bool:
        """Can the dossiers be read now?  (False: nobody can say that a chat is NOT linked, so none is ignored.)"""
        self._refresh(now)
        return not self.outage

    def outage_to_tell(self) -> str:
        """The reason of an outage the operator has not been told of yet ("" otherwise); asking is taking the turn (once per outage)."""
        if self.outage and not self._outage_told:
            self._outage_told = True
            return self.outage
        return ""

    def forget_links(self) -> None:
        """The next question reads the dossiers again (a look may have linked a chat just now)."""
        self._links_at = None

    # ── the scope of a chat ──
    def of(self, ref: str, now: float) -> str:
        mark = self.marks.get(ref) or {}
        if self.linked(ref, now):
            return OURS
        scope = mark.get("scope")
        if scope == OURS:
            return OURS
        if scope == IGNORE and now - min(float(mark.get("scope_at", 0)), now) < IGNORE_SEC:
            return IGNORE
        if self.outage:                                 # (K4: it may be linked, and the file that says so cannot be read)
            return OURS
        first = mark.get("first_at")
        if _num(first) and now - min(float(first), now) < SNOOZE_SEC:
            return WAIT
        return FIRST

    def ignored(self, ref: str, now: float) -> bool:
        """Is this chat to be left alone altogether (its ``me`` events too)?  (``of`` == ``ignore``)"""
        return self.of(ref, now) == IGNORE

    def mark(self, ref: str, scope: str, why: str, now: float) -> bool:
        """Set the scope.  True when this makes the chat newly ``ignore`` (it was not, or its old ``ignore`` had run out)."""
        mark = self.marks.setdefault(ref, {})
        was = mark.get("scope") == IGNORE and now - min(float(mark.get("scope_at", 0)), now) < IGNORE_SEC
        mark.update(scope=scope, scope_at=float(now), why=" ".join(str(why).split())[:WHY_MAX])
        for key in ("first_at", "first_tries", "retry_at"):
            mark.pop(key, None)
        return scope == IGNORE and not was

    def first_looked(self, ref: str, now: float) -> None:
        """A first look ended normally and decided nothing: a chat that is still unknown is not looked at again for 24 hours."""
        if self.of(ref, now) == FIRST:
            mark = self.marks.setdefault(ref, {})
            mark["first_at"] = float(now)
            mark.pop("first_tries", None)
            mark.pop("retry_at", None)

    def first_clear(self, ref: str) -> None:
        """The chat was decided (linked or marked): no failed first look is held against it any more."""
        mark = self.marks.get(ref)
        if mark:
            mark.pop("first_tries", None)
            mark.pop("retry_at", None)

    def first_failed(self, ref: str, now: float) -> bool:
        """A first look failed or ran out of steps (K3): the chat stays unknown and is tried again ``FIRST_RETRY_SEC`` later.  True
        when this was the ``FIRST_TRIES``-th: the chat rests 24 hours now (``first_at``) and the caller tells the operator."""
        mark = self.marks.setdefault(ref, {})
        tries = int(mark.get("first_tries") or 0) + 1
        if tries >= FIRST_TRIES:
            mark.pop("first_tries", None)
            mark.pop("retry_at", None)
            mark["first_at"] = float(now)
            return True
        mark["first_tries"], mark["retry_at"] = float(tries), float(now) + FIRST_RETRY_SEC
        return False

    def retry_wait(self, ref: str, now: float) -> float:
        """Seconds until a chat whose first look failed may be looked at again (0: any time)."""
        at = (self.marks.get(ref) or {}).get("retry_at")
        return min(FIRST_RETRY_SEC, max(0.0, float(at) - now)) if _num(at) else 0.0

    def tries(self, ref: str) -> int:
        return int((self.marks.get(ref) or {}).get("first_tries") or 0)

    # ── the events of an ignored chat, counted for the daily line ──
    def dropped(self, ref: str, count: int, now: float) -> None:
        drops = self.state["drops"]
        row = drops.setdefault(ref, {"n": 0, "at": float(now)})
        row["n"], row["at"] = min(row["n"] + max(1, int(count)), 99999), float(now)
        if len(drops) > DROPS_KEPT:
            for old in sorted(drops, key=lambda r: drops[r]["at"])[:len(drops) - DROPS_KEPT]:
                del drops[old]

    # ── what the operator is told ──
    def queue_notice(self, label: str, why: str, ref: str = "", kind: str = IGNORE) -> None:
        """``label``: the chat as the operator reads it (framed name and the last 4 characters of its ref); ``kind`` ``ignore`` (marked
        not to be looked at) or ``unlink`` (a look cut the chat off a dossier: ``why`` says which)."""
        queue = self.state["ignored"]
        queue.append({"label": label, "why": " ".join(str(why).split())[:WHY_MAX], "ref": ref, "kind": kind})
        del queue[:-200]

    def notice(self, now: float) -> str:
        """The batched message about chats newly marked ``ignore`` or cut off a dossier ("" when there is none, or the last one was
        less than 30 minutes ago); asking for it takes the chats out of the queue."""
        queue = self.state["ignored"]
        told = float(self.state.get("ignored_at") or 0)
        if not queue or (told and now - min(told, now) < NOTICE_EVERY_SEC):
            return ""
        out: list = []
        self.told_refs = list(dict.fromkeys(x.get("ref", "") for x in queue if x.get("ref")))
        for kind, head, end in (("ignore", IGNORE_HEAD, END_LINE), ("unlink", UNLINK_HEAD, UNLINK_END)):
            rows = [f"· {x['label']}：{x['why']}" for x in queue if x.get("kind", "ignore") == kind]
            if rows:
                out += [head, *rows[:NOTICE_ROWS], *([f"（还有 {len(rows) - NOTICE_ROWS} 个没列出来）"] if len(rows) > NOTICE_ROWS else []), end]
        self.state["ignored"], self.state["ignored_at"] = [], float(now)
        return "\n".join(out)

    @staticmethod
    def tail(ref: str) -> str:
        """A chat's ref as people are shown it: its last 4 characters."""
        return f"（…{str(ref)[-4:]}）" if ref else ""

    # ── keeping the file small ──
    def tidy(self, now: float) -> None:
        marks = self.marks
        for ref, mark in list(marks.items()):
            if mark.get("scope") == IGNORE and now - min(float(mark.get("scope_at", 0)), now) >= IGNORE_SEC:
                for key in ("scope", "scope_at", "why"):                # (an ignore that ran out: the chat is unknown again)
                    mark.pop(key, None)
            if _num(mark.get("first_at")) and now - min(float(mark["first_at"]), now) >= SNOOZE_SEC:
                del mark["first_at"]
        plain = [r for r, m in marks.items() if "scope" not in m and "first_at" not in m]
        for ref in sorted(plain, key=lambda r: max(float(marks[r].get(k, 0)) for k in ("last_run", "spoke_at")))[:-PLAIN_KEPT]:
            del marks[ref]
        scoped = [r for r, m in marks.items() if "scope" in m]
        for ref in sorted(scoped, key=lambda r: float(marks[r].get("scope_at", 0)))[:-SCOPED_KEPT]:
            del marks[ref]
