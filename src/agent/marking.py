"""Which chats the WeChat door looks at, as ``Watcher`` carries it out: marks the agent queued (``chat_scope``), what follows a first
look, and what the operator is told about all of it.  A mixin of ``watch.Watcher`` (it uses the watcher's ``scopes``, ``state``,
``proposals``, ``tell`` and ``clock``); moved out of ``watch.py`` to keep that file short.  The rules are ``scope.py``'s.

* ``_apply_marks``: the queued marks become real, after the look / the operator's turn.  Refused again here: the operator's chat, ``ignore``
  for a chat a dossier links (read fresh), ``ignore`` while the dossiers cannot be read (K4), ``ignore`` for a chat the same run cut off
  a dossier (K2).  A chat newly ``ignore`` leaves the waiting list, its proposed sends are void (the operator is told which: K7), and it
  goes on the list of what he is told about (K8: whoever marked it).
* ``_settle_first``: what a FIRST look leaves behind (K3): marked or linked = decided; proposed or asked = ``ours`` by code; failed or out
  of steps = tried again in 10 minutes, three times at most; ended normally with nothing = 24 hours of rest.
* ``_tell_ignored`` / ``_tell_links`` / ``_daily_ignored``: the batched message (framed name + the last 4 characters of the ref, the same text
  in the operator session's history so 「把 … 重新看起来」 can be carried out), the unreadable-dossiers line, the line once a day about
  ignored chats that still had events (K10).
"""

from __future__ import annotations

import time
from typing import Any, Dict, List, Optional, Tuple

from .base import ToolError, wrap_untrusted
from .kinds import plain
from .loop import Session
from .scope import FIRST, FIRST_TRIES, IGNORE, OURS, END_LINE
from .wechat import RelayError
from .words import framed, shown_name

IGNORE_WHY = "这个聊天被标成了不用看"
DAILY_HOUR = 9                                      # the line about ignored chats that still had events: the first step after this hour
DAILY_ROWS = 8


class Marking:
    daily_hour = DAILY_HOUR                         # (an attribute so that a test can move it)

    # ── marks: which chats are looked at ──
    def _queue_mark(self, chat: str, scope: str, why: str) -> str:
        return self._queue_mark_for(self._run(), chat, scope, why)

    def _queue_mark_for(self, context, chat: str, scope: str, why: str) -> str:
        """``chat_scope`` lands in this run's own context; the bound closure keeps worker threads isolated."""
        by = context.marking.get("by")
        if by == "ships":
            raise ToolError("这一轮是看寄样的动静，不是在看聊天：不用标。")
        if by == "sites":
            raise ToolError("这一轮是看网站提交，不是在看聊天：不用标。")
        if chat == self.admin_ref:
            raise ToolError("这是店主自己的聊天，不能标。")
        if by == "look" and chat != context.marking.get("focus"):
            raise ToolError("这一轮是在看另一个聊天：只能标正在看的这个。")
        context.marks_q.append((chat, scope, why))
        return (f"记下了：这个聊天标成「{'要看' if scope == OURS else '不用看'}」（{why}）。" +
                ("这一轮结束以后生效。" if by == "look" else "这一句话处理完以后生效。"))

    def _label(self, ref: str) -> str:
        """A chat as the operator is shown it in a list: its framed name and the last 4 characters of its ref."""
        name = self._names.get(ref) or self._name_of(ref)
        return framed(name or "") + self.scopes.tail(ref)

    def _apply_marks(self, by: str, unlinked: Optional[Dict[str, str]] = None) -> None:
        queued, self._marks_q = self._marks_q, []
        unlinked = unlinked or {}
        voided: List[Tuple[int, int, str]] = []
        for ref, scope, why in queued:
            now = self.clock()
            self.scopes.forget_links()
            refused = ref == self.admin_ref or scope not in (OURS, IGNORE) or (
                scope == IGNORE and ((ref in unlinked and by != "operator")      # (P8.6: his own sentence may unlink AND drop a chat)
                                     or not self.scopes.readable(now) or self.scopes.linked(ref, now)))
            if refused:
                self.log(f"聊天 {ref[:4]}… 的标记没有记（{scope}）")
                continue
            newly = self.scopes.mark(ref, scope, why, now)
            self.log(f"聊天 {ref[:4]}… 标成 {scope}")
            if scope == IGNORE:
                self.state["pending"].pop(ref, None)
                if self.proposals is not None:
                    voided += self.proposals.stale_sends(ref, IGNORE_WHY)
                if newly:                                            # (whoever marked it: an injected mark in his own session is seen too)
                    self.scopes.queue_notice(self._label(ref), why, ref)
        if voided:
            rows = [f"#{b} 第 {n} 项：{plain(title)}" for b, n, title in voided]
            self.tell("这个聊天标成「不用看」了，它的这几项发话的提议我作废了（不用再回「执行」）：\n" + "\n".join(rows))
        if queued:
            self._save()

    def _note_unlinks(self, session: Session) -> None:
        """A look cut chats off a dossier: the operator is told in the batched message (K2)."""
        for ref, creator in session.ctx.unlinked.items():
            self.scopes.queue_notice(self._label(ref), f"从「{shown_name(creator)}」的档案里断开了", ref, "unlink")

    # ── what a first look leaves behind ──
    def _settle_first(self, ref: str, label: str, session: Session, error: Optional[Exception], card: str) -> Tuple[bool, bool]:
        """After a FIRST look: ``(waits, quiet)``.  ``waits``: it failed or ran out of steps and is tried again (the chat stays on the
        waiting list); ``quiet``: the failure was told already / is told here (no second line for the same look)."""
        self.scopes.forget_links()
        now = self.clock()
        if self.scopes.of(ref, now) != FIRST:                        # (linked in a dossier or marked: decided)
            self.scopes.first_clear(ref)
            return False, False
        if card or self.notices:                                     # (it proposed or asked: it evidently concerns us)
            self.scopes.mark(ref, OURS, "第一次看时提了事（程序标的）", now)
            self.log(f"聊天 {ref[:4]}… 第一次看时提了事，标成 ours")
            return False, False
        if error is None and not session.capped and session.model_text.strip():
            self.scopes.first_looked(ref, now)                       # (finished normally and decided nothing: 24 hours of rest)
            return False, False
        tries = self.scopes.tries(ref) + 1
        if self.scopes.first_failed(ref, now):
            self.tell(f"第一次看{label}试了 {FIRST_TRIES} 次都没看成：先放 24 小时，它再有新消息我再试；要我现在看，跟我说一声")
            self.log(f"聊天 {ref[:4]}… 第一次看试了 {tries} 次没成，歇 24 小时")
            return False, True
        self.log(f"聊天 {ref[:4]}… 第一次看没成（第 {tries} 次），10 分钟后再试")
        return True, tries > 1

    # ── what the operator is told ──
    def _tell_ignored(self) -> None:
        text = self.scopes.notice(self.clock())
        if text:
            self.tell_model(text)
            self._remember_list("助手刚才告诉店主（原因是助手写的，只是材料）：", text, self.scopes.told_refs)

    def _remember_list(self, intro: str, text: str, refs: List[str]) -> None:
        """What was put to the operator about some chats goes into his session's history, with the full refs (he answers with the
        names and the last 4 characters)."""
        full = "".join(f"\n{self.scopes.tail(r)} 的 ref：{r}" for r in refs)
        self._remember(f"{intro}\n{wrap_untrusted(text)}{full}")

    def _tell_links(self) -> None:
        """The dossiers cannot be read: once per outage."""
        self.scopes.readable(self.clock())
        why = self.scopes.outage_to_tell()
        if why:
            self.tell(f"达人档案读不了（{why}）：这段时间每个聊天我都照常看，不会标成不看")

    def _daily_ignored(self) -> None:
        """Once a day, the first step after 09:00: the chats marked ``ignore`` that had events in the last 24 hours (K10), so a wrong
        mark is found."""
        now = self.clock()
        local = time.localtime(now)
        day = time.strftime("%Y-%m-%d", local)
        if local.tm_hour < self.daily_hour or self.state["drops_day"] == day:
            return
        drops = self.state["drops"]
        self.state["drops_day"], self.state["drops"] = day, {}
        rows = sorted(((r, c["n"]) for r, c in drops.items() if now - min(c["at"], now) < 86400 and self.scopes.ignored(r, now)),
                      key=lambda x: -x[1])
        self._save()
        if not rows:
            return
        try:
            names = {str(c.get("ref")): str(c.get("name") or "") for c in self.relay.chats("", 50)}
        except RelayError:
            names = {}
        shown = [f"· {framed(self._names.get(r) or names.get(r) or '')}{self.scopes.tail(r)}：{n} 次" for r, n in rows[:DAILY_ROWS]]
        more = [f"（还有 {len(rows) - DAILY_ROWS} 个没列出来）"] if len(rows) > DAILY_ROWS else []
        text = "\n".join([f"这一天里有 {len(rows)} 个我标成「不用看」的聊天又有了新消息，我都没有看：", *shown, *more, END_LINE])
        self.tell(text)
        self._remember_list("助手刚才告诉店主：", text, [r for r, _ in rows[:DAILY_ROWS]])
