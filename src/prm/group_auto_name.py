"""新群自动起名 (PRM_GROUP_AUTO_NAME, 2026-12-03).

The shop owner, 2026-12-03: 「这个取名能不能自动取名？不然每拉一个新群，我都要手动改一个名字」.  The bot reaches a group only by
typing its name into WeChat's search, so a group nobody named cannot be sent into (the backend refuses: GROUP_NO_NAME)
and the admin is told to name it (群还没有群名, BossGroups ``_noname_notices``).  With this on, a group the bot drafts in
(``linked_chats``: a 老板拉的群 taken over, a group linked by hand or by itself) that WeChat gives no name is named by the
bot through the WeChat window (the backend's ``name_group``: src/wechat/chat_chores.py ``name_group``), then read back
from WeChat's database (BossGroups ``group_named``): only that name there counts.  Then the admin's chat hears one line
(「已给新群起名「…」」) instead of 「…还没有群名…请起名」; the group's drafts go in by the normal send.

- The name (``title_for``): PRM_GROUP_NAME_TEMPLATE (default 「{品牌}&{称呼}」), {品牌} PRM_FRIEND_ADD_BRAND, {称呼} the
  deal's party's name cleaned (``clean_call``: no phone numbers, no masked number, no ids, no 「抖音-」 prefix), at most
  NAME_MAX characters in all (her name cut); no name left: nothing is tried.
- One try a group a day, TRIES_MAX in all (prm_meta STATE, a restart between too; this PC's day); a day its row was
  not found in the session list (NOT_A_TRY: nothing clicked) is no try of them, and such a group is tried once more
  the same day after the bot was restarted (real PC 2026-12-05: the fix came with the restart).  No brand set while the
  template has {品牌}: not named (the group would carry her private chat's name).  WeChat refusing (only the owner may
  rename: a toast, or no change in the database after READ_BACK_SEC), the window not recognised, anything else: the
  admin's line about a group with no name, as before, unchanged.
- Never a group that has a name (the backend refuses it too: ``has_name``), never on the Mac's edge side.

Off (the default): nothing of it, every byte as before.  The log: the group id's first 8 characters, a reason; never a
name.
"""

from __future__ import annotations

import json
import logging
import re
import time
import unicodedata
from typing import Callable, Optional

logger = logging.getLogger(__name__)

STATE = "groups_auto_name"         # prm_meta: {chat: {"day", "at", "state", "name"}}
DEFAULT_TEMPLATE = "{品牌}&{称呼}"
NAME_MAX = 16                      # the group's name filled in, at most
CALL_MIN = 1                       # her name keeps at least this many characters
TRIES_MAX = 2                      # tries a group at most (one a day): WeChat refusing, it is left to a person
READ_BACK_SEC = 180                # a name typed is in WeChat's database within this long, or it did not take
TYPED, NAMED, FAILED = "typed", "named", "failed"
# The window did not find the group's row (too far down the session list, not on the screens looked at: real PC
# 2026-12-04), nothing was clicked: tried again the next day, not one of the TRIES_MAX (WeChat refusing is)
NOT_A_TRY = ("too_far", "not_listed", "list_did_not_move", "click_no_effect", "not_in_front", "off_screen")
KEPT_DAYS = 30                     # a group's state is forgotten after this long

_PHONE = re.compile(r"(?:\+?86[\s-]*)?1[3-9]\d(?:[\s-]*\d){8}")
_MASKED = re.compile(r"〈[^〉]{0,12}〉")
_IDS = re.compile(r"(?i)(?<![a-z0-9_])(?:wxid_[a-z0-9_-]+|[a-z0-9_-]*\d[a-z0-9_-]{5,})(?![a-z0-9_])|\d{5,}")
_PREFIX = re.compile(r"^(?:抖音|小红书|快手|淘宝|视频号|dy|xhs)\s*[-‐‑‒–—―－_:：]\s*", re.I)
_EDGE_MARKS = " &＆-‐‑‒–—―－_·|/、，,.。:：~～"


def switch_on(config) -> bool:
    """PRM_GROUP_AUTO_NAME on, and this is the Windows copilot (never the Mac's edge side)."""
    return (str(getattr(config, "prm_group_auto_name", "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def clean_call(name: str) -> str:
    """Her name as a group's name may carry it: a phone number, a masked number (〈手机1〉), an id (wxid_…, a run of
    five digits or more, a string of letters and digits with one) and a platform prefix (「抖音-」) taken out, control
    and format characters dropped, white space one space, the marks at its ends dropped."""
    text = "".join(ch for ch in str(name or "") if unicodedata.category(ch)[0] != "C")
    text = _PREFIX.sub("", text.strip())
    text = _PHONE.sub(" ", text)
    text = _MASKED.sub(" ", text)
    text = _IDS.sub(" ", text)
    return " ".join(text.split()).strip(_EDGE_MARKS)


def title_for(template: str, brand: str, call: str) -> str:
    """The group's name: ``template`` (DEFAULT_TEMPLATE when empty) with {品牌} = ``brand`` and {称呼} = her name cleaned
    (``clean_call``), cut so the whole is NAME_MAX characters at most; the marks at its ends dropped (no brand:
    「&小美」 → 「小美」).  "" when her name has nothing left, or the rest of the template leaves no room for it."""
    template = str(template or "").strip() or DEFAULT_TEMPLATE
    call = clean_call(call)
    brand = " ".join(str(brand or "").split())
    if not call or template.count("{称呼}") != 1 or ("{品牌}" in template and not brand):
        return ""                                  # (no brand: the group would be named as her private chat is)
    filled = template.replace("{品牌}", brand)
    room = NAME_MAX - len(filled.replace("{称呼}", ""))
    if room < CALL_MIN:
        return ""
    out = filled.replace("{称呼}", call[:room].rstrip(_EDGE_MARKS) or call[:room])
    out = " ".join(out.split()).strip(_EDGE_MARKS)
    return out if any(ch.isalnum() for ch in out) and out != call else ""


class GroupAutoName:
    """One try a day at naming a group with no name, and its read-back (the module's docstring).  ``backend()``: the
    WeChat backend now; ``store``: PRM's (its prm_meta keeps STATE); ``clock``: this PC's."""

    def __init__(self, store, config, backend: Callable[[], object], *, clock: Callable[[], float] = time.time,
                 blocked: Callable[[], bool] = lambda: False):
        self.on = switch_on(config)
        self._blocked = blocked                    # (BossGroups ``lock_held``: never drive the window under its lock)
        self._store = store
        self._backend = backend
        self._clock = clock
        self._started = clock()                    # (a try that clicked nothing is made once more after a restart)
        self._template = str(getattr(config, "prm_group_name_template", "") or "").strip() or DEFAULT_TEMPLATE
        self._brand = " ".join(str(getattr(config, "prm_friend_add_brand", "") or "").split())

    @staticmethod
    def _day(at: float) -> str:
        return time.strftime("%Y-%m-%d", time.localtime(at))

    def _state(self) -> dict:
        try:
            raw = json.loads(self._store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        return {str(c): dict(v) for c, v in (raw if isinstance(raw, dict) else {}).items() if isinstance(v, dict)}

    def _save(self, state: dict, now: float) -> None:
        kept = {c: v for c, v in state.items() if now - float(v.get("at") or 0) < KEPT_DAYS * 86400}
        self._store.set_meta_value(STATE, json.dumps(kept, ensure_ascii=False, sort_keys=True))

    def name_for(self, call: str) -> str:
        return title_for(self._template, self._brand, call)

    def typed(self, chat: str) -> str:
        """The name typed into this group and waiting to be read back ("" none)."""
        entry = self._state().get(str(chat)) or {}
        return str(entry.get("name") or "") if entry.get("state") == TYPED else ""

    def try_name(self, chat: str, call: str) -> str:
        """Name the group ``chat`` (WeChat gives it no name) after her name ``call``, once a day: TYPED (typed and
        confirmed: read it back, ``read_back``), FAILED (tried, did not work: the admin's line as before), "" (not
        tried: off, tried today already, no name to give, a backend that cannot).  Never raises."""
        chat = str(chat or "")
        if not self.on or not chat.endswith("@chatroom"):
            return ""
        method = getattr(self._backend(), "name_group", None)
        if not callable(method):
            return ""
        if self._blocked():
            logger.info("PRM: 新群自动起名: group %s…: not now (BossGroups' lock is held); the next round", chat[:8])
            return ""
        now = self._clock()
        state = self._state()
        entry = state.get(chat) or {}
        # (a day's try that clicked nothing — NOT_A_TRY: ``missed``, or an entry of before 2026-12-05 that failed with
        # no try counted — is made once more after a restart of the bot: an update may be why it was restarted)
        missed = entry.get("state") == FAILED and (entry.get("missed") or not int(entry.get("tries") or 0))
        again = bool(missed) and float(entry.get("at") or 0) < self._started
        if ((entry.get("day") == self._day(now) and not again) or entry.get("state") in (TYPED, NAMED)
                or int(entry.get("tries") or 0) >= TRIES_MAX):
            return ""                              # (TRIES_MAX days tried: left to a person, review 2026-12-03 #11)
        name = self.name_for(call)
        if not name:
            logger.info("PRM: 新群自动起名: group %s…: her name leaves nothing to name it by; not tried", chat[:8])
            return ""
        tries = int(entry.get("tries") or 0) + 1
        state[chat] = {"day": self._day(now), "at": now, "state": FAILED, "name": name, "tries": tries}
        self._save(state, now)                     # (written first: a stop in the window's middle is today's try)
        try:
            out = method(chat, name) or {}
        except Exception:
            logger.exception("PRM: 新群自动起名: group %s… could not be named", chat[:8])
            out = {}
        ok = bool(out.get("ok")) and out.get("reason") == "typed"
        missed = not ok and out.get("reason") in NOT_A_TRY
        if missed:
            tries -= 1                             # (nothing clicked: the row was not found; again tomorrow)
        state = self._state()
        state[chat] = {"day": self._day(now), "at": self._clock(), "state": TYPED if ok else FAILED, "name": name,
                       "tries": tries, **({"missed": True} if missed else {})}
        self._save(state, self._clock())
        logger.info("PRM: 新群自动起名: group %s…: %s (%s)", chat[:8],
                    "the name typed in WeChat, read back next" if ok else "not named", out.get("reason") or "?")
        return TYPED if ok else FAILED

    def read_back(self, chat: str, named: Optional[str]) -> Optional[str]:
        """A group whose name was typed (``typed``): NAMED when WeChat's database gives it that name now (``named``:
        BossGroups ``group_named``), FAILED when it gives another one or READ_BACK_SEC passed without it (did not
        take: a refusal WeChat showed no words for), None while it waits (or nothing was typed)."""
        chat = str(chat or "")
        state = self._state()
        entry = state.get(chat) or {}
        if entry.get("state") != TYPED:
            return None
        now = self._clock()
        want = " ".join(str(entry.get("name") or "").split())
        got = " ".join(str(named or "").split())
        if got and got == want:
            verdict = NAMED
        elif got or now - float(entry.get("at") or 0) >= READ_BACK_SEC:
            verdict = FAILED
        else:
            return None
        state[chat] = {**entry, "state": verdict, "at": now}
        self._save(state, now)
        logger.info("PRM: 新群自动起名: group %s…: %s", chat[:8],
                    "WeChat's database has the name typed" if verdict == NAMED
                    else "WeChat's database does not have the name typed (refused, or named otherwise)")
        return verdict
