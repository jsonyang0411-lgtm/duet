"""达人的平台号自己找 (PRM_ACCOUNT_FIND, default off; 2026-11-26; Windows copilot only, never on the Mac's edge side).

Why (measured): the production database held 156 drafts and not one platform action.  A sample order needs her
platform, 小红书号 / 抖音号 and UID (src/prm/platforms.py ``jst.sample_order``), the kb tells the model not to ask for the
account early, and the account usually arrives in a form the bot threw away (an agency shares her profile as a link
inside a forwarded 聊天记录: 「[链接]」).  Nothing in the bot ever obtained it; 13 of the 16 creators holding samples were
linked to no account.  This module looks it up and asks the admin ONE question; nothing is ever sent to her or a group.

1. When (``job_meta``, from ``PrmService._reply_meta``: every draft job of hers notes her deal; ``sweep`` looks at the
   noted ones): her deal has no account the bot knows (``known``: no ``creator_links`` row, no premise number, no number
   in the 达人名单 row of her wxid, no verified sample order with one, no hand-made order of ours in her deal), she is an
   active creator drafted for within NOTED_DAYS, there is an admin's own chat to ask (``PrmService.admin_chat_ok``), and
   a usable name (``names``): (a) the name a group linked to her deal gives her by its name (``BossGroups.title_names``);
   (b) the title of a creator-profile link she or her side shared (a plain link, or a link item of a 聊天记录:
   src/edge/profile_links.py; ``heard``); (c) only when there is neither, her WeChat display name (or her 称呼), if it
   is at least 2 characters and no generic word (``usable_name``: GENERIC_NAMES, a phone placeholder, digits or signs
   only).  Each name at most once per AGAIN_SEC (7 days) for her deal; a stop of 聚水潭's: again after RETRY_SEC, and
   one that holds for all (77 / 76 / 79 / no CLI …) pauses every look-up that long.  A takeover changes nothing (the
   look-up does not talk to her).

2. The look-up job (``OP``, chat id CHAT, no model; ``meta`` = ``{"op", "searches": [{"platform", "query", "by"}]}``:
   nothing of her but the name or number searched): the worker (tools/claude_relay/worker.py ``do_account_find_job``)
   runs ``platforms.daren_find``: `jst find --platform=XHS --query=<name>` and `--platform=DY`, the exact matches only;
   ``on_result`` reads it (``platforms.check_find_result``).  One job at a time, GAP_SEC between two; a job nobody
   answers in WAIT_SEC is cancelled and tried again later; a failed look-up never blocks a draft.

3. The question (``_ask``; queued for the admin's own chat with the bot's other lines: BossGroups ``owe``, TAG): the
   candidates not asked about before, not refused, not another active creator's (her own links aside), at most
   NOTICE_MAX, each with a number of its own (``next``): one → ``ask_text``'s one-candidate notice, several → the list.
   「是这个号 N」 (``admin_yes``): the account (and UID) is hers: ``creator_links`` (platform ``xhs`` / ``dy``, source
   SOURCE, ``confirmed_by`` the admin), an EVENT on her deal (the account's last characters only); from then on every
   draft job carries it (``job_meta``: ``found``; the worker's line), ``draft_context`` and ``_creator_ids`` read the link
   as every link.  「不是这个号 N …」 (``admin_no``): remembered, never asked again.  No answer: nothing; the question is
   never repeated.  Nothing found (every search answered, no candidate but refused ones or another active creator's,
   no other name of hers still to search, no question open): no notice; her next draft jobs carry ``wanted`` and the
   worker adds one line (ask her once, politely, when her message asks us for something concrete; never in a 开场白),
   until a draft that asks it is sent (``sent``: kept on her deal, ``ASKED_EVENT``).  A question that opens later takes
   ``wanted`` away again (the admin first; she is asked when every candidate is refused).

4. What she or her side types (``heard``: 「小红书号 12345678」, 「抖音号：abc_123」, 「UID 1234567890」; premise's
   patterns, ``premise.accounts_in``): kept with its source (``typed``), told to the model as typed and not verified
   (``job_meta``: ``typed``), looked up by that number (``by`` no / uid) and put to the admin with the same question,
   saying it was typed in the chat.  A refused one is no longer told.

With the 达人资料卡 on (PRM_ACCOUNT_CARD, src/prm/card_use.py, 2026-12-02): no ``wanted`` while her card holds any
entry (its own line says what may be asked), no new by-name search on a platform it has a usable entry for; a question
already open stays.

Switch off: nothing kept, looked up, asked or added to a job (a state kept by an earlier run is dropped at the start,
and its lines queued for the admin's chat with it).  The admin's chat and the log never hold an account whole
(``tail``: its last TAIL characters), nor her name in the log.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
import unicodedata
from typing import Callable, Optional

from ..edge import profile_links
from ..edge import text as edge_text
from . import card_use, platforms, premise

logger = logging.getLogger(__name__)

SWITCH = "prm_account_find"          # the config's field (PRM_ACCOUNT_FIND)
STATE = "account_find"               # prm_meta: what is kept (``_load``)
TAG = "account_find"                 # BossGroups ``owe``: the lines of this feature (kept while it is on)
OP = platforms.FIND_OP               # the job's ``meta.op``
CHAT = "prm:account-find"            # its chat id: no WeChat chat, no creator, never a draft
META = "account_find"                # a draft job's meta (the worker's ACCOUNT_FIND_KEY: a test keeps them in step)
WANTED = "account_wanted"            # a packet's meta: its job carried ``wanted`` (``sent``)
SOURCE = "account_find"              # creator_links.source of an account confirmed here
UID_SOURCE = "jst_find"              # creator_links.uid_source: the UID 聚水潭's 达人广场 gave
EVENT = "account_found"              # the deal's record: the admin confirmed an account (its tail)
TYPED_EVENT = "account_typed"        # ... she typed one (its tail)
ASKED_EVENT = "account_asked"        # ... a draft that asks her for it was sent
ACTOR = "admin"
ROUND_SEC = 30                       # the sweep looks this often
GAP_SEC = 60                         # one look-up job this often at most
AGAIN_SEC = 7 * 86400                # a name (a number) of a deal looked up again only after this long
RETRY_SEC = 3600                     # a search that stopped: again after this long; one that holds for all pauses all
WAIT_SEC = 600                       # a job nobody answered this long is cancelled (tried again after RETRY_SEC)
NOTED_DAYS = 7                       # a deal drafted for is looked at this long after its latest draft job
IDLE_SEC = 600                       # a deal with nothing to look up is looked at again this long after (or a new job)
NOTICE_MAX = 5                       # candidates of one question
QUESTION_DAYS = 60                   # an answered (or unanswered) question is forgotten after this long
NAMES_KEPT = 5                       # names of profile links kept a deal
TAIL = 4
KINDS = premise.KINDS                # "xhs", "douyin", "uid"
KIND_PLATFORM = {"xhs": "XHS", "douyin": "DY", "uid": "DY"}
KIND_BY = {"xhs": "no", "douyin": "no", "uid": "uid"}
KIND_LABELS = {"xhs": "小红书号", "douyin": "抖音号", "uid": "抖音 UID"}
PLATFORM_LABELS = {"XHS": "小红书", "DY": "抖音"}
LINK_PLATFORM = {"XHS": "xhs", "DY": "dy"}           # creator_links.platform
FROM_TITLE, FROM_LINK, FROM_NAME = "title", "link", "name"
# A job with no words of hers to answer (a 开场白, 补发货盘, 做手卡, 签收后问一句, 选款链接, a 专属佣金 step): never asks her
NO_ASK_KEYS = ("opening", "huopan", "handcards", "signed", "site_link", "step")
# (c) a WeChat name that is no name to search by: these words (white space, case and width aside), a placeholder the
# bot gave (「新好友 …」, 「群里的达人 …」, 「（没有名字）」), a masked number, digits or signs only
GENERIC_NAMES = ("微信用户", "用户", "新好友", "好友", "群里的达人", "达人", "主播", "博主", "老师", "助理", "小助理", "助手",
                 "客服", "商务", "运营", "经纪人", "宝宝", "亲", "亲亲", "美女", "小姐姐", "姐姐", "姐妹", "老板", "店主",
                 "店长", "官方", "品牌", "未命名", "没有名字", "（没有名字）", "unknown", "test")
_GENERIC_START = ("新好友", "群里的达人", "（没有名字）")
_PLACEHOLDER = re.compile(r"〈[^〉]*〉|\*{3,}")
# the words a draft asks her account with (``sent``)
ASK_WORDS = ("小红书号", "抖音号", "平台号", "小红书账号", "抖音账号")
YES, NO = "是这个号", "不是这个号"
_COMMAND = re.compile(r"^(不是这个号|是这个号)\s*((?:[#＃]?\s*\d{1,9}\s*[、,，]?\s*)+)$")
_VOICE = re.compile(r"^\[语音\]\s*(.*)$", re.S)

HEAD_ONE = "{who}的平台号机器人还不知道：{how}在聚水潭里找到 1 个号，是她的吗？"
HEAD_MANY = "{who}的平台号机器人还不知道：{how}在聚水潭里找到 {n} 个号，哪个是她的？"
HEAD_TYPED = "{who}在聊天里打了{label} {tail}（还没核实）：在聚水潭里找到了这个号，是她的吗？"
YES_ONE = "是她的号就回「是这个号 {n}」：记到她的合作单上，以后寄样单、口令直接用"
NO_ONE = "不是就回「不是这个号 {n}」：以后不再问这个号"
YES_MANY = "是哪个就回「是这个号 编号」，比如「是这个号 {n}」：记到她的合作单上（两个平台的号都是她的就分开回）"
NO_MANY = "都不是就回「不是这个号 {nums}」：以后不再问这几个号"
HELP_LINE = "\n  是这个号 <编号> / 不是这个号 <编号>   机器人在聚水潭里找到的平台号是不是她的（是 = 记到她的合作单上）"
RELAY_LINE = "\n是这个号 编号 / 不是这个号 编号（机器人在聚水潭里找到的平台号是不是她的）"
VOICE_TEXT = "「是这个号」「不是这个号」要打字发（语音不算，免得听错）：比如「{example}」"
QUOTE_TEXT = "引用的消息不算：不引用，直接打字发「{example}」"
OTHER_TEXT = "只认打字发的「是这个号 编号」「不是这个号 编号」：比如「{example}」"
TOO_OLD_TEXT = "这条「{example}」是 {minutes} 分钟前写的（微信这会儿才读到），太久了，没做：要做的话请再发一次"
MORE_TEXT = "一条消息只放一个「是这个号」或「不是这个号」、一行写完：都没处理，请分开发"
ONE_YES_TEXT = "「是这个号」一次只回一个编号（两个都是她的就分开回）：都没处理"
ERROR_TEXT = "处理「是这个号」「不是这个号」的时候出错了（详见日志）：请到控制台看一下她的合作单"


def switch_on(config) -> bool:
    """PRM_ACCOUNT_FIND on, the copilot on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "prm_copilot", "on") or "on").strip().lower() != "off"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def tail(value) -> str:
    """An account as the admin's chat and the log may show it: 「…」 and its last TAIL characters."""
    value = str(value or "").strip()
    return value if len(value) <= TAIL else "…" + value[-TAIL:]


def queue_find(relay, chat: str, searches: list) -> int:
    """One look-up job (OP, no model; ``chat``: its own chat id, no WeChat chat, no creator): ``meta`` is ``{"op",
    "searches"}`` and nothing else of her (the worker's ``do_account_find_job``).  Also 达人资料卡's check of a number
    heard (src/prm/account_card.py, its own CHAT).  Returns the job's id."""
    _, job_id = relay.submit(chat, chat, "找达人的平台号", kind="prm", meta={"op": OP, "searches": searches}, fresh=True,
                             input_closed=True)
    return int(job_id)


def read_find(job: dict, searches: list) -> tuple:
    """The worker's answer to a look-up job that ended: ``(result, "")`` (``platforms.check_find_result``: each search's
    exact matches or its stop), or ``(None, verdict)`` when there is none to read ("old_worker": a worker without the op,
    its 「达人编号」 complaint; else "error": unreadable, failed, lost, cancelled)."""
    status = job["status"]
    if status == "done":
        try:
            return platforms.check_find_result(json.loads(job.get("result_text") or ""), searches), ""
        except (ValueError, TypeError, platforms.ActionError):
            why = "worker 交回的结果读不出来"
    else:
        from .service import _job_error           # (the service imports this module)
        why = {"lost": "worker 失联了", "cancelled": "任务被取消了"}.get(status) or _job_error(job)
    return None, ("old_worker" if "达人编号" in why else "error")


def usable_name(name) -> str:
    """A name to search 聚水潭 by (``platforms.find_query``: a 「抖音-」-style prefix off), "" for none: under two
    characters, a generic word (GENERIC_NAMES), a placeholder the bot gave, a masked number, no letter at all (digits,
    signs, emoji only)."""
    query = platforms.find_query(name)
    if not query:
        return ""
    key = platforms.find_key(query)
    generic = {platforms.find_key(g) for g in GENERIC_NAMES}
    if key in generic or any(key.startswith(platforms.find_key(g)) for g in _GENERIC_START):
        return ""
    if _PLACEHOLDER.search(query) or not any(ch.isalpha() for ch in key):
        return ""
    return query


def _fans(value) -> str:
    if not isinstance(value, int) or isinstance(value, bool):
        return ""
    if value >= 10000:
        return f"{value / 10000:.1f}".rstrip("0").rstrip(".") + "万"
    return str(value)


def candidate_line(n: int, c: dict) -> str:
    """One candidate as the admin's chat shows it: its number, the platform, the nickname (numbers in it masked), the
    account and UID by their last characters, fans, level, the band, whether it is in 我的达人 already."""
    from . import contact                               # (light: no import cycle)
    bits = [f"号 {tail(c.get('account'))}"]
    if c.get("uid"):
        bits.append(f"UID {tail(c['uid'])}")
    if _fans(c.get("fans")):
        bits.append(f"粉丝 {_fans(c.get('fans'))}")
    if isinstance(c.get("level"), int):
        bits.append(f"LV{c['level']}")
    if c.get("band"):
        bits.append(f"{platforms.FIND_BANDS.get(c.get('platform'), ('', '销售额'))[1]} {c['band']}")
    if c.get("added") is True:
        bits.append("已在我的达人里")
    elif c.get("added") is False:
        bits.append("还没加进我的达人")
    nick = contact.clean_name(c.get("nickname"), 30) or "（没有昵称）"
    return f"{n}：{PLATFORM_LABELS.get(c.get('platform'), '')}「{nick}」，" + "，".join(bits)


def parse(text) -> Optional[tuple]:
    """``(verb, numbers, more)`` of a typed 「是这个号 N」 / 「不是这个号 N M …」 (one 「。」 and any 「！!～~」 after it; a
    question or a hesitation is none), or None.  ``more``: the message has more lines (refused whole)."""
    from .admin_commands import _ended                 # (admin_commands → wechat_review → boss_groups → this module)
    lines = str(text or "").replace("　", " ").strip().split("\n")
    bare = _ended(lines[0].strip())
    if bare is None:
        return None
    m = _COMMAND.fullmatch(unicodedata.normalize("NFKC", bare).replace("＃", "#"))
    if m is None:
        return None
    numbers = [int(x) for x in re.findall(r"\d{1,9}", m.group(2))]
    return m.group(1), list(dict.fromkeys(numbers)), any(line.strip() for line in lines[1:])


class AccountFind:
    """达人的平台号自己找 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay,
    ``boss_groups`` (titles, the queue), ``wechat_review`` (names as the admin's chat shows them), ``admin_chat_ok``,
    ``_verified_accounts``, ``_local``)."""

    help_line = HELP_LINE                          # the admin's 「帮助」 names the commands in it (src/admin.py)

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.on = switch_on(config)
        self._admin = str(getattr(config, "admin_wxid", "") or "").strip()
        self._lock = threading.RLock()
        self._state: Optional[dict] = None
        self._last = 0.0
        self._said: set = set()
        store = service.store
        if store.meta_value(STATE) and not self.on:
            store.set_meta_value(STATE, "")            # (switched off: what an earlier run kept goes)

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        deals = raw.get("deals") if isinstance(raw.get("deals"), dict) else {}
        questions = raw.get("questions") if isinstance(raw.get("questions"), dict) else {}
        self._state = {"deals": {str(k): v for k, v in deals.items() if str(k).isdigit() and isinstance(v, dict)},
                       "questions": {str(k): v for k, v in questions.items()
                                     if str(k).isdigit() and isinstance(v, dict)},
                       "next": int(raw.get("next") or 1) if str(raw.get("next") or "1").isdigit() else 1,
                       "pause": float(raw.get("pause") or 0), "job": raw.get("job") if isinstance(raw.get("job"),
                                                                                                    dict) else None}
        return self._state

    def _save(self) -> None:
        state = self._state or {}
        empty = not state.get("deals") and not state.get("questions") and not state.get("job")
        self._service.store.set_meta_value(STATE, "" if empty else json.dumps(state, ensure_ascii=False,
                                                                              sort_keys=True))

    def _entry(self, deal_id, make: bool = True) -> Optional[dict]:
        deals = self._load()["deals"]
        key = str(int(deal_id))
        if key not in deals and make:
            deals[key] = {}
        return deals.get(key)

    # ── what the bot knows of her ─────────────────────────────────────────

    def known(self, deal: dict, party: dict) -> bool:
        """Does the bot know an account of hers from a source it trusts: a link (``creator_links``, this feature's
        included), a verified sample order, the 达人名单's row of her wxid (``PrmService._verified_accounts``), a premise
        number (PRM_BOSS_PREMISE kept on her deal), a hand-made order of ours whose waybill went into her deal?"""
        svc = self._service
        try:
            if any(svc._verified_accounts(deal, party).values()):
                return True
        except Exception:
            logger.exception("PRM: 找平台号: the accounts of deal %s could not be read", deal.get("id"))
            return True                                # (unsure: no look-up, no question)
        if ((deal.get("premise") or {}).get("accounts") or {}):
            return True
        return any(row.get("deal_id") == deal["id"] and str(row.get("account") or "").strip()
                   for row in svc.store.hand_samples(limit=500))

    def found_links(self, party_id: int) -> list:
        """Her accounts confirmed here (``creator_links`` of SOURCE): ``[{"kind", "no", "uid"}]``."""
        out = []
        for link in self._service.store.creator_links(int(party_id)):
            if link.get("source") != SOURCE:
                continue
            kind = "xhs" if link.get("platform") == "xhs" else "douyin"
            out.append({"kind": kind, "no": str(link.get("account") or ""), "uid": str(link.get("uid") or "")})
        return out

    # ── a draft job of hers (PrmService._reply_meta) ──────────────────────

    def job_meta(self, meta: dict) -> dict:
        """A draft job of hers: her deal is noted (the sweep looks at it), and ``meta.account_find`` says what this
        feature knows: ``found`` (confirmed here), ``typed`` (typed in a chat, not verified), ``wanted`` (nothing found:
        ask her once; never for a job without words of hers to answer, NO_ASK_KEYS).  No key when there is nothing to
        say.  Never raises.  The same dict."""
        if not self.on:
            return meta
        try:
            deal = self._service.store.deal(int(meta.get("deal_id")))
            party = self._service.store.party(deal["party_id"]) if deal else None
            if not party:
                return meta
            now = self._clock()
            with self._lock:
                entry = self._entry(deal["id"])
                entry["noted"] = now
                typed = {k: v for k, v in (entry.get("typed") or {}).items() if k in KINDS and isinstance(v, dict)}
                wanted = bool(entry.get("wanted")) and not entry.get("asked_her")
                self._save()
            info: dict = {}
            found = self.found_links(party["id"])
            if found:
                info["found"] = found
            if typed and not found:
                info["typed"] = [{"kind": k, "no": typed[k]["no"]} for k in KINDS if k in typed]
            if (wanted and not found and not typed and not any(isinstance(meta.get(k), dict) for k in NO_ASK_KEYS)
                    and not self.known(deal, party)
                    # (PRM_ACCOUNT_CARD: her card says something of her: its own line says what may be asked, 2026-12-02)
                    and not card_use.entries(self._service, party["id"])):
                info["wanted"] = True
            if info:
                meta[META] = info
        except Exception:
            logger.exception("PRM: 找平台号: a draft job's part could not be put together")
        return meta

    def typed_accounts(self, deal_id) -> list:
        """PRM_DRAFT_CONTEXT (``PrmService._draft_context_meta``): the numbers she typed, not verified yet,
        ``[(platform, number)]`` (XHS / DY; a UID is none)."""
        if not self.on:
            return []
        with self._lock:
            typed = dict(((self._entry(deal_id, make=False) or {}).get("typed")) or {})
        return [(KIND_PLATFORM[k], str(v["no"])) for k, v in typed.items()
                if k in ("xhs", "douyin") and isinstance(v, dict) and v.get("no")]

    @staticmethod
    def wanted_of(meta: dict) -> bool:
        info = (meta or {}).get(META)
        return isinstance(info, dict) and info.get("wanted") is True

    def sent(self, packet: dict, text: str, now: float) -> None:
        """A draft was sent: one whose job carried ``wanted`` and that asks her for an account (ASK_WORDS) marks her
        deal asked (``asked_her``, ASKED_EVENT): no job asks again.  Never raises."""
        if not self.on or not (packet.get("meta") or {}).get(WANTED):
            return
        try:
            if not any(word in str(text or "") for word in ASK_WORDS):
                return
            with self._lock:
                entry = self._entry(packet["deal_id"])
                if entry.get("asked_her"):
                    return
                entry["asked_her"] = now
                self._save()
            self._service.store.add_event(packet["deal_id"], packet["party_id"], ASKED_EVENT, {"packet": packet["id"]},
                                          actor="system", now=now)
            logger.info("PRM: 找平台号: deal %d: a draft that asks her for her account went out (not asked again)",
                        packet["deal_id"])
        except Exception:
            logger.exception("PRM: 找平台号: a sent draft could not be noted")

    # ── her lines (PrmService._take) ──────────────────────────────────────

    def heard(self, msg: dict, party: dict, line: str, *, side: bool = False, boss: bool = False) -> None:
        """A line of hers (or her side's) in a chat the bot drafts for: the accounts she typed (``premise.accounts_in``)
        kept with their source (``typed``; only while the bot knows none of hers), the profile links in it (a plain
        shared link, or the link items of a 聊天记录: their platform, title, a 小红书 user id) and her WeChat name kept
        as names to search by.  A boss's line: nothing.  Never raises."""
        if not self.on or boss:
            return
        try:
            store = self._service.store
            now = self._clock()
            deal = store.deal_of(party["id"], now)
            profiles = []
            plain = edge_text.profile_of(msg)
            if plain is not None:
                profiles.append(plain)
            record = edge_text.record_of(msg)
            for item in (record or {}).get("items") or []:
                if isinstance(item, dict) and isinstance(item.get("profile"), dict):
                    profiles.append(item["profile"])
            accounts = premise.accounts_in(line) if not self.known(deal, party) else {}
            shown = "" if side else " ".join(str(msg.get("sender_name") or "").split())[:40]
            with self._lock:
                entry = self._entry(deal["id"])
                names = [n for n in entry.get("names") or [] if isinstance(n, dict)]
                for p in profiles:
                    name = usable_name(profile_links.title_name(p.get("title")))
                    if name and all(platforms.find_key(n.get("name")) != platforms.find_key(name) for n in names):
                        names.append({"name": name, "platform": str(p.get("platform") or ""), "at": now,
                                      **({"id": p["id"]} if p.get("id") else {})})
                entry["names"] = names[-NAMES_KEPT:]
                if shown:
                    entry["shown"] = shown
                typed = dict(entry.get("typed") or {})
                new = []
                for kind, values in accounts.items():
                    value = values[-1]
                    if not platforms.creator_account_ok(value) or str((typed.get(kind) or {}).get("no")) == value:
                        continue
                    typed[kind] = {"no": value, "at": now, "side": bool(side)}
                    new.append(kind)
                if typed:
                    entry["typed"] = typed
                self._save()
            for kind in new:
                store.add_event(deal["id"], party["id"], TYPED_EVENT,
                                {"kind": kind, "tail": tail(typed[kind]["no"]), "side": bool(side)}, actor="system",
                                now=now)
            if new or profiles:
                logger.info("PRM: 找平台号: deal %d: %d account(s) typed, %d profile link(s) in her line", deal["id"],
                            len(new), len(profiles))
        except Exception:
            logger.exception("PRM: 找平台号: her line could not be looked at")

    # ── the sweep (PrmService.tick) ───────────────────────────────────────

    def names(self, deal: dict, party: dict, entry: dict) -> list:
        """The names to search her by, in order, ``[(from, name)]``: (a) the groups linked to her deal by their name
        (``BossGroups.title_names``), (b) her profile links' titles, (c) only without either, her WeChat display name,
        else her 称呼; each usable (``usable_name``) and once."""
        out: list = []

        def add(source: str, name) -> None:
            name = usable_name(name)
            if name and all(platforms.find_key(n) != platforms.find_key(name) for _, n in out):
                out.append((source, name))

        try:
            for name in self._service.boss_groups.title_names(deal["id"]):
                add(FROM_TITLE, name)
        except Exception:
            logger.exception("PRM: 找平台号: the names of deal %d's groups could not be read", deal["id"])
        for item in entry.get("names") or []:
            if isinstance(item, dict):
                add(FROM_LINK, item.get("name"))
        if not out:
            add(FROM_NAME, entry.get("shown") or party.get("name"))
        return out

    def _due(self, deal_id: str, entry: dict, now: float) -> Optional[dict]:
        """What to look up for this deal now: ``{"searches", "key", "how"}``, or None (nothing: her account known, she
        is not an active creator, no usable name, every name looked up lately)."""
        store = self._service.store
        deal = store.deal(int(deal_id))
        party = store.party(deal["party_id"]) if deal else None
        if not deal or not party or not party.get("active"):
            return None
        if now - float(entry.get("noted") or 0) > NOTED_DAYS * 86400:
            return None
        if self.known(deal, party):
            return None
        looked, retry = entry.get("looked") or {}, entry.get("retry") or {}

        def free(key: str) -> bool:
            return (now - float(looked.get(key) or -AGAIN_SEC) >= AGAIN_SEC
                    and float(retry.get(key) or 0) <= now)

        typed = entry.get("typed") or {}
        for kind in KINDS:
            item = typed.get(kind)
            if not isinstance(item, dict):
                continue
            key = f"{kind}:{str(item.get('no') or '').casefold()}"
            if free(key):
                return {"searches": [{"platform": KIND_PLATFORM[kind], "query": str(item["no"]),
                                      "by": KIND_BY[kind]}], "key": key, "how": {"typed": kind}}
        if typed:
            return None                                # (a number she typed: no search by name)
        # (PRM_ACCOUNT_CARD, 2026-12-02: no new search by name on a platform her card has a usable entry for)
        card = card_use.covered(card_use.entries(self._service, party["id"]) or [])
        wanted = [p for p in platforms.FIND_PLATFORMS if LINK_PLATFORM.get(p) not in card]
        if not wanted:
            return None
        for source, name in self.names(deal, party, entry):
            key = "name:" + platforms.find_key(name) + ("" if len(wanted) == len(platforms.FIND_PLATFORMS)
                                                         else ":" + "+".join(wanted))
            if free(key):
                return {"searches": [{"platform": p, "query": name, "by": "name"} for p in wanted],
                        "key": key, "how": {"from": source, "name": name}}
        return None

    def sweep(self, now: Optional[float] = None) -> Optional[int]:
        """One round when due (ROUND_SEC): a job nobody answered in WAIT_SEC cancelled; then, at most one job a GAP_SEC
        and never while one is in flight or after a stop that holds for all (``pause``), one look-up for the first noted
        deal that has one due (``_due``).  Old deals' notes and old questions forgotten.  Returns the job's id when one
        was queued.  Never raises."""
        if not self.on:
            return None
        now = self._clock() if now is None else now
        if self._last and now - self._last < ROUND_SEC:
            return None
        self._last = now
        try:
            if not self._service.admin_chat_ok():
                if "admin" not in self._said:
                    self._said.add("admin")
                    logger.info("PRM: 找平台号: there is no admin's own chat to ask (ADMIN_WXID): nothing is looked up")
                return None
            with self._lock:
                state = self._load()
                self._forget(state, now)
                job = state.get("job")
                if job:
                    if now - float(job.get("at") or now) < WAIT_SEC:
                        return None
                    self._service._relay.store.cancel(int(job["id"]), now)
                    self._stopped(state, job, "error", now)
                    state["job"] = None
                    self._save()
                    logger.warning("PRM: 找平台号: job #%s had no answer in %d s; cancelled, tried again later",
                                   job.get("id"), WAIT_SEC)
                    return None
                if now < float(state.get("pause") or 0) or now - float(state.get("queued_at") or 0) < GAP_SEC:
                    return None
                order = sorted(state["deals"].items(), key=lambda kv: float(kv[1].get("noted") or 0))
                idle = False
                for deal_id, entry in order:
                    if (float(entry.get("idle") or 0) >= float(entry.get("noted") or 0)
                            and now - float(entry["idle"]) < IDLE_SEC):
                        continue                       # (nothing to look up a moment ago, no job of hers since)
                    due = self._due(deal_id, entry, now)
                    if due is not None:
                        entry.pop("idle", None)
                        return self._queue(state, int(deal_id), due, now)
                    entry["idle"] = now
                    idle = True
                if idle:
                    self._save()
        except Exception:
            logger.exception("PRM: 找平台号: the round failed; again in %d s", ROUND_SEC)
        return None

    def _forget(self, state: dict, now: float) -> None:
        for key in [k for k, e in state["deals"].items()
                    if now - float(e.get("noted") or 0) > max(AGAIN_SEC, NOTED_DAYS * 86400) * 4
                    and not e.get("asked") and not e.get("no")]:
            del state["deals"][key]
        for key in [k for k, q in state["questions"].items() if now - float(q.get("at") or 0) > QUESTION_DAYS * 86400]:
            del state["questions"][key]

    def _queue(self, state: dict, deal_id: int, due: dict, now: float) -> int:
        job_id = queue_find(self._service._relay, CHAT, due["searches"])
        state["job"] = {"id": int(job_id), "deal": deal_id, "key": due["key"], "how": due["how"],
                        "searches": due["searches"], "at": now}
        state["queued_at"] = now
        self._save()
        logger.info("PRM: 找平台号: job #%d looks deal %d up in 聚水潭 (%s, %d search(es))", job_id, deal_id,
                    "a number she typed" if "typed" in due["how"] else f"by name, {due['how']['from']}",
                    len(due["searches"]))
        return int(job_id)

    def _stopped(self, state: dict, job: dict, verdict: str, now: float) -> None:
        entry = self._entry(job["deal"])
        if entry is None:
            return
        entry.setdefault("retry", {})[job["key"]] = now + RETRY_SEC
        if verdict in platforms.FIND_HALTS or verdict == "old_worker":
            state["pause"] = now + RETRY_SEC

    # ── the worker's answer (PrmService.on_result) ────────────────────────

    def on_result(self, job: dict, meta: dict) -> bool:
        """The worker's answer to a look-up: every search answered → looked (AGAIN_SEC); one stopped → tried again after
        RETRY_SEC (one that holds for all pauses every look-up); the candidates not asked about yet → the admin's
        question (``_ask``); nothing found → ``wanted``.  An earlier job's late answer counts for nothing."""
        status = job["status"]
        if status in ("pending", "running"):
            return True
        if not self.on:
            return True
        now = self._clock()
        with self._lock:
            state = self._load()
            mine = state.get("job")
            if not mine or int(mine.get("id") or 0) != int(job["id"]):
                return True
            state["job"] = None
            result, verdict = read_find(job, mine["searches"])
            if result is None:
                self._stopped(state, mine, verdict, now)
                self._save()
                logger.warning("PRM: 找平台号: job #%d found nothing (%s); tried again in %d s", job["id"], verdict,
                               RETRY_SEC)
                return True
            stops = [s["stopped"]["verdict"] for s in result["searches"] if s.get("stopped")]
            entry = self._entry(mine["deal"])
            if stops:
                self._stopped(state, mine, next((v for v in stops if v in platforms.FIND_HALTS), stops[0]), now)
            else:
                entry.setdefault("looked", {})[mine["key"]] = now
                entry.get("retry", {}).pop(mine["key"], None)
            candidates = [c for s in result["searches"] for c in s["candidates"]]
            asked = self._ask(state, mine, candidates, now)
            if asked:
                entry.pop("wanted", None)              # (a question is open: the admin first, she is not asked meanwhile)
            elif not stops and not mine["how"].get("typed"):
                deal = self._service.store.deal(int(mine["deal"]))
                refused = set(entry.get("no") or [])
                left = [c for c in candidates if self._key(c) not in refused
                        and not (deal and self._taken(c, deal["party_id"]))]
                # nothing of hers left to ask about (none found, every one refused or another creator's), no question
                # open and no other name of hers still to search: her next draft asks her
                if (not left and not self._open_of(state, mine["deal"])
                        and self._due(str(int(mine["deal"])), entry, now) is None):
                    entry["wanted"] = entry.get("wanted") or now
            self._save()
        logger.info("PRM: 找平台号: job #%d: %d match(es), %d asked about, %s", job["id"], len(candidates), asked,
                    f"stopped ({', '.join(stops)})" if stops else "every search answered")
        return True

    @staticmethod
    def _key(c: dict) -> str:
        return f"{c.get('platform')}:{str(c.get('account') or '').casefold()}"

    def _open_of(self, state: dict, deal_id) -> list:
        return [q for q in state["questions"].values() if q.get("deal") == int(deal_id) and q.get("state") == "open"]

    def _ask(self, state: dict, job: dict, candidates: list, now: float) -> int:
        """The candidates worth a question (not asked about before for her, not refused, not linked to another active
        creator nor to her already), at most NOTICE_MAX, each numbered; one line queued for the admin's chat.  Returns how
        many were asked about."""
        store = self._service.store
        deal = store.deal(int(job["deal"]))
        party = store.party(deal["party_id"]) if deal else None
        if not deal or not party:
            return 0
        entry = self._entry(deal["id"])
        seen = set(entry.get("asked") or []) | set(entry.get("no") or [])
        fresh = []
        for c in candidates:
            key = self._key(c)
            if key in seen or any(self._key(f) == key for f in fresh):
                continue
            links = store.creator_links(account=c["account"])
            platform = LINK_PLATFORM.get(c["platform"], "")
            if any(l.get("platform") == platform and (l["party_id"] == party["id"] or self._active(l["party_id"]))
                   for l in links):
                continue
            fresh.append(c)
        fresh = fresh[:NOTICE_MAX]
        if not fresh:
            return 0
        numbers = []
        for c in fresh:
            n = int(state.get("next") or 1)
            state["next"] = n + 1
            numbers.append(n)
            state["questions"][str(n)] = {"deal": deal["id"], "c": c, "state": "open", "at": now,
                                          "first": None, "how": job["how"]}
        for n in numbers:
            state["questions"][str(n)]["first"] = numbers[0]
        entry["asked"] = [*(entry.get("asked") or []), *(self._key(c) for c in fresh)][-200:]
        self._service.boss_groups.owe(f"account_find:{numbers[0]}", self.ask_text(deal, party, job["how"],
                                                                                  list(zip(numbers, fresh))), TAG)
        return len(fresh)

    def _active(self, party_id) -> bool:
        party = self._service.store.party(int(party_id))
        return bool(party and party.get("active"))

    def _taken(self, c: dict, party_id) -> bool:
        """Is this candidate's account linked to another active creator (never asked about for her: ``_ask``)?"""
        platform = LINK_PLATFORM.get(c.get("platform"), "")
        return any(l.get("platform") == platform and l["party_id"] != int(party_id) and self._active(l["party_id"])
                   for l in self._service.store.creator_links(account=c.get("account")))

    # ── what the admin's chat is told ─────────────────────────────────────

    def _who(self, deal: dict, party: dict) -> str:
        svc = self._service
        name = svc.wechat_review.creator_name(party, deal["id"])
        groups = [r for r in svc.store.boss_groups(("linked",), deal_id=deal["id"]) if str(r.get("name") or "").strip()]
        if groups:
            group = svc.wechat_review.shown(" ".join(str(groups[0]["name"]).split())[:40], party, deal["id"])
            return f"{name}（群「{group}」）"
        return name

    def ask_text(self, deal: dict, party: dict, how: dict, numbered: list) -> str:
        """The question (``service.notice_lines``): who she is (her 称呼 as the admin's chat shows it, the group linked
        to her deal), what was searched, the candidates, one line an answer."""
        from .service import notice_lines               # (the service imports this module)
        who = self._who(deal, party)
        points = [candidate_line(n, c) for n, c in numbered]
        first = numbered[0][0]
        if how.get("typed"):
            kind = how["typed"]
            typed = ((self._entry(deal["id"]) or {}).get("typed") or {}).get(kind) or {}
            head = HEAD_TYPED.format(who=who, label=KIND_LABELS.get(kind, "平台号"), tail=tail(typed.get("no")))
        else:
            name = self._service.wechat_review.shown(str(how.get("name") or ""), party, deal["id"])
            said = {FROM_TITLE: f"按群名里她的名字「{name}」", FROM_LINK: f"按她分享的主页的名字「{name}」"}.get(
                how.get("from"), f"按她的微信名「{name}」")
            head = (HEAD_ONE if len(numbered) == 1 else HEAD_MANY).format(who=who, how=said, n=len(numbered))
        if len(numbered) == 1:
            answers = (YES_ONE.format(n=first), NO_ONE.format(n=first))
        else:
            answers = (YES_MANY.format(n=first), NO_MANY.format(nums=" ".join(str(n) for n, _ in numbered)))
        return notice_lines(head, points, answers)

    # ── the admin's answers (src/admin.py ``_command``) ───────────────────

    def admin_command(self, text, msg: Optional[dict] = None) -> Optional[Callable[[], str]]:
        """The command ``text`` is (``run()`` answers it), or None (it goes on as it is): only typed text in the admin's
        own one-to-one chat, written lately, runs one (a voice message or a quote is told to type it, an old line that
        it was too old; anybody else's: nothing); without ``msg`` (the relay asking whether a line is a command) only the
        words count."""
        if not self.on:
            return None
        from .admin_commands import message_age, message_how
        how = message_how(msg, self._admin, self._service.store)
        if how is None:
            return None
        content = str(text or "")
        if how == "voice":
            heard = _VOICE.match(content.strip())
            content = heard.group(1).strip().rstrip("。.！!，,、 ") if heard else content
        typed = parse(content)
        if typed is None:
            return None
        verb, numbers, more = typed
        example = f"{verb} {' '.join(str(n) for n in numbers)}"
        age = message_age(msg, self._clock(), getattr(self._service, "_local", None))
        if age is not None:
            logger.info("PRM: 找平台号: an answer read %.0f s after it was written; not acted on", age)
            return lambda: TOO_OLD_TEXT.format(example=example, minutes=max(1, int(round(age / 60))))
        if how:
            template = {"voice": VOICE_TEXT, "quote": QUOTE_TEXT}.get(how, OTHER_TEXT)
            return lambda: template.format(example=example)
        if more:
            return lambda: MORE_TEXT
        if verb == YES and len(numbers) != 1:
            return lambda: ONE_YES_TEXT
        return lambda: self._run(lambda: self.admin_yes(numbers[0]) if verb == YES else self.admin_no(numbers))

    def _run(self, fn: Callable[[], str]) -> str:
        try:
            with self._lock:
                return fn()
        except Exception:
            logger.exception("PRM: 找平台号: the admin's answer failed")
            return ERROR_TEXT

    def _question(self, n: int) -> tuple:
        """``(question, deal, party)`` of a number, or Nones."""
        q = self._load()["questions"].get(str(int(n)))
        if not q:
            return None, None, None
        store = self._service.store
        deal = store.deal(int(q.get("deal") or 0))
        party = store.party(deal["party_id"]) if deal else None
        return q, deal, party

    def admin_yes(self, n: int) -> str:
        """「是这个号 N」: the candidate is her account: ``creator_links`` (SOURCE, the admin), the deal's EVENT, ``typed`` /
        ``wanted`` dropped."""
        q, deal, party = self._question(n)
        if q is None or deal is None or party is None:
            return f"没有编号 {n} 的平台号问题（过了 {QUESTION_DAYS} 天的也不在了）"
        c = q["c"]
        label = f"{PLATFORM_LABELS.get(c['platform'], '')}号 {tail(c['account'])}" + (
            f"（UID {tail(c['uid'])}）" if c.get("uid") else "")
        name = self._service.wechat_review.creator_name(party, deal["id"])
        if q.get("state") == "yes":
            return f"{n} 已经记到{name}的合作单上了"
        if not party.get("active"):
            return f"没记：达人「{name}」已经停用了"
        store = self._service.store
        platform = LINK_PLATFORM.get(c["platform"], "dy")
        others = [l for l in store.creator_links(account=c["account"])
                  if l.get("platform") == platform and l["party_id"] != party["id"] and self._active(l["party_id"])]
        if others:
            owner = store.party(others[0]["party_id"]) or {}
            return (f"没记：{label} 已经关联在达人「{self._service.wechat_review.creator_name(owner)}」上了："
                    "要改请到控制台")
        now = self._clock()
        store.add_creator_link(party["id"], c["account"], platform=platform, uid=c.get("uid") or "",
                               uid_source=UID_SOURCE if c.get("uid") else "", nickname=c.get("nickname") or "",
                               source=SOURCE, confirmed_by=ACTOR, now=now)
        store.add_event(deal["id"], party["id"], EVENT,
                        {"platform": platform, "tail": tail(c["account"]), "uid_tail": tail(c.get("uid")),
                         "question": int(n), "typed": bool(q["how"].get("typed")),
                         "from": str(q["how"].get("from") or "")}, actor=ACTOR, now=now)
        q["state"], q["answered_at"] = "yes", now
        entry = self._entry(deal["id"])
        entry.pop("wanted", None)
        entry.pop("typed", None)
        no = set(entry.get("no") or [])
        no.discard(self._key(c))
        entry["no"] = sorted(no)
        self._save()
        if platform == "dy":
            from .service import creator_ids_notice      # (her sample order's 抖音号 another one: the deal says so)
            creator_ids_notice(store, deal["id"], now)
        logger.info("PRM: 找平台号: question %d: the admin says %s is hers; linked to deal %d", n, tail(c["account"]),
                    deal["id"])
        return f"好的，记到{name}的合作单上了：{label}。以后起草、建寄样单、口令都用这个号"

    def admin_no(self, numbers: list) -> str:
        """「不是这个号 N …」: each candidate remembered as not hers (never asked again); one she typed is no longer told."""
        state = self._load()
        missing, done, kept = [], [], []
        for n in numbers:
            q, deal, party = self._question(n)
            if q is None or deal is None:
                missing.append(str(n))
                continue
            if q.get("state") == "yes":
                kept.append(str(n))
                continue
            entry = self._entry(deal["id"])
            key = self._key(q["c"])
            entry["no"] = sorted(set(entry.get("no") or []) | {key})
            kind = q["how"].get("typed")
            if kind and str(((entry.get("typed") or {}).get(kind) or {}).get("no") or "").casefold() == str(
                    q["c"]["account"] if kind != "uid" else q["c"].get("uid")).casefold():
                (entry.get("typed") or {}).pop(kind, None)
                if not entry.get("typed"):
                    entry.pop("typed", None)
            q["state"], q["answered_at"] = "no", self._clock()
            done.append(str(n))
            siblings = [x for x in state["questions"].values() if x.get("first") == q.get("first")]
            if (not q["how"].get("typed") and siblings and all(x.get("state") == "no" for x in siblings)
                    and party is not None and not self.known(deal, party)):
                entry["wanted"] = entry.get("wanted") or self._clock()
        self._save()
        bits = []
        if done:
            bits.append(f"好的：{'、'.join(done)} 不是她的号，以后不再问" + ("这个号" if len(done) == 1 else "这几个号"))
        if kept:
            bits.append(f"{'、'.join(kept)} 已经记到她的合作单上了：要取消请到控制台这张合作单上「取消关联」")
        if missing:
            bits.append(f"没有编号 {'、'.join(missing)} 的平台号问题")
        if done:
            logger.info("PRM: 找平台号: %d candidate(s) are not hers (the admin)", len(done))
        return "；".join(bits)

    # ── 「做事」这一段 (PRM_TASKS, src/prm/tasks.py): one question about her account, not two ──

    def busy(self, deal_id) -> bool:
        """Is a question about her account open here, or a look-up of hers in flight?  A task then waits for it instead
        of asking its own (its answer is a known account at the task's next round)."""
        if not self.on:
            return False
        with self._lock:
            state = self._load()
            job = state.get("job") or {}
            return bool(self._open_of(state, deal_id)) or int(job.get("deal") or 0) == int(deal_id)

    def note_asked(self, deal_id, candidates: list) -> None:
        """The candidates a task asked the admin about (``tasks.Tasks._gap_text``): never asked about here again."""
        if not self.on:
            return
        with self._lock:
            entry = self._entry(deal_id)
            keys = [self._key(c) for c in candidates if isinstance(c, dict) and c.get("account")]
            entry["asked"] = [*(entry.get("asked") or []), *(k for k in keys if k not in (entry.get("asked") or []))
                              ][-200:]
            self._save()

    # ── clean-up, status ──────────────────────────────────────────────────

    def purge(self, deal_id: int) -> int:
        """8.2 clean-up of a deal: what is kept of her here (names, typed accounts, questions: their nicknames).
        Returns how many were dropped."""
        if not self._service.store.meta_value(STATE):
            return 0
        with self._lock:
            state = self._load()
            dropped = int(state["deals"].pop(str(int(deal_id)), None) is not None)
            for key in [k for k, q in state["questions"].items() if q.get("deal") == int(deal_id)]:
                del state["questions"][key]
                dropped += 1
            if dropped:
                self._save()
        return dropped

    def status(self) -> dict:
        """``{"on", "job", "pause", "questions": {n: state}}`` (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {"questions": {}, "job": None, "pause": 0}
            return {"on": self.on, "job": (state.get("job") or {}).get("id"), "pause": state.get("pause") or 0,
                    "questions": {int(k): q.get("state") for k, q in state["questions"].items()}}
