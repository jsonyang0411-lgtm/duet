"""窗口里点开没下载的图 (PRM_OPEN_PICTURES, 2026-12-03).

The shop owner, 2026-12-03: 「有时候我发现它能读取到图片，有时候又读取不到，必须要我点开」.  WeChat downloads the pictures of a
forwarded 聊天记录 only when someone opens the record in the window (src/wechat/record_pictures.py; the worker's
RECORD_ABSENT_LINE has the draft ask the operator to open it), and a picture message's full picture often only once it
is opened (src/relay/attachments.py then hands the job a screenshot of the chat, the task stage 「（图片没取到）」).  With
this on, the bot opens them itself when it needs one and its file is not on disk:

- a picture inside a forwarded 聊天记录 the backend's ``record_picture`` finds absent (``picture_text.absence`` True:
  not files that may be it, UNPROVEN, where opening changes nothing): ``wrap_record`` makes the look open the record
  (the backend's ``open_record_pictures``: src/wechat/chat_chores.py ``open_record``) and look again;
- a picture message whose full picture is not found (attachments ``resolve``): ``picture`` waits the usual moment
  (FIRST_WAIT_SEC, nothing touched), then opens it (the backend's ``open_chat_picture``: ``open_picture``) and the
  caller looks again.

Never while this thread holds BossGroups' lock (``blocked``: BossGroups ``lock_held``; the premise hook,
PrmService._premise_at_link, reads a boss's private chat under it): a send holds the window lock, and the window chore
must never wait for it under another lock.  Such an opening is put off (``deferred``) and made by PRM's sender thread
outside every lock (``run_deferred``, PrmService.tick); the record is read again by the next draft job of hers
(``_premise_lazy``: a record with a picture missing is not marked read).

Only for the chats the bot drafts for (``may``: PrmService ``_may_open``: a registered creator's private chat, a group
it drafts in, the boss's private chat while PRM_BOSS_PREMISE is on), at most TRIES window openings a picture (a record:
one opening serves all its pictures), at most one every GAP_SEC and PER_HOUR an hour, never on the Mac's edge side, the
window chore itself under the window lock (never while a reply is typed).  Off (the default): ``wrap_record`` gives the
look back as it is, ``picture`` is never asked: every byte as before.  The log: a chat's first 8 characters, a reason, a
count; never a name or a word.
"""

from __future__ import annotations

import logging
import threading
import time
from collections import deque
from typing import Callable, Optional

from . import picture_text

logger = logging.getLogger(__name__)

TRIES = 2                       # window openings a picture (a record: the record) at most
GAP_SEC = 20                    # between two openings at least
PER_HOUR = 12                   # openings an hour at most
FIRST_WAIT_SEC = 3.0            # the usual wait: a picture just written may still be coming down (nothing touched)
FIRST_WAIT_EVERY = 0.5
KEYS_KEPT = 500                 # pictures remembered (their tries)
DEFERRED_MAX = 8                # openings put off (BossGroups' lock held) kept for the sender thread


def switch_on(config) -> bool:
    """PRM_OPEN_PICTURES on, and this is the Windows copilot (never the Mac's edge side)."""
    return (str(getattr(config, "prm_open_pictures", "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


class PictureOpening:
    """When and how often the window may be opened for a picture (the module's docstring).  ``backend()``: the WeChat
    backend now (BossGroups ``backend``); ``may(chat)``: is it a chat the bot drafts for.  ``clock`` / ``sleep`` are
    seams for tests (``monotonic`` the rate limit's clock)."""

    def __init__(self, config, backend: Callable[[], object], may: Callable[[str], bool], *,
                 monotonic: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep,
                 blocked: Callable[[], bool] = lambda: False):
        self.on = switch_on(config)
        self._backend = backend
        self._may = may
        self._blocked = blocked
        self._deferred: dict = {}
        self._monotonic = monotonic
        self._sleep = sleep
        self._lock = threading.Lock()
        self._tries: dict = {}
        self._opened: deque = deque()

    def _allowed(self, key: tuple) -> str:
        """"" when the window may be opened for ``key`` now (and it is counted), else why not."""
        with self._lock:
            now = self._monotonic()
            while self._opened and now - self._opened[0] >= 3600:
                self._opened.popleft()
            if self._tries.get(key, 0) >= TRIES:
                return "tried enough"
            if self._opened and now - self._opened[-1] < GAP_SEC:
                return "another opening a moment ago"
            if len(self._opened) >= PER_HOUR:
                return "enough openings this hour"
            self._tries[key] = self._tries.get(key, 0) + 1
            while len(self._tries) > KEYS_KEPT:
                self._tries.pop(next(iter(self._tries)))
            self._opened.append(now)
            return ""

    def _gate(self, chat: str, what: str) -> Optional[Callable]:
        """The backend's method ``what`` when the window may be opened for this chat at all, else None."""
        if not self.on or not chat:
            return None
        method = getattr(self._backend(), what, None)
        if not callable(method):
            return None
        try:
            if not self._may(chat):
                return None
        except Exception:
            logger.warning("PRM: 窗口里点开图: whether %s… is drafted for could not be said", chat[:8], exc_info=True)
            return None
        return method

    def _put_off(self, key: tuple, present: Callable[[], bool]) -> bool:
        """``_blocked`` (this thread holds BossGroups' lock): the opening ``key`` is kept for ``run_deferred``; False."""
        if not self._blocked():
            return False
        with self._lock:
            if key not in self._deferred and len(self._deferred) < DEFERRED_MAX:
                self._deferred[key] = present
        logger.info("PRM: 窗口里点开图: %s of %s… is opened later (BossGroups' lock is held here)",
                    "a 聊天记录" if key[0] == "record" else "a picture", key[1][:8])
        return True

    def run_deferred(self) -> int:
        """The openings put off under BossGroups' lock, made now (PrmService.tick: PRM's sender thread, outside every
        lock), each as ``record`` / ``picture`` would (the limits count); how many were made.  Never raises."""
        with self._lock:
            owed, self._deferred = self._deferred, {}
        done = 0
        for (kind, chat, message_id), present in owed.items():
            if kind == "record":
                done += int(self.record(chat, message_id, present))
            else:
                done += int(self.picture(chat, message_id, present))
        return done

    def record(self, chat: str, message_id: str, present: Callable[[], bool]) -> bool:
        """The forwarded 聊天记录 ``message_id`` of ``chat`` opened in the window (once for all its pictures, TRIES at
        most) until ``present()``: True when it says so afterwards.  Under BossGroups' lock: put off
        (``run_deferred``), False.  Never raises."""
        method = self._gate(chat, "open_record_pictures")
        if method is None or self._put_off(("record", chat, message_id), present):
            return False
        why = self._allowed(("record", chat, message_id))
        if why:
            logger.info("PRM: 窗口里点开图: a 聊天记录 of %s… is not opened (%s)", chat[:8], why)
            return False
        return self._run(method, chat, message_id, present, "a 聊天记录")

    def picture(self, chat: str, message_id: str, present: Callable[[], bool]) -> bool:
        """The picture message ``message_id`` of ``chat``: the usual wait first (FIRST_WAIT_SEC, ``present()`` asked,
        nothing touched), then opened in the window (TRIES at most) until ``present()``: True when it says so.
        Never raises."""
        method = self._gate(chat, "open_chat_picture")
        if method is None or self._put_off(("picture", chat, message_id), present):
            return False
        looks = int(FIRST_WAIT_SEC / FIRST_WAIT_EVERY) + 1
        for look in range(looks):
            try:
                if present():
                    return True
            except Exception:
                return False
            if look + 1 < looks:
                self._sleep(FIRST_WAIT_EVERY)
        why = self._allowed(("picture", chat, message_id))
        if why:
            logger.info("PRM: 窗口里点开图: a picture of %s… is not opened (%s)", chat[:8], why)
            return False
        return self._run(method, chat, message_id, present, "a picture")

    @staticmethod
    def _run(method: Callable, chat: str, message_id: str, present: Callable[[], bool], what: str) -> bool:
        try:
            out = method(chat, message_id, present) or {}
        except Exception:
            logger.exception("PRM: 窗口里点开图: %s of %s… could not be opened", what, chat[:8])
            return False
        ok = bool(out.get("ok"))
        logger.info("PRM: 窗口里点开图: %s of %s… opened in the window: %s (%s)", what, chat[:8],     # (one line a
                    "its file came" if ok else "no file", out.get("reason") or "?")                      # wait)
        return ok

    def wrap_record(self, look: Callable) -> Callable:
        """The backend's ``record_picture`` as PRM calls it, ``(path, diag) = look(chat, message_id, place)``: off (or a
        chat it may not open: ``may``), ``look`` itself; on, a look that finds the picture absent (``absence`` True)
        opens the record (``record``) and looks once more."""
        if not self.on or not callable(look):
            return look

        def opened(chat_id: str, message_id: str, place: str):
            path, diag = look(chat_id, message_id, place)
            if path or picture_text.absence(path, diag) is not True:
                return path, diag

            def present() -> bool:
                try:
                    return bool(look(chat_id, message_id, place)[0])
                except Exception:
                    return False

            if self.record(str(chat_id), str(message_id), present):
                return look(chat_id, message_id, place)
            return path, diag

        return opened
