"""老板私聊交代的事 (PRM_BOSS_DM, default off; 2026-11-25, from a real case, every detail here invented).

The boss hands creators over in two ways.  In a group (PRM_BOSS_GROUPS, PRM_BOSS_ASKS …) the bot already drafts.  The
other way: in his PRIVATE chat with this account he forwards a chat record (seven product-page screenshots her side
sent), sends one picture (her card in the ERP: nickname, 小红书号, region) and writes one line: 「照图给她建寄样单」;
only afterwards he makes the group.  Before this switch nothing came of it: his private chat is never routed (no draft,
no reply, no command), and the operator answered him by hand the next morning.  It still never is: this feature reads
his chat with the backend's read-only reader of 读聊天 (``chat_lines``: nothing marked seen, nothing handed to the
route), on PRM's sender thread, and makes only what is said here.

1. Noticing (``sweep``, every LOOK_SEC).  Only a boss the bot knows by wxid through PRM_GROUP_WITH (BossGroups
   ``boss_wxids``: a name exactly one contact has), never another person of the same name, never the admin (ADMIN_WXID
   the boss's own wxid: his chat is the admin's chat, commands and notifications live there: not read at all, said once
   in the log), never a registered creator.  An ask (``find_asks``) is a text line of his (a few within LINES_GAP_SEC
   are one) with material of his from the same chat, a forwarded 聊天记录 and / or pictures, sent at most BEFORE_SEC
   before or AFTER_SEC after the line; text without material, material without a line, the operators' own lines: never
   one.  A cc line (CLAUDE_RELAY's prefix) is no line of an ask.  Lines from before the switch first ran (STATE's
   ``since``, WeChat's clock) are never asks.  An ask first read more than MAX_AGE_SEC after its line was written (the
   bot was off: the code base's notion of a late line) makes no ask, no ack: one admin line (LATE_WHY), up to
   PRM_CATCHUP_HOURS old (older: nothing).  Each ask is handled once, across restarts (STATE in prm_meta, kept
   KEEP_SEC).

2. The ack: one line, PRM_BOSS_DM_ACK (「好的老板」; "" none), into his chat at once, unless an operator wrote to him by
   hand after his line, and not later than ACK_LATE_SEC after it.  Marked before it goes (never twice); what the bot
   says there (the ack, a draft's reply) is kept (``ours``): read back it is the bot's line, never an operator's.

3. The job (``_make``, SETTLE_SEC after his last message of the ask, at the latest AFTER_SEC after his line): her
   platform account from the material as PRM_BOSS_PREMISE takes it (``premise.of_record``: his lines and the record's
   words typed, then the words read off his pictures and the record's with PRM_PICTURE_TEXT), her creator (a party with
   that account, active; else the 达人名单's one wxid with it; else a new one registered by the bot with a PLACEHOLDER
   wxid: she has no chat with us yet), and one draft job (kind prm, chat id his wxid: its packet goes to him) whose
   text is MARK and his lines, then the record as the bot renders records (the bosses as PRM_BOSS_CALL, she 她, numbers
   masked) and the words of the pictures; the pictures go as files the way PRM_RECORD_PICTURES hands a record's over
   (``meta.record_pictures``, ``by`` BY_RECORD / BY_OWN: the worker counts them for the photo gate, the boss vouched for
   them).  ``meta.boss_dm`` marks it.  PrmService ``_boss_dm_packet`` makes its draft: always waiting for a person
   (HELD), its route ROUTE (no gate counts it), its chat his: the reply goes to him, nothing to her.

4. Her group (the operator's addition, 2026-11-25): once the sample order of such an ask is verified, her side is owed
   ONE 「寄样已安排」 notice in her group (SHIP_KEY, a deal notice: the hats and the courier, never a number of hers),
   made at once into a group the bot drafts in for her deal, or when a group lands on it later (``landed``), as a
   template draft that always waits (SHIP_HELD, route SHIP_ROUTE); the group's opening hears it was arranged
   (``opening_meta``) and asks her for no picks.  No group SHIP_DAYS_SEC after the order: one admin line, the debt ends.

5. An admin line (``_owe``: BossGroups ``owe`` with TAG, retried, kept across a restart while this is on) whenever an
   ask cannot be a task, never more than one per ask, naming no number whole (ADMIN_TEXT).

A creator registered with a PLACEHOLDER wxid is found by the group features once a member of a group stands for her
(``adopt``, BossGroups' hook before it registers a member: her nickname is that member's name, or the group's name
names her): the placeholder party takes that member's wxid, the SAME party and deal go on.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
import unicodedata
from typing import Callable, Optional

from ..relay.service import MAX_AGE_SEC
from . import premise

logger = logging.getLogger(__name__)

SWITCH = "prm_boss_dm"                       # the config's fields (PRM_BOSS_DM, PRM_BOSS_DM_ACK)
ACK_SWITCH = "prm_boss_dm_ack"
DEFAULT_ACK = "好的老板"
ACK_CHARS = 30
STATE = "boss_dm"                            # prm_meta: {"since", "asks": {key: {...}}, "ours": [...]}
TAG = "boss_dm"                              # BossGroups ``owe``: the lines of this feature (kept while it is on)
META = "boss_dm"                             # a draft job's / its packet's meta
ROUTE = "boss_dm"                            # the packet's route: no gate counts it, no supersede, no 「稍等」
CHANNEL = "boss_dm"                          # the console's channel of such a packet (its reply goes to the boss)
MARK = "〔老板私聊交代〕"                      # before his lines in the job's text (the worker's BOSS_DM_MARK)
BY_RECORD = "老板私聊交代"                     # ``meta.record_pictures`` ``by``: a picture of a record he forwarded so
BY_OWN = "老板私聊交代图"                      # ... a picture he sent himself (record_files / the worker keep them)
PLACEHOLDER = "bossdm:"                      # the wxid of a creator registered here (no WeChat id has a colon)
EVENT = "boss_dm"                            # her deal's record of an ask (and of a registration by it)
SHIP_KEY = "boss_dm_ship"                    # her deal's debt: one 「寄样已安排」 notice in her group
SHIP_EVENT = "boss_dm_ship"
SHIP_ROUTE = "boss_dm_ship"                  # the notice's packet route (no gate counts it)
SHIP_META = "boss_dm_ship"
FAILED_KEY = "boss_dm_failed:"               # her deal's notice of a job that gave no draft (never her lines')

BEFORE_SEC = 15 * 60                         # material this long before his line is the ask's ...
AFTER_SEC = 5 * 60                           # ... and this long after it
LINES_GAP_SEC = 120                          # his text lines this close are one ask
ACK_LATE_SEC = 10 * 60                       # no ack later than this after his line
SETTLE_SEC = 60                              # the job: this long after his last message of the ask
LOOK_SEC = 20                                # his chat read this often
READ_LINES = 60                              # ... its latest this many lines
KEEP_SEC = 4 * 86400                         # an ask is remembered this long
CATCHUP_SEC = 12 * 3600                      # a late ask's admin line: up to PRM_CATCHUP_HOURS (0: this) old
OWN_EARLY_SEC = 120                          # our line read back from this long before its send ...
OWN_LATE_SEC = 1800                          # ... to this long after (``ours``)
OURS_KEPT = 30
FILES_MAX = 9                                # a job's files (the relay's MAX_OUTFILES)
SHIP_DAYS_SEC = 48 * 3600                    # no group this long after the order: the admin is told, the debt ends
SHIP_HATS = 10

HELD = "老板在私聊里交代的事：回复发到老板的私聊（不是发给她），这份草稿等你看过再发"
SHIP_HELD = "老板私聊交代的样品寄出去了：这条寄样通知发在她的群里，等你看过再发"
SHIP_TEXT = "老师好～老板交代的样品已经安排仓库寄出了：{hats}。{courier}单号一出来就发群里～"
ADMIN_TEXT = "{call} 在私聊里交代了一件事（带{what}），机器人接不了：{why}。请看他的私聊"
SHIP_LATE_TEXT = "{name} 的寄样通知还没发：没有她的群。要发请在微信里找她"
LATE_WHY = "机器人没在读的时候发来的（晚读到了），没有起草，也没有回他"
NO_NUMBER_WHY = "没认出她的平台号（小红书号 / 抖音号 / 抖音 UID）"
NO_PICTURE_TEXT = "（「认出图片里的字给起草用」关着，图上的号读不了）"
TWO_NUMBERS_WHY = "她的{label}有两个不一样的（{tails}）"
TWO_CREATORS_WHY = "这个号对上了不止一位登记的达人"
STOPPED_WHY = "这个号的达人停用了"
QUEUE_WHY = "草稿任务排不进 Mac 的队列"
NOT_WRITTEN_WHY = "草稿没写成（{why}）"
NAME_FALLBACK = "老板介绍 {tail}"
NOTE = "老板私聊交代的达人（{label} {tail}），机器人登记的"

_NICK_LABEL = re.compile(r"(?:达人昵称|达人名称|昵称|名称|名字|达人)\s*[:：]?\s*(?:/\s*)?([^\s/:：|，,；;]{2,20})")
_NOT_A_NAME = ("粉丝", "获赞", "关注", "地区", "IP", "ip", "属地", "小红书", "抖音", "UID", "uid", "号", "等级", "类目",
               "佣金", "合作", "电话", "手机", "微信", "地址", "跟进")
_SPACES = re.compile(r"\s+")


def switch_on(config) -> bool:
    """PRM_BOSS_DM on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def ack_of(config) -> str:
    """PRM_BOSS_DM_ACK as said: white space folded, at most ACK_CHARS; "" none."""
    raw = getattr(config, ACK_SWITCH, DEFAULT_ACK)
    return " ".join(str(DEFAULT_ACK if raw is None else raw).split())[:ACK_CHARS]


def is_placeholder(wxid) -> bool:
    """Is this a creator's wxid this feature made (she has no chat with us yet)?"""
    return str(wxid or "").startswith(PLACEHOLDER)


def placeholder_of(kind: str, number: str) -> str:
    return PLACEHOLDER + hashlib.sha1(f"{kind}:{str(number).casefold()}".encode("utf-8")).hexdigest()[:12]


def _plain(text) -> str:
    return _SPACES.sub(" ", unicodedata.normalize("NFKC", str(text or ""))).strip()


def his_lines(lines, boss: str, prefix: str = "") -> list:
    """The boss's messages of ``chat_lines``' answer (oldest first), each ``{"id", "at", "kind": text | record | image,
    "text", "line"}``: with ``sender`` his wxid, else (an older reader) a line that is not ours nor WeChat's.  A text
    line starting with the relay's prefix (a cc task: CLAUDE_RELAY's) is none of them; other kinds (voice, files,
    links) are no part of an ask."""
    out = []
    for line in lines or []:
        if not isinstance(line, dict):
            continue
        if "sender" in line:
            if str(line.get("sender") or "") != boss:
                continue
        elif line.get("who") in ("me", "", None):
            continue
        kind = str(line.get("kind") or "")
        if kind not in ("text", "record", "image"):
            continue
        try:
            at = float(line.get("at") or 0)
        except (TypeError, ValueError):
            continue
        text = str(line.get("text") or "")
        if not at or (kind == "text" and (not text.strip() or (
                prefix and text.strip().lower().startswith(prefix.lower())))):
            continue
        out.append({"id": str(line.get("id") or ""), "at": at, "kind": kind, "text": text, "line": line})
    return sorted(out, key=lambda m: m["at"])


def our_lines(lines, own: str = "") -> list:
    """This account's lines of ``chat_lines``' answer: ``[{"id", "at", "text"}]``."""
    out = []
    for line in lines or []:
        if not isinstance(line, dict):
            continue
        mine = line.get("who") == "me" or (own and str(line.get("sender") or "") == own)
        try:
            at = float(line.get("at") or 0)
        except (TypeError, ValueError):
            continue
        if mine and at:
            out.append({"id": str(line.get("id") or ""), "at": at, "text": str(line.get("text") or "")})
    return out


def find_asks(messages: list, boss: str) -> list:
    """The asks among the boss's messages (``his_lines``): ``[{"key", "lines", "material", "at", "last"}]`` in time
    order: text lines a LINES_GAP_SEC apart at most are one ask's ``lines``; its ``material`` the records and pictures
    from BEFORE_SEC before its first line to AFTER_SEC after its last that no earlier ask took; ``at`` its last line's
    time, ``last`` the time of its latest message.  None without material."""
    texts = [m for m in messages if m["kind"] == "text"]
    material = [m for m in messages if m["kind"] != "text"]
    clusters: list = []
    for m in texts:
        if clusters and m["at"] - clusters[-1][-1]["at"] <= LINES_GAP_SEC:
            clusters[-1].append(m)
        else:
            clusters.append([m])
    used: set = set()
    out = []
    for lines in clusters:
        start, end = lines[0]["at"] - BEFORE_SEC, lines[-1]["at"] + AFTER_SEC
        taken = [m for m in material if start <= m["at"] <= end and m["id"] not in used]
        if not taken:
            continue
        used |= {m["id"] for m in taken}
        key = hashlib.sha256(f"{boss}|{lines[0]['id'] or lines[0]['at']}".encode("utf-8")).hexdigest()[:20]
        out.append({"key": key, "lines": lines, "material": taken, "at": lines[-1]["at"],
                    "last": max(m["at"] for m in [*lines, *taken])})
    return out


def what_of(material: list) -> str:
    """「一份聊天记录和 1 张图」: what an ask came with (ADMIN_TEXT)."""
    records = sum(1 for m in material if m["kind"] == "record")
    pictures = sum(1 for m in material if m["kind"] == "image")
    said = ("一份聊天记录" if records == 1 else f"{records} 份聊天记录") if records else ""
    if pictures:
        said += ("和 " if said else "") + f"{pictures} 张图"
    return said or "材料"


def admin_text(call: str, material: list, why: str) -> str:
    return ADMIN_TEXT.format(call=call or "老板", what=what_of(material), why=why)


def nickname_near(texts, number: str) -> str:
    """The nickname the material gives next to her account (her ERP card: 「达人昵称：小美 / 小红书号：xiaomei_01」): a value
    after a nickname's label, else the part of the same read just before the account's label (the recognizer's lines
    are joined by 「 / 」); "" when nothing looks like a name."""
    for text in texts or []:
        text = _plain(text)
        if not text or str(number).casefold() not in text.casefold():
            continue
        for match in _NICK_LABEL.finditer(text):
            name = match.group(1).strip()
            if _a_name(name, number):
                return name
        parts = [p.strip() for p in re.split(r"\s+/\s+|\n", text)]
        for n, part in enumerate(parts):
            if str(number).casefold() in part.casefold() and n:
                before = parts[n - 1]
                if _a_name(before, number):
                    return before
    return ""


def _a_name(name: str, number: str) -> bool:
    name = str(name or "").strip()
    if not (2 <= len(name) <= 20) or str(number).casefold() in name.casefold():
        return False
    if re.fullmatch(r"[0-9.\-_ ]+", name) or any(w in name for w in _NOT_A_NAME):
        return False
    return not any(ch in name for ch in ":：/|")


def ship_facts(record: dict, preview: dict) -> tuple:
    """``(hats, courier)`` of a verified sample order for her group's notice: each SKU as 「<title>（<colour…>）」 (its
    item code left out), the courier's name (「顺丰速运」, no code); from the execution's facts, else the preview's."""
    hats, courier = [], ""
    for source in (record or {}, preview or {}):
        facts = [f for f in source.get("facts") or [] if isinstance(f, dict)]
        facts += [f for s in source.get("steps") or [] if isinstance(s, dict) for f in s.get("facts") or []
                  if isinstance(f, dict)]
        for fact in facts:
            label, value = str(fact.get("label") or ""), str(fact.get("value") or "")
            if label == "快递" and not courier:
                courier = value.split("（")[0].strip()
            if label == "商品" and not hats:
                hats = _hats_of(value)
        if hats:
            break
    return hats[:SHIP_HATS], courier[:20]


def _hats_of(value: str) -> list:
    """「款名（店铺）：CODE 黑色 × 1（售价 …）；CODE2 白色 × 1（…）」: [「款名（黑色）」, 「款名（白色）」]."""
    title, _, skus = value.partition("：")
    title = re.sub(r"（[^（）]*）$", "", title.strip()).strip()
    out = []
    for sku in skus.split("；"):
        sku = re.sub(r"（[^（）]*）", "", sku)
        sku = re.sub(r"×\s*\d+", "", sku).strip()
        words = sku.split()
        if words and re.fullmatch(r"[A-Za-z0-9_.\-]+", words[0]):
            words = words[1:]                          # (its item code: no number of anybody's in the notice)
        colour = " ".join(words).replace("颜色分类:", "").replace("颜色:", "").strip(" ;；")
        hat = f"{title}（{colour}）" if colour else title
        if hat and hat not in out:
            out.append(hat[:40])
    return out


def ship_text(hats: list, courier: str) -> str:
    return SHIP_TEXT.format(hats="、".join(hats) or "老板选的那几款",
                            courier=f"快递走{courier}，" if courier else "")


class BossDm:
    """老板私聊交代的事 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay, backend
    through ``boss_groups``, ``picture_text``, ``_send``, ``_local``, the admin's line through BossGroups ``owe``)."""

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.on = switch_on(config)
        self.ack = ack_of(config) if self.on else ""
        self._prefix = str(getattr(config, "claude_relay_prefix", "cc") or "cc").strip() if config is not None else "cc"
        self._lock = threading.RLock()
        self._state: Optional[dict] = None
        self._looked = 0.0
        self._first: dict = {}                     # line id -> when this run first read it (this PC's clock)
        self._said: set = set()                    # what the log said once
        store = service.store
        if not self.on and store.meta_value(STATE):
            store.set_meta_value(STATE, "")        # (switched off: what an earlier run kept goes)

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        self._state = {"since": raw.get("since"), "asks": dict(raw.get("asks") or {}),
                       "ours": [o for o in raw.get("ours") or [] if isinstance(o, dict)][-OURS_KEPT:]}
        return self._state

    def _save(self) -> None:
        self._service.store.set_meta_value(STATE, json.dumps(self._state, ensure_ascii=False, sort_keys=True))

    def status(self) -> dict:
        """``{"on", "asks": {key: state}}`` (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {"asks": {}}
            return {"on": self.on, "asks": {k: dict(v) for k, v in state["asks"].items()}}

    def _once(self, key: str, level: int, text: str, *args) -> None:
        if key not in self._said:
            self._said.add(key)
            logger.log(level, text, *args)

    # ── what the bot says in a boss's chat (the ack, a draft's reply): its own line ──

    def sent_here(self, chat: str, text: str, now: Optional[float] = None) -> None:
        """The bot said ``text`` into a boss's chat (``_deliver`` of a packet of this feature, the ack): read back it is
        the bot's line, never an operator's (the ack's rule)."""
        if not self.on:
            return
        with self._lock:
            state = self._load()
            state["ours"] = [*state["ours"], {"chat": str(chat), "text": _plain(text),
                                              "at": float(self._clock() if now is None else now)}][-OURS_KEPT:]
            self._save()

    def _ours(self, chat: str, line: dict) -> bool:
        local = self._service._local(float(line["at"]))
        said = _plain(line.get("text"))
        return any(o.get("chat") == chat and o.get("text") == said
                   and float(o["at"]) - OWN_EARLY_SEC <= local <= float(o["at"]) + OWN_LATE_SEC
                   for o in self._load()["ours"])

    def _by_hand_after(self, chat: str, ours: list, at: float) -> bool:
        """Did an operator write to him by hand after ``at`` (WeChat's clock): one of this account's lines that is no
        line the bot said there (``_ours``)?"""
        return any(line["at"] > at and not self._ours(chat, line) for line in ours)

    # ── the sender thread (PrmService.tick) ───────────────────────────────

    def sweep(self, now: Optional[float] = None) -> int:
        """Each round: his chat read when due (LOOK_SEC), every ask handled as far as it can be now, the shipping
        notices owed past SHIP_DAYS_SEC told.  Returns how many asks moved on.  Never raises."""
        if not self.on:
            return 0
        now = self._clock() if now is None else now
        if now - self._looked < LOOK_SEC:
            return 0
        self._looked = now
        moved = 0
        try:
            moved = self._look(now)
        except Exception:
            logger.exception("PRM: 老板私聊交代: the round failed; tried again in %d s", LOOK_SEC)
        try:
            self._ship_late(now)
        except Exception:
            logger.exception("PRM: 老板私聊交代: the shipping notices owed could not be looked at")
        return moved

    def _bosses(self) -> dict:
        svc = self._service
        try:
            bosses = svc.boss_groups.boss_wxids()
        except Exception:
            logger.exception("PRM: 老板私聊交代: the bosses' wxids could not be read")
            return {}
        admin = str(getattr(svc.wechat_review, "admin", "") or "")
        out = {}
        for wxid, name in bosses.items():
            if wxid == admin:
                self._once("admin", logging.WARNING, "PRM: 老板私聊交代: a boss of PRM_GROUP_WITH is the admin "
                           "(ADMIN_WXID): his chat is the admin's chat, it is not read for asks")
                continue
            if svc.store.party_by_wxid(wxid, include_inactive=True) is not None or wxid in svc._reserved:
                self._once(f"party:{wxid}", logging.WARNING, "PRM: 老板私聊交代: a boss (%s…) is a registered creator "
                           "or a cc user: his chat is not read for asks", wxid[:6])
                continue
            out[wxid] = name
        return out

    def _look(self, now: float) -> int:
        svc = self._service
        backend = svc.boss_groups.backend
        read = getattr(backend, "chat_lines", None)
        if not callable(read):
            self._once("reader", logging.INFO, "PRM: 老板私聊交代: this backend has no reader of a chat; nothing read")
            return 0
        bosses = self._bosses()
        if not bosses:
            return 0
        with self._lock:
            state = self._load()
            if state.get("since") is None:
                state["since"] = svc.boss_groups.wechat_time(now)
                self._save()
                logger.info("PRM: 老板私聊交代: the bosses' private chats are read from now on (nothing earlier counts)")
            for key in [k for k, v in state["asks"].items() if now - float(v.get("seen") or 0) > KEEP_SEC]:
                del state["asks"][key]
            self._save()
        moved = 0
        for boss in sorted(bosses):
            try:
                try:
                    got = read(boss, last=READ_LINES, senders=True)
                except TypeError:
                    got = read(boss, last=READ_LINES)
            except Exception:
                logger.warning("PRM: 老板私聊交代: the private chat %s… of a boss could not be read", boss[:6],
                               exc_info=True)
                continue
            if not isinstance(got, dict) or not isinstance(got.get("lines"), list):
                continue
            lines = got["lines"]
            for line in lines:
                if isinstance(line, dict) and line.get("id"):
                    self._first.setdefault(str(line["id"]), now)
            own = ""
            try:
                own = str(backend.own_wxid() or "") if callable(getattr(backend, "own_wxid", None)) else ""
            except Exception:
                own = ""
            ours = our_lines(lines, own)
            for ask in find_asks(his_lines(lines, boss, self._prefix), boss):
                try:
                    moved += self._handle(boss, bosses[boss], ask, ours, now)
                except Exception:
                    logger.exception("PRM: 老板私聊交代: an ask of %s… could not be handled", boss[:6])
            if len(self._first) > 2000:
                self._first = dict(list(self._first.items())[-1000:])
        return moved

    def _handle(self, boss: str, name: str, ask: dict, ours: list, now: float) -> int:
        svc = self._service
        with self._lock:
            state = self._load()
            if float(ask["at"]) < float(state.get("since") or 0):
                return 0                               # (from before the switch first ran: never an ask)
            entry = state["asks"].get(ask["key"])
            if entry is not None and entry.get("state") in ("done", "making"):
                if entry.get("state") == "making":     # (stopped while its job was made: never made twice)
                    entry["state"] = "done"
                    self._save()
                return 0
            newest = ask["lines"][-1]
            age = now - svc._local(float(newest["at"]))
            if entry is None:
                first = float(self._first.get(newest["id"], now))
                late = first - svc._local(float(newest["at"])) > MAX_AGE_SEC
                if late and age > (svc._catchup_sec or CATCHUP_SEC):
                    state["asks"][ask["key"]] = {"state": "done", "seen": now, "why": "old"}
                    self._save()
                    return 0                           # (history: nothing at all)
                entry = state["asks"][ask["key"]] = {"state": "seen", "seen": now, "boss": boss[:6],
                                                     "late": bool(late), "ack": None,
                                                     "what": what_of(ask["material"])}
                self._save()
                logger.info("PRM: 老板私聊交代: an ask of a boss (%s…) noticed (%d line(s), %d of material)%s",
                            boss[:6], len(ask["lines"]), len(ask["material"]), "; read late" if late else "")
            if entry.get("late"):
                entry.update(state="done", why="late", done=now)
                self._save()
                self._owe(ask["key"], admin_text(svc.boss_groups.call, ask["material"], LATE_WHY))
                return 1
            # the ack, at once
            if entry.get("ack") is None:
                if not self.ack or age > ACK_LATE_SEC or self._by_hand_after(boss, ours, float(newest["at"])):
                    entry["ack"] = "skipped"
                    self._save()
                else:
                    entry["ack"] = "sending"
                    self._save()
                    ok = False
                    try:
                        ok = bool(svc._send(boss, self.ack)) if svc._send is not None else False
                    except Exception:
                        logger.exception("PRM: 老板私聊交代: the ack could not be sent")
                    entry["ack"] = now if ok else None
                    self._save()
                    if ok:
                        self.sent_here(boss, self.ack, now)
                        logger.info("PRM: 老板私聊交代: the ack said in the boss's chat (%s…)", boss[:6])
            elif entry.get("ack") == "sending":        # (stopped while it went: never said twice)
                entry["ack"] = "unsure"
                self._save()
            # the job, once his messages of the ask settled
            if now < svc._local(float(ask["last"])) + SETTLE_SEC and now < svc._local(float(ask["at"])) + AFTER_SEC:
                return 0
            entry.update(state="making")
            self._save()
        job_id, why = None, ""
        try:
            job_id, why = svc._boss_dm_job(boss, name, ask, now)
        except Exception:
            logger.exception("PRM: 老板私聊交代: the ask's job could not be made")
            why = QUEUE_WHY
        with self._lock:
            entry.update(state="done", done=now, **({"job": int(job_id)} if job_id else {}),
                         **({"why": why[:60]} if why else {}))
            self._save()
        if why:
            self._owe(ask["key"], admin_text(svc.boss_groups.call, ask["material"], why))
        return 1

    def _owe(self, key: str, text: str) -> None:
        """One line for the admin's chat (BossGroups ``owe``: retried, kept across a restart while this is on)."""
        svc = self._service
        if not svc.admin_chat_ok():
            self._once("no_admin", logging.INFO, "PRM: 老板私聊交代: there is no admin's chat to tell; its lines dropped")
            return
        svc.boss_groups.owe(f"boss_dm:{key[:8]}", text, TAG)
        logger.info("PRM: 老板私聊交代: the admin's chat is told an ask could not be a task (%s…)", key[:8])

    def told_failed(self, job_id: int, why: str) -> None:
        """The draft job of an ask gave no draft (failed, lost, unusable): the admin's chat is told once."""
        with self._lock:
            state = self._load()
            key = next((k for k, v in state["asks"].items() if v.get("job") == int(job_id)), None)
            if key is None or state["asks"][key].get("failed"):
                return
            state["asks"][key]["failed"] = True
            what = str(state["asks"][key].get("what") or "材料")
            self._save()
        self._owe(key, ADMIN_TEXT.format(call=self._service.boss_groups.call or "老板", what=what,
                                         why=NOT_WRITTEN_WHY.format(why=why[:60])))

    # ── her creator ───────────────────────────────────────────────────────

    def adopt(self, wxid: str, name: str, group_name: str = "") -> Optional[dict]:
        """BossGroups' hook right before it registers a member of a group as her (a takeover, 「是她」, 接群): a creator
        this feature registered with a PLACEHOLDER wxid whose nickname is that member's name, or which the group's name
        names (``title_has``), exactly one such: she takes the member's wxid (the same party and deal go on).  None:
        none, or two."""
        if not self.on:
            return None
        from .boss_groups import _key, title_has, title_parts
        store = self._service.store
        parts = title_parts(group_name) if group_name else []
        found = []
        for party in store.parties():
            if not is_placeholder(party["wxid"]):
                continue
            nick = str(party.get("name") or "")
            if nick.startswith(NAME_FALLBACK.split(" ")[0]):
                continue                               # (no nickname was given: nothing to know her by)
            if (_key(nick) and _key(nick) == _key(name)) or (parts and title_has(parts, nick)):
                found.append(party)
        if len(found) != 1:
            if found:
                logger.info("PRM: 老板私聊交代: %d creators registered from the boss's private chat fit a member; "
                            "none taken", len(found))
            return None
        party = found[0]
        if not store.set_party_wxid(party["id"], wxid, self._clock()):
            return None
        deal = store.deal_of(party["id"], self._clock())
        store.add_event(deal["id"], party["id"], EVENT, {"adopted": True}, actor="system", now=self._clock())
        self._service._parties_changed()
        logger.info("PRM: 老板私聊交代: party %d (registered from the boss's private chat) is the member %s… of a group "
                    "now", party["id"], str(wxid)[:6])
        return store.party(party["id"])

    # ── her group's 「寄样已安排」 (the operator's addition, 2026-11-25) ──────────

    def order_verified(self, packet: dict, record: dict, now: float) -> None:
        """The sample order of an ask was verified (``_after_platform``): her side is owed one notice in her group
        (SHIP_KEY on her deal: the hats, the courier, when); made at once when a group the bot drafts in is linked to her
        deal (``_ship_now``)."""
        if not self.on or not (packet.get("meta") or {}).get(META):
            return
        svc = self._service
        deal = svc.store.deal(int(packet["deal_id"]))
        if deal is None or any(n["key"] == SHIP_KEY for n in deal.get("notices") or []) or svc.store.events(
                deal["id"], limit=5, kinds=(SHIP_EVENT,)):
            return                                     # (owed, or made, already: once)
        hats, courier = ship_facts((packet.get("platform") or {}).get("execution") or record or {},
                                   (packet.get("platform") or {}).get("preview") or {})
        svc.store.set_notice(deal["id"], SHIP_KEY, "老板私聊交代的寄样单建好了：寄样已安排的通知要发在她的群里（还没有她的群）", now,
                             hats=hats, courier=courier, since=now, packet=int(packet["id"]))
        logger.info("PRM: 老板私聊交代: deal %d: her side is owed the 寄样已安排 notice in her group", deal["id"])
        rows = svc.boss_groups.reach_groups(deal["party_id"])
        if rows:
            boss_rows = [r for r in rows if svc.boss_groups.has_boss(r)]
            row = max(boss_rows or rows, key=lambda r: float(r.get("found_at") or 0))
            self._ship_now(svc.store.deal(deal["id"]), row, now)

    def landed(self, party: dict, row: dict) -> None:
        """BossGroups' hook: a group the bot drafts in landed on her deal (taken over, picked, 接群): the notice owed is
        made now, into it (never twice: the debt ends with it).  Never raises."""
        if not self.on:
            return
        try:
            now = self._clock()
            deal = self._service.store.deal_of(int(party["id"]), now)
            if any(n["key"] == SHIP_KEY for n in deal.get("notices") or []):
                self._ship_now(deal, row, now)
        except Exception:
            logger.exception("PRM: 老板私聊交代: the 寄样已安排 notice could not be made for a group")

    def _ship_now(self, deal: dict, row: dict, now: float) -> Optional[int]:
        svc = self._service
        dropped = svc.store.drop_notices(deal["id"], lambda n: n["key"] == SHIP_KEY, now)
        if not dropped:
            return None                                # (another thread made it)
        debt = dropped[0]
        text = ship_text(list(debt.get("hats") or []), str(debt.get("courier") or ""))
        packet_id = svc._boss_dm_ship_packet(deal, row, text, now)
        svc.store.add_event(deal["id"], deal["party_id"], SHIP_EVENT, {"packet": packet_id, "chat": row["chat"]},
                            actor="system", now=now)
        logger.info("PRM: 老板私聊交代: deal %d: the 寄样已安排 notice waits in 待审批 for group %s… (packet %d)",
                    deal["id"], row["chat"][:8], packet_id)
        return packet_id

    def _ship_late(self, now: float) -> None:
        svc = self._service
        for deal in svc.store.deals_with_notice(SHIP_KEY):
            debt = next((n for n in deal["notices"] if n["key"] == SHIP_KEY), None)
            if debt is None or now - float(debt.get("since") or now) < SHIP_DAYS_SEC:
                continue
            if not svc.store.drop_notices(deal["id"], lambda n: n["key"] == SHIP_KEY, now):
                continue
            svc.store.add_event(deal["id"], deal["party_id"], SHIP_EVENT, {"expired": True}, actor="system", now=now)
            party = svc.store.party(deal["party_id"]) or {"id": deal["party_id"]}
            name = svc.wechat_review.creator_name(party, deal["id"])
            if svc.admin_chat_ok():
                svc.boss_groups.owe(f"boss_dm_ship:{deal['id']}", SHIP_LATE_TEXT.format(name=name), TAG)
            logger.info("PRM: 老板私聊交代: deal %d: no group of hers %d h after the order; the admin is told",
                        deal["id"], SHIP_DAYS_SEC // 3600)

    def opening_meta(self, meta: dict, deal: dict, chat: str) -> dict:
        """A group's 开场白 job (PrmService._group_opening): the 寄样已安排 notice made for this group (SHIP_EVENT) is told
        (``meta.boss_dm_ship``: the worker's line says the samples were arranged at the boss's request, the notice is a
        draft of its own: no picks asked of her).  The same dict."""
        if not self.on:
            return meta
        for ev in self._service.store.events(deal["id"], limit=20, kinds=(SHIP_EVENT,)):
            detail = ev.get("detail") or {}
            if detail.get("chat") == chat and detail.get("packet"):
                meta[SHIP_META] = {"notice": int(detail["packet"])}
                break
        return meta
