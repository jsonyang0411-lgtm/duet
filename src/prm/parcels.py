"""分包的单号一包一包告诉达人 (PRM_SHIP_EACH_PACKAGE, 2026-12-01; the owner 2026-11-28: 「分包的单号一包一包告诉达人」).

The warehouse sends what is in stock first and the rest days later: 聚水潭 gives the sample order several ERP orders
(packages), each with its own waybill and send time.  Until now (2026-11-06, the owner: 「等发货单全了再说」,
``platforms.sample_split``) the shipping notice waited for every package and the creator heard nothing meanwhile; the
admin wrote the lines by hand.  With the switch on, each time packages of a split order really leave (a waybill AND a
send time, ``platforms.ship_out``: a label only printed never counts, 2026-11-28), one notice is drafted for them
(``notice_text``): their courier and waybill, how many hats they hold and which when the items tell it (``hats``), how
many are still to come; the last one says everything is out and keeps the template's closing about signing.  What was
told is kept with the order (``state``: the waybills and ERP orders told, which waybill each ERP order was told under,
the items' sent counts then, how many batches), so nothing is told twice: a restart, a re-sync, a waybill that changes
under the same ERP order (``fresh``'s ``moved``: a notice of it still waiting is drafted again with the new number, one
sent is a note for a person), two packages under one waybill (one waybill, told once); packages that left between two
reads go into one notice.  The answer carries up to ``platforms.MAX_SAMPLE_SHIPS_EACH`` waybills; more, or an old
worker's five of more packages: ``view``'s ``cut``, a note for a person (never a package dropped in silence).

Which hats a package holds: 聚水潭's row does not say which item is in which package, only how many of each item were
sent (``sentCount``).  So a batch's hats are the items whose sent count rose since the last notice, and only while
nothing else can explain the rise (``hats``): every item's count is known, every package of the batch has at least one
hat, every package still to come at least one, nothing is left once the last left, every item that rose went from none
sent to all sent (an item sent in part may be in two packages, or its count updated in part), and no label is printed
for a package still in the warehouse (its items may count as sent already).  A rise that lags behind or runs ahead
makes the counts untrusted for this order (``clean``); then the notice gives the waybill only.  A hat is named by its
type and colour only (「冷帽 黑色」: ``label``; the ERP name is the listing's title, never shown to her).  An answer of
a worker without the items (before 2026-12-01): the waybill only.

When 聚水潭's 已签收 counts for the deal (``signed_due``): every package left, and either every hat shows signed for
(the items' signed counts), or, without those counts, 聚水潭's sign time is after the last package left; else
PRM_SAMPLE_SIGN_DAYS after the last package left the order-level 已签收 counts anyway (no reminder nagging for ever).
A person marking the deal 已签收 ends it at once (src/prm/service.py).

Pure functions: src/prm/service.py keeps the state (``sample_orders.applied[STATE]``, ``hand_samples.parcels``) and
makes the drafts (``deals.add_packages``, ``deals.swap_package``).
"""

from __future__ import annotations

import json
import re
from typing import Optional

from . import deals, gates, platforms

STATE = "each"               # the order's state of what was told (``sample_orders.applied``; ``hand_samples.parcels``)
MAX_NAMED = 4                # kinds of hats one notice names at most (more: how many only)
COLOUR_CHARS = 6             # a colour as a notice names it, at most
_ORDINALS = "零一二三四五六七八九十"
_SENT = ("SENT", "SIGNED")
_WAITING = ("INIT", "WAITING_SEND")
_BRACKETS = re.compile(r"【[^】]*】|\[[^\]]*\]|（[^）]*）|\([^)]*\)")
_COLOUR_KEY = re.compile(r"(?:颜色|顏色|色号|色)\s*[:：]\s*([^;；,，/|\s]+)")
_SKU_PARTS = re.compile(r"[\s/;；,，|]+")
_HAN = re.compile(r"^[一-鿿]+$")
_NOT_COLOURS = ("均码", "尺码", "码", "大码", "小码", "中码", "儿童", "成人", "默认")


def _int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _time(value) -> Optional[float]:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def state(value) -> dict:
    """What was told of an order (JSON text or a dict; anything else: ``{}``, nothing told): ``bills`` the waybills
    told (in a notice, typed in by a person, on her deal already, or recorded when 聚水潭 said 已签收 at first sight),
    ``erps`` their ERP orders, ``by_erp`` the waybill each ERP order was last told under, ``rows`` the deal's shipments
    the sync added, ``sent`` the items' sent counts at the last batch (None: unknown), ``clean`` (those counts still
    tell a batch's hats), ``batches`` how many batches left so far, ``done`` (the last package was told), ``at`` when
    the last batch was, ``held`` when 聚水潭 first said 已签收 before it counted (a hand-made order's; the bot's own keep
    it in ``applied``), ``swapped`` the waybills 聚水潭 changed after their notice went to her (``{old, new, carrier}``:
    a note for a person)."""
    if isinstance(value, str):
        try:
            value = json.loads(value or "{}")
        except ValueError:
            value = {}
    if not isinstance(value, dict) or not isinstance(value.get("bills"), list) or not value["bills"]:
        return {}
    sent, by_erp = value.get("sent"), value.get("by_erp")
    return {"bills": [str(b) for b in value["bills"] if isinstance(b, str)],
            "erps": [str(e) for e in value.get("erps") or [] if isinstance(e, str)],
            "by_erp": {str(k): str(v) for k, v in by_erp.items() if isinstance(v, str)} if isinstance(by_erp, dict)
            else {},
            "rows": [int(r) for r in value.get("rows") or [] if _int(r)],
            "sent": {str(k): int(v) for k, v in sent.items() if _int(v)} if isinstance(sent, dict) else None,
            "clean": value.get("clean") is True, "batches": int(value["batches"]) if _int(value.get("batches")) else 1,
            "done": value.get("done") is True, "at": _time(value.get("at")), "held": _time(value.get("held")),
            "swapped": [dict(s) for s in value.get("swapped") or [] if isinstance(s, dict) and s.get("new")]}


def items_of(info: dict) -> Optional[list]:
    """The order's items as ``hats`` counts them (``platforms.checked_items``), each with its ``key`` (the item code, else
    its name and SKU words), how many were sent and signed for (聚水潭's counts; else by the item's status: SENT /
    SIGNED all, WAITING_SEND none; ``signed`` None when neither tells); None when they are not given or a sent count
    is not known (a worker before 2026-12-01, a list not all there)."""
    items = info.get("items") if isinstance(info, dict) else None
    if not isinstance(items, list) or not items:
        return None
    out: dict = {}
    for item in items:
        if not isinstance(item, dict) or not _int(item.get("count")) or item["count"] < 1:
            return None
        count, status = item["count"], str(item.get("status") or "")
        sent = item.get("sent") if _int(item.get("sent")) else (
            count if status in _SENT else 0 if status in _WAITING else None)
        signed = item.get("signed") if _int(item.get("signed")) else (
            count if status == "SIGNED" else 0 if status in _WAITING or status == "SENT" else None)
        if sent is None or not 0 <= sent <= count:
            return None
        key = str(item.get("code") or "") or f"{item.get('name') or ''}|{item.get('sku') or ''}"
        if key in out:                                 # (the same item twice: one, its counts added)
            kept = out[key]
            kept["count"] += count
            kept["sent"] += sent
            kept["signed"] = None if kept["signed"] is None or signed is None else kept["signed"] + signed
            continue
        out[key] = {"key": key, "name": str(item.get("name") or ""), "sku": str(item.get("sku") or ""),
                    "count": count, "sent": sent, "signed": signed}
    return list(out.values())


def view(info: dict, status: str) -> Optional[dict]:
    """An order split into packages as this switch sees it: ``{"of", "rest", "out", "labels", "split", "items",
    "status", "cut", "cut_sure", "left_at", "signed_at"}``: of the ``of`` packages (ERP orders) ``rest`` have not left
    (no waybill, or only a label printed), ``out`` the waybills whose package left (``platforms.ship_out``, whatever
    聚水潭's status: an order it calls 已签收 can still have a package in the warehouse), ``labels`` the ones only
    printed, ``split`` ``(left, of)`` while only part left; ``items`` (``items_of``); ``cut``: how many waybills the
    answer could not carry (``ships_cut``; an answer without the items: a guess when it carries the old worker's five
    and more packages have a waybill, ``cut_sure`` False); ``left_at`` when the last package out left (None: no send
    time given); ``signed_at`` 聚水潭's sign time.  None when the order is one package, deleted, the answer has no
    package counts (a worker before 2026-11-06), or 聚水潭 calls it 已签收 and gave no send time at all (signed for:
    every waybill out, as before): the order goes as before."""
    if not isinstance(info, dict) or status == "DELETED":
        return None
    packages, unshipped, labelled = info.get("packages"), info.get("unshipped"), info.get("labelled")
    if not (_int(packages) and packages >= 2 and _int(unshipped) and 0 <= unshipped <= packages):
        return None
    ships = [s for s in info.get("ships") or [] if isinstance(s, dict) and s.get("waybill")]
    out = [s for s in ships if platforms.ship_out(s)]
    labels = [s for s in ships if not platforms.ship_out(s)]
    if status == "SIGNED" and not out:
        return None
    printed = labelled if _int(labelled) and labelled >= 0 else len(labels)
    rest = min(max(unshipped + printed, len(labels)), packages - (1 if out else 0))
    if "items" in info:                                # (the worker gave how many it left out)
        cut = info.get("ships_cut") if _int(info.get("ships_cut")) and info["ships_cut"] > 0 else 0
        sure = True
    else:                                              # (an old worker: five at most)
        billed = packages - unshipped
        cut = billed - len(ships) if len(ships) >= platforms.MAX_SAMPLE_SHIPS and billed > len(ships) else 0
        sure = False
    times = [s["sent_at"] for s in out if isinstance(s.get("sent_at"), (int, float))]
    return {"of": packages, "rest": rest, "out": out, "labels": labels, "status": status,
            "split": (packages - rest, packages) if out and rest else None, "items": items_of(info),
            "cut": cut, "cut_sure": sure, "left_at": max(times) if times else None,
            "signed_at": info.get("signed_at") if isinstance(info.get("signed_at"), (int, float)) else None}


def fresh(each: dict, st: dict) -> tuple:
    """``(new, moved)``: the packages out that were never told (neither their waybill nor their ERP orders), and the ones
    out under a waybill not told whose ERP order was: ``(ship, old waybill)`` (its waybill changed: the package was told,
    under the old one)."""
    bills, erps, by_erp = set(st.get("bills") or []), set(st.get("erps") or []), st.get("by_erp") or {}
    new, moved = [], []
    for ship in each["out"]:
        if ship["waybill"] in bills:
            continue
        told = [e for e in ship.get("erp") or [] if e in erps]
        if told:
            moved.append((ship, by_erp.get(told[0], "")))
        else:
            new.append(ship)
    return new, moved


def hats(each: dict, st: dict, new: list) -> dict:
    """Which hats the packages ``new`` hold: ``{"sent", "clean", "n", "left", "named"}``: ``sent`` the items' sent counts
    now (kept for the next batch; None without items), ``clean`` whether they still tell a batch's hats, ``n`` how many
    hats the batch holds and ``left`` how many are still to come (None: not known), ``named`` their words (None: not
    named: a hat without a type word, more than MAX_NAMED kinds).  Known only when nothing else explains the rise of the
    sent counts since the last batch (see the module's words); an item sent in part, or a label printed for a package
    still in the warehouse, leaves them unknown for this batch without making them untrusted."""
    unknown = {"sent": None, "clean": False, "n": None, "left": None, "named": None}
    items = each.get("items")
    if items is None:
        return unknown
    now = {it["key"]: it["sent"] for it in items}
    if st.get("bills"):
        before = st.get("sent")
        clean = st.get("clean") is True and before is not None
    else:
        before, clean = {}, True                       # (nothing told yet: every hat sent so far is this batch's)
    out = {**unknown, "sent": now}
    if not clean or set(before) - set(now):
        return out                                     # (told before without counts, or an item is gone)
    delta = {key: now[key] - before.get(key, 0) for key in now}
    count = sum(delta.values())
    left = sum(it["count"] - it["sent"] for it in items)
    if any(d < 0 for d in delta.values()) or count < len(new) or (left < each["rest"] if each["rest"] else left != 0):
        return out                                     # (the counts lag behind, run ahead, or do not add up)
    out["clean"] = True
    rose = [it for it in items if delta[it["key"]] > 0]
    if each["labels"] or any(before.get(it["key"], 0) or it["sent"] < it["count"] for it in rose):
        return out                  # (a label printed: its items may count as sent; an item sent in part: two packages?)
    groups: dict = {}
    for it in rose:
        words = label(it)
        if not words:
            out.update(n=count, left=left)
            return out                                 # (a hat without a type word: how many only)
        groups[words] = groups.get(words, 0) + delta[it["key"]]
    named = [w + (f" {k} 顶" if k > 1 and len(groups) > 1 else "") for w, k in groups.items()]
    out.update(n=count, left=left, named=named if 0 < len(named) <= MAX_NAMED else None)
    return out


def hat_type(name) -> str:
    """The type of hat a listing title names (``platforms.HAT_WORDS``; brackets and what is in them left out), the
    longest one when it names several (「针织冷帽」 冷帽, 「小礼帽」 小礼帽), the first of those as a tie; "" for none."""
    text = _BRACKETS.sub("", str(name or ""))
    hits = [(-len(w), text.find(w), w) for w in platforms.HAT_WORDS if w in text]
    return min(hits)[2] if hits else ""


def colour(sku) -> str:
    """A SKU's colour as 聚水潭 writes the SKU (「沙陀 均码」, 「颜色:卡其色;尺码:F(52-60cm)」, 「黑色/M」): the 颜色 part
    when it says one, else its first part; Han characters only, at most COLOUR_CHARS, never a size word; "" else."""
    text = str(sku or "")
    m = _COLOUR_KEY.search(text)
    word = m.group(1) if m else next((p for p in _SKU_PARTS.split(text) if p), "")
    word = word.strip()
    if not word or len(word) > COLOUR_CHARS or not _HAN.match(word) or word in _NOT_COLOURS or word.endswith("码"):
        return ""
    return word


def label(item: dict) -> str:
    """A hat as a notice names it: its type and colour only (「冷帽 黑色」, 「渔夫帽」 without a colour; ``hat_type``,
    ``colour``), never the ERP name (the listing's title, brand words and all); "" without a type word."""
    kind = hat_type(item.get("name"))
    if not kind:
        return ""
    words = " ".join(w for w in (kind, colour(item.get("sku"))) if w)
    return "" if gates.WAYBILL.search(words) else words


def hats_signed(each: dict) -> Optional[bool]:
    """Do 聚水潭's items show every hat signed for (None: their signed counts are not given)?"""
    items = each.get("items")
    if items is None or any(it["signed"] is None for it in items):
        return None
    return all(it["signed"] >= it["count"] for it in items)


def signed_due(each: dict, *, now: float, wait_sec: float) -> bool:
    """May 聚水潭's 已签收 count for the deal (已签收, the 专属佣金 chain, 签收后问一句)?  Every package left, and either every
    hat shows signed for (``hats_signed``), or without the signed counts 聚水潭's sign time is after the last package
    left; else once ``wait_sec`` (PRM_SAMPLE_SIGN_DAYS) passed since the last package left, the order-level 已签收 counts
    anyway.  No send time known at all: as before (it counts)."""
    if each["rest"] > 0:
        return False
    signed, left = hats_signed(each), each.get("left_at")
    if signed is True or left is None:
        return True
    if signed is None and each.get("signed_at") is not None and each["signed_at"] > left:
        return True
    return now - left >= wait_sec


def cut_note(number: str, each: dict) -> str:
    """The deal's note when the answer could not carry every waybill of the order (``view``'s ``cut``): those packages
    are told to nobody by the bot; "" when none was cut."""
    if not each.get("cut"):
        return ""
    if each.get("cut_sure"):
        return (f"聚水潭寄样单 {number} 拆成了 {each['of']} 个包裹，有 {each['cut']} 个运单号这次没读到（一次最多读 "
                f"{platforms.MAX_SAMPLE_SHIPS_EACH} 个）：这几个包裹系统不会告诉达人，请到聚水潭寄样管理看一下，手动告诉她")
    return (f"聚水潭寄样单 {number} 拆成了 {each['of']} 个包裹，可能有运单号没读到（Mac 上的 worker 旧，一次只给 "
            f"{platforms.MAX_SAMPLE_SHIPS} 个）：没读到的包裹系统不会告诉达人，请到聚水潭寄样管理看一下；更新 worker 以后就读得到")


def swapped_note(number: str, st: dict) -> str:
    """The deal's note for the waybills 聚水潭 changed after their notice went to her (``state``'s ``swapped``)."""
    swaps = st.get("swapped") or []
    if not swaps:
        return ""
    bills = "、".join(f"{s.get('old') or '?'} → {s.get('carrier') or '快递'} {s['new']}" for s in swaps)
    return (f"聚水潭寄样单 {number} 有包裹换了运单号（{bills}），发给达人的通知里是原来的单号：要不要告诉她新的单号，"
            "请人看一下（系统没有再发）")


def ordinal(batch: int) -> str:
    """第二批 … 第十批, then 第 11 批."""
    return f"第{_ORDINALS[batch]}批" if 1 <= batch <= 10 else f"第 {batch} 批"


def notice_text(batch: int, last: bool, ships, said: Optional[dict] = None) -> str:
    """One batch's shipping notice (the shop's words: 「老师」, short lines, no date for the rest, nothing of stock or why it
    is split, no 「！」; the template's closing about signing only on the one that completes the order).  ``batch``: the
    how-manieth batch that left (1: the first), ``last``: nothing is left after it, ``ships``: its ``(carrier,
    waybill)`` pairs, ``said``: ``hats``' answer (its ``n`` / ``left`` / ``named``; None: the waybill only).

    - the first: 「老师，这次的帽子是分批发的，先发出 2 顶：冷帽 黑色、渔夫帽 米白（中通 ZT…），剩下 3 顶仓库在安排哈」,
      without the hats 「…先发出 2 顶（中通 ZT…），剩下 3 顶仓库在安排哈」, without counts 「…先发出一批（中通 ZT…），剩下的仓库在安排哈」;
    - a later one: 「老师，第二批发出啦～中通 ZT…，这批是 2 顶：…，剩下 1 顶仓库在安排，分批发出哈」 (「这批是 2 顶，剩下 …」,
      「老师，第二批发出啦～中通 ZT…，剩下的仓库在安排，分批发出哈」);
    - the last: 「老师，最后一批也发出啦～中通 ZT…，这批是 1 顶：…，帽子都发出了。签收之后跟我说一声哦～」 (without hats or
      counts likewise); one batch that is the first and the last at once: the template (``deals.notice_text``)."""
    pairs = [(str(c or "快递"), str(w)) for c, w in ships]
    bills = "、".join(f"{c} {w}" for c, w in pairs)
    n = said.get("n") if said else None
    left = said.get("left") if said else None
    named = said.get("named") if said and n is not None else None
    hats_said = (f"{n} 顶：{'、'.join(named)}" if named else f"{n} 顶") if n is not None else ""
    if batch <= 1 and last:
        return deals.notice_text(pairs[0][0], pairs[0][1], pairs[1:])
    if batch <= 1:
        if not hats_said:
            return f"老师，这次的帽子是分批发的，先发出一批（{bills}），剩下的仓库在安排哈"
        head = f"先发出 {n} 顶：{'、'.join(named)}（{bills}）" if named else f"先发出 {n} 顶（{bills}）"
        rest = f"剩下 {left} 顶仓库在安排哈" if left is not None else "剩下的仓库在安排哈"
        return f"老师，这次的帽子是分批发的，{head}，{rest}"
    if last:
        this = f"，这批是 {hats_said}" if hats_said else ""
        return f"老师，最后一批也发出啦～{bills}{this}，帽子都发出了。签收之后跟我说一声哦～"
    this = f"，这批是 {hats_said}" if hats_said else ""
    rest = f"剩下 {left} 顶仓库在安排" if hats_said and left is not None else "剩下的仓库在安排"
    return f"老师，{ordinal(batch)}发出啦～{bills}{this}，{rest}，分批发出哈"


def next_state(st: dict, new: list, moved: list, *, rows=(), sent=None, clean: bool = False, done: bool = False,
               now: float = 0.0, batch: bool = True, swapped=()) -> dict:
    """The state after a batch: ``new`` and ``moved`` (``(ship, old)``) told (their waybills and ERP orders, which waybill
    each ERP order is under now), the deal's new shipments (``rows``), the items' sent counts now and whether they are
    trusted, one batch more (``batch``: something left), ``done`` once nothing is left, ``swapped`` the changed waybills
    whose notice had gone out already."""
    out = {"bills": list(st.get("bills") or []), "erps": list(st.get("erps") or []),
           "by_erp": dict(st.get("by_erp") or {}), "rows": list(st.get("rows") or []), "sent": sent,
           "clean": bool(clean), "batches": int(st.get("batches") or 0) + (1 if batch and new else 0),
           "done": bool(done), "at": now if new else st.get("at"), "held": st.get("held"),
           "swapped": list(st.get("swapped") or []) + [dict(s) for s in swapped]}
    for ship in [*new, *(s for s, _ in moved)]:
        if ship["waybill"] not in out["bills"]:
            out["bills"].append(ship["waybill"])
        for erp in ship.get("erp") or []:
            if erp not in out["erps"]:
                out["erps"].append(erp)
            out["by_erp"][erp] = ship["waybill"]
    out["rows"] += [int(r) for r in rows if _int(r) and int(r) not in out["rows"]]
    return out
