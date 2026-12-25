"""The kinds of proposal: what each one previews, how it is carried out, how its outcome is read.

``Kind`` is the one interface; ``PlatformKind`` (src/prm/platforms.py ``preview`` / ``execute`` under the worker's CLI
lock), ``OrderKind`` and ``DocKind`` (tools/assistant/assist.py as a subprocess) and ``DeckKind`` (online slides, slides.py)
are the kinds there are besides ``send`` (sendkind.py).  Nothing
here is called by a model: ``proposals.py`` (the store) and ``tools/write_tools.py`` (the previews) call it, and an
executor only runs from ``Proposals.operator_line`` on the operator's own approval line.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List

from . import assist as _assist, cooperation, pricecheck, shared_channel, xhs_samples
from .base import ToolError, wrap_untrusted
from .settings import ASSIST_FILE, WORKER_FILE, compact_cards, load_module

PLATFORM_ACTIONS = (shared_channel.ACTION, "dy.designated_commission", "dy.channel_goods", "dy.campaign_apply", "xhs.direct_plan",
                    "xhs.coupon_replace", "wx.designated_commission", "wx.exclusive_price")
PREVIEW_WAIT_SEC = 120.0            # the CLI lock, for a preview
EXECUTE_WAIT_SEC = 600.0            # ... and for an execution
ORDER_PREVIEW_SEC = 600.0           # assist.py reads 聚水潭 page by page: a preview may be slow
WRITE_TIMEOUT_SEC = 1800.0          # a create / a doc write is never cut short in the middle (assist_hook.py: >= 600 s)
ASSIST_FP_MINUTES = 25              # assist.py's fingerprints live 30 minutes (assistant.json may shorten them)
STATE_WORDS = {"proposed": "", "approved": "（正在核对）", "executing": "（正在做）", "done": "（已做好）",
               "failed": "（没做成）", "unknown": "（结果不确定）", "cancelled": "（已取消）",
               "stale": "（作废了，要重新提议）"}
STATE_NAMES = {"proposed": "还没执行", "approved": "正在核对", "executing": "正在做", "done": "已做好", "failed": "没做成",
               "unknown": "结果不确定", "cancelled": "已取消", "stale": "作废了"}      # (what the operator reads: no English state name)


def state_name(state: str) -> str:
    return STATE_NAMES.get(state, "状态不明")
HOW_TO = "回「执行 {b}」全部执行｜「执行 {b} 的 1、3」只执行这几项｜「取消 {b}」不做"
DOC_PAGE_LINE = "执行前请在页面上看一眼要写的这几行：回「执行」就算你看过了"
CREATED_WORDS = {"invite_code": "口令", "link": "专属链接", "wx_links": "带货链接", "channel_id": "渠道品 ID",
                 "group_id": "计划 ID", "plan_name": "计划名", "item_count": "款数", "live_price": "直播价（元）",
                 "strategy_ids": "策略号", "item_id": "渠道商品 ID", "campaign_id": "计划号", "return_status": "状态",
                 "sample_order_no": "寄样单号", "return_order_no": "退样单号", "campaign_apply": "大促报名"}
NOT_SET_UP = ("这只说明这台电脑没配好这个平台的工具，不是这件事做不了：别跟达人说「做不了」「这边不支持」，也别提议这样回她；"
              "用 notify_operator 请店主在平台后台手动办，跟她只说「我这边确认一下，稍后回复您」")   # (P11: never a refusal to her)
NO_MODULE = "这台电脑的 worker 没有平台模块（src/prm/platforms.py）：不碰平台。"
ASK_WX_ID = ("她给的 sph 开头的是视频号主页 ID，不是带货 ID：请她（或群里）补发视频号的「带货 ID」（wx 开头、后面 16 位），"
             "别说视频号做不了")
# (2026-12-16) a 口令 of xhs.direct_plan that would write nothing is no card: these words instead (``_idle_plan``)
IDLE_PLAN = ("不用出确认卡：她已经有在跑的定向计划「{name}」，这次要的 {n} 款都在里面，每款都已经有买手专属券；"
             "执行也不会新建计划、加款或建券，只会再读一遍。这个计划已经有口令：要口令就请她在买手后台「定向计划」那一栏"
             "直接搜（店主也可以在千帆后台查）。券的面额不对（比如该按单品直降的活动价算）就提议 xhs.coupon_replace："
             "先结束旧券再按现在的价建新券")
TITLE_SHORT = 10                # compact platform cards: a product's full title said again is cut to this many characters
_TITLED = re.compile(r"^(?P<head>(?:[^→]{0,80}→ )?)(?P<title>[^（]{12,}?)（ID 尾号 (?P<tail>[0-9A-Za-z]{4})")
LEDGER_DAYS = 14                # how far back the old bot's ledger entries are looked at
LEDGER_QUIET_SEC = 600.0        # a 「started」 entry younger than this may be a run still on its way
NOT_WRITTEN_CODES = ("FAILED", "NOT_RUN", "STATE_CONFLICT")    # the outcomes of platforms.py that wrote nothing
MODEL_SEES = ("channel_id", "item_count", "live_price", "sample_order_no", "return_order_no", "return_status",
              "invite_code", "link", "campaign_apply")
# (2026-12-16: the 口令 and her 专属链接 are promotion codes / links made to be handed out, nothing private: the model reads
#  them once the operator's 「执行」 made them, to fill a form or write her reply without him pasting them back.  The plan's
#  name and id, the strategy numbers and the 带货链接 list stay his; the stored record keeps no 口令 either way.)
MODEL_VALUE_MAX = 300           # one made value as the model reads it (a link is one line, a 口令 a short word)
UNLOGGED = ("invite_code", "link")      # … and what of them the trajectory log never keeps (review F12: ``unlogged``)
_UNLOGGED = re.compile("(" + "|".join(re.escape(CREATED_WORDS[k]) for k in UNLOGGED) + r") [^\s；）]+")

_PHONE = re.compile(r"(?<![0-9])(1[3-9][0-9])[0-9]{4}([0-9]{4})(?![0-9])")
_NEWLINE = re.compile(r"\r\n|[\n\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]")
_CTRL = re.compile(r"[\x00-\x08\x0e-\x1b\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]")
_INSTRUCTION = re.compile(
    r"^\s*(?:指纹：[0-9a-f]{12}（[0-9]+ 分钟内、.*"                                   # the fingerprint line
    r"|要建：先把上面.*|要再寄这一张：.*"                                              # 「先给人看，他说建以后再运行：」
    r"|python -X utf8 .+ create(?:-again)? \S+(?: --loan)? --yes-i-read-this [0-9a-f]{12})\s*$")   # the command itself
LINE_MARK = "⏎"                  # what a newline (or any control character) inside a value looks like on the card
_FINGERPRINT = re.compile(r"^指纹：([0-9a-f]{12})（[0-9]+ 分钟内、", re.M)      # assist.py's own line, whole-line shape
_PREVIEW_SHEET = re.compile(r"^\s*对图单：(.+?)（", re.M)                      # assist.py preview's comparison sheet path


def tail(value) -> str:
    text = str(value or "").strip()
    return text if len(text) <= 4 else "…" + text[-4:]


def plain(text) -> str:
    """A value as ONE line of a card: every newline and control character (and bidi mark) shown as 「⏎」, so a value
    can never start a card line of its own (a creator's nickname, a sheet's cell, a title)."""
    text = _NEWLINE.sub(LINE_MARK, str(text)).replace("\t", " ")
    return _CTRL.sub(LINE_MARK, text)


def safe(text, ids=(), keep=()) -> str:
    """A line as a person reads it here: one line, the creators' ids by their last 4, phones masked.  ``keep`` (P8.6): the
    shop's own public numbers (``settings.own_phones``), which stay whole."""
    text = plain(text)
    for one in sorted({str(i).strip() for i in ids if len(str(i).strip()) > 4}, key=len, reverse=True):
        text = text.replace(one, tail(one))
    return _PHONE.sub(lambda m: m.group(0) if m.group(0) in keep else f"{m.group(1)}****{m.group(2)}", text)


def last_fingerprint(out: str) -> str:
    """The fingerprint of the command's own output: its LAST line of the exact shape ``指纹：<12 hex>（<n> 分钟内、…``."""
    found = _FINGERPRINT.findall(out or "")
    return found[-1] if found else ""


def digest_of(payload: dict, run: Any, lines: List[str]) -> str:
    """What the operator was shown, as one hash: the checked payload, what an approval runs, the verdict (always
    ``ready`` here), the preview's lines.  The assist.py fingerprint is left out (it is new with every preview)."""
    body = {"payload": {k: v for k, v in payload.items() if k != "fingerprint"}, "run": run, "verdict": "ready",
            "lines": list(lines)}
    return hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")).hexdigest()


@dataclass
class Preview:
    ok: bool
    lines: List[str] = field(default_factory=list)
    run: Any = None
    problems: List[str] = field(default_factory=list)
    payload: Dict[str, Any] = field(default_factory=dict)      # what a preview adds to the stored payload
    images: List[str] = field(default_factory=list)            # pictures the card lists (files of the work folder)
    retry: str = ""            # not ok only for now (the bot cannot be reached): why; the item stays as it was, never void


@dataclass
class Outcome:
    state: str                 # done | failed | unknown
    lines: List[str]
    note: str
    record: Dict[str, Any]
    result: str


class Busy(Exception):
    """The platform's CLI lock was not had in time: nothing was started."""


# ── the kinds ─────────────────────────────────────────────────────────────────────────────────────────────────────

class Kind:
    name = ""
    names_others = False        # the card's title carries another person's chat name: the model reads it only inside the fence
    recheck_always = False
    assist_fingerprint = False

    def __init__(self, settings):
        self.s = settings

    def max_age(self) -> float:
        minutes = min(self.s.preview_minutes, ASSIST_FP_MINUTES) if self.assist_fingerprint else self.s.preview_minutes
        return minutes * 60.0

    def enter(self, stack: contextlib.ExitStack, wait: float, payload: Optional[dict] = None):
        return None

    def verify(self, payload: dict) -> str:
        return ""

    def duplicate(self, payload: dict, others: List[dict], now: float) -> str:
        """A sentence when this proposal repeats one of ``others`` (this kind's items that are open, unsettled or just done),
        else ``""``: the same thing is not put on a card twice."""
        return ""

    def guard(self, item: dict) -> str:
        """Right before the executor (the kind's lock held): a sentence when something found since the preview says this
        must not run now (nothing was started), else ``""``."""
        return ""

    def make_key(self, item: dict) -> str:
        return str(item["payload"].get("fingerprint") or "")

    def independent_of(self, payload: dict, other: dict) -> bool:
        """May this item still be carried out in the same 「执行」 after ``other`` (an item of the card before it, its row)
        ended accepted-but-unverified?  False (the default, every kind that does not say otherwise): it builds on what came
        before — a message announces it, a sheet records it, an order goes with it — so it waits until the operator has
        checked.  True only where the two provably do not touch (``PlatformKind``: another product, or another creator)."""
        return False

    def ids(self, payload: dict) -> list:
        return []

    def targets(self, payload: dict, run: Any) -> List[str]:
        return []

    def title(self, payload: dict) -> str:
        raise NotImplementedError

    def preview(self, payload: dict, held=None) -> Preview:
        raise NotImplementedError

    def execute(self, item: dict, key: str, say: Callable, held) -> Outcome:
        raise NotImplementedError


class PlatformKind(Kind):
    """The five allow-listed platform actions: ``platforms.preview`` / ``execute`` under the worker's CliLock."""

    name = "platform"
    recheck_always = True

    def _env(self):
        worker = load_module("webot_agent_worker", WORKER_FILE)
        platforms = getattr(worker, "platforms", None)
        if platforms is None:
            raise ToolError(NO_MODULE)
        if Path(worker.HOME_DIR).resolve() != Path(self.s.home).resolve():
            raise ToolError("worker 用的家目录和 agent 的不一样：锁和台账会对不上，不碰平台。")
        config = {**worker.DEFAULTS, **self.s.config}
        configured = str(config.get("prm_workspace") or "").strip()
        catalog = platforms.load_catalog(os.path.realpath(os.path.expanduser(configured))) if configured else None
        return worker, platforms, config, platforms.config(config), catalog

    def enter(self, stack, wait, payload=None):
        platforms = self._env()[1]
        action = (payload or {}).get("action") or {}
        names = ({"dy", "wx"} if action.get("action") == shared_channel.ACTION
                 else set(platforms.action_cli_names(action)))
        if action.get("action") in pricecheck.ACTIONS:
            absent = (payload.get("price_scope") or {}).get("absent", ())
            if "dy" not in absent:
                names.update(("dy", "jst"))
            if "wx" not in absent:
                names.add("wx")
        held = []
        try:
            for name in sorted(names):                  # one global order for the rare multi-platform preview
                lock = platforms.CliLock(platforms.cli_lock_path(self.s.home, name), wait=wait)
                held.append(stack.enter_context(lock))
            return held[0] if len(held) == 1 else held
        except (TimeoutError, OSError, platforms.Cancelled) as e:
            raise Busy(f"平台命令锁一直没拿到（{type(e).__name__}）：机器人那边在用平台，什么都没动。过一会儿再试。")

    def make_key(self, item):
        return uuid.uuid4().hex                          # one approval key, 32 hex (``platforms.claim``)

    def guard(self, item):
        try:
            return self._ledger_block(item["payload"]["action"])
        except (OSError, ToolError):
            return ""

    def duplicate(self, payload, others, now):
        a = payload["action"]
        if a["action"] == shared_channel.ACTION:
            for item in others:
                old = item["payload"]["action"]
                if (old.get("action") == shared_channel.ACTION and old.get("item_id") == a["item_id"]
                        and set(old["uids"]) & set(a["uids"]) and item["state"] != "done"):
                    return f"同商品共链已有 #{item['bundle']} 第 {item['n']} 项，先核对原卡。"
        return ""

    def _ledger_block(self, action: dict) -> str:
        """The worker's ledger (``platforms.claim`` / ``settle``: one file per approval key) holds what the OLD bot's
        approvals did, and it is where an old approval that ended uncertain shows: an entry of the last 14 days for the
        same action, item and creator that is still 「started」 after 10 minutes (the run died on the way) or whose record
        is uncertain (``platforms.written_state``).  The platform may have the write; it is settled where it was made.
        The agent's own approvals (their ``packet_id`` starts with 「agent-」) are covered by the agent's own block."""
        worker, platforms = self._env()[:2]
        ledger, now = Path(worker.platform_ledger()), time.time()
        if action.get("action") == shared_channel.ACTION:
            for sub in shared_channel.subactions(action):
                problem = self._ledger_block(sub)
                if problem:
                    return problem
            return ""
        mine = (action.get("action"), str(action.get("item_id") or ""), str(action.get("creator_platform_id") or "").strip().lower())
        try:
            files = [f for f in ledger.glob("*.json") if now - f.stat().st_mtime <= LEDGER_DAYS * 86400]
        except OSError:
            return ""
        for f in sorted(files, key=lambda f: f.stat().st_mtime, reverse=True):
            try:
                entry = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            was = entry.get("action") if isinstance(entry, dict) else None
            if not isinstance(was, dict) or str(entry.get("packet_id") or "").startswith("agent-"):
                continue
            if (was.get("action"), str(was.get("item_id") or ""), str(was.get("creator_platform_id") or "").strip().lower()) != mine:
                continue
            started = entry.get("started_at") if isinstance(entry.get("started_at"), (int, float)) else f.stat().st_mtime
            if now - started > LEDGER_DAYS * 86400:
                continue
            if entry.get("status") == "started":
                if now - started < LEDGER_QUIET_SEC:
                    continue
                how = "开始以后一直没有写下结果（那一次做到一半停了）"
            else:
                record = entry.get("record") if isinstance(entry.get("record"), dict) else None
                if record is None or platforms.written_state(record) != "uncertain":
                    continue
                how = f"结果不确定（{record.get('outcome') or '没有结果'}）"
            when = time.strftime("%m-%d %H:%M", time.localtime(started))
            return (f"老机器人 {when} 做过同样的事（{platforms.label(action['action'])}，达人 {tail(action.get('creator_platform_id'))}"
                    + (f"，商品 {tail(action.get('item_id'))}" if action.get("item_id") else "")
                    + f"），{how}：平台上可能已经有了。要在它那边处理掉：到老机器人的控制台点那一份的「我已处理」，或者到平台后台看过再说；"
                    "这里不重复做。")
        return ""

    def ids(self, payload):
        a = payload.get("action") or {}
        if a.get("action") == shared_channel.ACTION:
            return a["uids"] + a["wx_ids"]
        return [a.get("creator_platform_id") or ""]

    @staticmethod
    def _refusal_hints(platforms, block: dict) -> List[str]:
        """What a refused preview means for her (P11): a platform this computer cannot do (``unavailable``: no CLI, the
        微信小店 shop not set up; not the shop's own AppID given as hers) is the operator's to do by hand, never 「做不了」
        to her; a 视频号 ID (``sph…``) given for her 带货 ID is asked again (WX_NOT_SPH)."""
        problems = [str(p) for p in block.get("problems") or []]
        is_shop = getattr(platforms, "WX_IS_SHOP", None)
        hints = []
        if block.get("verdict") == "unavailable" and not (is_shop and is_shop in problems):
            hints.append(NOT_SET_UP)
        not_sph = getattr(platforms, "WX_NOT_SPH", None)
        if not_sph and any(not_sph in p for p in problems):
            hints.append(ASK_WX_ID)
        return hints

    @staticmethod
    def _scope(payload) -> Optional[tuple]:
        """``(platform, creator, {product ids})`` of a platform action, or None when it names no creator or no product (a
        whole plan, 口令 by ``items_from``: it may cover any product, so nothing is independent of it)."""
        a = (payload or {}).get("action") if isinstance(payload, dict) else None
        if not isinstance(a, dict):
            return None
        name, creator = str(a.get("action") or ""), str(a.get("creator_platform_id") or "").strip().lower()
        items = {str(i) for i in [a.get("item_id"), *(a.get("extra_item_ids") or [])] if i}
        if "." not in name or not creator or not items:
            return None
        return name.split(".", 1)[0], creator, items

    def independent_of(self, payload, other):
        """Two platform actions do not touch when both name their products and they are on another platform, for another
        creator, or share no product (商品 A 的佣金没核验上，不挡商品 B / C 的；同一个商品后面的渠道品要等)."""
        if not isinstance(other, dict) or other.get("kind") != self.name:
            return False
        mine, theirs = self._scope(payload), self._scope(other.get("payload"))
        if mine is None or theirs is None:
            return False
        return mine[0] != theirs[0] or mine[1] != theirs[1] or not mine[2] & theirs[2]

    def title(self, payload):
        platforms = self._env()[1]
        a = payload["action"]
        item = a.get("item_id")
        if a["action"] == shared_channel.ACTION:
            return f"同达人 {len(a['uids'])} 号共链 · 商品 {tail(item)} · 逐次人审"
        return " · ".join([platforms.label(a["action"])]
                          + ([f"达人 {tail(a.get('creator_platform_id'))}"] if a.get("creator_platform_id") else [])
                          + ([f"商品 {tail(item)}"] if item else [])
                          + ([f"渠道品 {tail(a['channel_id'])}"] if a.get("channel_id") else []))

    def targets(self, payload, run):
        a = payload["action"]
        if a["action"] == shared_channel.ACTION:
            return shared_channel.targets(a, run)
        targets = self._platform_targets(payload, run)
        # A direct plan and a replacement can create the same coupon, even
        # if one was requested by account name and one by platform ID.
        if payload.get("price_check"):
            buyer = (run or {}).get("buyer_id") or payload["action"]["creator_platform_id"]
            for row in ((run or {}).get("coupons") or {}).get("make", []):
                targets.append(f"platform|xhs.coupon|{row['item_id']}:{row['price']}-{row['discount']}|{buyer}")
        return targets

    def _platform_targets(self, payload, run):
        a = payload["action"]
        creator = str(a.get("creator_platform_id") or "").strip().lower()
        if a["action"] == "xhs.direct_plan" and a.get("items_from"):
            if not set((run or {}).get("steps") or ()) & {"create", "add", "coupons"}:
                return []                       # her 口令 only read back: nothing is opened
            return [f"platform|{a['action']}||{creator}"]
        if a["action"] == "dy.campaign_apply":     # (2026-12-16) a 渠道品 into one 大促: once
            camp = ((run or {}).get("campaign") or {}).get("id") or ""
            return [f"platform|{a['action']}|{a.get('channel_id')}|{camp}"]
        if a["action"] == "xhs.coupon_replace":    # (2026-12-16) each new coupon by its amounts: a later 换券 to other
            make = ((run or {}).get("coupons") or {}).get("make") or []    # amounts (the activity over) is not 「做过了」
            return [f"platform|{a['action']}|{e.get('item_id')}:{e.get('price')}-{e.get('discount')}|{creator}"
                    for e in make if isinstance(e, dict)] or [f"platform|{a['action']}||{creator}"]
        items = [a.get("item_id")] + list(a.get("extra_item_ids") or [])
        return [f"platform|{a['action']}|{i}|{creator}" for i in items if i]

    @staticmethod
    def _compact_declaration(text: str, limit: int = 120) -> str:
        """One short Chinese review sentence, without CLI noise or a full-width exclamation mark."""
        value = " ".join(str(text or "").split()).replace("！", "。")
        value = re.sub(r"[（(][A-Za-z][A-Za-z0-9_. -]*[）)]", "", value)
        return value[:limit].rstrip("；，。 ") + ("…" if len(value) > limit else "")

    @staticmethod
    def _said_title(value: str, seen: Dict[str, str]) -> str:
        """A fact that names a product by its full title and its id's last 4 (「…（ID 尾号 1234」): the first time as it is,
        every later time (the same title, the same id: a 口令's 券 N after its 商品 N) cut to ``TITLE_SHORT`` characters."""
        found = _TITLED.match(value)
        if not found:
            return value
        tail_, title = found.group("tail"), found.group("title")
        if tail_ not in seen:
            seen[tail_] = title                         # (the first time: whole)
            return value
        if seen[tail_] != title or len(title) <= TITLE_SHORT + 1:
            return value
        return value[:found.start("title")] + title[:TITLE_SHORT] + "…" + value[found.end("title"):]

    def _compact_platform_rows(self, action: dict, rows, effect: str, caveat: str, short_titles: bool = False) -> List[str]:
        """Merge repeated preview facts by label, keeping every changing commission/price/SKU value.  ``short_titles``
        (compact cards, 2026-12-16): a product's full title said again is cut (``_said_title``)."""
        channel = action.get("action") == "dy.channel_goods"
        grouped: Dict[str, List[str]] = {}
        sku_rows: Dict[str, str] = {}
        channel_term = ""
        titles: Dict[str, str] = {}
        for row in rows:
            if not isinstance(row, dict):
                continue
            label = " ".join(str(row.get("label") or "").split()).strip("：:")
            value = " ".join(str(row.get("value") or "").split()).replace("！", "。")
            if not label or not value or label in ("商品 ID", "达人平台账号", "做了会怎样", "提醒"):
                continue
            if short_titles:
                value = self._said_title(value, titles)
            if value in (effect, caveat):
                continue
            if channel and label.startswith("SKU "):
                sku_rows[label] = value                  # the last fact about this SKU wins; exact repeats collapse
                continue
            if channel and label in ("专属达人带货", "渠道价（元）", "每个颜色的库存（件）", "将写入", "SKU", "读到", "批准以后"):
                continue
            if channel and label == "价格检查" and value == "pass":
                continue
            if channel and label == "有效期":
                channel_term = value
                continue
            if channel and label == "标题前缀":
                grouped[label] = [value]                  # several descriptions of one prefix: the last, fullest one
                continue
            if channel and label == "渠道类型":
                kind = "专属" if "专属" in value else "普通"
                grouped[label] = [kind + ("；" + channel_term if channel_term else "")]
                continue
            if channel and label == "页面提示":
                value = "同步主商品优惠防破价；链接到她的橱窗验证"
            if action.get("action") == "dy.designated_commission" and label == "将写入":
                rate = re.search(r"fixed commission\s+([0-9.]+%)", value)
                if rate:
                    value = f"固定佣金 {rate.group(1)}"
            if action.get("action") == "dy.designated_commission" and label == "低佣金规则":
                floor = re.search(r"底线\s*([0-9.]+%?)", value)
                if floor:
                    value = f"底线 {floor.group(1)}"
            if label in ("提醒", "页面提示", "说明", "注意"):
                value = self._compact_declaration(value)
            values = grouped.setdefault(label, [])
            if value not in values:
                values.append(value)
        if channel_term:
            if "渠道类型" in grouped:
                grouped["渠道类型"] = [value if channel_term in value else value + "；" + channel_term
                                       for value in grouped["渠道类型"]]
            else:
                grouped["渠道类型"] = [channel_term]
        lines: List[str] = []
        for label, values in grouped.items():
            current = f"  {label}："
            for value in values:
                if len(current) + len(value) + 1 > 320 and current.strip() != f"{label}：":
                    lines.append(current)
                    current = f"  {label}（续）："
                current += ("；" if current.strip() not in (f"{label}：", f"{label}（续）：") else "") + value
            if current.strip() not in (f"{label}：", f"{label}（续）："):
                lines.append(current)
        if sku_rows:
            priced, stocks = [], []
            for label, value in sku_rows.items():
                name = label.rsplit(" ", 1)[-1].replace("均码", "")
                found = re.search(r"日常价\s*([0-9.]+)\s*元\s*→\s*渠道价\s*([0-9.]+)\s*元", value)
                priced.append(f"{name} {found.group(1)}→{found.group(2)}" if found else value)
                stock = re.search(r"库存\s*(?:增\s*)?([0-9]+)", value)
                if stock:
                    stocks.append(int(stock.group(1)))
            summary = f"  SKU：{len(sku_rows)} 个；" + "；".join(priced)
            if len(priced) == sum(bool(re.search(r"日常价\s*([0-9.]+)\s*元", value)) for value in sku_rows.values()):
                summary += " 元"
            if stocks:
                summary += f"；库存合计 {sum(stocks)} 件"
            lines.append(summary)
        return lines

    def preview(self, payload, held=None):
        worker, platforms, config, cfg, catalog = self._env()
        raw = payload["action"]
        if raw.get("action") == shared_channel.ACTION:
            try:
                old = self._ledger_block(raw)
                if old:
                    return Preview(False, problems=[old])
                plan, lines = shared_channel.preview(self.s, platforms, cfg, catalog, raw)
                return Preview(True, [safe(x, self.ids(payload)) for x in lines], plan, payload={"action": raw})
            except shared_channel.Stop as exc:
                return Preview(False, problems=[str(exc)])
            except platforms.ActionError as exc:
                return Preview(False, problems=[safe(str(exc), self.ids(payload))])
            except Exception as exc:
                return Preview(False, problems=[f"共链证据不完整（{type(exc).__name__}），请核对店铺、账号和 CLI 版本。"])
        context = dict(worker.invite_context(config, None))
        if (cfg.get("xhs_plan_coupons") and "xhs" in cfg.get("dirs", {}) and isinstance(raw, dict)
                and raw.get("action") == "xhs.direct_plan" and raw.get("items_from") in ("samples", "named")):
            context["coupons"] = True
        block = platforms.preview(raw, cfg, catalog=catalog, context=context,
                                  sample_source=lambda *args: xhs_samples.source(platforms, *args))
        action = block.get("action")
        ids = list(self.ids({"action": action or raw})) + [str((block.get("run") or {}).get("buyer_id") or "")]
        if block.get("verdict") != "ready" or not isinstance(action, dict):
            why = platforms.VERDICTS.get(block.get("verdict"), str(block.get("verdict")))
            problems = [safe(p, ids) for p in block.get("problems") or []] or [why]
            said = [f"{why}：" + "；".join(problems)] if problems != [why] else problems
            hints = self._refusal_hints(platforms, block)
            if hints:                                   # (kept whole: the refusal's 1,500 characters end with them)
                room = 1500 - sum(len(h) + 1 for h in hints)
                said = ["；".join(said)[:max(room, 200)], *hints]
            return Preview(False, problems=said)
        idle = _idle_plan(action, block.get("run"))
        if idle:                                        # (2026-12-16: a card whose 「执行」 would write nothing is not made)
            return Preview(False, problems=[safe(idle + block.get("plan_scope_note", ""), ids)])
        checks, extra = [], {}
        if action["action"] in pricecheck.ACTIONS:
            try:
                scope = payload.get("price_scope")
                checks, problems, extra = pricecheck.audit(
                    self.s, platforms, cfg, catalog, action, block.get("run") or {},
                    **({"scope": scope} if scope else {}))
            except pricecheck.Unclear as exc:
                problems = [str(exc)]
            except Exception as exc:
                problems = [f"取不到完整核价数据（{type(exc).__name__}），请核实平台登录、账号及商品目录"]
            if problems:
                return Preview(False, problems=["买手核价未通过，口令和券暂未办。"
                                                + "；".join(safe(p, ids) for p in problems)], payload=extra)
        if "sample_balance" in block:
            # Recomputed under the same CLI locks on every approval. A partial
            # receipt must invalidate the old preview even if no product vanished.
            extra["sample_balance"] = block["sample_balance"]
        old = self._ledger_block(action)
        if old:
            return Preview(False, problems=[old])
        entry = platforms.catalog_item(catalog, platforms.catalog_platform(action), action.get("item_id") or "")
        facts = [f for s in block.get("steps") or [] for f in s.get("facts") or []] + list(block.get("facts") or [])
        effect = platforms.effect_of(action)
        if platforms.system_items(action):
            selection = "已发未退的商品" if platforms.plan_from_samples(action) else "明确点名的商品"
            effect = f"按{selection}核对定向计划并读回口令，原有商品和券保留"
            if (block.get("run") or {}).get("coupons"):
                effect += "，只为本次选中的缺券商品建券，逐张读回核验"
        caveat = (platforms.ACTIONS.get(action["action"]) or {}).get("caveat") or ""
        if action["action"] == "dy.designated_commission":
            effect = "建指定达人佣金策略（长期有效，仅对她；页面说次日 0 点生效）"
            if caveat:
                caveat = "未推广时先建推广"
        elif action["action"] == "dy.channel_goods":
            effect = "复查后按 9 折建渠道品（长期有效）并绑定她；两步核验才发链接"
        rows = list(platforms.describe(action, entry)) + facts
        lines = [f"要做的：{platforms.label(action['action'])}", *checks]
        nick = _nickname(facts)
        if action["action"] in ("dy.channel_goods", "dy.designated_commission"):
            if not nick:
                from .dossier import creator_of_account, Dossiers
                path = self.s.agent_home / "dossiers.db"
                cid = creator_of_account(path, action.get("creator_platform_id"))
                if cid:
                    with contextlib.closing(Dossiers(path)) as store:
                        nick = store.get(cid)["name"]
            details, sku_names, warnings = [], {}, []
            if (entry or {}).get("title"):
                details.append(safe("商品全名：" + entry["title"], ids))
            for fact in facts:
                label, value = str(fact.get("label", "")), str(fact.get("value", ""))
                if label.startswith("SKU "):
                    parts = label.split(" ", 2)
                    if len(parts) == 3:
                        sku_names[parts[1]] = safe(parts[2], ids)
                if label == "提醒" or (label == "页面提示" and re.search("冲突|低于|不足|异常|违规", value)):
                    warnings.append(safe(value, ids))
                if label and value:
                    details.append(safe(f"{label}：{value}", ids))
            extra.update(details=details, sku_names=sku_names, warnings=warnings)
        if nick:                                    # the id's last 4 characters alone do not say whom this is for
            lines.append(f"  达人：{tail(action.get('creator_platform_id'))}（昵称：{nick}）")
        compact = compact_cards(self.s)             # (2026-12-16: compact cards say a product's full title once and
        lines += self._compact_platform_rows(action, rows, effect, caveat, short_titles=compact)   # no 「做了会怎样」)
        if not compact:
            lines.append("做了会怎样：" + self._compact_declaration(effect))
        if caveat:
            lines.append("提醒：" + self._compact_declaration(caveat))
        if action["action"] == "dy.designated_commission":
            for values in (lines, extra["details"]):
                values[:] = [re.sub(r"这?条?写命令还没在真实平台上?跑过", "执行后核验", x) for x in values]
        return Preview(True, [safe(line, ids).replace("！", "。")[:400] for line in lines[:400]], block.get("run") or {},
                       payload={"action": action, **extra})

    def execute(self, item, key, say, held):
        worker, platforms, config, cfg, catalog = self._env()
        action = item["payload"]["action"]
        if action["action"] == shared_channel.ACTION:
            return Outcome(*shared_channel.apply(self.s, platforms, cfg, worker.platform_ledger(), item, key))
        context = {"packet_id": f"agent-{item['bundle']}-{item['n']}", **worker.invite_context(config, None)}
        if hasattr(platforms, "CLI_HOLD"):
            context[platforms.CLI_HOLD] = held          # a wx read-back lets the lock go while it waits
        if action["action"] == "dy.channel_goods":      # channel products an earlier try made and did not bind
            left = [str(((o["record"] or {}).get("created") or {}).get("channel_id") or "") for o in item["related"]
                    if (o["record"] or {}).get("outcome") != "VERIFIED_SUCCESS"]
            if [c for c in left if c.isdigit()]:
                context["leftover"] = [c for c in left if c.isdigit()][:5]
        record = platforms.execute(action, cfg, plan=item["run"], key=key, ledger=worker.platform_ledger(),
                                   catalog=catalog, context=context)
        written = platforms.written_state(record)
        try:
            checked = platforms.check_record(record)
        except Exception:
            checked = {"outcome": record.get("outcome") or "UNKNOWN", "problems": list(record.get("problems") or [])[:5],
                       "created": {}}
        outcome = checked["outcome"]
        words = f"{outcome}：{platforms.outcome_text(outcome)}"
        ids = self.ids(item["payload"])
        mine = [safe(p, ids) for p in checked.get("problems") or []][:5]
        earlier = record.get("earlier") if isinstance(record.get("earlier"), dict) else {}
        if earlier.get("outcome"):                      # ALREADY_RUN: never run again, the earlier outcome is the answer
            mine.append("这个批准号上一次的结果：" + platforms.outcome_text(str(earlier["outcome"])))
        created = checked.get("created") or {}
        shown = platforms.without_code({"created": created})["created"]
        kept = {"outcome": outcome, "written": written, "problems": mine, "created": shown}
        said = _created_lines(created, ids)
        known = "；".join(f"{CREATED_WORDS[k]} {_model_value(k, created[k], ids)}" for k in MODEL_SEES if k in created)
        hidden = "、".join(CREATED_WORDS[k] for k in created if k in CREATED_WORDS and k not in MODEL_SEES)
        tell = (f"（{known}）" if known else "") + (f"；{hidden}已经给运营看了，不在这里" if hidden else "")
        if written == "verified":
            return Outcome("done", ["已做好，平台上读回核验过了。", *said, *[f"  {p}" for p in mine]],
                           f"已做好（{words}）{tell}", kept, "已做好，读回核验通过")
        if written == "not_done":
            return Outcome("failed", [f"没有做成，平台上什么都没写（{words}）。", *[f"  {p}" for p in mine], *said],
                           f"没做成，平台上什么都没写（{words}）：" + wrap_untrusted("；".join(mine)), kept, f"没做成（{words}）")
        hold = (f"结果不确定（{words}）：平台上可能已经做了一部分或全部。先到平台后台核对，不要再提同样的事；"
                f"核对完了回「已处理 {item['bundle']} 的 {item['n']}」。")
        return Outcome("unknown", [hold, *[f"  {p}" for p in mine], *said],
                       f"结果不确定（{words}）{tell}：不要再提同样的事，等运营核对", kept, f"结果不确定（{words}）")


def platform_detail(payload: dict) -> List[str]:
    """Extra identifiers for 看 N only. Style changes cannot alter a preview digest."""
    action = payload.get("action")
    if not isinstance(action, dict) or not action.get("item_id"):
        return []
    return ["商品 ID：" + safe(action["item_id"]), *payload.get("details", [])]


def _nickname(facts) -> str:
    """The creator's nickname when the preview's facts carry one (the platform's word, not ours: shown, never believed)."""
    for f in facts:
        if not isinstance(f, dict):
            continue
        label, value = str(f.get("label") or ""), str(f.get("value") or "").strip()
        if label.startswith("达人昵称") and value:
            return value[:30]
        if label == "买手" and value:                    # 「<昵称>（粉丝 …，笔记 …），userId …：请核对…」
            return re.split(r"[（(]", value, maxsplit=1)[0].strip()[:30]
    return ""


def _model_value(key: str, value: Any, ids) -> str:
    """A made value as the model reads it in the execution's note: one line, the creator's id by its last 4, at most
    ``MODEL_VALUE_MAX`` long (the 口令 whole: it is a code, never an id to shorten)."""
    value = "、".join(map(str, value)) if isinstance(value, list) else str(value)
    return (plain(value) if key == "invite_code" else safe(value, ids))[:MODEL_VALUE_MAX]


def unlogged(note: Any) -> str:
    """An approval's note as the trajectory log (``loop.Session.log``: steps.jsonl) keeps it: the 口令 and the link the
    model read (2026-12-16, ``MODEL_SEES``) out.  The log has kept no 口令 or link of an execution since review F12; a 口令
    is letters and digits only (``platforms.check_record``), a link has no space."""
    return _UNLOGGED.sub(r"\1（不记）", str(note or ""))


def _idle_plan(action: Any, run: Any) -> str:
    """2026-12-16 (seen on the shop's computer): the words instead of a card for a 口令 of xhs.direct_plan whose 「执行」
    would write nothing.  Her running plan already holds every product asked for (``platforms``: run ``("code",
    "coupons")``, only its 口令 read back) and every product of it already has its coupon (``coupons``: nothing to make,
    nothing skipped).  "" for anything else: a plan that is made or added to, a coupon to make, a product that will lack
    one (its card says why), and a plan that only reads its 口令 on a computer without the coupons (that read is what such
    a card is for)."""
    if not isinstance(action, dict) or action.get("action") != "xhs.direct_plan" or not isinstance(run, dict):
        return ""
    coupons = run.get("coupons")
    if list(run.get("steps") or ()) != ["code", "coupons"] or not isinstance(coupons, dict):
        return ""
    if coupons.get("make") or coupons.get("skip") or not coupons.get("have"):
        return ""
    name = plain(str(run.get("name") or ""))[:40] or "（没有名字）"
    return IDLE_PLAN.format(name=name, n=len(run.get("items") or []) or len(coupons["have"]))


def _created_lines(created: dict, ids) -> List[str]:
    """What an execution made, for the operator (the 口令 and the links too: they are his to give to her)."""
    out = []
    for key, label in CREATED_WORDS.items():
        if key in created:
            value = created[key]
            value = "、".join(map(str, value)) if isinstance(value, list) else str(value)
            out.append(f"  {label}：" + (plain(value) if key == "invite_code" else safe(value, ids)))
    return out


class _AssistKind(Kind):
    """Common ground of the kinds that run assist.py as a subprocess (it takes its own locks)."""

    assist_fingerprint = True
    started = re.compile(r"(?!)")   # the line assist.py prints once it has begun to write (at the start of a line)
    refuses = ()                 # the exit codes of a command that stopped BEFORE it began (assist.py's Refused)
    not_written = re.compile(r"(?!)")   # the line it prints when it began and the platform wrote nothing (start of a line)

    def _spec(self, payload) -> Path:
        return Path(self.s.workspace) / payload["spec"]

    def verify(self, payload):
        try:
            data = self._spec(payload).read_bytes()
        except OSError:
            return "单子文件不见了"
        return "" if hashlib.sha256(data).hexdigest() == payload.get("spec_sha256") else "单子文件在预览以后被改过"

    def _run(self, argv, timeout):
        return _assist.run(self.s, self.s.workspace, argv, timeout=timeout)

    def _shown(self, out: str, err: str, ids) -> List[str]:
        lines = [safe(x.rstrip(), ids) for x in (out or err or "").splitlines()]
        return [x for x in lines if x.strip() and not x.lstrip().startswith("收件：")][-30:]

    def _write(self, item, argv, say) -> Outcome:
        """One write command.  What it says about itself is read from lines of ITS OWN output that START with the words
        it prints (``开始建（…``, ``平台没有建（什么都没写）``, ``结果：…（CODE）``, ``写完：…``), never from those words
        somewhere inside a line: a chat line, a title or a cell can hold any words."""
        ids = self.ids(item["payload"])
        try:
            rc, out, err = self._run(argv, WRITE_TIMEOUT_SEC)
        except ToolError as e:
            return Outcome("unknown", [f"结果不确定（命令没有正常结束：{e}）：可能已经做了一部分或全部。先到平台核对，别再提同样的事；"
                                       f"核对完了回「已处理 {item['bundle']} 的 {item['n']}」。"],
                           "结果不确定（命令没有正常结束）：不要再提同样的事，等运营核对", {}, "命令没有正常结束")
        text = self._shown(out, err, ids)
        began = bool(self.started.search(out))
        if rc == 0 and self._complete(out):
            made = dict(re.findall(r"^\s*(寄样单号|借样单号|退样单号)：([0-9A-Za-z_-]+)", out, re.M))
            made_s = "；".join(f"{k} {v}" for k, v in made.items())
            summary = self._done_lines(text)
            return Outcome("done", ["已做好。", *[f"  {x}" for x in summary]],
                           "已做好" + (f"（{made_s}；单号是内部的，不发给达人）" if made_s else ""),
                           {"made": made}, "已做好")
        if (not began and rc in self.refuses) or (began and rc == 1 and self._nothing_written(out)):
            return Outcome("failed", ["没有做成，什么都没写：", *[f"  {x}" for x in text]],
                           "没做成，什么都没写：" + wrap_untrusted("；".join(x.strip() for x in text[-3:])), {}, "没做成，什么都没写")
        return Outcome("unknown", [f"结果不确定（命令退出码 {rc}）：可能已经做了一部分或全部。先到平台核对，别再提同样的事；"
                                   f"核对完了回「已处理 {item['bundle']} 的 {item['n']}」。", *[f"  {x}" for x in text]],
                       "结果不确定：不要再提同样的事，等运营核对（命令最后说的，别人的话在里面）：" + wrap_untrusted("；".join(x.strip() for x in text[-2:])),
                       {}, f"结果不确定（命令退出码 {rc}）")

    def _nothing_written(self, out: str) -> bool:
        """The command's own line says nothing was written, and its 结果 line (when it has one) agrees."""
        if not self.not_written.search(out):
            return False
        codes = re.findall(r"^结果：.*（([A-Z_]+)）[ \t]*$", out, re.M)
        return not codes or codes[-1] in NOT_WRITTEN_CODES

    def _done_lines(self, text: List[str]) -> List[str]:
        return text

    def _complete(self, out: str) -> bool:
        return True


REPEAT_LINE = "  ！包含她曾寄过的商品（已启用 allowRepeat）：聚水潭不会再拦，确认确实要再寄"


class OrderKind(_AssistKind):
    """A sample order, a return order, a loan: ``assist.py preview`` then ``create --yes-i-read-this <fingerprint>``."""

    name = "order"
    recheck_always = True
    started = re.compile(r"^开始建", re.M)
    not_written = re.compile(r"^(?:平台|聚水潭)没有建（什么都没写）", re.M)
    refuses = (1,)

    def ids(self, payload):
        if payload.get("loan"):
            return []                    # a loan is lent to a studio (a name, not a platform id): shown in full
        return [payload.get("creator") or ""]

    def title(self, payload):
        what = {"jst.sample_order": "寄样单", "jst.return_order": "退样单", "jst.loan_order": "借样单"}[payload["action"]]
        who = str(payload.get("creator") or "") if payload.get("loan") else tail(payload.get("creator"))
        return (f"{what} · {who}" + ("（再寄一张）" if payload.get("command") == "create-again" else "")
                + ("（含她寄过的同款）" if payload.get("allow_repeat") else ""))

    def targets(self, payload, run):
        return [f"order|{payload['action']}|{str(payload.get('creator') or '').lower()}"]

    def _argv(self, payload, verb) -> List[str]:
        again = "-again" if payload.get("command") == "create-again" else ""
        return [verb + again, payload["spec"], *(["--loan"] if payload.get("loan") else [])]

    def verify(self, payload):
        return super().verify(payload) or cooperation.check_order(self.s, payload)

    def _region(self, payload) -> str:
        try:
            r = json.loads(self._spec(payload).read_text(encoding="utf-8")).get("receiver") or {}
            return f"{r.get('province') or ''}{r.get('city') or ''}" or "（单子里没写）"
        except (OSError, ValueError, AttributeError):
            return "（读不出）"

    @staticmethod
    def _done_lines(text: List[str]) -> List[str]:
        """Keep only the concise receipt lines (order number, read-back status) instead of reprinting the whole order."""
        keep = [x.strip() for x in text if x.lstrip().startswith(("寄样单号：", "退样单号：", "借样单号：", "读回："))]
        return keep or text[-4:]

    @staticmethod
    def _compact_preview(lines: List[str]) -> List[str]:
        """Trim redundant CLI boilerplate from a passing order preview while keeping every safety fact and warning."""
        out: List[str] = []
        section = ""
        sheet_ok, sheet_warn = 0, []
        for line in lines:
            s = line.strip()
            if not s:
                continue
            if s.startswith(("预览（只读", "借样单的预览（只读", "说明：只是预览", "执行时还会做：")):
                continue
            if s.startswith("聚水潭 / 平台说："):
                section = "jst"
                out.append(line)
                continue
            if s.startswith("对图单："):
                section = "sheet"
                continue
            if section == "sheet":
                if s.startswith("有「！要再看」的行"):
                    continue
                if "√ 图对得上" in s:
                    sheet_ok += 1
                elif "！要再看" in s or "没有这个编码" in s or "整款图" in s:
                    sheet_warn.append(line)
                else:
                    section = ""
                    out.append(line)
                continue
            if section == "jst" and s.startswith(("收货：", "快递：", "商品：")) and "库存风险" not in s:
                continue
            # Strip trailing duplicate 「full title」 appended after 「× N」 on hat lines
            line = re.sub(r"(\s+×\s+[0-9]+)\s+「[^」]{4,}」\s*$", r"\1", line)
            out.append(line)
        if sheet_ok or sheet_warn:
            if sheet_warn:
                out.append(f"对图单：{sheet_ok} 顶对得上，{len(sheet_warn)} 顶需确认")
                out.extend(sheet_warn)
            else:
                out.append(f"对图单：全部 {sheet_ok} 顶对得上")
        return _tidy(out)

    def preview(self, payload, held=None):
        bad = self.verify(payload)
        if bad:
            return Preview(False, problems=[bad])
        rc, out, err = self._run(self._argv(payload, "preview"), ORDER_PREVIEW_SEC)
        ids, card, model = self.ids(payload), [], []
        for raw in (out or err or "").splitlines():
            line = safe(raw.rstrip(), ids)
            if _INSTRUCTION.match(line):          # assist.py's own instruction lines (whole-line shapes, not words)
                continue
            if line.lstrip().startswith("收件："):
                # assist.py's own masked line (written for people: the name's first character, the district, the first
                # street characters: what the operator checks the parcel against) AND the region of the order file
                card.append(line)
                card.append(f"  收件地区（单子文件里的省、市）：{self._region(payload)}（门牌和电话在单子文件里，这里不列）")
                continue
            card.append(line)
            if not line.lstrip().startswith("手机 "):
                model.append(line)
        card, model = self._compact_preview(_tidy(card)), _tidy(model)
        note = str(payload.get("courier_note") or "")
        if note:                                  # (P8.6: nobody named a courier; ``courier.choose`` did, and this is why)
            at = next((i for i, x in enumerate(card) if x.strip().startswith("快递：")), len(card) - 1)
            card.insert(at + 1, "  " + safe(note))
        if payload.get("allow_repeat"):           # (P11: first, where he cannot miss it)
            card.insert(0, REPEAT_LINE)
        found = last_fingerprint(out)
        if rc != 0 or not found:
            return Preview(False, problems=model[-40:] or [f"预览没有给出结果（退出码 {rc}）"])
        images = list(dict.fromkeys(p.strip() for p in _PREVIEW_SHEET.findall(out or "") if p.strip()))
        extra = {"fingerprint": found}
        if payload["action"] == "jst.sample_order":
            path = Path(self.s.home) / "assistant" / "previews" / (found + ".json")
            try:
                record = json.loads(path.read_text("utf-8"))
                identity = record["sample_identity"]
                if (record["fp"] != found or not all(re.fullmatch("[0-9a-f]{64}", identity[k]) for k in ("order", "after"))):
                    raise ValueError
                extra["sample_identity"] = {k: identity[k] for k in ("order", "after")}
                extra["manual_stock"] = record.get("manual_stock") is not False
                extra["sample_evidence"] = record.get("evidence")
            except (OSError, ValueError, TypeError, KeyError):
                if "sample_identity" in payload:
                    return Preview(False, problems=["未能核对寄样预览记录，请重新预览"])
        return Preview(True, card, None, payload=extra, images=images)

    def execute(self, item, key, say, held):
        p = item["payload"]
        reservation = {}
        problem = cooperation.check_order(self.s, p, reservation)
        if problem:
            return Outcome("failed", [problem], problem, {}, problem)
        out = self._write(item, [*self._argv(p, "create"), "--yes-i-read-this", p["fingerprint"]], say)
        if out.state == "failed" and reservation and not cooperation.release(self.s, reservation):
            out.lines.append("置换选款已变化，原名额暂保留，请核实。")
        if out.state == "unknown":     # assist.py's own 「settle」 (a record only it can make) comes with the lines it printed
            out.lines.append("  助手自己也记着这一张的结果不确定，它的 settle 命令（见上面的几行）要店主在聚水潭看过以后另外记。")
        return out


_DOC_INSTRUCTION = re.compile(                      # the dry run's own instruction lines, by their whole-line shapes
    r"^(?:指纹：[0-9a-f]{12}（[0-9]+ 分钟内、.*|写之前：.*|确实空着（或者就是我们的）、他看过上面每一格.*"
    r"|\s+python -X utf8 .+ doc fill \"[^\"]+\" --plan \S+ --write --page-checked --fingerprint [0-9a-f]{12}(?: --skip-pictures)?)\s*$")
_DOC_CELL = re.compile(r"^  (\S+?(?:「[^」]*」)?) ← .*｜(现在是「.*」|现在空着|现在读不出（\*+）|现在读不出)$")
_DOC_ROW = re.compile(r"^第 ([0-9]+) 行(?:（.*）)?：(品牌列空着|已经是我们的行|品牌列读不出|别人的行)$")
_DOC_SHEET = re.compile(r"^子表 (\S+?)；plan ")
DOC_LINES_MAX = 400


def _tdocs():
    """tools/assistant/tdocs.py as a library: the plan is read by the very parser the write command uses."""
    return load_module("webot_agent_tdocs", ASSIST_FILE.with_name("tdocs.py"))


class DocKind(_AssistKind):
    """An agency's online sheet: ``doc fill`` (a dry run) then ``doc fill --write --page-checked --fingerprint``.

    The CARD is built from the plan the tool holds (the order file, its hash checked): one line for every cell, with its
    full text, in the order the plan is written in.  The dry run is run for what only it can say (its fingerprint, its
    problems, what is in each cell now) and has to agree with the plan on the number of cells; nothing the card shows
    is filtered out of its output, so no cell can be written without being on the card."""

    name = "doc"
    started = re.compile(r"^开始写", re.M)
    refuses = (2, 4)           # tdocs: 2 refused (nothing written), 4 the connector (before the first write)

    def title(self, payload):
        return f"填在线表格 · {payload.get('rows')} 行"

    def targets(self, payload, run):
        return [f"doc|{payload['link'].split('?')[0]}"]

    def preview(self, payload, held=None):
        bad = self.verify(payload)
        if bad:
            return Preview(False, problems=[bad])
        tdocs = _tdocs()
        try:
            _, file_id, tab = tdocs.parse_link(payload["link"])
            plan = tdocs.load_plan(payload["spec"], self.s.workspace)
        except tdocs.Refused as e:
            return Preview(False, problems=[safe(f"plan 或链接不合格：{e}")])
        rc, out, err = self._run(["doc", "fill", payload["link"], "--plan", payload["spec"]], ORDER_PREVIEW_SEC)
        dry = [x.rstrip() for x in (out or err or "").splitlines()]
        found = last_fingerprint(out)
        if rc != 0 or not found:
            said = [safe(x) for x in dry if x.strip() and not _DOC_INSTRUCTION.match(x)]
            return Preview(False, problems=_tidy(said)[-40:] or [f"演练没有给出结果（退出码 {rc}）"])
        try:
            lines, images = self._card(tdocs, plan, file_id, tab, dry)
        except ValueError as e:
            return Preview(False, problems=[str(e)])
        if len(lines) > DOC_LINES_MAX:
            return Preview(False, problems=[f"这份 plan 太大（卡片要 {len(lines)} 行）：分成几次填"])
        return Preview(True, [*lines, DOC_PAGE_LINE], None, payload={"fingerprint": found}, images=images)

    @staticmethod
    def _read_dry(dry):
        """What the dry run says, read from lines of exactly its own shapes: the sheet it used, per row the tag and the
        cells (column name, what is there now), per row the columns it could not read, and its 「提醒：」 lines."""
        sheet, rows, notes = "", [], []
        for x in dry:
            m = _DOC_SHEET.match(x)
            if m and not sheet and not rows:
                sheet = m.group(1)
                continue
            m = _DOC_ROW.match(x)
            if m:
                rows.append({"row": int(m.group(1)), "tag": m.group(2), "cells": [], "hidden": ""})
                continue
            m = _DOC_CELL.match(x)
            if m and rows:
                rows[-1]["cells"].append((m.group(1), m.group(2)))
                continue
            m = re.match(r"^  这一行另外被遮住（读不出）的列：(\S+)$", x)
            if m and rows:
                rows[-1]["hidden"] = m.group(1)
            elif x.startswith("提醒："):
                notes.append(x)
        return sheet, rows, notes

    def _card(self, tdocs, plan, file_id, tab, dry):
        """``(lines, images)`` from the plan, with the dry run's word on what each cell holds now.  ``ValueError``: the dry
        run and the plan disagree (the rows, the number of cells, a column): nothing is proposed."""
        sheet, said, notes = self._read_dry(dry)
        if [r["row"] for r in said] != [row.page_row for row in plan.rows]:
            raise ValueError("演练报告的行和 plan 的行对不上：不提议，什么都没写。")
        planned, reported = sum(len(row.cols()) for row in plan.rows), sum(len(r["cells"]) for r in said)
        if planned != reported or any(len(r["cells"]) != len(row.cols()) for r, row in zip(said, plan.rows)):
            raise ValueError(f"演练报告的格子数（{reported}）和 plan 的格子数（{planned}）对不上：不提议，什么都没写。")
        work = Path(self.s.workspace).resolve()
        lines = [f"目标：腾讯文档 文件 {file_id}，" + (f"子表 {tab}" if tab else f"子表（链接里没写）：演练用的是 {sheet or '默认的那个'}"),
                 f"品牌 {plan.brand}（品牌列 {tdocs.col_letter(plan.brand_col)}，表头在第 {plan.header_api_row + 1} 行）；"
                 f"{len(plan.rows)} 行、{planned} 格："]
        images: List[str] = []
        for row, r in zip(plan.rows, said):
            lines.append(f"第 {row.page_row} 行" + (f"（{row.name}）" if row.name else "") + f"：{r['tag']}")
            for c, (colname, now) in zip(sorted(row.cols()), r["cells"]):
                if not colname.startswith(tdocs.col_letter(c)):
                    raise ValueError(f"演练报告的第 {row.page_row} 行 {colname} 列和 plan 的 {tdocs.col_letter(c)} 列对不上：不提议。")
                if c in row.cells:
                    typ, val = row.cells[c]
                    shown = f"「{val}」（文字）" if typ == "STRING" else f"{tdocs.fmt_value(val)}（数字）"
                elif c in row.links:
                    url, text = row.links[c]
                    shown = f"链接 {url}" + ("" if text == url else f"（显示「{text}」）")
                else:
                    rel = str(row.pictures[c].resolve().relative_to(work)).replace(os.sep, "/")
                    images.append(rel)
                    shown = f"图片 {rel}"
                lines.append(f"  {colname} ← {shown}｜{now}")
            if r["hidden"]:
                lines.append(f"  这一行另外被遮住（读不出）的列：{r['hidden']}")
        if images:
            lines.append(f"会插入这 {len(images)} 张图：" + "、".join(dict.fromkeys(images)))
        if plan.style:
            lines.append("样式：" + "，".join(f"{k} {v}" for k, v in plan.style.items()))
        else:
            lines.append("样式：plan 没给，不动样式")
        if plan.number_formats:
            lines.append("数字格式：" + "，".join(f"{tdocs.col_letter(c)} 列 {f}" for c, f in sorted(plan.number_formats.items())))
        lines += notes
        return [safe(x) for x in lines], list(dict.fromkeys(images))

    def execute(self, item, key, say, held):
        p = item["payload"]
        return self._write(item, ["doc", "fill", p["link"], "--plan", p["spec"], "--write", "--page-checked",
                                  "--fingerprint", p["fingerprint"]], say)

    def _complete(self, out):
        return bool(re.search(r"^写完：", out, re.M))



def _slides():
    """src/agent/slides.py, loaded on use (it imports this module, so not at the top)."""
    from . import slides
    return slides


class DeckKind(Kind):
    """A page of an agency's online SLIDES (``docs.qq.com/slide/…``): our page filled box by box, or the blank template
    duplicated and the copy filled.  Everything is in ``slides.py``; this is its door into the store.  The deck is read again
    at every approval (``recheck_always``): it is edited by many people at once, and a page whose count or digest is not the
    one the operator saw is never written (the preview changes: he is shown the new one and answers again)."""

    name = "deck"
    recheck_always = True

    def title(self, payload):
        return f"填在线手卡 · 第 {payload.get('page')} 页" + ("（先复制模板页）" if payload.get("duplicate_template") else "")

    def targets(self, payload, run):
        return [f"deck|{payload['file_id']}|{payload['page']}"]

    def verify(self, payload):
        return _slides().verify_pictures(self.s, payload)

    def duplicate(self, payload, others, now):
        same = [o for o in others if (o["payload"].get("file_id"), o["payload"].get("page")) == (payload["file_id"], payload["page"])]
        for o in same:
            at = f"确认卡 #{o['bundle']} 第 {o['n']} 项"
            if o["state"] in ("unknown", "executing"):
                return f"同一页上次（{at}）{'还在做' if o['state'] == 'executing' else '的结果不确定'}：先等它做完 / 请店主到页面上看过、回「已处理」，再提议。"
            if all(o["payload"].get(k) == payload.get(k) for k in ("fills", "pictures", "duplicate_template")):
                return f"同样的内容已经在{at}上了（{state_name(o['state'])}）：不用再提议一次。"
        return ""

    def preview(self, payload, held=None):
        got = _slides().preview(self.s, payload)
        return Preview(got["ok"], got["lines"], None, got["problems"], got["payload"], got["images"], got["retry"])

    def execute(self, item, key, say, held):
        r = _slides().run_plan(self.s, item, say)
        return Outcome(r.state, r.lines, r.note, r.record, r.result)


def _tidy(lines: List[str]) -> List[str]:
    out: List[str] = []
    for line in lines[:500]:
        if line.strip() or (out and out[-1].strip()):
            out.append(line[:300])
    while out and not out[-1].strip():
        out.pop()
    return out


def preview_now(kind: Kind, payload: dict) -> Preview:
    """A tool's preview: read-only, under the lock when the kind takes it.  Raises ToolError when it cannot be made."""
    with contextlib.ExitStack() as stack:
        try:
            held = kind.enter(stack, PREVIEW_WAIT_SEC, payload)
        except Busy as e:
            raise ToolError(str(e))
        return kind.preview(payload, held)


def refusal(pv: Preview) -> str:
    return "预览没通过，不能提议（什么都没做）：" + "；".join(x.strip() for x in pv.problems if x.strip())[:1500]
