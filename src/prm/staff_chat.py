"""对接人的私聊 (PRM_STAFF_CHAT, default off; 2026-12-02; phase 2 of 「合作单跟着达人走」, after src/prm/anchor.py).

Why (the owner, 2026-12-02): 「他们私信我又拉了一个群。基本上都是这样一个运营会存在 2 到 3 个群里面」.  An agency's 运营 / 商务
talk to this account in PRIVATE too: they introduce a creator, ask for samples for one of the creators they carry, send a
creator's platform numbers, chase a parcel.  Before, that chat was a stranger's (never read) or the private chat of ONE
creator (the deal that hangs on her as a legacy body, or the empty deal PRM_AUTO_REGISTER made for her): a new creator's
two UIDs sent there were written on another creator's 资料卡, her 「这个达人可以合作吗」 had the finder ask which account
"is hers", the opening line offered her the catalogue.

The idea: the private chat of somebody of a creator's side is one more chat of that creator's deal, as her group is.
When that person is of the side of several creators, each burst of hers there is first given to ONE of those deals.

1. Who is a 对接人 (``contacts``, read again every REFRESH_SEC on the sender thread): a real WeChat id (never ``made_up``,
   never this account, a boss, one of ours, the admin, a cc user: BossGroups ``her_side`` says no to all of them) that
   the member lists the scans keep (the rows' ``members``) put on her side (``BossGroups.her_side``: the anchored
   group's rule, or PRM_GROUP_HER_SIDE's) in at least one LINKED group the bot drafts in (``is_linked``).  One with no
   party gets a registry row (STATE ``people``: name as this account sees her, since when; dropped KEEP_SEC after she
   is in no linked group any more) and her private chat is read (PrmService ``private_wxids``) only while she is such
   a member and the backend knows a private chat of hers (``BossGroups.knows_private``: its quiet ``has_private_chat``),
   never before, never for anybody in no linked group.  She gets no party and no deal of her own.  A party is one too
   from the moment she is of ANOTHER deal's side (``takes``); a party of nobody else's side is no 对接人: her chat is
   her own deal's, as before.

2. Which deal a burst is for (``sweep``): her lines settle as the brain's do (``Plan._settle``), then the candidates
   (``candidates``: the deals of the linked groups she is of the side of, plus her own deal when she is a party and it
   is a creator's, ``_creator_deal``) decide: one candidate; else exactly one candidate's 称呼 or group-title name in
   the burst; else the deal this chat went to within STICKY_SEC (a burst routed there, or a reply of ours sent there
   for it) when the burst names no other; else ONE request to the worker (``meta.op`` ROUTE_OP, only while a worker
   announces it in X-Relay-Ops; the worker asks the plan's DeepSeek once, tools/claude_relay/plan_stage.py
   ``route_decide``).  ``about`` 0, ``new``, no worker, a failed / late (ROUTE_WAIT_SEC) / unreadable answer: nothing is
   drafted or recorded on any deal; the admin gets ONE line (TAG_WORD first; at most one a chat per STICKY_SEC).  The
   lines (masked) are kept only as the next request's last lines (``kept``).

3. A routed burst is that deal's (``_apply``): each line goes to ``PrmService._take`` with deal D's party and ``chat_id``
   her wxid, ``side`` True (her own deal: exactly as before, ``side`` False).  ``_submit`` marks the job (META: the
   worker's one prompt line), ``on_result`` holds its draft (HELD: whatever the gates, 下班时段, 自动模式,
   PRM_AUTO_MODE_GROUPS say; never a 「稍等」 there: ``send_holding_replies``; ``send_approved`` sends back one approved
   by itself).  Two deals never have a draft job open in that chat at once (``_busy``: the relay keeps one job a chat,
   and a reply of one deal's must never take another deal's lines along): a burst for another deal waits.

4. Our own lines there (``own_line``): the bot's confirm their packets as in any chat; one typed by hand takes no deal
   over: the drafts of that chat still waiting are out of date (OWN_LINE_WHY), the line is recorded on the deal(s)
   they were for, else on the deal the chat was last about within STICKY_SEC, else nowhere.

5. Her own deal (a party): a legacy body's deal is a candidate like the others (routed to it: as before); an empty deal
   PRM_AUTO_REGISTER made is never one, and while she is a 对接人 nothing is drafted on it (no 开场白, her new-friend
   lines routed as a burst: ``PrmService.take_new_friend``).

Never: a message to anybody that today's send rules would not send; anything sent to a 对接人 without a person's word; a
stranger in no linked group read, registered or answered.  The log carries ids' first characters and counts, never a
name or words.  Off: nothing of it at run time, nothing read or written (what an earlier run kept goes at start).
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
import unicodedata
from typing import Callable, Optional

from . import pii
from .anchor import made_up

logger = logging.getLogger(__name__)

SWITCH = "prm_staff_chat"              # the config's field (PRM_STAFF_CHAT)
STATE = "staff_chat"                   # prm_meta: the registry, each chat's burst, its job, its last deal
TAG = "staff_chat"                     # BossGroups ``owe``: this feature's admin lines (kept while it is on)
META = "staff_chat"                    # a draft job's / its packet's meta: the private chat of a 对接人
ROUTE_OP = "route"                     # the worker's op (X-Relay-Ops), the contract's
ROUTE_V = 1
CHAT = "prm:route"                     # the route jobs' chat id: no WeChat chat, never a draft's
JOB_TEXT = "对接人的私聊：这几句是哪位达人的"    # the job's text: no word of hers

STICKY_SEC = 30 * 60                   # a burst within this long of the chat's last deal goes there (names no other)
ROUTE_WAIT_SEC = 40                    # the worker's answer is waited for this long
REFRESH_SEC = 60                       # who is a 对接人: read again this often
KEEP_SEC = 7 * 86400                   # a registry row stays this long after she is in no linked group
ROUND_SEC = 5
KEPT_MAX = 30                          # lines of a burst kept at most (the newest)
LINES_MAX, LINE_CHARS = 20, 300        # a request's lines
RECENT_MAX = 12                        # ... the chat's last lines before them
CANDIDATES_MAX = 8
CANDIDATE_CHARS = 120
WHY_CHARS = 40
NAME_CHARS = 30
SINCE_SLACK_SEC = 60                   # a line written this long before she became a 对接人 is history

TAG_WORD = "（对接人）"
HELD = "对接人的私聊：回复发到她那边对接人的私聊（不是达人本人），这份草稿一律等你看过再发"
OWN_LINE_WHY = "运营在对接人的私聊里亲手回了"
UNSURE_TEXT = TAG_WORD + "{name} 在私聊里发了 {n} 句（最新一句 {at}），机器人分不出说的是哪位达人（她带的：{calls}），什么都没起草。请你回她"
NEW_TEXT = TAG_WORD + "{name} 在私聊里发了 {n} 句（最新一句 {at}），像是在介绍一位新达人（她带的：{calls}），什么都没起草。请你回她"
WORKER_WHY = {"no_worker": "没有 worker 认这件事", "late": "worker 没及时答", "failed": "worker 没答上来",
              "unread": "worker 的答复读不懂", "zero": "模型也分不出"}

_SPACES = re.compile(r"\s+")
_LONG_DIGITS = re.compile(r"(?<![0-9])[0-9]{8,}(?![0-9])")
_JSON_TYPES = (str, int, float, bool, type(None))


def switch_on(config) -> bool:
    """PRM_STAFF_CHAT on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def _key(text) -> str:
    """A name or a burst as names are compared: NFKC, no white space, case folded."""
    return "".join(unicodedata.normalize("NFKC", str(text or "")).split()).casefold()


def _clean_msg(msg: dict) -> dict:
    """What of a message is kept across a restart: its JSON values (a bytes value, an object: left out)."""
    out = {}
    for key, value in (msg or {}).items():
        try:
            json.dumps(value)
        except (TypeError, ValueError):
            continue
        out[str(key)] = value
    return out


def _clock_text(at) -> str:
    try:
        return time.strftime("%H:%M", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return "--:--"


def mask_text(text, hide: Optional[Callable[[str], str]] = None) -> str:
    """A line of a 对接人's chat as a route request carries it (no single creator's placeholders exist for it): phone and
    ID numbers as 〈手机〉 / 〈证件〉, an address cut to province and city, a labelled id and a labelled 微信号 by their last
    characters, any other run of 8 digits or more by its last 4, the bosses by their call (``hide``); one line."""
    from . import retention
    from .wechat_review import _mask_ids          # (no cycle at run time)
    text = pii.mask(str(text or ""), lambda kind, label, value: f"〈{label}〉")
    if hide is not None:
        try:
            text = hide(text)
        except Exception:
            pass
    text = _mask_ids(retention.scrub(text, []), [])
    text = _LONG_DIGITS.sub(lambda m: "…" + m.group(0)[-4:], text)
    return _SPACES.sub(" ", text).strip()


def read_answer(text, count: int) -> tuple:
    """The worker's answer read strictly: ``("about", n)`` (1-based, a candidate), ``("zero", why)``, ``("new", why)``, or
    ``("unread", "")`` for anything not the contract's shape (``{"op": "route", "v": 1, "route": {"about", "new",
    "why"}}`` or a ``problem``)."""
    try:
        data = json.loads(text or "")
    except (TypeError, ValueError):
        return "unread", ""
    if not isinstance(data, dict) or data.get("op") != ROUTE_OP:
        return "unread", ""
    if "problem" in data:
        return "failed", str(data.get("problem") or "")[:80]
    got = data.get("route")
    if not isinstance(got, dict):
        return "unread", ""
    about, new = got.get("about"), got.get("new")
    why = got.get("why")
    if isinstance(about, bool) or not isinstance(about, int) or not isinstance(new, bool) or not isinstance(why, str):
        return "unread", ""
    if new:
        return "new", why[:WHY_CHARS]
    if about == 0:
        return "zero", why[:WHY_CHARS]
    if 1 <= about <= count:
        return "about", about
    return "unread", ""


class StaffChat:
    """对接人的私聊 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay, BossGroups,
    ``_take``, the masking helpers, ``wechat_review`` for names as the admin's chat shows them)."""

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self._wanted = switch_on(config)
        self._lock = threading.RLock()
        self._state: Optional[dict] = None
        self._contacts: dict = {}              # wxid -> {"name", "deals": {deal id: party id}, "chats": [group]}
        self._readable: frozenset = frozenset()
        self._looked = 0.0
        self._last = 0.0
        self._msgs: dict = {}                  # (chat, message id) -> the message as handed on (this run)
        self._said: set = set()
        store = service.store
        if not self._wanted and store.meta_value(STATE):
            store.set_meta_value(STATE, "")    # (switched off: what an earlier run kept goes)

    @property
    def on(self) -> bool:
        """The switch on, and 她那边的人 running (PRM_GROUP_HER_SIDE: 对接人 are of her side by its rule)."""
        return self._wanted and bool(self._service.boss_groups.her_side_on)

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        people = raw.get("people") if isinstance(raw.get("people"), dict) else {}
        chats = raw.get("chats") if isinstance(raw.get("chats"), dict) else {}
        self._state = {"people": {str(k): v for k, v in people.items() if isinstance(v, dict)},
                       "chats": {str(k): v for k, v in chats.items() if isinstance(v, dict)}}
        return self._state

    def _save(self) -> None:
        state = self._state or {"people": {}, "chats": {}}
        for chat in [c for c, e in state["chats"].items()
                     if not e.get("lines") and not e.get("job") and not e.get("last") and not e.get("kept")
                     and not e.get("told") and not e.get("route")]:
            del state["chats"][chat]
        empty = not state["people"] and not state["chats"]
        self._service.store.set_meta_value(STATE, "" if empty else json.dumps(state, ensure_ascii=False,
                                                                              sort_keys=True))

    def _chat(self, state: dict, chat: str) -> dict:
        return state["chats"].setdefault(str(chat), {"lines": [], "job": None})

    def _once(self, key: str, text: str, *args) -> None:
        if key not in self._said:
            self._said.add(key)
            logger.info(text, *args)

    def status(self) -> dict:
        """``{"on", "people", "chats"}`` (tests, the log: counts only)."""
        with self._lock:
            state = self._load()
            return {"on": self.on, "people": len(state["people"]), "chats": len(state["chats"]),
                    "contacts": len(self._contacts)}

    # ── 1. who is a 对接人 ────────────────────────────────────────────────

    def contacts(self, now: Optional[float] = None) -> dict:
        """``{wxid: {"name", "deals": {deal id: party id}, "chats": [the groups]}}``: the 对接人 now (read again when
        REFRESH_SEC passed)."""
        if not self.on:
            return {}
        now = self._clock() if now is None else now
        if not self._looked or now - self._looked >= REFRESH_SEC:
            self.refresh(now)
        return self._contacts

    def _scan(self) -> dict:
        svc = self._service
        store, groups = svc.store, svc.boss_groups
        own = svc._own_wxid()
        from ..wechat.new_friends import is_me
        out: dict = {}
        for row in store.boss_groups(("linked",)):
            chat = str(row.get("chat") or "")
            if not groups.is_linked(chat) or not row.get("party_id") or not row.get("deal_id"):
                continue
            party = store.party(int(row["party_id"]))
            if party is None or not party.get("active"):
                continue
            for member in row.get("members") or []:
                wxid = str((member or {}).get("wxid") or "").strip()
                name = " ".join(str((member or {}).get("name") or "").split())
                if (not wxid or made_up(wxid) or wxid.endswith("@chatroom") or wxid in svc._reserved
                        or (own and is_me(wxid, own))):
                    continue
                if not groups.her_side(row, party, wxid, name):
                    continue
                entry = out.setdefault(wxid, {"name": name, "deals": {}, "chats": []})
                entry["deals"].setdefault(int(row["deal_id"]), int(row["party_id"]))
                entry["chats"].append(chat)
                if name and not entry["name"]:
                    entry["name"] = name
        return out

    def refresh(self, now: Optional[float] = None) -> None:
        """Who is a 对接人 now (``_scan``), the registry kept (a no-party one: name, since; gone, dropped after KEEP_SEC),
        the private chats read (``readable``) told to the backend when they changed.  Never raises."""
        if not self.on:
            return
        now = self._clock() if now is None else now
        self._looked = now
        try:
            found = self._scan()
        except Exception:
            logger.exception("PRM: 对接人的私聊: the linked groups' members could not be read; tried again in %d s",
                             REFRESH_SEC)
            return
        store, groups = self._service.store, self._service.boss_groups
        with self._lock:
            state = self._load()
            people = state["people"]
            changed = False
            for wxid, info in found.items():
                if store.party_by_wxid(wxid, include_inactive=True) is not None:
                    continue                       # (a party: no registry row, her chat is read already)
                row = people.get(wxid)
                if row is None:
                    people[wxid] = {"name": info["name"][:NAME_CHARS], "since": now, "gone": None}
                    changed = True
                    logger.info("PRM: 对接人的私聊: %s… is of the side of %d deal(s) in a linked group: a 对接人 now",
                                wxid[:6], len(info["deals"]))
                elif row.get("gone") is not None or (info["name"] and row.get("name") != info["name"][:NAME_CHARS]):
                    row.update(gone=None, **({"name": info["name"][:NAME_CHARS]} if info["name"] else {}))
                    changed = True
            for wxid, row in list(people.items()):
                if wxid in found:
                    continue
                if row.get("gone") is None:
                    row["gone"] = now
                    changed = True
                    logger.info("PRM: 对接人的私聊: %s… is in no linked group any more: her private chat is not read",
                                wxid[:6])
                elif now - float(row["gone"] or now) >= KEEP_SEC:
                    del people[wxid]
                    changed = True
            if changed:
                self._save()
        self._contacts = found
        readable = set()
        for wxid in found:
            if store.party_by_wxid(wxid, include_inactive=True) is not None:
                continue                           # (a party's chat is read as hers already; a stopped one: never)
            try:
                if groups.knows_private(wxid) is True:
                    readable.add(wxid)
            except Exception:
                logger.debug("PRM: 对接人的私聊: a private chat could not be looked up", exc_info=True)
        readable = frozenset(readable)
        if readable != self._readable:
            self._readable = readable
            logger.info("PRM: 对接人的私聊: %d 对接人's private chat(s) read", len(readable))
            try:
                self._service._parties_changed()   # (the backend reads them: PrmService.private_wxids)
            except Exception:
                logger.exception("PRM: 对接人的私聊: the backend could not be told which private chats to read")

    def readable(self) -> set:
        """The 对接人 with no party whose private chats are read (PrmService ``private_wxids``): as last refreshed."""
        return set(self._readable) if self.on else set()

    def is_contact(self, wxid: str) -> bool:
        return str(wxid or "") in self.contacts()

    def takes(self, chat: str, party: Optional[dict]) -> bool:
        """Is this private chat a 对接人's (``handle``, ``on_own_message``, ``take_new_friend``)?  No party: she is a
        对接人 now and her chat is read; a party: she is of ANOTHER deal's side (her own group's deal is no other)."""
        if not self.on:
            return False
        info = self.contacts().get(str(chat or ""))
        if info is None:
            return False
        if party is None:
            return str(chat) in self._readable
        own = int(party["id"])
        return any(int(pid) != own for pid in info["deals"].values())

    def name_of(self, chat: str) -> str:
        """Her name as this account sees her (the group's member list), as the admin's chat shows names."""
        from .boss_groups import mask_name
        info = self._contacts.get(str(chat or "")) or {}
        name = info.get("name") or ""
        if not name:
            with self._lock:
                name = str((self._load()["people"].get(str(chat or "")) or {}).get("name") or "")
        if not name:
            party = self._service.store.party_by_wxid(str(chat or ""))
            name = str((party or {}).get("name") or "")
        return mask_name(name)[:NAME_CHARS] or "对接人"

    # ── her lines (PrmService.handle) ─────────────────────────────────────

    def heard(self, msg: dict, party: Optional[dict]) -> bool:
        """A message of a 对接人's private chat: kept for her burst (``sweep`` routes it).  WeChat's own lines are
        nobody's (a recall in a party's chat: her own deal's, as before).  A line written before she became a 对接人
        (history read the first time her chat is read): nothing.  True: it is this feature's."""
        from ..wechat.new_friends import is_friend_notice
        svc = self._service
        chat = str(msg.get("chat_id") or "")
        now = self._clock()
        if is_friend_notice(msg):
            return True
        from .service import system_line              # (the service imports this module)
        line = system_line(msg)
        if line is not None:
            if party is not None:
                svc._system_line(msg, party, line)     # (her own deal's, as before; every routed draft waits anyway)
            return True
        written = float(msg.get("timestamp", 0) or 0)
        with self._lock:
            state = self._load()
            row = state["people"].get(chat)
            if (party is None and row is not None and written
                    and svc._local(written) < float(row.get("since") or 0) - SINCE_SLACK_SEC):
                self._once(f"history:{chat}", "PRM: 对接人的私聊: lines of %s… from before she was a 对接人: history, "
                                              "nothing of them", chat[:6])
                return True
            entry = self._chat(state, chat)
            key = str(msg.get("message_id") or "")
            if key and any(str((x.get("msg") or {}).get("message_id") or "") == key for x in entry["lines"]):
                return True                        # (handed on twice: once)
            entry["lines"] = [*entry["lines"], {"msg": _clean_msg(msg), "heard": now}][-KEPT_MAX:]
            self._save()
        if key:
            self._msgs[(chat, key)] = msg
            if len(self._msgs) > 500:
                self._msgs = dict(list(self._msgs.items())[-250:])
        logger.info("PRM: 对接人的私聊: a line of %s… kept for her burst (%d waiting)", chat[:6], len(entry["lines"]))
        return True

    # ── 2. which deal a burst is for (the sender thread) ──────────────────

    def candidates(self, chat: str, party: Optional[dict]) -> list:
        """``[{"deal", "party", "own"}]``: the deals of the linked groups she is of the side of (newest group first), then
        her own deal when she is a party and it is a creator's (``_creator_deal``), CANDIDATES_MAX at most."""
        store = self._service.store
        info = self.contacts().get(str(chat or "")) or {"deals": {}}
        out, seen = [], set()
        for deal_id, party_id in info["deals"].items():
            if party is not None and int(party_id) == int(party["id"]):
                continue
            p = store.party(int(party_id))
            if p is None or not p.get("active") or int(deal_id) in seen:
                continue
            seen.add(int(deal_id))
            out.append({"deal": int(deal_id), "party": int(party_id), "own": False})
        if party is not None and party.get("active"):
            deal = store.deal_of(int(party["id"]), self._clock())
            if self._creator_deal(party, deal) and int(deal["id"]) not in seen:
                out.append({"deal": int(deal["id"]), "party": int(party["id"]), "own": True})
        return out[:CANDIDATES_MAX]

    def _creator_deal(self, party: dict, deal: dict) -> bool:
        """Is her own deal a creator's (a candidate): a group hangs on it, or it has a sample order, a shipment, a linked
        platform account, a draft ever sent; an empty deal PRM_AUTO_REGISTER made is none."""
        svc = self._service
        store = svc.store
        if svc.boss_groups.party_has_group(party["id"]):
            return True
        try:
            return bool(store.latest_shipment(deal["id"]) is not None or store.creator_links(party["id"])
                        or store.sample_orders(deal_id=deal["id"]) or store.has_answer(deal["id"]))
        except Exception:
            logger.debug("PRM: 对接人的私聊: what deal %s has could not be read", deal.get("id"), exc_info=True)
        return False

    def _names(self, cand: dict) -> list:
        svc = self._service
        party = svc.store.party(cand["party"]) or {}
        names = [str(party.get("name") or "")]
        try:
            names += list(svc.boss_groups.title_names(cand["deal"]))
        except Exception:
            pass
        out = []
        for name in names:
            key = _key(name)
            if len(key) >= 2 and not key.isdigit() and key not in out:
                out.append(key)
        return out

    def _named(self, cands: list, text: str) -> list:
        """The candidates whose 称呼 or group-title name is in ``text``; a name that is part of a longer one also found
        counts only for that one."""
        said = _key(text)
        hits = []
        for cand in cands:
            found = [n for n in self._names(cand) if n in said]
            if found:
                hits.append((cand, max(found, key=len)))
        return [cand for cand, name in hits
                if not any(other is not cand and name != longer and name in longer for other, longer in hits)]

    def sweep(self, now: Optional[float] = None) -> None:
        """One round when due (ROUND_SEC): who is a 对接人 (when due), each settled burst routed (or asked about, or told
        to the admin), a request that waited ROUTE_WAIT_SEC given up.  Never raises."""
        if not self.on:
            return
        now = self._clock() if now is None else now
        if self._last and now - self._last < ROUND_SEC:
            return
        self._last = now
        try:
            if not self._looked or now - self._looked >= REFRESH_SEC:
                self.refresh(now)
        except Exception:
            logger.exception("PRM: 对接人的私聊: the 对接人 could not be read")
        with self._lock:
            chats = list(self._load()["chats"])
        for chat in chats:
            try:
                self._round(chat, now)
            except Exception:
                logger.exception("PRM: 对接人的私聊: the burst of %s… could not be routed; again in %d s", chat[:6],
                                 ROUND_SEC)

    def _settle(self, chat: str) -> float:
        plan = getattr(self._service, "plan", None)
        try:
            return float(plan._settle(chat)) if plan is not None else 8.0
        except Exception:
            return 8.0

    def _round(self, chat: str, now: float) -> None:
        store = self._service.store
        with self._lock:
            state = self._load()
            entry = state["chats"].get(chat)
            if entry is None:
                return
            lines = list(entry.get("lines") or [])
            job = entry.get("job") if isinstance(entry.get("job"), dict) else None
            route = entry.get("route") if isinstance(entry.get("route"), dict) else None
        if route is not None and lines:
            self._apply(chat, int(route["deal"]), str(route.get("how") or ""), now, upto=route.get("n"))
            return
        if job is not None:
            if now - float(job.get("at") or now) >= ROUTE_WAIT_SEC:
                self._give_up(chat, job, "late", now)
            return
        if not lines:
            return
        newest = max(float(x.get("heard") or 0) for x in lines)
        if now - newest < self._settle(chat):
            return
        party = store.party_by_wxid(chat)
        cands = self.candidates(chat, party)
        if not cands:
            # (she is no 对接人 now: a party's lines are her own deal's, as before; nobody's else)
            if party is not None:
                with self._lock:
                    self._load()["chats"][chat]["route"] = {"deal": int(store.deal_of(party["id"], now)["id"]),
                                                            "how": "own"}
                    self._save()
                self._apply(chat, int(store.deal_of(party["id"], now)["id"]), "own", now)
            else:
                with self._lock:
                    self._chat(self._load(), chat)["lines"] = []
                    self._save()
                logger.info("PRM: 对接人的私聊: %s… is no 对接人 now: her %d line(s) are nobody's", chat[:6], len(lines))
            return
        text = " ".join(str((x.get("msg") or {}).get("content") or "") for x in lines)
        deal, how = None, ""
        if len(cands) == 1:
            deal, how = cands[0], "one"
        else:
            named = self._named(cands, text)
            last = entry.get("last") if isinstance(entry.get("last"), dict) else None
            sticky = (next((c for c in cands if c["deal"] == int(last.get("deal") or 0)), None)
                      if last and now - float(last.get("at") or 0) <= STICKY_SEC else None)
            if len(named) == 1:
                deal, how = named[0], "name"
            elif not named and sticky is not None:
                deal, how = sticky, "sticky"
        if deal is not None:
            with self._lock:
                self._load()["chats"][chat]["route"] = {"deal": deal["deal"], "how": how, "n": len(lines)}
                self._save()
            self._apply(chat, deal["deal"], how, now, upto=len(lines))
            return
        self._ask(chat, cands, lines, now)

    # ── the worker's op ───────────────────────────────────────────────────

    def announced(self) -> bool:
        ops = getattr(self._service._relay, "worker_ops", None)
        try:
            return callable(ops) and ROUTE_OP in (ops() or [])
        except Exception:
            return False

    def _ask(self, chat: str, cands: list, lines: list, now: float) -> None:
        if not self.announced():
            self._once("no_worker", "PRM: 对接人的私聊: no worker announces op %s (X-Relay-Ops): a burst that cannot be "
                                    "routed by the rules is told to the admin", ROUTE_OP)
            self._unrouted(chat, cands, lines, "no_worker", now)
            return
        request = self.request(chat, cands, lines, now)
        _, job_id = self._service._relay.submit(CHAT, CHAT, JOB_TEXT, kind="prm",
                                                meta={"op": ROUTE_OP, "route": request}, fresh=True,
                                                input_closed=True)
        with self._lock:
            entry = self._chat(self._load(), chat)
            entry["job"] = {"id": int(job_id), "at": now, "deals": [c["deal"] for c in cands], "n": len(lines)}
            self._save()
        logger.info("PRM: 对接人的私聊: job #%d asks which of %d deal(s) a burst of %s… is for (%d line(s))", job_id,
                    len(cands), chat[:6], len(lines))

    def request(self, chat: str, cands: list, lines: list, now: float) -> dict:
        """The request (``meta.route``): her lines masked (``mask_text``), the chat's last lines (both sides, at most
        RECENT_MAX, read by 读聊天's reader; else the lines kept of her earlier bursts), one line a candidate
        (``candidate_line``)."""
        hide = self._service.boss_groups.hide
        told = []
        for x in sorted(lines, key=lambda x: float((x.get("msg") or {}).get("timestamp") or x.get("heard") or 0)):
            msg = x.get("msg") or {}
            text = mask_text(self._line_of(msg), hide)[:LINE_CHARS]
            if text:
                told.append({"at": float(msg.get("timestamp") or x.get("heard") or now), "text": text})
        told = told[-LINES_MAX:]
        earliest = min([t["at"] for t in told] or [now])
        recent = self._recent(chat, earliest, now)
        return {"v": ROUTE_V, "lines": told, "recent": recent,
                "candidates": [{"n": n, "line": self.candidate_line(c, now)} for n, c in enumerate(cands, 1)]}

    def _line_of(self, msg: dict) -> str:
        from .service import message_text            # (the service imports this module)
        try:
            return message_text(msg)
        except Exception:
            return str(msg.get("content") or "")

    def _recent(self, chat: str, until: float, now: float) -> list:
        svc = self._service
        read = getattr(svc.boss_groups.backend, "chat_lines", None)
        hide = svc.boss_groups.hide
        out: list = []
        if callable(read):
            try:
                got = read(chat, last=RECENT_MAX + 8, senders=True)
            except TypeError:
                got = None
            except Exception:
                logger.debug("PRM: 对接人的私聊: her chat's last lines could not be read", exc_info=True)
                got = None
            if isinstance(got, dict) and isinstance(got.get("lines"), list):
                own = svc._own_wxid()
                from ..wechat.new_friends import is_me
                for line in got["lines"]:
                    if not isinstance(line, dict) or line.get("kind") == "system":
                        continue
                    try:
                        at = float(line.get("at") or 0)
                    except (TypeError, ValueError):
                        continue
                    if not at or at >= until:
                        continue
                    sender = str(line.get("sender") or "")
                    ours = is_me(sender, own) if sender else line.get("who") == "me"
                    text = mask_text(" ".join(str(line.get("text") or "").split()), hide)[:LINE_CHARS]
                    if text:
                        out.append({"at": at, "who": "我们" if ours else "她", "text": text})
                return out[-RECENT_MAX:]
        with self._lock:
            kept = list(self._chat(self._load(), chat).get("kept") or [])
        return [{"at": float(k.get("at") or 0), "who": "她", "text": str(k.get("text") or "")[:LINE_CHARS]}
                for k in kept if float(k.get("at") or 0) < until][-RECENT_MAX:]

    def candidate_line(self, cand: dict, now: float) -> str:
        """ONE line the bot writes of a candidate (CANDIDATE_CHARS at most, no number whole): 称呼, stage, her newest
        sample order's state, what her group last said and when."""
        from .store import STAGES
        svc = self._service
        store = svc.store
        party = store.party(cand["party"]) or {}
        deal = store.deal(cand["deal"]) or {}
        hide = svc.boss_groups.hide
        bits = [f"称呼：{mask_text(party.get('name') or '?', hide)[:20]}"]
        if cand.get("own"):
            bits.append("她自己挂着的合作单")
        stage = STAGES.get(str(deal.get("stage") or ""), "")
        if stage:
            bits.append(f"阶段：{stage}")
        sample = self._sample_word(deal)
        if sample:
            bits.append(f"寄样：{sample}")
        said = self._group_said(cand["deal"], hide)
        if said:
            bits.append(said)
        return "；".join(bits)[:CANDIDATE_CHARS]

    def _sample_word(self, deal: dict) -> str:
        store = self._service.store
        try:
            ship = store.latest_shipment(deal["id"]) if deal.get("id") else None
        except Exception:
            ship = None
        if ship:
            from .store import SHIPMENT_STATES
            return SHIPMENT_STATES.get(str(ship.get("status") or ""), "已寄出")
        try:
            orders = store.sample_orders(deal_id=deal["id"]) if deal.get("id") else []
        except Exception:
            orders = []
        return "建过寄样单、还没寄出" if orders else ""

    def _group_said(self, deal_id: int, hide) -> str:
        """What her group last said and when (a kept line of the group's, or the deal's last line of her side's)."""
        store = self._service.store
        best = None
        for row in store.boss_groups(("linked",), deal_id=int(deal_id)):
            for line in row.get("lines") or []:
                if isinstance(line, dict) and float(line.get("at") or 0) > float((best or {}).get("at") or 0):
                    best = line
        if best is not None:
            text = mask_text(str(best.get("text") or ""), hide)[:30]
            return f"群里最后（{_clock_text(best.get('at'))}）：{text}" if text else ""
        deal = store.deal(int(deal_id)) or {}
        at = deal.get("last_message_at")
        return f"她那边最后说话 {_clock_text(at)}" if at else ""

    def on_result(self, job: dict, meta: dict) -> bool:
        """A route job ended: its answer is kept for the sender thread (``_round`` applies it: the drafting path is never
        run on the relay's thread), else the admin is told.  The job keeps a summary only."""
        status = job.get("status")
        if status in ("pending", "running"):
            return True
        now = self._clock()
        found = None
        with self._lock:
            state = self._load()
            for chat, entry in state["chats"].items():
                if isinstance(entry.get("job"), dict) and int(entry["job"].get("id") or 0) == int(job["id"]):
                    found = (chat, dict(entry["job"]))
                    break
        if found is None:
            self._forget(job, "")
            return True                                # (an earlier run's, or one given up: counts for nothing)
        chat, asked = found
        deals = [int(d) for d in asked.get("deals") or []]
        kind, value = (read_answer(job.get("result_text"), len(deals)) if status == "done"
                       else ("failed", status))
        if kind == "about":
            deal = deals[int(value) - 1]
            with self._lock:
                entry = self._chat(self._load(), chat)
                entry["job"] = None
                # (the lines asked about: a line she wrote meanwhile is the next burst's, routed on its own)
                entry["route"] = {"deal": deal, "how": "op", "n": int(asked.get("n") or 0) or None}
                self._save()
            logger.info("PRM: 对接人的私聊: job #%d: the burst of %s… is deal %d's", job["id"], chat[:6], deal)
            wake = getattr(self._service, "_wake", None)
            if wake is not None:
                wake.set()
        else:
            self._give_up(chat, asked, kind, now)
        self._forget(job, kind)
        return True

    def _forget(self, job: dict, kind: str) -> None:
        try:
            relay = self._service._relay.store
            relay.replace_meta(int(job["id"]), {"op": ROUTE_OP, "summary": {"answer": kind or "-"}})
            if job.get("status") == "done":
                relay.replace_result(int(job["id"]), json.dumps({"op": ROUTE_OP, "summary": kind or "-"}))
        except Exception:
            logger.exception("PRM: 对接人的私聊: what job #%s held could not be cut to a summary", job.get("id"))

    def _give_up(self, chat: str, job: dict, why: str, now: float) -> None:
        """A request that gave no deal (``why``: late, failed, unread, zero, new): its job cancelled if still open, the
        burst drafted nowhere, the admin told (``_unrouted``)."""
        try:
            if why == "late":
                self._service._relay.store.cancel(int(job.get("id") or 0), now)
        except Exception:
            logger.exception("PRM: 对接人的私聊: job #%s could not be cancelled", job.get("id"))
        with self._lock:
            entry = self._chat(self._load(), chat)
            n = int(job.get("n") or 0) or len(entry.get("lines") or [])
            lines = list(entry.get("lines") or [])[:n]    # (the lines asked about; later ones: the next burst)
            entry["job"] = None
            self._save()
        store = self._service.store
        party = store.party_by_wxid(chat)
        cands = [c for c in self.candidates(chat, party) if c["deal"] in set(job.get("deals") or [])] \
            or self.candidates(chat, party)
        logger.info("PRM: 对接人的私聊: job #%s gave no deal for the burst of %s… (%s)", job.get("id"), chat[:6], why)
        self._unrouted(chat, cands, lines, why, now)

    def _unrouted(self, chat: str, cands: list, lines: list, why: str, now: float) -> None:
        """Nothing is drafted or recorded on any deal: the lines are kept (masked) for the next request's last lines
        only, the admin gets ONE line (at most one a chat per STICKY_SEC)."""
        hide = self._service.boss_groups.hide
        kept = [{"at": float((x.get("msg") or {}).get("timestamp") or x.get("heard") or now),
                 "text": mask_text(self._line_of(x.get("msg") or {}), hide)[:LINE_CHARS]} for x in lines]
        with self._lock:
            entry = self._chat(self._load(), chat)
            entry["lines"] = list(entry.get("lines") or [])[len(lines):]
            entry["kept"] = [*(entry.get("kept") or []), *[k for k in kept if k["text"]]][-RECENT_MAX:]
            told = float(entry.get("told") or 0)
            tell = now - told >= STICKY_SEC
            if tell:
                entry["told"] = now
            self._save()
        if not tell:
            logger.info("PRM: 对接人的私聊: %d line(s) of %s… drafted nowhere (%s); the admin was told lately", len(lines),
                        chat[:6], why)
            return
        svc = self._service
        if not svc.admin_chat_ok():
            self._once("no_admin", "PRM: 对接人的私聊: there is no admin's chat to tell; its lines dropped")
            return
        newest = max([float((x.get("msg") or {}).get("timestamp") or x.get("heard") or 0) for x in lines] or [now])
        calls = "、".join(self._call(c) for c in cands) or "没有"
        text = (NEW_TEXT if why == "new" else UNSURE_TEXT).format(name=self.name_of(chat), n=len(lines) or 1,
                                                                 at=_clock_text(svc._local(newest) if newest else now),
                                                                 calls=calls)
        svc.boss_groups.owe(f"staff_chat:{chat[:8]}:{int(now)}", text, TAG)
        logger.info("PRM: 对接人的私聊: %d line(s) of %s… drafted nowhere (%s): the admin is told", len(lines), chat[:6],
                    why)

    def _call(self, cand: dict) -> str:
        svc = self._service
        party = svc.store.party(cand["party"]) or {"id": cand["party"]}
        try:
            return svc.wechat_review.creator_name(party, cand["deal"])
        except Exception:
            return "?"

    # ── 3. a routed burst is that deal's ──────────────────────────────────

    def _busy(self, chat: str, deal_id: int) -> bool:
        """Has this chat a draft job of ANOTHER deal open (queued, being written, or ended and not handed over yet)?
        Then a burst of this deal waits: the relay keeps one draft job a chat, a later line joins it."""
        from ..relay.service import job_meta
        try:
            jobs = self._service._relay.store.recent(chat, limit=10)
        except Exception:
            return False
        for job in jobs:
            meta = job_meta(job)
            if job.get("kind") != "prm" or meta.get("op"):
                continue
            if int(meta.get("deal_id") or 0) == int(deal_id):
                continue
            if job.get("status") in ("pending", "running") or not job.get("delivered"):
                return True
        return False

    def _apply(self, chat: str, deal_id: int, how: str, now: float, upto=None) -> None:
        """The routed burst goes to ``PrmService._take``, line by line (each one off the state once handed on: a restart
        in between goes on with the rest, the decision kept); ``upto``: the lines the decision was about (a line she wrote
        while the worker was asked is the next burst's), all when None."""
        svc = self._service
        store = svc.store
        deal = store.deal(int(deal_id))
        party_d = store.party(int(deal["party_id"])) if deal else None
        if deal is None or party_d is None or not party_d.get("active"):
            with self._lock:
                entry = self._chat(self._load(), chat)
                entry.pop("route", None)
                self._save()
            logger.info("PRM: 对接人的私聊: deal %d of a burst of %s… is gone; routed again", int(deal_id), chat[:6])
            return
        if self._busy(chat, int(deal_id)):
            self._once(f"busy:{chat}:{deal_id}:{int(now // 60)}", "PRM: 对接人的私聊: the burst of %s… for deal %d waits: "
                                                                   "another deal's draft job is open in that chat",
                       chat[:6], int(deal_id))
            return
        own = store.party_by_wxid(chat)
        mine = own is not None and int(own["id"]) == int(party_d["id"])
        handed = 0
        left = int(upto) if isinstance(upto, int) and not isinstance(upto, bool) and upto > 0 else None
        while True:
            with self._lock:
                entry = self._chat(self._load(), chat)
                if not entry.get("lines") or (left is not None and handed >= left):
                    entry.pop("route", None)
                    entry["last"] = {"deal": int(deal_id), "at": now}
                    self._save()
                    break
                item = entry["lines"][0]
            msg = item.get("msg") or {}
            original = self._msgs.pop((chat, str(msg.get("message_id") or "")), None) or msg
            try:
                if mine:
                    svc._take(original, party_d, chat)
                else:
                    svc._take(original, party_d, chat, side=True)
            except Exception:
                logger.exception("PRM: 对接人的私聊: a line of %s… could not be handed to deal %d", chat[:6], int(deal_id))
            with self._lock:
                entry = self._chat(self._load(), chat)
                if entry.get("lines") and entry["lines"][0] == item:
                    entry["lines"] = entry["lines"][1:]
                    route = entry.get("route")
                    if isinstance(route, dict) and isinstance(route.get("n"), int) and route["n"] > 0:
                        route["n"] -= 1                # (a restart in between: the rest of the decision's lines)
                hide = svc.boss_groups.hide
                text = mask_text(self._line_of(msg), hide)[:LINE_CHARS]
                if text:
                    entry["kept"] = [*(entry.get("kept") or []),
                                     {"at": float(msg.get("timestamp") or now), "text": text}][-RECENT_MAX:]
                self._save()
            handed += 1
        logger.info("PRM: 对接人的私聊: %d line(s) of %s… go to deal %d (%s)%s", handed, chat[:6], int(deal_id),
                    how or "-", "; her own deal, as before" if mine else "")

    def sent(self, packet: dict, now: Optional[float] = None) -> None:
        """A reply of ours went out in a 对接人's chat (``_deliver``): the chat was last about its deal (STICKY_SEC)."""
        if not self.on:
            return
        chat = str(packet.get("chat_id") or "")
        with self._lock:
            state = self._load()
            if chat not in state["chats"] and chat not in self._contacts:
                return
            entry = self._chat(state, chat)
            entry["last"] = {"deal": int(packet["deal_id"]), "at": self._clock() if now is None else now}
            self._save()

    def is_staff_packet(self, packet: dict) -> bool:
        """Is this packet's reply for a 对接人's private chat?  Its meta says so (META, whatever the switch says now), or
        (the switch on) its chat is a private chat that is not its party's own (a 「做事」 question, say)."""
        meta = packet.get("meta") or {}
        if isinstance(meta.get(META), dict):
            return True
        if not self.on:
            return False
        chat = str(packet.get("chat_id") or "")
        if not chat or chat.endswith("@chatroom") or made_up(chat) or meta.get("boss_dm"):
            return False
        party = self._service.store.party(int(packet.get("party_id") or 0))
        return party is not None and chat != str(party.get("wxid") or "") and meta.get("channel") != "buyin"

    # ── 4. our own lines there ────────────────────────────────────────────

    def own_line(self, msg: dict, party: Optional[dict]) -> None:
        """A line this account wrote in a 对接人's chat (``on_own_message``): the bot's confirms its packet; one typed by
        hand takes no deal over: the drafts of that chat still waiting are out of date (OWN_LINE_WHY), the line is
        recorded on the deal(s) they were for (else the chat's last deal within STICKY_SEC; else nowhere)."""
        from .service import LANE_SYSTEM, PENDING, SUPERSEDED, _clock_text as stamp, message_text  # (cycle at import)
        svc = self._service
        store = svc.store
        chat = str(msg.get("chat_id") or "")
        now = self._clock()
        sent_at = float(msg.get("timestamp", 0) or 0)
        with svc._handle_lock:
            matched, packet_id = svc._match_own(chat, msg, now)
            if msg.get("edge_seen") and not matched:
                return
            if matched:
                if packet_id is not None:
                    svc._confirm(packet_id, msg, svc._local(sent_at) or now, now)
                return
            waiting = [p for p in store.packets((PENDING,), limit=200)
                       if str(p.get("chat_id") or "") == chat and p.get("job_id") is not None
                       and (p.get("meta") or {}).get("lane") != LANE_SYSTEM]
            deals = {}
            for p in waiting:
                if store.move(p["id"], (PENDING,), SUPERSEDED, decided_at=now, error=OWN_LINE_WHY):
                    deals.setdefault(int(p["deal_id"]), int(p["party_id"]))
            if not deals:
                with self._lock:
                    last = self._chat(self._load(), chat).get("last")
                if isinstance(last, dict) and now - float(last.get("at") or 0) <= STICKY_SEC:
                    deal = store.deal(int(last.get("deal") or 0))
                    if deal is not None:
                        deals[int(deal["id"])] = int(deal["party_id"])
            said = svc.boss_groups.hide(message_text(msg))
            for deal_id, party_id in deals.items():
                text = svc._mask(party_id, f"[{stamp(sent_at or now)}] {said}", now)
                store.add_event(deal_id, party_id, "operator_message",
                                {"text": text, "at": sent_at or now, "chat": chat, "kept": True, META: True},
                                actor="operator", forwarded=False, now=now)
                svc._answered_by_hand(deal_id, sent_at or now, now)
        logger.info("PRM: 对接人的私聊: an operator wrote in %s… by hand: no takeover; %d waiting draft(s) out of date, "
                    "recorded on %d deal(s)", chat[:6], len(waiting), len(deals))

    # ── 5. her own deal while she is a 对接人 ─────────────────────────────

    def new_friend(self, chat: str, party: dict, messages: list) -> bool:
        """PRM_AUTO_REGISTER registered her (or a person did) while she is a 对接人 (``takes``): no 开场白 on her deal, her
        lines from before (hers, not WeChat's) are a burst of her chat like any (``heard``).  True: this feature took
        them."""
        if not self.takes(chat, party):
            return False
        from ..wechat.new_friends import is_friend_notice
        from .service import system_line
        taken = 0
        for msg in messages or []:
            if msg.get("is_group", False) or is_friend_notice(msg) or system_line(msg) is not None:
                continue
            self.heard(msg, party)
            taken += 1
        logger.info("PRM: 对接人的私聊: party %d is a 对接人: no 开场白; %d line(s) of hers from before go to her burst",
                    party["id"], taken)
        return True
