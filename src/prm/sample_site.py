"""选款网站 on the bot's side (PRM_SAMPLE_SITE_MIN, default off; 2026-11-13).

The site (``sample_site/`` of this repository, deployed by the boss on a public server) lets a creator pick her sample
hats herself and type the receiver.  The bot never talks to the site: the Mac does (``tools/claude_relay/
sample_site.py``; the site cannot reach the Mac, which is behind NAT), asked by relay jobs like every other Mac job.

- 「选款链接 <达人>」 (合作单指令) / the deal action ``site_link``: one draft job with ``meta.site_link``; the Mac makes
  her link on the site and answers with a fixed sentence carrying it (no model).  The draft always waits for a person
  (``LINK_NOTE``), like 「补发货盘」.  Only into her private chat: the link is hers alone, never posted in a group.
- every PRM_SAMPLE_SITE_MIN minutes one job (``meta.op = PULL_OP``) has the Mac take the new submissions (the site
  locks them: she cannot change them any more) and tell the site which ones the bot has stored (``meta.acks``: the
  site then keeps only masked remnants of their receivers).  A submission not acked comes again every round, so none
  is lost; the bot knows each by the site's id (``site_orders``), so none is taken twice.
- each submission becomes one job (``meta.op = ORDER_OP``, her codes, the receiver with the phone as 〈手机N〉, her
  抖音号); the Mac answers with a previewed ``jst.sample_order`` and a 选款单 for the operators, and the bot keeps it as
  a draft of its own in 待审批 (no job of hers: nothing she writes puts it out of date).  **No photo check**
  (``picked``): she picked our own codes in our own catalogue, there is no screenshot to tell a hat from, so
  PRM_DRAFT_CONTEXT's 对图 does not apply to these orders (approving, 重新预览, the Mac's gate all skip it).
  批准并执行 makes the order and audits it (the Mac's plan ``("create", "audit")``); PRM_SAMPLE_SITE_AUTO=on approves a
  ready one by itself.
- a general link's submission (the boss posted the link; whoever opened it typed a 抖音号) goes to the registered
  creator known by that 抖音号 (the 达人名单, her links, her verified sample orders).  **Nobody checked who typed it**
  (security review 2026-11-13 #1: anyone holding the link can type a creator's public 抖音号 and their own address),
  so its draft always needs a person (``GENERAL_NOTE`` on the card, ``needs_attention``) and is NEVER approved by
  itself, whatever PRM_SAMPLE_SITE_AUTO says.  Nobody on the list: it waits on the site and every round looks again
  (register her / link her 抖音号 and it goes on by itself); the admin hears of such submissions in one digest at
  most every ``DIGEST_SEC`` (never one message each, never more of what was typed than a few short 抖音号), and one
  nobody claimed within PRM_SAMPLE_SITE_UNMATCHED_DAYS is given up and acked, so the site drops its receiver
  (review #5: fake submissions must not sit there in full for 90 days, nor ring the admin's phone each).
- PRM_SAMPLE_SITE_TIERS (2026-11-18, default off; off is exactly as before): a personal link's 「最多选几顶」 follows her
  档位 (src/influencer/tiers.py): 一档「3 款」 3, 二档「问专场」 / 三档「不限」 MAX_HATS (her conditions, 专场 or not and
  which day, are asked first: nothing here can check that, so the console, the admin's answer and the draft's card say
  it, and the draft waits for a person as always); 「无销售数据」 or no 档位 known: no link at all, refused on the spot
  saying what is missing (``tier_of``).  Where her 档位 comes from: the Mac's edge PRM has its 达人名单 look them up
  (``creator_directory``'s ``tier``, ``PrmService.tiers_looked_up``); a co-pilot bot asks its worker, one account at a
  time (``meta.op = LOOKUP_OP``: the platform and the 抖音号 / 小红书号, nothing else; no model, `jst lookup` read-only
  under the platform CLI lock), on a click (the refusal says to click again in a minute) and slowly in the background
  (``sweep_tiers``), the answer kept in prm.db's ``creator_tiers`` (``on_lookup``).  A general link stays at the Mac's
  default; its order's card says her 档位 (``order_tier``).
"""

from __future__ import annotations

import json
import logging
import re
import threading
from typing import Callable, Optional

from ..influencer.tiers import PLATFORM_LABELS, TIER_ANY, TIER_ASK_LIVE, TIER_NO_SALES, TIER_THREE
from ..influencer.tiers import tier_of as sales_tier
from ..relay.service import job_meta
from ..relay.store import PRM
from . import draft_context, gates, platforms
from .page_alerts import site_reason
from .result import DraftError, parse_draft
from .store import APPROVED, COPILOT, LANE_BUYIN, LANE_SYSTEM, PENDING, SENDING

logger = logging.getLogger(__name__)

PULL_OP = "site_pull"                   # the round's job
ORDER_OP = "site_order"                 # one submission's job (an op: never taken for a draft job of her chat)
SYNC_CHAT = "prm:sample-site"           # the round's chat id: no WeChat chat, no creator, never a draft
LINK = "site_link"                      # a link draft job's meta, its packet's tag, the deal's event
ORDER = "site_order"                    # an order job's meta, its packet's tag (``picked``), the deal's event
FIRST_SEC = 60                          # a bot that never asked: its first round this long after its start
TRIES = 3                               # an order that could not be drafted: tried in this many rounds in a row ...
RETRY_SEC = 3600                        # ... then once in this long
MAX_HATS = 10
LINK_NOTE = "运营要的「选款链接」：这份是我们主动发的，要人看过再发"
# ... one the brain's plan owed (src/prm/plan.py ``later``, ``by`` plan: her draft cannot carry a link, 2026-12-04)
PLAN_LINK_NOTE = "大脑定了要发「选款链接」：机器人照「发选款链接」做的这一份，要人看过再发"
OFF_TEXT = "选款网站没打开（设置里 PRM_SAMPLE_SITE_MIN 是 0）"
GROUP_TEXT = "她现在只能在群里联系：选款链接是她一个人的，不往群里发（私聊能发时再点；要发群里用老板的通用链接）"
NO_PHOTO_CHECK = "她在选款网站上自己点的款，编码是我们目录里的：不用对图"
OLD_WORKER = "Mac 的 worker 还是旧版，不认识选款网站的任务：更新代码、重启 Mac 的 worker"
# A general link's submission: the 抖音号 is whatever the submitter typed (review 2026-11-13 #1)
GENERAL_NOTE = "通用链接来的：抖音号是她自己填的，没核实；先在私聊和她确认收货信息，再批准（这种单不会自动建）"
UNMATCHED_DAYS = 7                      # PRM_SAMPLE_SITE_UNMATCHED_DAYS: nobody on the list for this long: given up, acked
DIGEST_SEC = 6 * 3600                   # the admin hears of unmatched submissions at most this often, in one message
DIGEST_NAMED = 3                        # ... which names at most this many of the 抖音号 typed
DIGEST_CHARS = 24                       # ... each cut to this
GIVEN_UP = "名单里一直没找到这个抖音号的达人，放弃了（网站上的收货信息随后清掉）"
NO_LINK = "选款链接的草稿里没有链接（Mac 的 worker 还是旧版？更新、重启以后再点一次）"
_LINK = re.compile(r"https?://[^\s/]+(?:/[^\s]*)?/[sg]/[A-Za-z0-9_-]{20,}")
_REF = re.compile(r"^p(\d{1,12})$")
_ACCOUNT = re.compile(r"^[0-9A-Za-z_.][0-9A-Za-z_.-]{1,39}$")
_CODE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z_-]{2,63}$")
_KEY = re.compile(r"^[0-9a-f]{32}$")
RECEIVER_LIMITS = (("name", 30), ("phone", 20), ("province", 20), ("city", 20), ("district", 20), ("address", 120))
# PRM_SAMPLE_SITE_TIERS: the 档位 of src/influencer/tiers.py (TIER_*, tier_of), how many hats each lets a link carry,
# its name, and the operators' words
TIER_CAPS = {TIER_THREE: 3, TIER_ASK_LIVE: MAX_HATS, TIER_ANY: MAX_HATS}
TIER_NAMES = {TIER_THREE: "一档「3 款」", TIER_ASK_LIVE: "二档「问专场」", TIER_ANY: "三档「不限」"}
CONDITIONS = "开不开专场、哪天播"
NO_SALES = "她的档位是「无销售数据」（聚水潭里没有她的销售数据）"
NO_TIER = "不知道她的档位（{missing}），不发选款链接：{todo}"
# ... the worker's look-up (a bot whose 达人名单 does not look 档位 up itself: the co-pilot; ``tier_of``, ``sweep_tiers``,
# ``on_lookup``): one account at a time, the answer kept in prm.db's creator_tiers
LOOKUP_OP = platforms.LOOKUP_OP             # "tier_lookup": meta {op, platform, account}, nothing else of her
LOOKUP_CHAT = "prm:tier-lookup"             # its chat id: no WeChat chat, no creator, never a draft
LOOKUP_FRESH_SEC = 24 * 3600                # a 档位 found this long ago is looked up again (the 达人名单's own interval)
LOOKUP_RETRY_SEC = 3600                     # the background asks again after a try that found none this long ago
LOOKUP_AGAIN_SEC = 120                      # ... a click after this long (not_found / wall: LOOKUP_RETRY_SEC)
LOOKUP_GAP_SEC = 60                         # the background queues one look-up this often at most
LOOKUP_WAIT_SEC = 300                       # a look-up nobody answered this long: the worker may not be there
LOOKUP_KEEP_DAYS = 30                       # an account nobody looked up for this long is forgotten
LOOKUP_PAUSING = ("login", "wall", "wrong_account", "unavailable", "invalid", "old_worker")   # everybody's too
# a try that found no 档位: (what is missing, what to do); {who} her account, {message} the worker's words
LOOKUP_PROBLEMS = {
    "not_found": ("聚水潭的达人广场里查不到她的{who}",
                  "核对她的号码（达人名单、寄样单、加微信关联的）；改对了再点「发选款链接」，没改的一小时后再查"),
    "login": ("查档位时聚水潭登录失效", "到 worker 那台电脑的调试 Chrome 里重新登录聚水潭，过两分钟再点「发选款链接」"),
    "wall": ("查档位时聚水潭限流或者要人机验证", "到 worker 那台电脑的调试 Chrome 里看一下；一小时后再点「发选款链接」"),
    "wrong_account": ("worker 那台电脑登录的聚水潭不是它配的子账号", "换回自己的子账号，过两分钟再点「发选款链接」"),
    "unavailable": ("worker 那边查不了聚水潭：{message}", "配好聚水潭的命令行（config.json 的 platforms.jst），过两分钟再点"),
    "invalid": ("worker 那边的聚水潭命令行不认查达人的参数：{message}", "更新 jushuitan-engineering，过两分钟再点"),
    "old_worker": ("worker 还是旧版，不会查档位", "更新 worker 的代码并重启，过两分钟再点「发选款链接」"),
    "error": ("上次没查成：{message}", "过两分钟再点「发选款链接」会再查"),
}
ASK_TIER = "不知道她的档位（{missing}）：点「发选款链接」会先按她的{who} 去聚水潭查（通常一分钟内），查到以后再点一次"
LOOKUP_STARTED = "还不知道她的档位：已经请 worker 按她的{who} 去聚水潭查了（通常一分钟内），查到以后再点一次「发选款链接」"
LOOKUP_RUNNING = "正在按她的{who} 去聚水潭查档位（{sec} 秒前开始），查到以后再点一次「发选款链接」"
LOOKUP_OTHER = "worker 正在查另一位达人的档位（一次只查一位）：过一分钟再点「发选款链接」"
LOOKUP_STUCK = "查档位的任务排了 {min} 分钟还没有结果（worker 不在线？）：worker 在线以后再点「发选款链接」"
NO_NUMBER = ("达人名单、寄样单、加微信关联里都没有她的抖音号 / 小红书号",
             "先在「达人名单」里给她填上抖音号（或者在合作单里关联），再点「发选款链接」会先查她的档位")


def _template(text: str) -> "re.Pattern":
    """A refusal's template (``{who}`` …) as a pattern of the words it gives."""
    return re.compile("^" + re.sub(r"\\\{[a-z]+\\\}", ".*?", re.escape(text)) + "$")


_LOOKING = tuple(_template(t) for t in (LOOKUP_STARTED, LOOKUP_RUNNING, LOOKUP_OTHER, LOOKUP_STUCK))


def looking_up(why) -> bool:
    """Is ``ask_link``'s refusal one that passes once her 档位 is looked up (a look-up started, running, another's, not
    answered yet)?  The brain's owed 选款链接 waits on it (src/prm/plan.py ``_start_later``)."""
    return isinstance(why, str) and any(p.match(why) for p in _LOOKING)


def picked(packet: Optional[dict]) -> bool:
    """Is this draft a 选款网站 order (the creator picked our own codes herself: no photo check)?"""
    return isinstance(((packet or {}).get("meta") or {}).get(ORDER), dict)


def has_link(text) -> bool:
    """Does this draft carry a link of the site (``…/s/<token>``)?  An older Mac worker does not know ``meta.site_link``
    and lets the model write something: such a draft is none (``PrmService.on_result``)."""
    return bool(_LINK.search(str(text or "")))


def ref_party(ref) -> Optional[int]:
    """The party a link's ``ref`` names (``p<party id>``, the Mac's ``party_ref``), or None."""
    m = _REF.match(str(ref or ""))
    return int(m.group(1)) if m else None


def _line(value, limit: int) -> str:
    return re.sub(r"[\x00-\x1f\x7f]", " ", value if isinstance(value, str) else "").strip()[:limit]


def tier_line(tier, label="", most=None) -> str:
    """PRM_SAMPLE_SITE_TIERS: what a link made by her 档位 allows (``most`` hats, the 档位's own number when not given),
    for the operators (the console, the admin's answer, the link draft's card); "" for a 档位 that gives no link."""
    cap = TIER_CAPS.get(tier) if isinstance(tier, str) else None
    if not cap:
        return ""
    most = most if isinstance(most, int) and not isinstance(most, bool) and 1 <= most <= cap else cap
    label = _line(label, 60)
    head = f"按档位：她是{TIER_NAMES[tier]}" + (f"，{label}" if label else "") + f"；链接最多选 {most} 顶"
    if cap < MAX_HATS:
        return head
    return head + ("（想选多少选多少）" if most == MAX_HATS else "") + f"，发之前先和她说定条件（{CONDITIONS}）"


def link_card(asked) -> tuple:
    """A link draft's card (``PrmService.on_result``): ``(its 档位's line, whether it is 要注意)`` for a link made by
    her 档位 (``meta.site_link.tier``): a 10-hat link (二档 / 三档) is, her conditions first; ``("", False)`` without."""
    line = tier_line(asked.get("tier"), asked.get("label"), asked.get("max")) if isinstance(asked, dict) else ""
    return line, bool(line) and TIER_CAPS.get(asked.get("tier")) == MAX_HATS


def link_note(asked) -> str:
    """A link draft's note on its card and deal (``gap_notes``): LINK_NOTE, and the 档位 the link was made by
    (``meta.site_link.tier``, PRM_SAMPLE_SITE_TIERS on); without one LINK_NOTE alone, as before."""
    line = tier_line(asked.get("tier"), asked.get("label"), asked.get("max")) if isinstance(asked, dict) else ""
    note = PLAN_LINK_NOTE if isinstance(asked, dict) and asked.get("by") == "plan" else LINK_NOTE
    return f"{note}；{line}" if line else note


def check_pull(value) -> dict:
    """The Mac's answer to a round, checked field by field (``ValueError`` when it is not one): ``{"acked": [ids],
    "submissions": [{"id", "ref", "kind", "account", "items": [{"sku", "name", "colour", "size", "image"}],
    "receiver": {…}, "purged"}], "stopped": None | {"verdict", "message"}}``."""
    if not isinstance(value, dict) or value.get("op") != PULL_OP:
        raise ValueError("not a site_pull answer")
    stopped = None
    if isinstance(value.get("stopped"), dict):
        stopped = {"verdict": _line(value["stopped"].get("verdict"), 30) or "error",
                   "message": _line(value["stopped"].get("message"), 300)}
    acked = [i for i in value.get("acked") or [] if isinstance(i, int) and not isinstance(i, bool) and i > 0][:1000]
    out = []
    for raw in (value.get("submissions") if isinstance(value.get("submissions"), list) else [])[:500]:
        if not isinstance(raw, dict) or isinstance(raw.get("id"), bool) or not isinstance(raw.get("id"), int) \
                or raw["id"] <= 0:
            continue
        items = []
        for item in (raw.get("items") if isinstance(raw.get("items"), list) else [])[:MAX_HATS]:
            if isinstance(item, dict) and _CODE.match(str(item.get("sku") or "")):
                image = str(item.get("image") or "")
                items.append({"sku": str(item["sku"]), "name": _line(item.get("name"), 60),
                              "colour": _line(item.get("colour"), 60), "size": _line(item.get("size"), 60),
                              "image": image if _KEY.match(image) else ""})
        receiver = raw.get("receiver") if isinstance(raw.get("receiver"), dict) else {}
        account = str(raw.get("account") or "").strip()
        out.append({"id": raw["id"], "ref": _line(raw.get("ref"), 64),
                    "kind": "general" if raw.get("kind") == "general" else "personal",
                    "account": account if _ACCOUNT.match(account) else "", "items": items,
                    "receiver": {key: _line(receiver.get(key), limit) for key, limit in RECEIVER_LIMITS},
                    "purged": raw.get("purged") is True})
    return {"acked": acked, "submissions": out, "stopped": stopped}


class SampleSite:
    """The 选款网站's links, rounds and orders (see the module's doc).  ``service``: the PrmService (its store, relay,
    clock, where a creator is reached, the approval of a platform draft)."""

    def __init__(self, service, config=None):
        self._svc = service
        try:
            self._sec = max(0, int(getattr(config, "prm_sample_site_min", 0) or 0)) * 60
        except (TypeError, ValueError):
            self._sec = 0
        self._auto = getattr(config, "prm_sample_site_auto", "off") == "on"
        self._tiers = getattr(config, "prm_sample_site_tiers", "off") == "on"     # (PRM_SAMPLE_SITE_TIERS)
        try:
            days = int(getattr(config, "prm_sample_site_unmatched_days", UNMATCHED_DAYS) or UNMATCHED_DAYS)
        except (TypeError, ValueError):
            days = UNMATCHED_DAYS
        self._unmatched_sec = max(1, min(days, 90)) * 86400
        self._lock = threading.RLock()          # one round queued or applied at a time
        self._lookup_next = 0.0                 # PRM_SAMPLE_SITE_TIERS: the background's next look-up not before this
        self._lookup_pause = 0.0                # ... nor before this (a stop that holds for everybody)
        # ... one look-up queued at a time, by a click (under PrmService._handle_lock) or the background; nothing else
        # is locked while it is held
        self._lookup_lock = threading.Lock()

    @property
    def enabled(self) -> bool:
        return self._sec > 0

    @property
    def tiers(self) -> bool:
        """PRM_SAMPLE_SITE_TIERS on (and the site on): a personal link's 「最多选几顶」 follows her 档位."""
        return self._tiers and self.enabled

    def status(self) -> dict:
        """For the console's snapshot: the switch, how the last round went, the submissions nobody's yet; ``tiers``
        True only with PRM_SAMPLE_SITE_TIERS on (each deal then has its ``site_tier``: ``tier_out``)."""
        store = self._svc.store
        try:
            last = json.loads(store.meta_value("site_status") or "null")
        except ValueError:
            last = None
        return {"min": self._sec // 60, "auto": self._auto, "last": last if isinstance(last, dict) else None,
                "unmatched": [{"id": r["id"], "account": r["account"], "hats": r["hats"], "at": r["created_at"]}
                              for r in store.site_orders("unmatched", limit=20)],
                "failed": [{"id": r["id"], "party_id": r["party_id"], "why": r["why"], "tries": r["tries"]}
                           for r in store.site_orders("failed", limit=20)],
                **({"tiers": True} if self.tiers else {})}

    # ── 档位 (PRM_SAMPLE_SITE_TIERS) ─────────────────────────────────────────

    def _roster(self) -> tuple:
        """The 达人名单's rows (``creator_directory``) and "" — or None and what stands in the way."""
        directory = self._svc.creator_directory
        if directory is None:
            return None, "这台电脑没有达人名单"
        try:
            return [r for r in directory() or [] if isinstance(r, dict)], ""
        except Exception:
            logger.exception("PRM: the creator list could not be read for a 选款链接's 档位")
            return None, "达人名单读不了"

    def _context(self) -> dict:
        """What ``tier_of`` reads, once for many creators (the console's snapshot): the 达人名单 (``_roster``), and on a
        bot whose list does not look 档位 up itself who else has each account (``PrmService._hand_index``) and the
        look-up job in flight."""
        svc = self._svc
        rows, missing = self._roster()
        ctx = {"rows": rows, "missing": missing, "owners": {}, "open": None, "now": svc._clock()}
        if not getattr(svc, "tiers_looked_up", False):
            try:
                ctx["owners"] = svc._hand_index()["keys"]
            except Exception:
                logger.exception("PRM: who has which account could not be read for a 选款链接's 档位")
            ctx["open"] = svc._relay.store.latest_open(LOOKUP_CHAT)
        return ctx

    def tier_of(self, party: dict, ctx: Optional[dict] = None) -> dict:
        """Her 档位 and what a 选款链接 of hers may carry: ``{"tier", "label", "max", "say", "why", "missing", "ask"}``.
        ``max``: 3 (一档) or MAX_HATS (二档 / 三档: her conditions are asked first) with ``say`` the operators' words
        (``tier_line``); 0 (no link now) with ``why`` the refusal (what is missing, ``missing``, and what to do), and
        ``ask`` True when a click looks it up first (``number``: the account).  Where the 达人名单 looks 档位 up itself
        (``PrmService.tiers_looked_up``: the Mac's PRM over the edge) its row of her wxid says (``_listed_tier``);
        elsewhere (the co-pilot) the worker's look-ups do (``_worker_tier``).  ``ctx``: ``_context()`` read once."""
        ctx = ctx if ctx is not None else self._context()
        if getattr(self._svc, "tiers_looked_up", False):
            return self._listed_tier(party, ctx["rows"], ctx["missing"])
        return self._worker_tier(party, ctx)

    def _found(self, tier: str, label: str) -> Optional[dict]:
        """A 档位 found (``tier_of``'s answer), or None for none."""
        out = {"tier": tier, "label": label, "max": 0, "say": "", "why": "", "missing": "", "ask": False}
        if tier in TIER_CAPS:
            return {**out, "max": TIER_CAPS[tier], "say": tier_line(tier, label)}
        if tier == TIER_NO_SALES:
            return {**out, "why": f"{NO_SALES}：按规则不寄样，不发选款链接", "missing": NO_SALES}
        return None

    def _listed_tier(self, party: dict, rows: Optional[list], missing: str) -> dict:
        """The 达人名单's 档位 of her wxid (src/influencer/tiers.py looked it up from 聚水潭: the edge's list)."""
        row = None if rows is None else next((r for r in rows if str(r.get("wxid") or "") == party["wxid"]), None)
        tier = str((row or {}).get("tier") or "").strip()
        label = _line((row or {}).get("sales_label"), 60)
        found = self._found(tier, label)
        if found is not None:
            return found
        todo = "看日志，名单能读了再发"                     # (rows None: ``missing`` is the roster's own)
        if rows is None:
            pass
        elif row is None:
            missing, todo = "达人名单里没有她，或者停用了", "先在「达人名单」里加上她、填好抖音号，等名单查到她的档位再发"
        elif tier:
            missing, todo = f"达人名单里她的档位「{_line(tier, 20)}」认不出", "等名单重查到档位再发"
        elif not str(row.get("platform_no") or "").strip():
            missing, todo = "达人名单里没填她的抖音号 / 小红书号", "先在「达人名单」里填上，等名单查到她的档位再发"
        elif row.get("profile_checked_at") is None:
            missing, todo = "达人名单还没查过她的档位", "名单在后台按号码从聚水潭查（一分钟查一位），等名单里显示出档位再发"
        else:
            note = _line(row.get("profile_note"), 80)
            missing = "达人名单没查到她的档位" + (f"：{note}" if note else "")
            todo = "核对名单里她的号码；查不到的一小时后再查，查到了再发"
        return {"tier": tier, "label": label, "max": 0, "say": "", "why": NO_TIER.format(missing=missing, todo=todo),
                "missing": missing, "ask": False}

    def numbers(self, party: dict, ctx: dict) -> list:
        """Her accounts a 档位 can be looked up by, ``[(platform, account)]``, best first: the 达人名单 row's (DY / XHS),
        then what the PRM knows (``draft_context.accounts_of``: the 抖音号 of her verified sample orders and of her links,
        her 小红书 links); well-formed, each once (any case), none another active creator has too."""
        svc = self._svc
        found = [(str(r.get("platform") or ""), str(r.get("platform_no") or "")) for r in ctx.get("rows") or []
                 if str(r.get("wxid") or "") == party["wxid"]]
        deal = svc.store.deal_of(party["id"], ctx["now"])
        found += draft_context.accounts_of(svc.store, party, svc._creator_ids(deal["id"]))
        out, seen = [], set()
        for platform, number in found:
            platform, number = str(platform or "").strip().upper(), str(number or "").strip()
            key = (platform, number.lower())
            if platform not in platforms.LOOKUP_PLATFORMS or not platforms.creator_account_ok(number) or key in seen:
                continue
            seen.add(key)
            if not (ctx["owners"].get(key) or set()) - {party["wxid"]}:
                out.append((platform, number))
        return out

    def _worker_tier(self, party: dict, ctx: dict) -> dict:
        """Her 档位 as the worker's look-up of her first account found it (``creator_tiers``): found within
        LOOKUP_FRESH_SEC, it stands; a try that found none, its reason (``LOOKUP_PROBLEMS``) until it may be tried
        again; else (never asked, too old, a failed one due again) ``ask``: a click looks it up first."""
        store, now = self._svc.store, ctx["now"]
        numbers = self.numbers(party, ctx)
        if not numbers:
            return {"tier": "", "label": "", "max": 0, "say": "", "why": NO_TIER.format(missing=NO_NUMBER[0],
                                                                                         todo=NO_NUMBER[1]),
                    "missing": NO_NUMBER[0], "ask": False}
        platform, account = numbers[0]
        who = f"{PLATFORM_LABELS.get(platform, platform)}号 {account}"
        row = store.creator_tier(platform, account) or {}
        if row.get("tier_at") is not None and now - float(row["tier_at"]) < LOOKUP_FRESH_SEC:
            found = self._found(str(row.get("tier") or ""), _line(row.get("label"), 60))
            if found is not None:
                return found
        verdict = str(row.get("verdict") or "")
        missing = "还没查过"
        if row.get("tier_at") is not None:
            missing = f"上次查是 {max(1, int((now - float(row['tier_at'])) // 86400))} 天前，要重查"
        if verdict and verdict != "ok" and row.get("checked_at") is not None:
            what, todo = LOOKUP_PROBLEMS.get(verdict, LOOKUP_PROBLEMS["error"])
            missing = what.format(who=who, message=_line(row.get("note"), 120) or "没说为什么")
            again = LOOKUP_RETRY_SEC if verdict in ("not_found", "wall") else LOOKUP_AGAIN_SEC
            if now - float(row["checked_at"]) < again:
                return {"tier": "", "label": "", "max": 0, "say": "", "missing": missing, "ask": False,
                        "why": NO_TIER.format(missing=missing, todo=todo)}
        job = ctx.get("open")
        why = ASK_TIER.format(missing=missing, who=who)
        if job is not None and self._for(job, platform, account):
            why = LOOKUP_RUNNING.format(who=who, sec=max(0, int(now - float(job.get("created_at") or now))))
        return {"tier": "", "label": "", "max": 0, "say": "", "why": why, "missing": missing, "ask": True,
                "number": [platform, account]}

    @staticmethod
    def _for(job: dict, platform: str, account: str) -> bool:
        """Is this look-up job of this account?"""
        meta = job_meta(job)
        return (str(meta.get("platform") or "") == platform
                and str(meta.get("account") or "").strip().lower() == account.strip().lower())

    def _look_up(self, platform: str, account: str, now: float) -> str:
        """A click on 「发选款链接」 for a creator whose 档位 is to be looked up: one look-up job (none while another is in
        flight); the refusal that says so (``LOOKUP_STARTED`` / ``_RUNNING`` / ``_OTHER`` / ``_STUCK``)."""
        who = f"{PLATFORM_LABELS.get(platform, platform)}号 {account}"
        with self._lookup_lock:
            job = self._svc._relay.store.latest_open(LOOKUP_CHAT)
            if job is not None:
                waited = max(0.0, now - float(job.get("created_at") or now))
                if waited > LOOKUP_WAIT_SEC:
                    return LOOKUP_STUCK.format(min=int(waited // 60))
                if self._for(job, platform, account):
                    return LOOKUP_RUNNING.format(who=who, sec=int(waited))
                return LOOKUP_OTHER
            self._queue_lookup(platform, account, now)
        return LOOKUP_STARTED.format(who=who)

    def _queue_lookup(self, platform: str, account: str, now: float) -> int:
        """One look-up job (``meta = {"op": LOOKUP_OP, "platform", "account"}``: no party, so a worker from before it
        fails it as a job without a creator: ``on_lookup`` says the worker is too old)."""
        svc = self._svc
        _, job_id = svc._relay.submit(LOOKUP_CHAT, LOOKUP_CHAT, "查达人档位", kind=PRM,
                                      meta={"op": LOOKUP_OP, "platform": platform, "account": account}, fresh=True,
                                      input_closed=True)
        svc.store.save_creator_tier(platform, account, job_id=job_id, asked_at=now)
        self._lookup_next = now + LOOKUP_GAP_SEC
        logger.info("PRM: job #%d looks a 档位 up in 聚水潭 (%s)", job_id, platform)
        return job_id

    def sweep_tiers(self) -> Optional[int]:
        """PRM_SAMPLE_SITE_TIERS on a bot whose 达人名单 does not look 档位 up itself: at most once every
        LOOKUP_GAP_SEC, and never while one is in flight, one look-up for the first active creator with an account
        whose 档位 is due (``_lookup_due``); after a stop that holds for everybody (``LOOKUP_PAUSING``) none for
        LOOKUP_RETRY_SEC.  Accounts nobody looked up for LOOKUP_KEEP_DAYS are forgotten.  Returns the job id when one
        was queued; errors are logged (the sender thread goes on)."""
        svc = self._svc
        if not self.tiers or getattr(svc, "tiers_looked_up", False):
            return None
        now = svc._clock()
        if now < self._lookup_next or now < self._lookup_pause:
            return None
        try:
            with self._lookup_lock:
                if svc._relay.store.latest_open(LOOKUP_CHAT) is not None:
                    return None
                self._lookup_next = now + LOOKUP_GAP_SEC
                svc.store.drop_creator_tiers(now - LOOKUP_KEEP_DAYS * 86400)
                ctx = self._context()
                for party in svc.store.parties():
                    numbers = self.numbers(party, ctx)
                    if numbers and self._lookup_due(svc.store.creator_tier(*numbers[0]), now):
                        return self._queue_lookup(*numbers[0], now)
        except Exception:
            logger.exception("PRM: a 档位 could not be looked up")
        return None

    @staticmethod
    def _lookup_due(row: Optional[dict], now: float) -> bool:
        """Is this account's 档位 to be looked up (again) by the background: never asked; asked LOOKUP_RETRY_SEC ago
        without an answer; found LOOKUP_FRESH_SEC ago; the last try found none LOOKUP_RETRY_SEC ago."""
        if not row:
            return True
        if row.get("checked_at") is None:
            return now - float(row.get("asked_at") or 0) >= LOOKUP_RETRY_SEC
        if row.get("verdict") == "ok":
            return now - float(row.get("tier_at") or row["checked_at"]) >= LOOKUP_FRESH_SEC
        return now - float(row["checked_at"]) >= LOOKUP_RETRY_SEC

    def on_lookup(self, job: dict, meta: dict) -> bool:
        """The worker's answer to a look-up: the 档位 by ``tiers.tier_of`` (the bands it reads) or why none (not in
        聚水潭's 达人广场, a stop of 聚水潭's, a worker too old, a job lost / cancelled / failed), kept in
        ``creator_tiers`` (a found 档位 stays until a later one replaces it); an earlier job's late answer counts
        for nothing.  A stop that holds for everybody pauses the background (``LOOKUP_PAUSING``)."""
        svc, store = self._svc, self._svc.store
        status = job["status"]
        if status in ("pending", "running"):
            return True
        platform, account = str(meta.get("platform") or ""), str(meta.get("account") or "")
        row = store.creator_tier(platform, account)
        if row is None or int(row.get("job_id") or 0) != int(job["id"]):
            return True
        now = svc._clock()
        found, verdict, note = None, "error", ""
        if status == "done":
            try:
                result = platforms.check_lookup_result(json.loads(job.get("result_text") or ""), platform, account)
            except (ValueError, platforms.ActionError):
                result, note = None, "worker 交回的结果读不出来"
            if result is not None and result["stopped"]:
                verdict = result["stopped"]["verdict"]
                verdict = verdict if verdict in LOOKUP_PROBLEMS else "error"
                note = result["stopped"]["message"]
            elif result is not None and not result["found"]:
                verdict = "not_found"
            elif result is not None:
                tier, label = sales_tier(platform, {k: result[k] for k in platforms.LOOKUP_BANDS})
                if tier:
                    found, verdict = {"tier": tier, "label": _line(label, 60), "tier_at": now}, "ok"
                else:
                    note = label
        else:
            from .service import _job_error
            why = {"lost": "worker 失联了", "cancelled": "任务被取消了"}.get(status) or _job_error(job)
            verdict, note = ("old_worker" if "达人编号" in why else "error"), why
        store.save_creator_tier(platform, account, verdict=verdict, note=_line(note, 200), checked_at=now,
                                **(found or {}))
        if verdict in LOOKUP_PAUSING:
            self._lookup_pause = now + LOOKUP_RETRY_SEC
        logger.info("PRM: job #%d: the 档位 look-up (%s) %s", job["id"], platform,
                    f"found {found['tier']}" if found else f"found none ({verdict})")
        return True

    def tier_out(self) -> Optional[Callable]:
        """PRM_SAMPLE_SITE_TIERS: ``party -> tier_of(party)`` for the console's snapshot (each deal's ``site_tier``, the
        「发选款链接」 button's words; never queues a look-up), ``_context()`` read once; None with the switch off."""
        if not self.tiers:
            return None
        ctx = self._context()
        return lambda party: self.tier_of(party, ctx)

    def order_tier(self, party: dict, hats: int) -> str:
        """A general link's order (PRM_SAMPLE_SITE_TIERS): her 档位 for the card's reason line.  Never refuses (nor looks
        anything up: the background does): the general link's limit is the Mac's default, a person looks at the order
        anyway (``GENERAL_NOTE``)."""
        tier = self.tier_of(party)
        if tier["max"]:
            name = TIER_NAMES[tier["tier"]] + (f"，{tier['label']}" if tier["label"] else "")
            if tier["max"] < MAX_HATS:
                more = f"，比档位多：批之前先和她确认寄哪 {tier['max']} 顶" if hats > tier["max"] else ""
                return f"按档位：她是{name}；最多寄 {tier['max']} 顶，这份选了 {hats} 顶{more}"
            return (f"按档位：她是{name}；可以选到 {tier['max']} 顶（通用链接是统一的上限），这份选了 {hats} 顶；"
                    f"要多选，先问清条件（{CONDITIONS}）再给她发专属链接")
        if tier["tier"] == TIER_NO_SALES:
            return f"按档位：{NO_SALES}：按规则不寄样，批之前先想好"
        return f"按档位：不知道她的档位（{tier['missing']}）：批之前先核对"

    # ── 「选款链接」 ─────────────────────────────────────────────────────────

    def ask_link(self, deal_id, most=None, actor: str = "console") -> dict:
        """One draft job that makes her link on the site and sends it in a fixed sentence (``meta.site_link``:
        ``{"by", "max"?, "ask_account"}``; ``most``: how many hats she may pick, 1–10, None: the Mac's default).
        ``{"ok": True, "job"}``, or ``{"ok": False, "error"}`` saying why not.  PRM_SAMPLE_SITE_TIERS on: her 档位
        (``tier_of``) sets ``max`` (a ``most`` above it is refused, one below it kept) and goes with it (``tier``,
        ``label``: the draft's card says it); without a 档位 that allows one, no link (the answer adds ``tier``,
        ``max``, ``say``); one to be looked up first (``ask``: the co-pilot's worker): one look-up job and no link,
        the refusal says to click again in a minute (``_look_up``)."""
        svc = self._svc
        if not self.enabled:
            return {"ok": False, "error": OFF_TEXT}
        if most is not None and (isinstance(most, bool) or not isinstance(most, int) or not (1 <= most <= MAX_HATS)):
            return {"ok": False, "error": f"最多选几顶要是 1–{MAX_HATS} 的整数"}
        try:
            deal = svc.store.deal(int(deal_id))
        except (TypeError, ValueError):
            deal = None
        party = svc.store.party(deal["party_id"]) if deal else None
        if deal is None or party is None:
            return {"ok": False, "error": "没有找到这个合作单"}
        tier = self.tier_of(party) if self._tiers else None      # (the 达人名单 read before the lock is taken)
        with svc._handle_lock:
            now = svc._clock()
            deal = svc.store.deal_of(party["id"], now)
            chat, group, _ = svc._reaching(party, made=True, deal=deal)
            why = self._no_link(party, deal, now, chat, group)
            if why:
                return {"ok": False, "error": why}
            if tier is not None and tier.get("ask"):     # (the worker looks her 档位 up first: no link yet)
                return {"ok": False, "error": self._look_up(*tier["number"], now)}
            if tier is not None and not tier["max"]:
                return {"ok": False, "error": tier["why"]}
            if tier is not None and most is not None and most > tier["max"]:
                return {"ok": False, "error": f"按档位她是{TIER_NAMES[tier['tier']]}：链接最多选 {tier['max']} 顶，"
                                              f"不能给 {most} 顶"}
            asked = {"by": actor, "ask_account": len(self.accounts(party, deal)) != 1}
            if tier is not None:
                most = most or tier["max"]
                asked.update(max=most, tier=tier["tier"], **({"label": tier["label"]} if tier["label"] else {}))
            elif most is not None:
                asked["max"] = most
            meta = {"party_id": party["id"], "deal_id": deal["id"], "name": party["name"], LINK: asked}
            _, job_id = svc._relay.submit(chat, chat, "", kind=PRM, meta=meta, fresh=True)
            svc.store.add_event(deal["id"], party["id"], LINK, {"job": job_id, **({"max": most} if most else {}),
                                                                **({"tier": tier["tier"]} if tier else {})},
                                actor=actor, now=now)
        logger.info("PRM: party %d: job #%d makes her 选款链接 (%s%s)", party["id"], job_id, actor,
                    f", 档位 {tier['tier']}, at most {most}" if tier else "")
        if tier is None:
            return {"ok": True, "job": job_id}
        return {"ok": True, "job": job_id, "tier": tier["tier"], "max": most,
                "say": tier_line(tier["tier"], tier["label"], most)}

    def _no_link(self, party: dict, deal: dict, now: float, chat, group) -> str:
        """Why no 选款链接 is drafted for her now ("" = it is): as ``PrmService._no_huopan`` (off the list, a person has
        the chat, she cannot be reached, a draft of hers is being written or waits), and never into a group."""
        svc = self._svc
        from .service import DRAFT_WAITING, DRAFT_WRITING, UNREACHABLE_TEXT

        if not party.get("active"):
            return "这位达人已经停用（不在达人名单里），不发选款链接"
        if svc._mode(deal, now) != COPILOT:
            return "现在不在副驾驶模式（人工接管或暂停），不发选款链接"
        if chat is None:
            return f"{UNREACHABLE_TEXT}，选款链接发不出去"
        if group is not None:
            return GROUP_TEXT
        if svc._relay.store.latest_open(chat or party["wxid"], drafts_only=True, system=False) is not None:
            return DRAFT_WRITING
        if any((p.get("meta") or {}).get("lane") not in (LANE_SYSTEM, LANE_BUYIN) and p.get("job_id") is not None
               for p in svc.store.deal_packets(deal["id"], statuses=(PENDING, APPROVED, SENDING))):
            return DRAFT_WAITING
        return ""

    def accounts(self, party: dict, deal: Optional[dict] = None) -> list:
        """Her 抖音号 as the bot knows them, each once (any case), as written: the 达人名单's, her links', the ones her
        verified 抖店 sample orders found.  Exactly one: the link need not ask her, and her order is made for it."""
        svc, found = self._svc, []

        def add(value) -> None:
            value = str(value or "").strip()
            if _ACCOUNT.match(value) and value.lower() not in {f.lower() for f in found}:
                found.append(value)

        if svc.creator_directory is not None:
            try:
                for row in svc.creator_directory() or []:
                    if (str((row or {}).get("wxid") or "") == party["wxid"]
                            and str(row.get("platform") or "").strip().upper() != "XHS"):
                        add(row.get("platform_no"))
            except Exception:
                logger.exception("PRM: the creator list could not be read for a 选款链接")
        for link in svc.store.creator_links(party["id"]):
            add(link.get("account"))
        deal = deal or svc.store.deal_of(party["id"], svc._clock())
        for douyin in (svc._creator_ids(deal["id"]) or {}).get("douyin_ids") or []:
            add(douyin)
        return found

    # ── the rounds ──────────────────────────────────────────────────────────

    def _due(self, now: float) -> float:
        svc = self._svc
        try:
            last = float(svc.store.meta_value("site_sync_at"))
        except (TypeError, ValueError):
            return svc._started + FIRST_SEC
        return min(last, now) + self._sec

    def sweep(self) -> Optional[int]:
        """Once an interval, one job asks the Mac for the site's new submissions and carries the acks owed
        (``meta.acks``).  One job at a time; when the last round was is kept in the database.  Returns the job id when
        one was queued.  Errors are logged (the sender thread goes on)."""
        if not self.enabled:
            return None
        svc = self._svc
        now = svc._clock()
        try:
            with self._lock:
                if now < self._due(now) or svc._relay.store.latest_open(SYNC_CHAT) is not None:
                    return None
                svc.store.set_meta_value("site_sync_at", now)
                acks = sorted(r["id"] for r in svc.store.site_orders(to_ack=True, limit=500))
                _, job_id = svc._relay.submit(SYNC_CHAT, SYNC_CHAT, "取选款网站的新提交", kind=PRM,
                                              meta={"op": PULL_OP, "acks": acks}, fresh=True, input_closed=True)
        except Exception:
            logger.exception("PRM: the 选款网站's submissions could not be asked for")
            return None
        logger.info("PRM: job #%d asks the Mac for the 选款网站's new submissions (%d ack(s) with it)", job_id, len(acks))
        return job_id

    def on_pull(self, job: dict, meta: dict) -> bool:
        """The Mac's answer to a round: the acks that got there, each submission (``_take``), how the round went
        (``site_status``).  Whatever the status, the job then keeps only a summary of its answer (the receivers were
        in it).  A job lost, cancelled or failed waits for the next round: the site has everything still."""
        svc = self._svc
        status = job["status"]
        if status in ("pending", "running"):
            return True
        now = svc._clock()
        result, stopped = None, None
        if status == "done":
            try:
                result = check_pull(json.loads(job.get("result_text") or ""))
                stopped = result["stopped"]
            except ValueError:
                stopped = {"verdict": "error", "message": "Mac 交回的选款网站的答复读不出来"}
        else:
            from .service import _job_error
            why = {"lost": "Mac 失联了", "cancelled": "任务被取消了"}.get(status) or _job_error(job)[:300]
            old = "达人编号" in why                       # (an older worker takes the round for a creator's job)
            stopped = {"verdict": "old_worker" if old else "error", "message": OLD_WORKER if old else why}
        summary = {"acked": 0, "submissions": 0, "orders": 0, "unmatched": 0, "failed": 0, "waiting": 0}
        with self._lock:
            if result is not None:
                summary["acked"] = svc.store.mark_site_acked(result["acked"], now)
                for sub in result["submissions"]:
                    summary["submissions"] += 1
                    try:
                        self._take(sub, now, summary)
                    except Exception:
                        summary["failed"] += 1
                        logger.exception("PRM: a 选款网站 submission (#%d) could not be taken in; read again next round",
                                         sub["id"])
                try:
                    self._digest(now)
                except Exception:
                    logger.exception("PRM: the admin could not be told of the 选款网站's unmatched submissions")
            svc.store.set_meta_value("site_status", json.dumps({"at": now, "stopped": stopped, **summary},
                                                                ensure_ascii=False))
        svc._relay.store.replace_result(job["id"], json.dumps({"op": PULL_OP, "summary": summary, "stopped": stopped},
                                                              ensure_ascii=False))
        if status in ("done", "failed") and getattr(svc, "alerts", None) is not None:
            svc.alerts.note("site", site_reason(stopped))     # (掉线提醒; a job lost or cancelled says nothing)
        if stopped:
            logger.warning("PRM: 选款网站 round #%d did not go through (%s): %s", job["id"], stopped["verdict"],
                           stopped["message"])
        else:
            logger.info("PRM: 选款网站 round #%d: %d submission(s) there, %d order job(s), %d of nobody on the list, "
                        "%d failed, %d ack(s) taken", job["id"], summary["submissions"], summary["orders"],
                        summary["unmatched"], summary["failed"], summary["acked"])
        return True

    def _party_of(self, sub: dict) -> Optional[dict]:
        """Whose submission: the link's party (``ref``), else the one registered creator known by the 抖音号 she typed
        (a general link); None: nobody, or more than one (never a guess)."""
        svc = self._svc
        party_id = ref_party(sub["ref"])
        if party_id is not None:
            party = svc.store.party(party_id)
            return party if party is not None and party.get("active") else None
        if not sub["account"]:
            return None
        return svc._buyin_party({"aweme_id": sub["account"]}, svc._buyin_index())

    def _take(self, sub: dict, now: float, summary: dict) -> None:
        """One submission of a round: known and drafted (its ack is owed or on its way): nothing; its job still with
        the Mac: nothing; else its order's job is queued (again: a failed one TRIES rounds in a row, then once in
        RETRY_SEC).  One of nobody on the list is kept ``unmatched`` and looked at again every round."""
        svc, store = self._svc, self._svc.store
        row = store.site_order(sub["id"])
        if row is not None and row["state"] in ("drafted", "dropped"):
            return
        if row is not None and row["state"] == "queued":
            job = svc._relay.store.get(int(row["job_id"])) if row["job_id"] else None
            if job is not None and job["status"] in ("pending", "running"):
                summary["waiting"] += 1
                return
        if row is not None and row["state"] == "failed" and row["tries"] >= TRIES \
                and now - float(row["updated_at"]) < RETRY_SEC:
            summary["failed"] += 1
            return
        hats = len(sub["items"])
        party = self._party_of(sub)
        if party is None:
            # nobody on the list (review 2026-11-13 #5): it waits quietly (the admin hears in a digest, ``_digest``), and
            # one nobody claimed within PRM_SAMPLE_SITE_UNMATCHED_DAYS is given up: acked next round, so the site
            # keeps only remnants of whatever was typed
            first = float(row["created_at"]) if row is not None else now
            if now - first >= self._unmatched_sec:
                store.save_site_order(sub["id"], now, ref=sub["ref"], kind=sub["kind"], account=sub["account"],
                                      state="dropped", hats=hats, why=GIVEN_UP)
                summary["failed"] += 1
                logger.info("PRM: 选款网站 submission #%d: nobody on the list for %d day(s); given up, to be acked",
                            sub["id"], self._unmatched_sec // 86400)
                return
            store.save_site_order(sub["id"], now, ref=sub["ref"], kind=sub["kind"], account=sub["account"],
                                  state="unmatched", hats=hats)
            summary["unmatched"] += 1
            return
        deal = store.deal_of(party["id"], now)
        tries = int(row["tries"]) if row is not None and row["state"] in ("failed", "queued") else 0
        why = ""
        account = sub["account"]
        if not account:
            known = self.accounts(party, deal)
            account = known[0] if len(known) == 1 else ""
            if not account:
                why = "不知道她的抖音号（名单里没有，或者不止一个）：在达人名单里补上，机器人会再试"
        if sub["purged"]:
            why = "网站上的收货信息已经过了保留期、清掉了：请她重新提交，或者手动建单"
        elif not hats:
            why = "这份提交里没有选款"
        if why:
            self._failed(sub["id"], party, deal, why, now, tries=TRIES if sub["purged"] or not hats else tries + 1,
                         dropped=sub["purged"] or not hats, ref=sub["ref"], kind=sub["kind"], account=sub["account"],
                         hats=hats)
            summary["failed"] += 1
            return
        # (the phone as her 〈手机N〉: the Mac's preview goes without it, the number goes in only when the approved
        # action is executed, ``action_for_mac``; the clean-up cuts a job's ``receiver`` like any sample order's)
        masked = {k: svc._mask(party["id"], v, now) if v else v for k, v in sub["receiver"].items()}
        order = {"id": sub["id"], "account": account, "items": sub["items"], "receiver": masked}
        meta = {"op": ORDER_OP, "party_id": party["id"], "deal_id": deal["id"], "name": party["name"], ORDER: order}
        creator = svc._creator_ids(deal["id"])
        if creator:
            meta["creator"] = creator
        chat = party["wxid"]
        _, job_id = svc._relay.submit(chat, chat, "", kind=PRM, meta=meta, fresh=True, input_closed=True)
        store.save_site_order(sub["id"], now, ref=sub["ref"], kind=sub["kind"], account=sub["account"],
                              party_id=party["id"], deal_id=deal["id"], state="queued", job_id=job_id, tries=tries,
                              hats=hats, why="")
        summary["orders"] += 1
        logger.info("PRM: 选款网站 submission #%d (party %d, %d hat(s)): job #%d drafts its sample order", sub["id"],
                    party["id"], hats, job_id)

    def _digest(self, now: float) -> None:
        """Tell the admin's chat of the submissions nobody on the list was found for, the ones not told yet, in ONE
        message at most every ``DIGEST_SEC``: how many, and at most ``DIGEST_NAMED`` of the 抖音号 typed, each
        ``DIGEST_CHARS`` at most (only letters, digits, ``_ . -``: ``check_pull``).  Nothing else of what was typed
        ever gets there (the text is the submitter's: it may be anybody's)."""
        svc, store = self._svc, self._svc.store
        rows = [r for r in store.site_orders("unmatched", limit=500) if not r["told"]]
        if not rows:
            return
        try:
            last = float(store.meta_value("site_digest_at"))
        except (TypeError, ValueError):
            last = None
        if last is not None and 0 <= now - last < DIGEST_SEC:
            return
        typed = []
        for row in rows:
            account = str(row["account"] or "")[:DIGEST_CHARS]
            if account and account.lower() not in {t.lower() for t in typed}:
                typed.append(account)
        named = "、".join(typed[:DIGEST_NAMED]) + (" 等" if len(typed) > DIGEST_NAMED else "")
        days = self._unmatched_sec // 86400
        sent = svc._tell_admin(
            f"选款网站：有 {len(rows)} 份提交在名单里没找到人" + (f"（填的抖音号：{named}）" if named else "")
            + "。抖音号是提交的人自己填的，没核实。是我们的达人：把她登记进名单，或者在她的合作单里关联这个抖音号，"
            f"机器人会接着起草寄样单（要你确认过才建）；{days} 天没对上的自动放弃。")
        if sent is False:                                # (WeChat did not take it now: said again next round)
            return
        store.set_meta_value("site_digest_at", now)
        for row in rows:
            store.save_site_order(row["id"], now, told=1)
        logger.info("PRM: 选款网站: %d submission(s) of nobody on the list said to the admin in one line (sent: %s)",
                    len(rows), sent)

    def _failed(self, site_id: int, party: dict, deal: dict, why: str, now: float, *, tries: int, dropped: bool = False,
                **fields) -> None:
        """A submission's order was not drafted: the deal says why (one notice a submission); it is tried again in
        later rounds (``_take``), or (``dropped``: nothing to try again with) given up and acked."""
        store = self._svc.store
        store.save_site_order(site_id, now, party_id=party["id"], deal_id=deal["id"],
                              state="dropped" if dropped else "failed", tries=tries, why=why[:300], **fields)
        store.set_notice(deal["id"], f"site:{site_id}", f"选款网站：她提交的选款（#{site_id}）没起草成寄样单：{why}"[:300],
                         now)
        logger.warning("PRM: 选款网站 submission #%d (party %d): no order drafted (%s)", site_id, party["id"],
                       "given up" if dropped else f"try {tries}")

    # ── one submission's order ──────────────────────────────────────────────

    def on_order(self, job: dict, meta: dict, deal: dict, now: float) -> bool:
        """The Mac's answer to an order job: its previewed ``jst.sample_order`` becomes a draft of the bot's own in
        待审批 (no job of hers, so her next message does not put it out of date; ``meta.site_order``: no photo check),
        with the 选款单 for the operators; the submission is ``drafted`` (acked in the next round).  An answer without
        a usable action (the Mac's map does not know a code, say) fails the submission: tried again later.
        PRM_SAMPLE_SITE_AUTO: a ready one is approved at once (``_approve_execute``: every check of a person's
        approval but the photo ones)."""
        svc, store = self._svc, self._svc.store
        status = job["status"]
        if status in ("pending", "running"):
            return True
        order = meta.get(ORDER) if isinstance(meta.get(ORDER), dict) else {}
        try:
            site_id = int(order.get("id"))
        except (TypeError, ValueError):
            return True
        row = store.site_order(site_id)
        if row is None or row["state"] != "queued" or int(row["job_id"] or 0) != int(job["id"]):
            self._drop_sheets(job["id"])
            return True                                  # (an earlier try's answer, or one handled already)
        party = store.party(int(meta["party_id"]))
        tries = int(row["tries"]) + 1
        if status != "done":
            from .service import _job_error
            why = {"lost": "Mac 失联了", "cancelled": "任务被取消了"}.get(status) or _job_error(job)
            if status != "lost":
                self._drop_sheets(job["id"])
            self._failed(site_id, party, deal, why, now, tries=tries)
            return True
        try:
            draft = svc._mask_draft(party["id"], parse_draft(job.get("result_text") or ""), now)
        except DraftError as e:
            self._drop_sheets(job["id"])
            self._failed(site_id, party, deal, f"Mac 交回的草稿格式不对（{e.code}）", now, tries=tries)
            return True
        block = draft.platform
        action = (block or {}).get("action")
        if not action or action.get("action") != "jst.sample_order":
            why = draft.platform_refused or "；".join((block or {}).get("problems") or []) or "Mac 没给出寄样单"
            self._drop_sheets(job["id"])
            self._failed(site_id, party, deal, why, now, tries=tries)
            return True
        _, sheets, extra = draft_context.take_operator_files(
            svc._relay.store.operator_files(job["id"]), draft.operator_files, [])
        draft_context.delete_files(extra)
        ready = block.get("verdict") == "ready"
        why = "" if ready else ("；".join(block.get("problems") or [])
                                or platforms.VERDICTS.get(block.get("verdict"), ""))[:300]
        # a general link's (review 2026-11-13 #1): whoever held the link typed the 抖音号; a person looks, always
        general = row["kind"] == "general"
        packet_meta = {ORDER: {"id": site_id, "hats": int(row["hats"] or 0), "photo_check": False,
                               **({"unverified": True} if general else {})}}
        if sheets:
            packet_meta[draft_context.OPERATOR_FILES] = sheets
        # PRM_SAMPLE_SITE_TIERS: a general link is nobody's, its limit the Mac's default; matched to her now, the card
        # says her 档位 (never refused here: a person looks at such an order anyway)
        tiered = self.order_tier(party, int(row["hats"] or 0)) if general and self.tiers else ""
        packet_id = store.add_packet(
            deal_id=deal["id"], party_id=party["id"], job_id=None, chat_id=party["wxid"], kind="other",
            text=draft.reply_draft, attachments=[], intent=draft.intent, slots={}, stage_proposal="",
            needs_attention=not ready or general,
            reason="；".join(r for r in (GENERAL_NOTE if general else "", tiered,
                                         f"平台动作预览没通过：{why}" if not ready else "", NO_PHOTO_CHECK) if r)[:500],
            status=PENDING, route=gates.REVIEW, meta=packet_meta, tool="jst.sample_order",
            platform={"action": action, "preview": block}, now=now)
        store.save_site_order(site_id, now, state="drafted", packet_id=packet_id, tries=tries, why="")
        tasks = getattr(svc, "tasks", None)
        if tasks is not None and tasks.on:              # (PRM_TASKS: her sample-order task is done by this one, 4.5)
            tasks.site_order(deal["id"], now)
        store.add_event(deal["id"], party["id"], ORDER, {"packet": packet_id, "site": site_id,
                                                         "hats": int(row["hats"] or 0)}, actor="mac", now=now)
        store.set_notice(deal["id"], f"site:{site_id}", "；".join(t for t in (
            f"选款网站：#{site_id} 是通用链接来的提交，抖音号是她自己填的、没核实：先在私聊和她确认收货信息，再到「待审批」批准"
            if general else "",
            f"选款网站：她提交的选款（#{site_id}）的寄样单预览没通过：{why}" if not ready else "") if t), now)
        logger.info("PRM: 选款网站 submission #%d -> packet %d (%s; not checked by photo: she picked our codes)",
                    site_id, packet_id, block.get("verdict"))
        unconfirmed = getattr(getattr(self._svc, "boss_groups", None), "hook_unconfirmed", None)
        hook = unconfirmed(str(party.get("wxid") or "")) if callable(unconfirmed) and self._auto else ""
        if self._auto and ready and not general and hook:
            # (PRM_GROUPS_AUTO_ALL: the hook of a group the scan took that nobody confirmed: nothing for her by itself)
            logger.info("PRM: packet %d (选款网站) is for the hook of a group nobody confirmed: not approved by itself",
                        packet_id)
        elif self._auto and ready and not general:      # (a general link's: never by itself, review 2026-11-13 #1)
            self._approve_by_itself(packet_id, deal, party, now)
        elif self._auto and ready:
            logger.info("PRM: packet %d (选款网站) is a general link's: not approved by itself, a person confirms her "
                        "first", packet_id)
        return True

    def _approve_by_itself(self, packet_id: int, deal: dict, party: dict, now: float) -> None:
        """PRM_SAMPLE_SITE_AUTO: 批准并执行 without a person, through the same door (``_approve_execute``).  Refused
        (another sample order of the deal under way, the bot not connected to WeChat …): the draft waits for a person
        and the deal says why."""
        svc, store = self._svc, self._svc.store
        try:
            answer = svc._approve_execute(store.packet(packet_id), None, now)
        except Exception:
            logger.exception("PRM: packet %d (选款网站) could not be approved by itself", packet_id)
            answer = {"ok": False, "error": "机器人出错了"}
        if answer.get("ok"):
            store.add_event(deal["id"], party["id"], "site_auto", {"packet": packet_id, "job": answer.get("job")},
                            actor="system", now=now)
            logger.info("PRM: packet %d (选款网站) approved by itself (PRM_SAMPLE_SITE_AUTO); job #%s", packet_id,
                        answer.get("job"))
        else:
            store.set_notice(deal["id"], f"site-auto:{packet_id}",
                             f"选款网站的寄样单（草稿 #{packet_id}）没能自动建：{answer.get('error')}；在「待审批」里处理"[:300],
                             now)
            logger.warning("PRM: packet %d (选款网站) not approved by itself: %s", packet_id, answer.get("error"))

    def _drop_sheets(self, job_id: int) -> None:
        """An order job that gives no draft keeps no 选款单."""
        try:
            draft_context.delete_files([f["path"] for f in self._svc._relay.store.operator_files(job_id)])
        except Exception:
            logger.exception("PRM: the 选款单 of job #%s could not be deleted", job_id)
