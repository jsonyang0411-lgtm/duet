"""The three-level automation of the WeChat door (P7.1): what CODE carries out by itself, and what waits for the operator.

``agent.autonomy`` (config.json; ``settings.AUTONOMY_DEFAULTS``) and the operator's own switches (``watch.json``'s
``autonomy``: 「托管模式 全自动 / 半自动 / 关」「开启静默」「静默 23:00-08:00」…) say how far it goes:

* ``manual``: nothing runs by itself; every proposal is a card that waits for 「执行 N」.
* Semi requires the usual private/group switch and a graduated reply unit.
* Even in full mode every item must have graduated separately (trust.py).
* ``full``: ``evaluate_bundle`` sorts a look's bundle into

  - **L0**: only replies, each of them routine (the model marked it, no chat warning, no blocked word, files only from the
    shop's assets or clean reviewed handcards and spreadsheets): sent.
  - **L1**: historical classification only. Orders, platform writes, stock and price commitments always need the owner.
  - **L2**: anything else: a ``need_decision`` notice in the look, a blocked word, a loan, a repeat order, a commission over
    the limit, a preview that is not plain.  The card waits for the operator, with one line saying why.

Nothing here executes, sends or reads a chat: this module judges, parses the operator's switch lines and writes the receipts
(``receipt_mode``: ``realtime`` one line per closure; ``compact`` a silent ledger summed up every ``digest_minutes``).
The quiet hours themselves are ``scheduler.py``'s; ``watch.py`` asks ``in_quiet`` before every automatic message to a creator.
"""

from __future__ import annotations

import json
import re
import time
import unicodedata
from decimal import Decimal
from pathlib import Path
from typing import Any, Dict, List, NamedTuple, Optional, Tuple

from . import courier, critic, scheduler, selfcheck
from .autosend import can_auto_send, policy_of, send_block_reason, status_line
from .proposals import _FULL
from .settings import AUTONOMY_MODES, RECEIPT_MODES, autonomy_of, autonomy_written, return_address_of
from .words import framed

L0, L1, L2 = "L0", "L1", "L2"
MODE_WORDS = {"manual": "关", "semi": "半自动", "full": "全自动"}
RECEIPT_WORDS = {"realtime": "实时", "compact": "精简"}
LEDGER_MAX = 200                        # silent successes kept for the next digest (the oldest go first)
DIGEST_LINES = 4                       # ... and listed in one digest
DONE_MARK, SCHEDULED_MARK, DIGEST_MARK = "【已自动办】", "【定时已发】", "【自动汇总】"
ACTION_WORDS = {"dy.designated_commission": "已建定向佣金", "dy.channel_goods": "已建专属链接", "xhs.direct_plan": "已建小红书口令",
                "wx.designated_commission": "已建微信小店定向计划", "wx.exclusive_price": "已建微信小店专属价"}
ORDER_WORDS = {"jst.sample_order": "已建寄样单", "jst.return_order": "已建退样单", "jst.loan_order": "已建借样单"}
CUSTOM_TERMS = ("price", "sku_price", "stock_per_sku", "coupon_discount")     # a platform action with terms of its own: his to read
WHY = {
    "owner_only": "建单、平台写入及库存和价格承诺须逐次人工审批",
    "untrusted": "这类动作尚未转正，等你确认", "nonstandard": "不属于可转正的标准动作",
    "empty": "卡上没有东西", "manual": "托管模式关着", "need_decision": "这一轮有要你拍板的提醒", "has_notices": "这一轮有给你的提醒",
    "too_many_items": "一张卡上的项太多", "not_proposed": "卡上有一项已经不在等了", "first_look": "第一次看的聊天",
    "scheduled": "定时发送要你确认一次", "model_not_auto_ok": "助手没把这条回复标成常规回复", "chat_warning": "卡上有聊天对不上的提醒",
    "non_asset_file": "附件不是货盘素材，也不是自检全过的手卡", "loan": "线下借样", "repeat_7d": "7 天内再寄（加寄 / 换款）",
    "allow_repeat": "包含她曾寄过的商品（已启用 allowRepeat）",
    "too_many_hats": "顶数超过自动上限", "express": "快递不在自动白名单里", "sheet_unmatched": "对图单没有全部对上",
    "spec_unreadable": "单子文件读不了", "sample_off": "寄样单没开自动", "return_off": "退样单没开自动", "platform_off": "平台动作没开自动",
    "sample_revision": "寄样已重新预览，请确认新单",
    "sample_risk": "达人连续持样未播或无法核实风险，须人工审批",
    "order_kind": "认不出是哪一种单", "commission_over": "佣金超过自动上限", "commission_unknown": "佣金比例读不出",
    "price_check": "核价平台、到手价和优惠期限须店主核对",
    "custom_terms": "带了自定的价格 / 库存 / 折扣", "site_review": "选款网站的提交先给你看", "ships_off": "发货通知没开自动",
    "campaign": "建好的渠道品还要报大促（立减），先给你看",
}


class Verdict(NamedTuple):
    level: str                          # L0 / L1 / L2
    auto: bool                          # code carries the bundle out by itself
    reason: str                         # "ok", or the code of what holds it (``why_text`` says it in a sentence)


# ── what is in force ───────────────────────────────────────────────────────────────────────────────────────────────

def _own(state: Any) -> Dict[str, Any]:
    own = state.get("autonomy") if isinstance(state, dict) else None
    return own if isinstance(own, dict) else {}


def effective(settings: Any, state: Any) -> Dict[str, Any]:
    """``agent.autonomy`` with the operator's switches of ``watch.json`` over it (the mode, the quiet hours, the receipts).
    ``receipt_mode`` nobody chose is compact in full or daily and ``realtime`` otherwise (``semi`` reports as it always did)."""
    cfg, own = autonomy_of(settings), _own(state)
    mode = own.get("mode") if own.get("mode") in (*AUTONOMY_MODES, "daily") else cfg["mode"]
    if mode == "daily":
        written = autonomy_written(settings)
        for key in ("hold_words", "block_patterns"):
            if key not in written:
                cfg[key] = []
    quiet = dict(cfg["quiet_hours"])
    if isinstance(own.get("quiet_enabled"), bool):
        quiet["enabled"] = own["quiet_enabled"]
    start, end = scheduler.parse_hhmm(own.get("quiet_start")), scheduler.parse_hhmm(own.get("quiet_end"))
    if start is not None and end is not None and start != end:
        quiet.update(start=scheduler.hhmm(start), end=scheduler.hhmm(end))
    written = autonomy_written(settings).get("receipt_mode")
    receipt = own.get("receipt") if own.get("receipt") in RECEIPT_MODES else (
        written if written in RECEIPT_MODES and cfg["receipt_mode"] == written else ("compact" if mode in ("full", "daily") else "realtime"))
    return {**cfg, "mode": mode, "quiet_hours": quiet, "receipt_mode": receipt}


def in_quiet(settings: Any, state: Any, now: float, kind: str) -> bool:
    """The hard block: is an automatic message of ``kind`` (``auto_send`` / ``auto_ack`` / ``ships``) to a creator forbidden now?"""
    return scheduler.in_quiet_hours(now, effective(settings, state)["quiet_hours"], kind)


def still_on(settings: Any, state: Any) -> bool:
    """May a reply the quiet hours held back still go by itself (the automation was not switched off meanwhile)?"""
    mode = effective(settings, state)["mode"]
    switches = (state.get("auto") if isinstance(state, dict) else None) or {}
    return mode == "full" or (mode == "semi" and any(switches.get(k) for k in ("private", "group")))


# ── the judgement ──────────────────────────────────────────────────────────────────────────────────────────────────

def _held_word(it: dict, words: List[str]) -> str:
    lines = list(it.get("lines") or [])
    if it.get("kind") == "send":
        lines.extend((it.get("payload") or {}).get("messages") or [])
    for line in lines:
        for word in words:
            if word and word in str(line):
                return f"hold:{word}"
    return ""


def _send_why(settings: Any, eff: dict, pol: dict, it: dict, first_look: bool, by: str) -> str:
    payload = it.get("payload") or {}
    if payload.get("deliver_at"):
        return "scheduled"
    group = payload.get("chat_kind") == "group"
    if first_look and not (pol.get("allow_first_look", False) or (not group and pol.get("allow_first_look_private", True))):
        return "first_look"
    if by == "ships" and not pol.get("allow_ships_auto", True):
        return "ships_off"

    def clean(f):
        kind = _reviewed(settings, f)
        return kind == "xlsx" or (kind == "handcard" and eff["allow_outbox_clean_handcards"])

    return send_block_reason(pol, it, file_ok=clean, more_patterns=eff["block_patterns"])


def _order_why(settings: Any, eff: dict, it: dict) -> str:
    payload = it.get("payload") or {}
    action, sample = payload.get("action"), eff["allow_auto_sample_order"]
    if action == "jst.return_order":
        if payload.get("command") != "create" or payload.get("allow_repeat"):
            return "order_kind"
        return "" if eff["allow_auto_return_order"] and not payload.get("loan") else "return_off"
    if payload.get("loan") or action == "jst.loan_order":
        return "loan"
    elif action != "jst.sample_order":
        return "order_kind"
    if payload.get("manual_stock") or payload.get("recognition_only"):
        return "sample_risk"
    if payload.get("replaces_samples"):
        return "sample_revision"
    if not sample["enabled"]:
        return "sample_off"
    if payload.get("command") != "create":
        return "repeat_7d"
    try:
        spec = json.loads((Path(settings.workspace) / str(payload.get("spec") or "")).read_text(encoding="utf-8"))
        hats = spec["hats"]
        counts = [h.get("qty", 1) for h in hats]
        if any(type(n) is not int or n <= 0 for n in counts):
            return "spec_unreadable"
        count = sum(counts)
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return "spec_unreadable"
    from .pipeline import flagged
    if flagged(settings, spec.get("creator_account") or spec.get("creator_uid") or payload.get("creator"), "risk"):
        return "sample_risk"
    if spec.get("loan") or spec.get("action") == "jst.loan_order":
        return "loan"
    if payload.get("allow_repeat") or spec.get("allow_repeat"):
        return "allow_repeat"                              # (P11: a product she was sent before: always his 「执行」, never alone)
    if not hats or count > min(5, int(sample["max_items_per_order"])):
        return "too_many_hats"
    express = {str(x).upper() for x in sample["allowed_express"]}
    if "allowed_express" not in (autonomy_written(settings).get("allow_auto_sample_order") or {}):
        express.update(courier.defaults(settings))         # (P8.6: the couriers ``agent.sample_logistics`` chooses by itself are
                                                           # standard too, unless config.json wrote its own narrower list)
    if str(spec.get("logistics") or "ZTO").upper() not in express:
        return "express"
    if not any(str(line).strip() == f"对图单：全部 {len(hats)} 顶对得上" for line in it.get("lines") or []):
        return "sheet_unmatched"
    return ""


def _platform_why(eff: dict, it: dict) -> str:
    if (it.get("payload") or {}).get("price_check"):
        return "price_check"
    cfg = eff["allow_auto_platform"]
    action = (it.get("payload") or {}).get("action")
    action = action if isinstance(action, dict) else {}
    if not cfg["enabled"]:
        return "platform_off"
    if action.get("action") not in cfg["actions"]:
        return f"action:{action.get('action')}"
    rate = action.get("commission_rate")
    # PlatformKind normalises a validated rate to text. Compare exactly, including fractional specials.
    run = it.get("run") if isinstance(it.get("run"), dict) else {}
    rates = [rate] if rate is not None or action.get("action") in ("dy.designated_commission", "xhs.direct_plan") else []
    for key in ("items", "add"):
        for entry in run.get(key) or []:
            if isinstance(entry, dict) and "rate" in entry:
                rates.append(entry["rate"])
    for value in rates:
        if not re.fullmatch(r"[0-9]{1,3}(?:\.[0-9]+)?", str(value)) or Decimal(str(value)) <= 0:
            return "commission_unknown"
        if Decimal(str(value)) > min(25, Decimal(str(cfg["max_commission_rate"]))):
            return "commission_over"
    coupons = run.get("coupons") or {}
    if (not isinstance(coupons, dict) or str(coupons.get("ratio", "9")) != "9" or action.get("exclusive") is False
            or any(action.get(k) not in (None, "", []) for k in CUSTOM_TERMS + ("sku_prices", "discount"))):
        return "custom_terms"
    if run.get("campaign"):                 # (2026-12-16) the 渠道品 also goes into the boss's 大促: a 立减 on top of the 9 折,
        return "campaign"                   # and no code knows the 锁价款' floors: his 「执行」, never alone
    return ""


# Unrecognised actions have no unit, even when the configurable filters are empty.
_RED = re.compile(r"库存风险|图库尚未更新|保价|保底|坑位|借样|加寄|重寄|补寄|待定|待确认|TBD|低于底线|破价|返现|"
                  r"[0-8零一二三四五六七八](?:[.点]?[0-9一二三四五六七八九]+)?折|"
                  r"佣金(?:率)?(?:给到|给|是|为|[:：])?(?:2[6-9]|[3-9]\d|二十[六七八九]|三十)|"
                  r"(?:25\.\d*[1-9]\d*|2[6-9]|[3-9]\d|100)(?:\.\d+)?(?:%|个?点)|百分之(?:二十[六七八九]|三十)", re.I)
_QA = re.compile(r"尺码|尺寸|头围|帽围|帽深|帽檐|均码|面料|材质|纯棉|羊毛|货盘|退样地址|退回地址|寄回地址")
_ACK = re.compile(r"(?:老师|亲|您好|你好|好的?|收到[了啦]?|谢谢|辛苦了?|不客气|没问题|明白|稍等|等我|一下|"
                  r"我|您|先|这边|马上|帮|再|核对|处理|确认|问|查|看|回复|稍后|尽快|哈|哦|啦|呀|嗯|哒|ok|[，,。.!！～~、])+", re.I)


def _reviewed(settings, file):
    path, sha = str(file.get("path") or "").replace("\\", "/"), file.get("sha256")
    verdict = critic.verdict_of(settings, sha)
    if not verdict or verdict.get("sha256") != sha or verdict["issues"] or verdict.get("note") or not verdict.get("renderer"):
        return ""
    if verdict.get("standard_terms") is not True:
        return ""
    if verdict.get("kind") == "handcard" and selfcheck.clean_handcard(settings, path, sha):
        return "handcard"
    if (verdict.get("kind") == "xlsx" and path.startswith("outbox/") and path.lower().endswith(".xlsx")
            and verdict.get("images")):
        return "xlsx"
    return ""


_COMMITMENT = re.compile(r"库存|有货|缺货|现货|断货|没货|断码|可发|能发货|供货|可拍|可以拍|备足|补货|备货|锁货|留货|可售|调货|调库|售罄|余量|还剩|够卖|卖完|"
                         r"价格|特价|卖价|售价|标价|卖到|价钱|到手|单价|底价|原价|改价|降价|保价|定价|报价|价差|差价|折扣|优惠|满减|"
                         r"佣金|返点|返现|渠道品|券|折后|(?:卖|还有|只要|能发|仅需)[0-9一二三四五六七八九十百千万两]|[¥￥%]|[0-9一二三四五六七八九十百千万两]+(?:元|块|折|顶|件|个点)")


# A mention of a fabric or size alone cannot authorize additional free-form promises.
# Strip recognized measurements as a whole, never arbitrary numbers or currency.
_QA_PART = re.compile(r"(?:头围|帽围|帽深|帽檐|尺寸|尺码)(?:约|是|为|适合|:)?\d{1,2}(?:\.\d)?"
                      r"(?:(?:到|至|[-~–])\d{1,2}(?:\.\d)?)?(?:厘米|cm)?|"
                      r"老师|您好|你好|亲|这款|这个|帽子|这顶|适合|适用|可调节|左右|建议|正常|标准|"
                      r"尺码|尺寸|头围|帽围|帽深|帽檐|均码|面料|材质|纯棉|全棉|羊毛|羊绒|亚麻|棉麻|聚酯纤维|"
                      r"退样地址|退回地址|寄回地址|在下面|如下|的话|麻烦|寄回|发顺丰|顺丰|到付|运费|标快|我们这边出|"
                      r"当季|官方|货盘|先发|发给|发您|给您|看看|请查收|参考|[您是为的呢哈啦呀哦,。.!~、:]", re.I)


def owner_only(it, settings=None):
    if it.get("kind") != "send":
        return True
    words = "".join(str(m) for m in (it.get("payload") or {}).get("messages") or [])
    normalized = "".join(unicodedata.normalize("NFKC", words).split())
    if _COMMITMENT.search(normalized):
        return True
    address = "".join(unicodedata.normalize("NFKC", return_address_of(settings)).split())
    if address and address in normalized:
        return bool(_QA_PART.sub("", normalized.replace(address, "")))
    return bool(_QA.search(normalized) and _QA_PART.sub("", normalized))


def unit_of(settings, it):
    """Only code-side evidence, never an action label supplied by the model."""
    if owner_only(it, settings):
        return ""
    kind, p = it.get("kind"), it.get("payload") or {}
    lines = "".join(str(x) for x in it.get("lines") or [])
    words = "".join(str(m) for m in p.get("messages") or [])
    if _RED.search("".join(unicodedata.normalize("NFKC", words + lines).split())):
        return ""
    if kind == "send":
        if p.get("deliver_at") or p.get("auto_ok") is not True or "⚠" in lines:
            return ""
        files = p.get("files") or []
        if any(not isinstance(f, dict) for f in files):
            return ""
        if "verified_waybill" in p:
            return "send.waybill" if p["verified_waybill"] is True and not files else ""
        if re.search(r"单号|运单|快递|发货|已发出", words):
            return ""
        if files:
            if all(str(f.get("path")).replace("\\", "/").startswith("assets/") and
                   "货盘" in (words + str(f["path"])) for f in files):
                return "send.standard_qa"
            reviews = {_reviewed(settings, f) for f in files}
            return ("send.clean_handcard" if reviews == {"handcard"} else
                    "office.sheet_clean" if reviews == {"xlsx"} else "")
        address = return_address_of(settings)
        if address and "".join(address.split()) in "".join(words.split()):
            return "send.standard_qa"
        if re.search(r"(?:退样|寄回|退回)地址", words) and address:
            return ""
        if _QA.search(words):
            return "send.standard_qa"
        return "send.routine_ack" if _ACK.fullmatch("".join(words.split())) else ""
    return ""


def evaluate_bundle(settings: Any, state: Any, items: List[dict], *, first_look: bool = False, decisions: int = 0,
                    by: str = "look", trusted=()) -> Verdict:
    verdict = _policy(settings, state, items, first_look=first_look, decisions=decisions, by=by)
    if verdict.auto:
        for item in items:
            if owner_only(item, settings):
                return Verdict(L2, False, "owner_only")
            unit = unit_of(settings, item)
            if not unit or unit not in trusted:
                return Verdict(L2, False, "untrusted" if unit else "nonstandard")
    return verdict


def _policy(settings: Any, state: Any, items: List[dict], *, first_look: bool = False, decisions: int = 0,
                    by: str = "look") -> Verdict:
    """The level of one look's bundle and whether code carries it out.  ``decisions``: how many ``need_decision`` notices the
    look sent the operator (an ``info`` notice is not counted: it holds nothing back); ``by``: ``look`` / ``ships`` / ``sites``."""
    if not items:
        return Verdict(L2, False, "empty")
    eff = effective(settings, state)
    level = L1 if any(it.get("kind") != "send" for it in items) else L0
    if eff["mode"] in ("manual", "daily"):
        return Verdict(L2, False, "manual")
    switches = (state.get("auto") if isinstance(state, dict) else None) or {}
    if eff["mode"] == "semi":
        ok, why = can_auto_send(settings, switches, items, first_look=first_look, has_notices=decisions > 0, by=by)
        if ok and level != L0:
            return Verdict(L2, False, "nonstandard")
        return Verdict(level if ok else L2, ok, why)
    if decisions > 0:
        return Verdict(L2, False, "need_decision")
    if len(items) > int(eff["max_bundle_items"]):
        return Verdict(L2, False, "too_many_items")
    pol, kinds, hold = policy_of(settings), set(eff["auto_kinds"]), list(eff["hold_words"])
    for it in items:
        kind = it.get("kind")
        if it.get("state") != "proposed":
            return Verdict(L2, False, "not_proposed")
        if kind not in kinds or kind not in ("send", "order", "platform"):
            return Verdict(L2, False, f"kind:{kind}")
        if kind == "send":
            why = _send_why(settings, eff, pol, it, first_look, by)
        elif first_look:
            why = "first_look"                              # (a chat nobody looked at before: nothing is written for it unasked)
        else:
            why = (_order_why(settings, eff, it) if kind == "order" else _platform_why(eff, it)) or _held_word(it, hold)
        if why:
            return Verdict(L2, False, why)
    return Verdict(level, True, "ok")


# P11, the safety floor of a split (config cannot loosen it): a reply that speaks of what is being decided or built is never
# sent ahead of the operator's word: an order or a link "made / arranged / sent", a price, a commission, a 保价, a swap.
SPLIT_HELD = re.compile(r"已建|建好|建了|已安排|安排好|安排了|已寄|寄出|已发出|发出了|单号|运单号|链接|口令|佣金|价格|特价|卖价|售价|标价|卖到|价钱|降价|改价|"
                        r"保价|换款|优惠|折扣|打折|[0-9]折")


def split_l0(settings: Any, state: Any, items: List[dict], *, first_look: bool = False, decisions: int = 0,
             by: str = "look", trusted=()) -> List[dict]:
    """P11 (``agent.autonomy.allow_l0_with_decision_notice``): the sends of a bundle that ``evaluate_bundle`` held back ONLY
    because the look also asked the operator to decide something, and that may go by themselves all the same: a plain reply
    the model marked routine (``auto_ok``), that ``_send_why`` (``full``) or ``can_auto_send`` with the chat's switch
    (``semi``) would send alone, that stands BEFORE every write of the card (a reply after one may announce it) and says
    nothing of what is decided or built (``SPLIT_HELD``).  ``[]``: nothing goes, the whole card is his as before."""
    if decisions <= 0 or not items or by == "sites":
        return []
    eff = effective(settings, state)
    if eff["mode"] not in ("semi", "full") or not eff["allow_l0_with_decision_notice"]:
        return []
    if eff["mode"] == "full" and "send" not in set(eff["auto_kinds"]):
        return []
    switches = (state.get("auto") if isinstance(state, dict) else None) or {}
    pol = policy_of(settings)
    writes = [int(it.get("n") or 0) for it in items if it.get("kind") != "send"]
    first_write = min(writes) if writes else None
    out = []
    for it in items:
        payload = it.get("payload") or {}
        if it.get("kind") != "send" or it.get("state") != "proposed" or payload.get("auto_ok") is not True:
            continue
        if first_write is not None and int(it.get("n") or 0) > first_write:
            continue
        if SPLIT_HELD.search("\n".join(str(m) for m in payload.get("messages") or [])):
            continue
        if eff["mode"] == "full":
            why = _send_why(settings, eff, pol, it, first_look, by)
        else:
            ok, why = can_auto_send(settings, switches, [it], first_look=first_look, has_notices=False, by=by)
            why = "" if ok else (why or "no")
        if not why and unit_of(settings, it) in trusted:
            out.append(it)
    most = int(eff["max_bundle_items"]) if eff["mode"] == "full" else int(pol.get("max_items", 1))
    return out if len(out) <= most else []


def why_text(reason: str) -> str:
    """The reason code as a few words for the operator."""
    head, _, rest = str(reason).partition(":")
    if head == "blocked":
        return "回复里有要你把关的词"
    if head == "hold":
        return f"预览里有「{rest}」"
    if head == "kind":
        return "这类动作不在自动范围里"
    if head == "action":
        return "这个平台动作不在自动白名单里"
    if head == "switch_off":
        return "这类聊天的自动开关关着"
    return WHY.get(head, "不在自动范围里")


# ── the operator's switch lines ────────────────────────────────────────────────────────────────────────────────────

_FIXED: Dict[str, Tuple[str, Any]] = {}
for _names, _cmd in (
        (("托管模式全自动", "托管全自动", "全自动托管", "开启全自动", "开全自动", "托管模式全"), ("mode", "full")),
        (("托管模式半自动", "托管半自动", "半自动托管", "开启半自动", "托管模式半"), ("mode", "semi")),
        (("托管模式关", "托管模式关闭", "托管模式手动", "托管关", "关闭托管", "关托管", "停止托管"), ("mode", "manual")),
        (("托管状态", "托管模式", "看托管"), ("status", None)),
        (("开启静默", "打开静默", "开静默", "静默开", "静默开启"), ("quiet", True)),
        (("关闭静默", "关静默", "静默关", "静默关闭", "停用静默"), ("quiet", False)),
        (("静默状态", "看静默", "静默时段", "静默"), ("quiet_status", None)),
        (("看定时", "定时列表", "看定时任务", "定时状态", "定时任务"), ("sched_list", None)),
        (("回执实时", "实时回执", "回执模式实时"), ("receipt", "realtime")),
        (("回执精简", "精简回执", "回执汇总", "回执模式精简"), ("receipt", "compact")),
        (("自动汇总", "看汇总", "看自动汇总"), ("digest", None))):
    for _name in _names:
        _FIXED[_name] = _cmd
_HOUR = r"([01]?[0-9]|2[0-3])(?:[:：点时]([0-5][0-9])?分?)?"
_WINDOW = re.compile(r"^静默(?:时段|时间)?" + _HOUR + r"(?:-|－|—|–|~|～|到|至)" + _HOUR + r"$")
_CANCEL = re.compile(r"^(?:取消定时|撤回定时|取消定时任务|删除定时)#?([1-9][0-9]{0,8})$")


def parse_autonomy_cmd(text: Any) -> Optional[Tuple[str, Any]]:
    """A whole-line command of the operator about the automation, else None: ``("mode", "full" | "semi" | "manual")``,
    ``("status", None)``, ``("quiet", True | False)``, ``("quiet_window", ("23:00", "08:00"))``, ``("quiet_status", None)``,
    ``("sched_list", None)``, ``("sched_cancel", id)``, ``("receipt", "realtime" | "compact")``, ``("digest", None)``."""
    if not isinstance(text, str):
        return None
    cleaned = text.translate(_FULL).strip()
    if "\n" in cleaned or "\r" in cleaned or len(cleaned) > 24:
        return None
    cleaned = cleaned.rstrip("。！!？?").replace(" ", "").replace("\t", "").replace("　", "")
    if cleaned in _FIXED:
        return _FIXED[cleaned]
    found = _CANCEL.match(cleaned)
    if found:
        return "sched_cancel", int(found.group(1))
    found = _WINDOW.match(cleaned.rstrip("～~"))
    if found:
        start = f"{int(found.group(1)):02d}:{found.group(2) or '00'}"
        end = f"{int(found.group(3)):02d}:{found.group(4) or '00'}"
        return ("quiet_window", (start, end)) if start != end else None
    return None


def apply_cmd(state: dict, cmd: Tuple[str, Any]) -> bool:
    """Write a ``mode`` / ``quiet`` / ``quiet_window`` / ``receipt`` command into the door's state; True when it was one."""
    own = state.setdefault("autonomy", {})
    what, value = cmd
    if what == "mode" and value in AUTONOMY_MODES:
        own["mode"] = value
    elif what == "quiet" and isinstance(value, bool):
        own["quiet_enabled"] = value
    elif what == "quiet_window":
        own.update(quiet_enabled=True, quiet_start=value[0], quiet_end=value[1])
    elif what == "receipt" and value in RECEIPT_MODES:
        own["receipt"] = value
    else:
        return False
    return True


# ── what the operator is told ──────────────────────────────────────────────────────────────────────────────────────

def quiet_text(settings: Any, state: Any, now: float) -> str:
    quiet = effective(settings, state)["quiet_hours"]
    if scheduler.quiet_window(quiet) is None:
        return "静默时段：关（夜里也照常自动发）"
    inside = "，现在在静默里，自动要发的排到 " + scheduler.fmt_when(scheduler.quiet_end(now, quiet)) + " 以后" \
        if scheduler.in_quiet_hours(now, quiet) else ""
    return f"静默时段：{quiet['start']}–{quiet['end']} 开（这段时间不自动给达人发消息{inside}）"


def _day(now: float) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(now))


def count(state: dict, now: float, done: int = 0, cards: int = 0) -> None:
    """Today's tally (``自动状态`` shows it): closures code made by itself, and bundles that went to the operator as a card."""
    stats = state.setdefault("autonomy", {}).setdefault("stats", {})
    if stats.get("day") != _day(now):
        stats.clear()
        stats.update(day=_day(now), done=0, cards=0)
    stats["done"] = int(stats.get("done") or 0) + int(done)
    stats["cards"] = int(stats.get("cards") or 0) + int(cards)


def status_text(settings: Any, state: dict, now: float, waiting: int = 0, deferred: int = 0) -> str:
    """The answer to 「自动状态」: the mode, the switches, the quiet hours, today's tally, what waits for its time."""
    eff, own = effective(settings, state), _own(state)
    stats = own.get("stats") if isinstance(own.get("stats"), dict) else {}
    today = stats if stats.get("day") == _day(now) else {}
    mode = {"daily": "日常自动（仅本次运行，回「关闭日常自动」停止）", "manual": "关（每张卡都等你回「执行」）", "semi": "半自动（只自动发已转正且开关允许的常规回复和接话）",
            "full": "全自动（仅自动办已转正的标准动作，其余发确认卡）"}[eff["mode"]]
    receipt = "精简（成功的不逐条说，每 %d 分钟汇总一次）" % int(eff["digest_minutes"]) if eff["receipt_mode"] == "compact" else "实时（每办一件说一行）"
    return "\n".join([
        ("当前：私聊和群聊仅限日常回复" if eff["mode"] == "daily" else f"当前：{status_line(state.get('auto') or {})}"),
        f"托管模式：{mode}",
        quiet_text(settings, state, now),
        f"回执：{receipt}",
        f"今天自动办了 {int(today.get('done') or 0)} 件，发确认卡 {int(today.get('cards') or 0)} 张｜待发定时 {int(waiting)} 条"
        + (f"（其中静默顺延 {int(deferred)} 条）" if deferred else "")])


def chat_label(payload: dict) -> str:
    who = framed(payload.get("name") or "")
    return f"群{who}" if payload.get("chat_kind") == "group" else f"私聊{who}"


def step_words(it: dict, deferred_to: Optional[float] = None) -> str:
    """What was done about one item of a bundle, in a few words."""
    kind, payload = it.get("kind"), it.get("payload") or {}
    if kind == "wechat.name_group":
        return "已起群名" + framed(payload["name"])
    if kind == "send":
        where = "群" if payload.get("chat_kind") == "group" else "私聊"
        if deferred_to is not None:
            return f"回复排到 {scheduler.fmt_when(deferred_to)} 后发（静默时段）"
        if payload.get("deliver_at"):
            return f"已排定时 {scheduler.fmt_when(payload['deliver_at'])} 发{where}"
        return f"已回{where}" + (f"（附 {len(payload['files'])} 个文件）" if payload.get("files") else "")
    if kind == "order":
        return ORDER_WORDS.get(payload.get("action"), "已建单") + ("（再寄一张）" if payload.get("command") == "create-again" else "")
    if kind == "platform":
        action = payload.get("action") if isinstance(payload.get("action"), dict) else {}
        return ACTION_WORDS.get(action.get("action"), "已做平台动作")
    return "已办"


def receipt_line(label: str, steps: List[str]) -> str:
    """``【已自动办】群「…」：已建寄样单 + 已回群``: one line for one closure."""
    return f"{DONE_MARK}{label}：{' + '.join(s for s in steps if s) or '已办'}"


def bundle_label(items: List[dict], fallback: str) -> str:
    """Whose business a bundle is: the chat of its first reply, else what the look was about (``fallback``)."""
    for it in items:
        if it.get("kind") == "send":
            return chat_label(it.get("payload") or {})
    return fallback or "这一单"


def brief_text(text: str, limit: int = 110) -> str:
    if len(text) <= limit:
        return text
    cut = limit - 1
    # Back up over an entire SKU, even if it starts just before the boundary.
    token = re.search(r"[A-Za-z0-9_-]+$", text[:cut])
    if token and re.match(r"[A-Za-z0-9_-]", text[cut]):
        cut = token.start()
    ends = list(re.finditer(r"[\s。！？、，,；;）)]", text[:cut]))
    if ends and ends[-1].end() >= cut // 2:
        cut = ends[-1].end()
    return text[:cut].rstrip() + "…"


def ledger_add(state: dict, now: float, line: str) -> None:
    """A success nobody is told at once (``compact``): kept for the next digest."""
    own = state.setdefault("autonomy", {})
    ledger = own.setdefault("ledger", [])
    ledger.append({"at": float(now), "text": brief_text(str(line), 300)})
    del ledger[:-LEDGER_MAX]
    if len(ledger) == 1 or not own.get("digest_at"):
        own["digest_at"] = float(now)                      # (the first entry since the last digest starts the clock of the next)


def digest_due(settings: Any, state: dict, now: float) -> bool:
    own = _own(state)
    if not own.get("ledger"):
        return False
    eff = effective(settings, state)
    return now - float(own.get("digest_at") or 0) >= float(eff["digest_minutes"]) * 60.0 \
        and not scheduler.in_quiet_hours(now, eff["quiet_hours"])       # (the operator sleeps too: the summary waits for the morning)


def digest_take(state: dict, now: float) -> str:
    """The digest of what the ledger holds ("" when it is empty); the ledger is emptied and its clock started again."""
    own = state.setdefault("autonomy", {})
    ledger = [e for e in own.get("ledger") or [] if isinstance(e, dict)]
    own["ledger"], own["digest_at"] = [], float(now)
    if not ledger:
        return ""
    since = min(float(e.get("at") or now) for e in ledger)
    stamp = lambda at: time.strftime("%H:%M", time.localtime(float(at)))        # noqa: E731
    done = sum(str(e.get("text") or "").startswith(DONE_MARK) for e in ledger)
    title = f"{DIGEST_MARK}{scheduler.fmt_when(since)} 到 {stamp(now)} 自动办了 {done} 件"
    lines = [title + (f"，另有 {len(ledger)-done} 条进展" if done != len(ledger) else "（都成功，不用你动）：")]
    for e in ledger[-DIGEST_LINES:]:
        text = str(e.get("text") or "")
        if text.startswith(DONE_MARK):
            text = text[len(DONE_MARK):]
        else:
            text = text.replace("助手说：", "", 1)
            text = "进展 · " + brief_text(text)
        lines.append(f"· {stamp(e.get('at') or now)} " + text)
    if len(ledger) > DIGEST_LINES:
        lines.insert(1, f"（最早的 {len(ledger) - DIGEST_LINES} 件没列）")
    return "\n".join(lines)


def scheduled_lines(rows: List[dict]) -> str:
    """The answer to 「看定时」."""
    if not rows:
        return "现在没有待发的定时消息。"
    out = [f"待发的定时消息 {len(rows)} 条（要撤回哪条回「取消定时 编号」）："]
    for row in rows[:20]:
        words = " / ".join(str(m).strip() for m in row.get("messages") or [] if str(m).strip())
        words = (words[:40] + "…") if len(words) > 40 else words
        files = f"（附 {len(row['files'])} 个文件）" if row.get("files") else ""
        kind = "静默顺延" if row.get("source") == scheduler.QUIET_DEFER else "定时"
        who = chat_label({"name": row.get("chat_name"), "chat_kind": row.get("chat_kind")})
        out.append(f"#{row['id']} {kind} {scheduler.fmt_when(row['deliver_at'])} → {who}{files}：{words or '（仅文件）'}")
    if len(rows) > 20:
        out.append(f"……还有 {len(rows) - 20} 条")
    return "\n".join(out)
