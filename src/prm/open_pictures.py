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

Never while this thread holds BossGroups' lock or the premise lock, nor on the WCDB poll thread (``blocked``:
PrmService ``_window_blocked``; reviews 2026-12-03): a send holds the window lock, and the window chore must never wait
for it under another lock, nor stop the polling for its seconds.  A record's opening asked so is put off and made by
PRM's sender thread outside every lock (``run_deferred``, PrmService.tick); the record is read again by the next look
at it (``_premise_lazy``: a record with a picture missing is not marked read; 「任务 T 好了」).  A picture's is dropped
(nobody would collect it).  The tries are kept in prm_meta (a restart does not give them back); an answer of the
backend before the window was touched (NOT_TOUCHED: no chores, no name, not found) counts no try.

Only for the chats the bot drafts for (``may``: PrmService ``_may_open``: a registered creator's private chat, a group
it drafts in, the boss's private chat while PRM_BOSS_PREMISE is on), at most TRIES window openings a picture (a record:
one opening serves all its pictures), at most one every GAP_SEC and PER_HOUR an hour, never on the Mac's edge side, the
window chore itself under the window lock (never while a reply is typed).  Off (the default): ``wrap_record`` gives the
look back as it is, ``picture`` is never asked: every byte as before.  The log: a chat's first 8 characters, a reason, a
count; never a name or a word.

图片台账 (2026-12-08, src/prm/picture_ledger.py): every opening, and every one not made with its reason, is written to the
ledger (``ledger``; ``_note``), and ``wrap_record`` writes a record's looks too (with the ledger on it never gives the bare
look back, though it returns what the look returns).  取图排队 (PRM_PICTURE_FETCH, src/prm/picture_fetch.py): a picture
(or record) the queue has is its own: TRIES is not counted here, the queue's turn is asked instead (``_owner``:
``refusal`` / ``claim`` / ``release``; QUEUED_WHY when it is not its turn), so an opening asked here is the queue's
attempt and never a second one; its rungs b (``chat_rung``: the chat alone, caps of its own) and c / d (``click_rung``)
go through the same gate, thread check and caps.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections import deque
from typing import Callable, Optional

from . import picture_ledger as pl
from . import picture_text

logger = logging.getLogger(__name__)

TRIES = 2                       # window openings a picture (a record: the record) at most
GAP_SEC = 20                    # between two openings at least
PER_HOUR = 12                   # openings an hour at most
FIRST_WAIT_SEC = 3.0            # the usual wait: a picture just written may still be coming down (nothing touched)
FIRST_WAIT_EVERY = 0.5
KEYS_KEPT = 500                 # pictures remembered (their tries)
DEFERRED_MAX = 8                # openings put off (blocked) kept for the sender thread
TRIES_STATE = "open_pictures_tries"   # prm_meta: {"<kind> <chat> <message id>": [tries, when]} (a restart keeps them)
# Why an opening is not made now (``_why_not``; the words of the log lines)
TRIED_ENOUGH = "tried enough"
GAP_WHY = "another opening a moment ago"
HOUR_WHY = "enough openings this hour"
TRIES_KEPT_SEC = 7 * 86400
# What the backend answers before the window is touched (its cheap preconditions): such an answer is no try and no
# opening (review 2026-12-03 #8: they are given back)
NOT_TOUCHED = ("no_chores", "no_name", "not_found", "invalid", "stopped", "no_window", "unsupported", "no_ocr",
               "no_windows")
# 取图排队 (PRM_PICTURE_FETCH, src/prm/picture_fetch.py, 2026-12-08): a queued picture's window tries are the queue's
# (its schedule, ``PictureFetch.refusal`` / ``claim`` / ``release``); an opening asked for it when it is not its turn
QUEUED_WHY = "the fetch queue has it, not its turn now"
# ... and its rung b, the chat opened alone (cheaper than a click: caps of its own)
CHAT_GAP_SEC = 10
CHAT_PER_HOUR = 30
CHAT_GAP_WHY = "another chat opening a moment ago"
CHAT_HOUR_WHY = "enough chat openings this hour"
# The ledger's reason codes of the refusals above (src/prm/picture_ledger.py, 2026-12-08)
REFUSALS = {TRIED_ENOUGH: "tried_enough", GAP_WHY: "gap", HOUR_WHY: "hour", QUEUED_WHY: "queued",
            CHAT_GAP_WHY: "chat_gap", CHAT_HOUR_WHY: "chat_hour"}
RECORD_CAME_SEC = 300           # a record's picture found this soon after an opening brought one of it: by that opening


def switch_on(config) -> bool:
    """PRM_OPEN_PICTURES on, and this is the Windows copilot (never the Mac's edge side)."""
    return (str(getattr(config, "prm_open_pictures", "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


class PictureOpening:
    """When and how often the window may be opened for a picture (the module's docstring).  ``backend()``: the WeChat
    backend now (BossGroups ``backend``); ``may(chat)``: is it a chat the bot drafts for; ``blocked()``: may this thread
    not drive the window now (BossGroups' lock or the premise lock held, the WCDB poll thread: PrmService
    ``_window_blocked``); ``store``: PRM's (its prm_meta keeps the tries across a restart).  ``clock`` (this PC's,
    for the kept tries), ``monotonic`` (the rate limit's) and ``sleep`` are seams for tests."""

    def __init__(self, config, backend: Callable[[], object], may: Callable[[str], bool], *,
                 monotonic: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep,
                 blocked: Callable[[], bool] = lambda: False, store=None, clock: Callable[[], float] = time.time,
                 blocked_why: Optional[Callable[[], str]] = None, ledger=None):
        self.on = switch_on(config)
        self._backend = backend
        self._may = may
        self._blocked = blocked
        self._blocked_why = blocked_why              # (what ``blocked`` saw, for the log line only: 2026-12-04)
        self._deferred: dict = {}
        self._monotonic = monotonic
        self._sleep = sleep
        self._store = store
        self._clock = clock
        self._lock = threading.Lock()
        self._tries: dict = self._load_tries() if self.on else {}
        self._opened: deque = deque()
        self._outcomes: dict = {}                    # (key -> "opened" once the window was opened for it: 2026-12-04)
        # 图片台账 (src/prm/picture_ledger.py, 2026-12-08): told of every opening and of every one not made (``_note``),
        # and of a record's looks through ``wrap_record``; None (a PictureOpening of its own, a test's): nothing told
        self.ledger = ledger
        self._record_came: dict = {}                 # ((chat, record) -> when an opening brought a picture of it)
        # 取图排队 (PRM_PICTURE_FETCH on, src/prm/picture_fetch.py): the queue, the one owner of a queued picture's
        # window tries (``_owner``); None (off): every try as before.  Its chat openings (rung b) apart (``chat_rung``)
        self.fetch = None
        self._chats: deque = deque()

    # ── the tries, kept in prm_meta ───────────────────────────────────────────────────────────────────────────

    @staticmethod
    def _key_text(key: tuple) -> str:
        return " ".join(str(k) for k in key)

    def _load_tries(self) -> dict:
        if self._store is None:
            return {}
        try:
            raw = json.loads(self._store.meta_value(TRIES_STATE) or "{}")
        except Exception:
            return {}
        now = self._clock()
        return {str(k): [int(v[0]), float(v[1])] for k, v in (raw.items() if isinstance(raw, dict) else ())
                if isinstance(v, list) and len(v) == 2 and now - float(v[1] or 0) < TRIES_KEPT_SEC}

    def _save_tries(self) -> None:
        if self._store is None:
            return
        try:
            self._store.set_meta_value(TRIES_STATE, json.dumps(self._tries, ensure_ascii=False, sort_keys=True))
        except Exception:
            logger.warning("PRM: 窗口里点开图: the tries could not be kept", exc_info=True)

    def _owner(self, key: tuple):
        """取图排队: the queue when it has this picture (or record) queued: its window tries are the queue's; else None
        (PRM_PICTURE_FETCH off: always None, every try as before).  Never raises."""
        fetch = self.fetch
        if fetch is None:
            return None
        try:
            return fetch if fetch.owns(key) else None
        except Exception:
            return None

    def _why_not(self, key: tuple, owner=None) -> str:
        """"" when the window may be opened for ``key`` now, else why not (nothing counted).  ``owner`` (取图排队): no
        TRIES of its own, the queue's turn instead (QUEUED_WHY, or TRIED_ENOUGH once its window attempts are done)."""
        with self._lock:
            now = self._monotonic()
            while self._opened and now - self._opened[0] >= 3600:
                self._opened.popleft()
            if owner is None and (self._tries.get(self._key_text(key)) or [0])[0] >= TRIES:
                return TRIED_ENOUGH
            if self._opened and now - self._opened[-1] < GAP_SEC:
                return GAP_WHY
            if len(self._opened) >= PER_HOUR:
                return HOUR_WHY
        if owner is not None:
            return owner.refusal(key)
        return ""

    def _allowed(self, key: tuple, owner=None) -> str:
        """"" when the window may be opened for ``key`` now (and it is counted, and kept), else why not.  ``owner``: the
        queue's turn claimed (``PictureFetch.claim``: one owner of the tries), the hour's opening counted here."""
        why = self._why_not(key, owner)
        if why:
            return why
        if owner is not None:
            why = owner.claim(key)
            if why:
                return why
            with self._lock:
                self._opened.append(self._monotonic())
            return ""
        with self._lock:
            text = self._key_text(key)
            self._tries[text] = [(self._tries.get(text) or [0])[0] + 1, self._clock()]
            while len(self._tries) > KEYS_KEPT:
                self._tries.pop(next(iter(self._tries)))
            self._opened.append(self._monotonic())
            self._save_tries()
        return ""

    def _give_back(self, key: tuple, owner=None) -> None:
        """The backend answered before touching the window (NOT_TOUCHED): no try, no opening."""
        if owner is not None:
            owner.release(key, touched=False)
            with self._lock:
                if self._opened:
                    self._opened.pop()
            return
        with self._lock:
            text = self._key_text(key)
            tries = (self._tries.get(text) or [0])[0]
            if tries <= 1:
                self._tries.pop(text, None)
            else:
                self._tries[text][0] = tries - 1
            if self._opened:
                self._opened.pop()
            self._save_tries()

    # ── 图片台账 (src/prm/picture_ledger.py) ─────────────────────────────────────────────────────────────────────

    def _note(self, key: tuple, step: str, out: str, why: str = "") -> None:
        """The ledger told of an opening of ``key`` (or of one not made): a picture's on its row, a record's on each of
        its pictures not found yet.  Nothing when there is no ledger; never raises."""
        ledger = self.ledger
        if ledger is None or not getattr(ledger, "on", False):
            return
        try:
            kind, chat, message_id = key
            if kind == "record":
                ledger.record_step(chat, message_id, step=step, out=out, why=why)
            else:
                ledger.note(chat, message_id, step=step, out=out, why=why)
        except Exception:
            logger.debug("PRM: 窗口里点开图: the ledger could not be told", exc_info=True)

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
        """``_blocked`` (this thread may not drive the window now): a record's opening is kept for ``run_deferred`` (the
        next look at it, the premise's or 「任务 T 好了」, finds its pictures); a picture's is dropped (review 2026-12-03
        #8: nobody would collect it: the job goes as it is).  True when put off."""
        try:
            blocked = bool(self._blocked())
        except Exception:
            blocked = True
        if not blocked:
            return False
        # (2026-12-04, the diagnosis on the PC: which of the reasons, ``blocked_why``; a picture of a watched group's
        # line comes in on the WCDB poll thread: a 「做事」 task opens it before its preparation, src/prm/tasks.py)
        try:
            where = str(self._blocked_why() or "") if self._blocked_why is not None else ""
        except Exception:
            where = ""
        where = f"the window may not be driven here{': ' + where if where else ''}"
        if key[0] == "record":
            with self._lock:
                if key not in self._deferred and len(self._deferred) < DEFERRED_MAX:
                    self._deferred[key] = present
            logger.info("PRM: 窗口里点开图: a 聊天记录 of %s… is opened later (%s)", key[1][:8], where)
            self._note(key, pl.NOT_OPENED, pl.SKIPPED, pl.DEFERRED)
        else:
            logger.info("PRM: 窗口里点开图: a picture of %s… is not opened (%s)", key[1][:8], where)
            self._note(key, pl.NOT_OPENED, pl.SKIPPED, pl.BLOCKED)
        return True

    def run_deferred(self) -> int:
        """The records' openings put off (``_put_off``), made now (PrmService.tick: PRM's sender thread, outside every
        lock), each as ``record`` would (the limits count; one not allowed now is kept for a later round); how many
        were made.  Never raises."""
        with self._lock:
            owed, self._deferred = self._deferred, {}
        done = 0
        for key, present in owed.items():
            _, chat, message_id = key
            why = self._why_not(key, self._owner(key))
            if why in (GAP_WHY, HOUR_WHY):
                with self._lock:
                    self._deferred.setdefault(key, present)
                continue
            done += int(self.record(chat, message_id, present))
        return done

    def record(self, chat: str, message_id: str, present: Callable[[], bool]) -> bool:
        """The forwarded 聊天记录 ``message_id`` of ``chat`` opened in the window (once for all its pictures, TRIES at
        most) until ``present()``: True when it says so afterwards.  Blocked here: put off (``run_deferred``), False.
        Never raises."""
        key = ("record", chat, message_id)
        method = self._gate(chat, "open_record_pictures")
        if method is None or self._put_off(key, present):
            return False
        owner = self._owner(key)
        why = self._allowed(key, owner)
        if why:
            logger.info("PRM: 窗口里点开图: a 聊天记录 of %s… is not opened (%s)", chat[:8], why)
            self._note(key, pl.NOT_OPENED, pl.SKIPPED, REFUSALS.get(why, why))
            return False
        return self._run(method, key, present, "a 聊天记录", owner=owner)

    def window_opened(self, chat: str, message_id: str) -> bool:
        """Was the window opened for the picture message ``message_id`` of ``chat`` (the backend touched it: no
        NOT_TOUCHED answer), whatever came of it?  (2026-12-04: a task's notice then says the bot opened it.)"""
        with self._lock:
            return self._outcomes.get(self._key_text(("picture", chat, message_id))) == "opened"

    def _outcome(self, key: tuple, what: str) -> None:
        with self._lock:
            self._outcomes[self._key_text(key)] = what
            while len(self._outcomes) > KEYS_KEPT:
                self._outcomes.pop(next(iter(self._outcomes)))

    def picture_waits(self, chat: str, message_id: str) -> bool:
        """Would the picture message ``message_id`` of ``chat`` be opened a little later but not now: another opening
        a moment ago (GAP_SEC) is the only reason (2026-12-04: a task's preparation waits for its turn, src/prm/tasks.py
        ``_open_lost``)?  Nothing counted."""
        return self.picture_refusal(chat, message_id) == GAP_WHY

    def picture_refusal(self, chat: str, message_id: str) -> str:
        """Why the picture message ``message_id`` of ``chat`` would not be opened now: GAP_WHY, HOUR_WHY, TRIED_ENOUGH;
        "" when it would be, "off" when nothing is opened at all (review 2026-12-04 L1: a task's round counts a try only
        when the window may be opened).  Nothing counted."""
        if not self.on or not chat:
            return "off"
        key = ("picture", chat, message_id)
        return self._why_not(key, self._owner(key))

    def picture(self, chat: str, message_id: str, present: Callable[[], bool]) -> bool:
        """The picture message ``message_id`` of ``chat``: may it be opened at all (the limits asked first, review
        2026-12-03 #8), the usual wait (FIRST_WAIT_SEC, ``present()`` asked, nothing touched), then opened in the window
        (TRIES at most) until ``present()``: True when it says so.  A ``present`` marked ``waited`` (src/relay/
        attachments.py: a named picture was looked for again by its name for a while already, 2026-12-05) is asked
        once instead of the usual wait.  Never raises."""
        key = ("picture", chat, message_id)
        method = self._gate(chat, "open_chat_picture")
        if method is None or self._put_off(key, present):
            return False
        owner = self._owner(key)
        why = self._why_not(key, owner)
        if why:
            logger.info("PRM: 窗口里点开图: a picture of %s… is not opened (%s)", chat[:8], why)
            self._note(key, pl.NOT_OPENED, pl.SKIPPED, REFUSALS.get(why, why))
            return False
        looks = 1 if getattr(present, "waited", False) is True else int(FIRST_WAIT_SEC / FIRST_WAIT_EVERY) + 1
        for look in range(looks):
            try:
                if present():
                    self._note(key, pl.WAIT, pl.FOUND)                         # (it came meanwhile: nothing touched)
                    return True
            except Exception:
                return False
            if look + 1 < looks:
                self._sleep(FIRST_WAIT_EVERY)
        why = self._allowed(key, owner)
        if why:
            logger.info("PRM: 窗口里点开图: a picture of %s… is not opened (%s)", chat[:8], why)
            self._note(key, pl.NOT_OPENED, pl.SKIPPED, REFUSALS.get(why, why))
            return False
        return self._run(method, key, present, "a picture", owner=owner)

    def _run(self, method: Callable, key: tuple, present: Callable[[], bool], what: str, owner=None,
             step: Optional[str] = None) -> bool:
        """The backend's opening made.  ``owner`` (取图排队): its claim released whatever happens (fix round 2026-12-08: a
        ``finally``; an answer that is no dict read as none instead of raising between the claim and its release)."""
        kind, chat, message_id = key
        step = step or (pl.OPEN_RECORD if kind == "record" else pl.OPEN_PICTURE)
        released = owner is None
        try:
            try:
                out = method(chat, message_id, present) or {}
            except Exception:
                logger.exception("PRM: 窗口里点开图: %s of %s… could not be opened", what, chat[:8])
                self._note(key, step, pl.MISSING, pl.ERROR)
                return False
            out = out if isinstance(out, dict) else {}
            if out.get("reason") in NOT_TOUCHED:
                released = True
                self._give_back(key, owner)
                logger.info("PRM: 窗口里点开图: %s of %s… not opened (%s): no try counted", what, chat[:8],
                            out.get("reason"))
                self._note(key, pl.NOT_OPENED, pl.SKIPPED, str(out.get("reason")))
                return False
        finally:
            if not released:
                owner.release(key, touched=True)
        self._outcome(key, "opened")
        ok = bool(out.get("ok"))
        logger.info("PRM: 窗口里点开图: %s of %s… opened in the window: %s (%s)", what, chat[:8],     # (one line a
                    "its file came" if ok else "no file", out.get("reason") or "?")                      # wait)
        if ok and kind == "record":
            with self._lock:
                self._record_came[(chat, message_id)] = self._monotonic()
                while len(self._record_came) > KEYS_KEPT:
                    self._record_came.pop(next(iter(self._record_came)))
        # (a record's opening is written on each of its pictures still missing as made: whether each came is the look's
        # after it; a picture's says whether its file came)
        self._note(key, step, pl.OPENED if kind == "record" else pl.FOUND if ok else pl.MISSING,
                   str(out.get("reason") or ""))
        return ok

    # ── 取图排队's window rungs (PRM_PICTURE_FETCH, src/prm/picture_fetch.py, 2026-12-08) ─────────────────────────

    def _is_blocked(self) -> bool:
        try:
            return bool(self._blocked())
        except Exception:
            return True

    def chat_rung(self, chat: str, present: Callable[[], bool], wait: Optional[float] = None) -> tuple:
        """Rung b: the chat opened alone so WeChat downloads what its pane shows (the backend's ``open_chat_pictures``:
        src/wechat/chat_chores.py ``show_chat``), under this opening's rules (this switch, the chats it drafts for, never
        on a blocked thread) and caps of its own (CHAT_GAP_SEC, CHAT_PER_HOUR: an opening of a chat is cheaper than a
        click).  ``(touched, reason)``: whether the window was touched, the chores' reason or why not (REFUSALS' codes,
        BLOCKED, ``unsupported``, a NOT_TOUCHED answer: no opening counted).  Never raises."""
        method = self._gate(chat, "open_chat_pictures")
        if method is None:
            return False, "unsupported"
        if self._is_blocked():
            return False, pl.BLOCKED
        with self._lock:
            now = self._monotonic()
            while self._chats and now - self._chats[0] >= 3600:
                self._chats.popleft()
            if self._chats and now - self._chats[-1] < CHAT_GAP_SEC:
                return False, REFUSALS[CHAT_GAP_WHY]
            if len(self._chats) >= CHAT_PER_HOUR:
                return False, REFUSALS[CHAT_HOUR_WHY]
            self._chats.append(now)
        try:
            out = method(chat, present, **({"wait": wait} if wait is not None else {})) or {}
        except Exception:
            logger.exception("PRM: 取图排队: the chat %s… could not be opened", chat[:8])
            return True, pl.ERROR
        reason = str(out.get("reason") or "") if isinstance(out, dict) else ""
        if reason in NOT_TOUCHED:
            with self._lock:
                if self._chats:
                    self._chats.pop()
            return False, reason
        return True, reason

    def click_rung(self, kind: str, chat: str, message_id: str, present: Callable[[], bool], step: str) -> tuple:
        """Rungs c / d: the picture message clicked (``open_chat_picture``) or the record opened
        (``open_record_pictures``) as ``picture`` / ``record`` open them, its turn the queue's (``_allowed``: this
        opening's GAP_SEC and PER_HOUR, then the queue's claim), the ledger told as ``step``.  ``(tried, ok, why)``:
        whether an opening was asked of the backend, whether its file came, why none was (GAP_WHY / HOUR_WHY: the caps,
        global; ``gone``: not the queue's any more, its file found meanwhile: never opened by this one's own tries).
        Never raises."""
        key = ("record" if kind == "record" else "picture", chat, message_id)
        method = self._gate(chat, "open_record_pictures" if key[0] == "record" else "open_chat_picture")
        if method is None:
            return False, False, "unsupported"
        if self._is_blocked():
            return False, False, pl.BLOCKED
        owner = self._owner(key)
        if owner is None:
            return False, False, "gone"
        why = self._allowed(key, owner)
        if why:
            logger.debug("PRM: 取图排队: %s of %s… is not opened (%s)", "a 聊天记录" if key[0] == "record" else "a picture",
                         chat[:8], why)
            return False, False, why
        return True, self._run(method, key, present, "a 聊天记录" if key[0] == "record" else "a picture", owner=owner,
                               step=step), ""

    def _came(self, chat: str, message_id: str) -> bool:
        """Did an opening of this record bring a picture of it within RECORD_CAME_SEC (the ledger's step of a picture of
        it found by a look right after: the opening's)?"""
        with self._lock:
            at = self._record_came.get((str(chat), str(message_id)))
        return at is not None and self._monotonic() - at < RECORD_CAME_SEC

    def wrap_record(self, look: Callable, need: str = "", written=None) -> Callable:
        """The backend's ``record_picture`` as PRM calls it, ``(path, diag) = look(chat, message_id, place)``: off (or a
        chat it may not open: ``may``), ``look`` itself; on, a look that finds the picture absent (``absence`` True)
        opens the record (``record``) and looks once more.  图片台账 (``ledger`` on, 2026-12-08): every look's answer is
        written too (``need``: what needed it; ``written``: the record message's time), the look after an opening (and a
        first look right after one brought a picture of the record) as OPEN_RECORD: what the look returns never
        changes; off and no ledger, ``look`` itself as before."""
        ledger = self.ledger if self.ledger is not None and getattr(self.ledger, "on", False) else None
        if not callable(look) or (not self.on and ledger is None):
            return look

        def told(chat_id, message_id, place, path, diag, step=None) -> None:
            if ledger is not None:
                ledger.looked(str(chat_id), str(message_id), str(place), path, diag, step=step, need=need,
                              written=written)

        def opened(chat_id: str, message_id: str, place: str):
            path, diag = look(chat_id, message_id, place)
            told(chat_id, message_id, place, path, diag,
                 step=pl.OPEN_RECORD if path and self.on and self._came(chat_id, message_id) else None)
            if not self.on or path or picture_text.absence(path, diag) is not True:
                return path, diag

            def present() -> bool:
                try:
                    return bool(look(chat_id, message_id, place)[0])
                except Exception:
                    return False

            if self.record(str(chat_id), str(message_id), present):
                again, more = look(chat_id, message_id, place)
                told(chat_id, message_id, place, again, more, step=pl.OPEN_RECORD)
                return again, more
            return path, diag

        return opened
