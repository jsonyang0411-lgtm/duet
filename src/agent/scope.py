"""Which chats the WeChat door looks at (``marks[ref]["scope"]`` of ``watch.json``) and what it tells the operator about them.

The account sits in many groups and the bot reads all of them; most have nothing to do with our creators, and every look is a
model run.  So every chat has a scope, found by ``Scopes.of`` in this order:

1. a dossier links it (any live creator of ``dossiers.db`` has a link with this ref; read-only, cached for 60 seconds) -> ``ours``;
2. marked ``ours`` -> ``ours``;
3. marked ``ignore`` less than 30 days ago -> ``ignore``: its events are dropped at once (no look, no settle, nothing told);
   after 30 days the mark is void and the chat is unknown again;
4. unknown and its first look was less than 24 hours ago, with no mark made by it -> ``wait`` (the event is dropped; the next event
   after the 24 hours starts another first look);
5. else unknown -> ``first``: ONE look whose first message asks the agent to decide first whether the chat concerns us at all
   (``watch.first_message``); the agent marks it (``chat_scope``) or links it in the dossier, or leaves it and says so.

A mark is only ever QUEUED by the tool and applied by the watcher after the look (or after the operator's turn): the operator's
own chat is never marked, ``ignore`` is refused for a chat a dossier links, in a look at one chat only that chat can be marked.
The operator is told once per chat when it was marked ``ignore`` by a look, batched: at most one message per 30 minutes, the
newly ignored chats by their framed names (``words.framed``) with their reasons.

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
NUMBERS = ("last_run", "spoke_at", "scope_at", "first_at")
END_LINE = "标错了就跟我说「把 … 重新看起来」"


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

    @property
    def marks(self) -> Dict[str, dict]:
        return self.state["marks"]

    # ── the dossiers' links ──
    def linked(self, ref: str, now: float) -> bool:
        if self._links_at is None or now < self._links_at or now - self._links_at >= LINKS_CACHE_SEC:
            self._links_at = now
            try:
                self._links = set(self._read(self.path))
            except Exception as e:                      # (cannot be read: the last answer stays; a chat is then only as "ours" as it was)
                self.log(f"读不了档案里连着的聊天（{type(e).__name__}）：先沿用上一次的")
        return ref in self._links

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
        mark.pop("first_at", None)
        return scope == IGNORE and not was

    def first_looked(self, ref: str, now: float) -> None:
        """A first look is over: a chat that is still unknown is not looked at again for 24 hours."""
        if self.of(ref, now) == FIRST:
            self.marks.setdefault(ref, {})["first_at"] = float(now)

    # ── what the operator is told ──
    def queue_notice(self, label: str, why: str) -> None:
        queue = self.state["ignored"]
        queue.append({"label": label, "why": " ".join(str(why).split())[:WHY_MAX]})
        del queue[:-200]

    def notice(self, now: float) -> str:
        """The batched message about chats newly marked ``ignore`` ("" when there is none, or the last one was less than 30 minutes
        ago); asking for it takes the chats out of the queue."""
        queue = self.state["ignored"]
        told = float(self.state.get("ignored_at") or 0)
        if not queue or (told and now - min(told, now) < NOTICE_EVERY_SEC):
            return ""
        rows = [f"· {x['label']}：{x['why']}" for x in queue[:NOTICE_ROWS]]
        rows += [f"（还有 {len(queue) - NOTICE_ROWS} 个没列出来）"] if len(queue) > NOTICE_ROWS else []
        self.state["ignored"], self.state["ignored_at"] = [], float(now)
        return "\n".join(["下面这些聊天我看了以后觉得跟我们的达人和合作没有关系，以后它们有新消息我就不看了：", *rows, END_LINE])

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
