"""分包的单号一包一包告诉达人 (PRM_SHIP_EACH_PACKAGE, 2026-12-01; the owner 2026-11-28: 「分包的单号一包一包告诉达人」).

The warehouse sends what is in stock first and the rest days later: 聚水潭 gives the sample order several ERP orders
(packages), each with its own waybill and send time.  Until now (2026-11-06, the owner: 「等发货单全了再说」,
``platforms.sample_split``) the shipping notice waited for every package and the creator heard nothing meanwhile; the
admin wrote the lines by hand.  With the switch on, each time packages of a split order really leave (a waybill AND a
send time, ``platforms.ship_out``: a label only printed never counts, 2026-11-28), one notice is drafted for them
(``notice_text``): their courier and waybill, how many hats they hold and which when the items tell it (``hats``), how
many are still to come; the last one says everything is out and keeps the template's closing about signing.  What was
told is kept with the order (``state``: the waybills and ERP orders told, the items' sent counts then, how many
batches), so nothing is told twice: a restart, a re-sync, a waybill that changes under the same ERP order
(``fresh``'s ``moved``), two packages under one waybill (one waybill, told once); packages that left between two
reads go into one notice.

Which hats a package holds: 聚水潭's row does not say which item is in which package, only how many of each item were
sent (``sentCount``).  So a batch's hats are the items whose sent count rose since the last notice, and only while
nothing else can explain the rise (``hats``): every item's count is known, every package of the batch has at least one
hat, every package still to come at least one, nothing is left once the last left, and no label is printed for a
package still in the warehouse (its items may count as sent already).  Once that fails the counts are not trusted for
this order again (``clean``); then the notice gives the waybill only.  An answer of a worker without the items
(before 2026-12-01): the waybill only.

聚水潭 can call an order 已签收 while one of its packages has not left yet (seen on a 6-package order).  With the switch
on, 已签收 counts for the deal (已签收, the 专属佣金 chain, 签收后问一句) only once every package left and, when the items
are given, every item is signed for (``signed_ok``); until then the order is read on and a package leaving still gets
its notice.

Pure functions: src/prm/service.py keeps the state (``sample_orders.applied[STATE]``, ``hand_samples.parcels``) and
makes the drafts (``deals.add_packages``).
"""

from __future__ import annotations

import json
from typing import Optional

from . import deals, gates, platforms

STATE = "each"               # the order's state of what was told (``sample_orders.applied``; ``hand_samples.parcels``)
MAX_NAMED = 4                # kinds of hats one notice names at most (more: how many only)
NAME_CHARS = 14              # an item's ERP name in a notice at most
SKU_CHARS = 10               # its SKU words (黑色 / 黑色/均码) at most
_ORDINALS = "零一二三四五六七八九十"
_SENT = ("SENT", "SIGNED")
_WAITING = ("INIT", "WAITING_SEND")


def _int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def state(value) -> dict:
    """What was told of an order (JSON text or a dict; anything else: ``{}``, nothing told): ``bills`` the waybills
    told (in a notice, typed in by a person, or recorded when 聚水潭 said 已签收 at first sight), ``erps`` their ERP
    orders, ``rows`` the deal's shipments the sync added, ``sent`` the items' sent counts at the last batch (None:
    unknown), ``clean`` (those counts still tell a batch's hats), ``batches`` how many batches left so far, ``done``
    (the last package was told), ``at`` when the last batch was, ``held`` when 聚水潭 first said 已签收 before
    ``signed_ok`` (a hand-made order's; the bot's own keep it in ``applied``)."""
    if isinstance(value, str):
        try:
            value = json.loads(value or "{}")
        except ValueError:
            value = {}
    if not isinstance(value, dict) or not isinstance(value.get("bills"), list) or not value["bills"]:
        return {}
    sent = value.get("sent")
    return {"bills": [str(b) for b in value["bills"] if isinstance(b, str)],
            "erps": [str(e) for e in value.get("erps") or [] if isinstance(e, str)],
            "rows": [int(r) for r in value.get("rows") or [] if _int(r)],
            "sent": {str(k): int(v) for k, v in sent.items() if _int(v)} if isinstance(sent, dict) else None,
            "clean": value.get("clean") is True, "batches": int(value["batches"]) if _int(value.get("batches")) else 1,
            "done": value.get("done") is True, "at": _time(value.get("at")), "held": _time(value.get("held"))}


def _time(value) -> Optional[float]:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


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
    "status"}``: of the ``of`` packages (ERP orders) ``rest`` have not left (no waybill, or only a label printed), ``out``
    the waybills whose package left (``platforms.ship_out``, whatever 聚水潭's status: an order it calls 已签收 can still
    have a package in the warehouse), ``labels`` the ones only printed, ``split`` ``(left, of)`` while only part left;
    ``items`` (``items_of``).  None when the order is one package, deleted, the answer has no package counts (a worker
    before 2026-11-06), or 聚水潭 calls it 已签收 and gave no send time at all (signed for: every waybill out, as
    before): the order goes as before."""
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
    return {"of": packages, "rest": rest, "out": out, "labels": labels, "status": status,
            "split": (packages - rest, packages) if out and rest else None, "items": items_of(info)}


def fresh(each: dict, st: dict) -> tuple:
    """``(new, moved)``: the packages out that were never told (neither their waybill nor their ERP orders), and the ones
    out under a waybill not told whose ERP order was (its waybill changed: told already, nothing to say)."""
    bills, erps = set(st.get("bills") or []), set(st.get("erps") or [])
    new, moved = [], []
    for ship in each["out"]:
        if ship["waybill"] in bills:
            continue
        (moved if erps & set(ship.get("erp") or []) else new).append(ship)
    return new, moved


def hats(each: dict, st: dict, new: list) -> dict:
    """Which hats the packages ``new`` hold: ``{"sent", "clean", "n", "left", "named"}``: ``sent`` the items' sent counts
    now (kept for the next batch; None without items), ``clean`` whether they still tell a batch's hats, ``n`` how many
    hats the batch holds and ``left`` how many are still to come (None: not known), ``named`` their words (None: not
    named: no usable words, more than MAX_NAMED kinds).  Known only when nothing else explains the rise of the sent
    counts since the last batch (see the module's words); a label printed for a package still in the warehouse leaves
    them unknown for this batch (its items may count as sent) without making them untrusted."""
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
    if each["labels"]:
        return out                                     # (a label printed: its items may count as sent already)
    named = []
    kinds = [it for it in items if delta[it["key"]] > 0]
    for it in kinds:
        words = label(it)
        if not words:
            named = None
            break
        # (several kinds: how many of each that is more than one; one kind: the count says it already)
        named.append(words + (f" {delta[it['key']]} 顶" if delta[it["key"]] > 1 and len(kinds) > 1 else ""))
    out.update(n=count, left=left, named=named if named and len(named) <= MAX_NAMED else None)
    return out


def label(item: dict) -> str:
    """An item as a notice names it: its ERP name and SKU words, short (「贝雷帽 黑色」); "" when it has no name, or its
    words look like a waybill (a notice names no other number, ``gates.waybill_ok``) or carry a 「！」."""
    name = " ".join(str(item.get("name") or "").split())[:NAME_CHARS]
    sku = " ".join(str(item.get("sku") or "").split())[:SKU_CHARS]
    words = " ".join(w for w in (name, sku) if w) if name else ""
    if not words or gates.WAYBILL.search(words) or "！" in words or "!" in words:
        return ""
    return words


def signed_ok(each: dict) -> bool:
    """May 聚水潭's 已签收 count for the deal (已签收, the 专属佣金 chain, 签收后问一句)?  Every package left, and every item is
    signed for when the items tell it (they do not: by the packages only)."""
    if each["rest"] > 0:
        return False
    items = each.get("items")
    if items is None or any(it["signed"] is None for it in items):
        return True
    return all(it["signed"] >= it["count"] for it in items)


def unsigned(each: dict) -> Optional[int]:
    """How many hats 聚水潭 does not show signed for (None: not known)."""
    items = each.get("items")
    if items is None or any(it["signed"] is None for it in items):
        return None
    return sum(max(0, it["count"] - it["signed"]) for it in items)


def ordinal(batch: int) -> str:
    """第二批 … 第十批, then 第 11 批."""
    return f"第{_ORDINALS[batch]}批" if 1 <= batch <= 10 else f"第 {batch} 批"


def notice_text(batch: int, last: bool, ships, said: Optional[dict] = None) -> str:
    """One batch's shipping notice (the shop's words: 「老师」, short lines, no date for the rest, nothing of stock or why it
    is split, no 「！」; the template's closing about signing only on the one that completes the order).  ``batch``: the
    how-manieth batch that left (1: the first), ``last``: nothing is left after it, ``ships``: its ``(carrier,
    waybill)`` pairs, ``said``: ``hats``' answer (its ``n`` / ``left`` / ``named``; None: the waybill only).

    - the first: 「老师，这次的帽子是分批发的，先发出 2 顶：贝雷帽 黑色、渔夫帽 米白（中通 ZT…），剩下 3 顶仓库在安排哈」,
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
         now: float = 0.0, batch: bool = True) -> dict:
    """The state after a batch: ``new`` and ``moved`` told (their waybills and ERP orders), the deal's new shipments
    (``rows``), the items' sent counts now and whether they are trusted, one batch more (``batch``: something left),
    ``done`` once nothing is left."""
    out = {"bills": list(st.get("bills") or []), "erps": list(st.get("erps") or []),
           "rows": list(st.get("rows") or []), "sent": sent, "clean": bool(clean),
           "batches": int(st.get("batches") or 0) + (1 if batch and new else 0),
           "done": bool(done), "at": now if new else st.get("at"), "held": st.get("held")}
    for ship in [*new, *moved]:
        if ship["waybill"] not in out["bills"]:
            out["bills"].append(ship["waybill"])
        out["erps"] += [e for e in ship.get("erp") or [] if e not in out["erps"]]
    out["rows"] += [int(r) for r in rows if _int(r) and int(r) not in out["rows"]]
    return out
