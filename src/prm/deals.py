"""What the operators do to a deal in the console: stage, mode, shipment.

Plain functions on a ``PrmStore`` so the console can use them whether the bot runs
(through ``PrmService.deal_action``, which then wakes the sender) or not.  Every change
is a ``deal_events`` row (actor ``console``): the audit trail.

A waybill entered here makes a shipping notice draft at once, from a fixed template
with the system's carrier and waybill (the model never writes the number).  It waits
for review like any draft, unless shipping notices have earned ``auto`` (8.1); either
way the number in what is sent must be the deal's latest waybill (``gates.waybill_ok``).
The creator writing does not make it out of date; a newer waybill does.  A reply the model
wrote under the kind shipping_notice (``own_notice`` False) need not name the waybill; a
number in it that looks like one must be the system's all the same (2026-11-23).

The 聚水潭 sync (PRM_SAMPLE_SYNC_MIN, service.py) takes the same functions with ``actor``
system: its shipping notice always waits for a person (``review``), none is drafted for an
order signed for already (``notice``), and ``note`` (which order) goes into the events.
"""

from __future__ import annotations

import re
from typing import Optional

from . import gates
from .store import APPROVED, COPILOT, HUMAN, MODES, PENDING, SHIPMENT_STATES, STAGES, PrmStore

_WAYBILL = re.compile(r"^[A-Za-z0-9-]{6,30}$")
# Stages before the sample arrived: going back to one means it has not been delivered (8.2 waits).
BEFORE_DELIVERY = ("new", "talk", "agreed", "hold", "address", "to_ship", "shipped", "transit", "ship_error")


class DealError(ValueError):
    """The change cannot be made (the message says why, in Chinese)."""


def _deal(store: PrmStore, deal_id) -> dict:
    try:
        deal = store.deal(int(deal_id))
    except (TypeError, ValueError):
        deal = None
    if deal is None:
        raise DealError("没有找到这张合作单")
    return deal


def set_stage(store: PrmStore, deal_id, stage: str, *, now: float, actor: str = "console",
              note: Optional[dict] = None) -> dict:
    deal = _deal(store, deal_id)
    if stage not in STAGES:
        raise DealError(f"不认识的阶段 {stage}")
    fields = {"stage": stage, "stage_proposal": ""}   # the AI's proposal was about the stage before
    if stage == "delivered" and not deal.get("delivered_at"):
        fields["delivered_at"] = now                  # 8.2 counts from here
    elif stage in BEFORE_DELIVERY and deal.get("delivered_at") and not deal.get("purged_at"):
        fields["delivered_at"] = None                 # set by mistake, or sent again: not delivered yet
    store.update_deal(deal["id"], now, **fields)
    store.add_event(deal["id"], deal["party_id"], "stage", {"from": deal["stage"], "to": stage, **(note or {})},
                    actor=actor, now=now)
    return store.deal(deal["id"])


def adopt_proposal(store: PrmStore, deal_id, *, now: float, actor: str = "console") -> dict:
    deal = _deal(store, deal_id)
    if not deal["stage_proposal"]:
        raise DealError("AI 没有建议新的阶段")
    return set_stage(store, deal["id"], deal["stage_proposal"], now=now, actor=actor)


def set_mode(store: PrmStore, deal_id, mode: str, *, now: float, takeover_sec: float,
             actor: str = "console") -> dict:
    """copilot / human (for ``takeover_sec``, like an automatic takeover) / paused (until changed)."""
    deal = _deal(store, deal_id)
    if mode not in MODES:
        raise DealError(f"不认识的模式 {mode}")
    until = now + takeover_sec if mode == HUMAN else None
    store.update_deal(deal["id"], now, mode=mode, mode_until=until)
    store.add_event(deal["id"], deal["party_id"], "mode", {"from": deal["mode"], "to": mode, "until": until},
                    actor=actor, now=now)
    return store.deal(deal["id"])


def effective_mode(deal: dict, now: float) -> str:
    """The deal's mode now: a takeover whose time is up is copilot again."""
    mode = deal.get("mode") or COPILOT
    if mode == HUMAN and deal.get("mode_until") and now >= float(deal["mode_until"]):
        return COPILOT
    return mode if mode in MODES else COPILOT


MORE_PACKAGES = 4   # other packages' waybills one shipping notice names at most (聚水潭 sync: 5 waybills an order)


def notice_text(carrier: str, waybill: str, more=()) -> str:
    """The shipping notice: 「老师」 and 「您」, never her name (kb 第 0 节, the user 2026-11-03; her WeChat name is
    often our remark 「抖音-…」).  ``more``: the other packages' ``(carrier, waybill)`` of an order the warehouse sent
    in several (2026-11-06): every waybill named, 「（分 N 个包裹）」."""
    if not more:
        return f"老师您好～样品已经寄出啦：{carrier} {waybill}。签收之后跟我说一声哦～"
    bills = "、".join(f"{c} {w}" for c, w in [(carrier, waybill), *more])
    return f"老师您好～样品已经寄出啦（分 {1 + len(more)} 个包裹）：{bills}。签收之后跟我说一声哦～"


def own_notice(packet: dict) -> bool:
    """Is this packet the bot's own shipping notice (``add_shipment``'s: no relay job, ``meta.source`` system), the
    one text that must carry the system's waybill (``gates.waybill_ok`` ``own``)?  A reply the model wrote under the
    kind shipping_notice (it has a ``job_id``) is not: where to send the samples back, say (2026-11-23)."""
    return packet.get("job_id") is None or (packet.get("meta") or {}).get("source") == "system"


def _more_packages(more, waybill: str) -> list:
    """The other packages of a shipment (``add_shipment``'s ``more``) as ``(carrier, waybill)`` pairs: only the ones
    that fit a shipment (a courier of 1–20 characters on one line, a waybill as ``_WAYBILL``), not the first waybill
    again, each once, MORE_PACKAGES at most."""
    out, seen = [], {waybill}
    for item in more or ():
        if isinstance(item, dict):
            c, w = item.get("carrier"), item.get("waybill")
        elif isinstance(item, (list, tuple)) and len(item) == 2:
            c, w = item
        else:
            continue
        c, w = str(c or "").strip() or "快递", str(w or "").strip()
        if len(c) > 20 or "\n" in c or not _WAYBILL.match(w) or w in seen:
            continue
        seen.add(w)
        out.append((c, w))
    return out[:MORE_PACKAGES]


def add_shipment(store: PrmStore, deal_id, carrier: str, waybill: str, *, now: float,
                 actor: str = "console", review: bool = False, notice: bool = True,
                 note: Optional[dict] = None, more=()) -> tuple[dict, Optional[int]]:
    """Record the waybill, move the deal to 已寄出, draft the shipping notice: ``(shipment, packet_id)``.
    ``review``: the notice waits for a person whatever its kind's gate; ``notice`` False: none is drafted
    (``packet_id`` None); ``note``: added to the events (the 聚水潭 sync's order: ``{"source", "order"}``);
    ``more``: the other packages of an order sent in several (the 聚水潭 sync, 2026-11-06: ``(carrier, waybill)``
    or ``{carrier, waybill}`` each): the deal keeps the first waybill, the notice names them all (``notice_text``)."""
    deal = _deal(store, deal_id)
    carrier, waybill = str(carrier or "").strip(), str(waybill or "").strip()
    if not carrier or len(carrier) > 20 or "\n" in carrier:
        raise DealError("快递公司要填，最多 20 个字")
    if not _WAYBILL.match(waybill):
        raise DealError("运单号只能是 6–30 位字母、数字或短横线")
    more = _more_packages(more, waybill)
    shipment = store.add_shipment(deal["id"], carrier, waybill, now)
    store.add_event(deal["id"], deal["party_id"], "shipment", {"carrier": carrier, "waybill": waybill, **(note or {})},
                    actor=actor, now=now)
    set_stage(store, deal["id"], "shipped", now=now, actor=actor, note=note)
    if not notice:
        return shipment, None
    packet_id = _notice_packet(store, deal, carrier, waybill, more, notice_text(carrier, waybill, more),
                               review=review, note=note, shipment=shipment, now=now)
    store.supersede(deal["id"], now, keep=packet_id, system_kind="shipping_notice")   # an earlier waybill's
    return shipment, packet_id


def _notice_packet(store: PrmStore, deal: dict, carrier: str, waybill: str, more: list, text: str, *, review: bool,
                   note: Optional[dict], shipment: dict, now: float, reason: str = "",
                   meta: Optional[dict] = None) -> int:
    """The shipping notice's draft (``add_shipment``'s; ``add_packages``' with its own ``reason`` and ``meta``): no relay
    job, kind shipping_notice, the system's carrier and waybill and the other packages' in ``meta``."""
    party = store.party(deal["party_id"]) or {}
    if review:
        route, status, decided_at = gates.REVIEW, PENDING, None
    else:
        route, status, decided_at = route_for(store, "shipping_notice", deal=store.deal(deal["id"]), now=now,
                                              text=text, waybill=waybill)
    order = str((note or {}).get("order") or "")
    return store.add_packet(
        deal_id=deal["id"], party_id=deal["party_id"], job_id=None, chat_id=party.get("wxid", ""),
        kind="shipping_notice", text=text, attachments=[], intent="通知达人样品已寄出",
        slots={"快递公司": carrier, "运单号": waybill, **({"其余包裹": "、".join(f"{c} {w}" for c, w in more)} if more else {})},
        stage_proposal="", needs_attention=False,
        reason=reason or (f"聚水潭寄样单 {order} 有了运单号，系统自动填上、按模板生成，要人看过再发" if order
                          else "运营在控制台填了运单号，系统按模板生成"),
        status=status, route=route, decided_at=decided_at,
        meta={"waybill": waybill, "carrier": carrier, "source": "system", "shipment_id": shipment["id"],
              **({"sample_order": order} if order else {}),
              **({"more_waybills": [{"carrier": c, "waybill": w} for c, w in more]} if more else {}),
              **(meta or {})}, now=now,
    )


# 分包的单号一包一包告诉达人 (PRM_SHIP_EACH_PACKAGE, 2026-12-01, src/prm/parcels.py): a batch's notice says ``meta.package``
# (``{"order", "batch", "last"}``); its waybill is its own package's (``package_waybill``), never put out of date by a
# later package's.
PACKAGE = "package"


def add_packages(store: PrmStore, deal_id, ships, text: Optional[str], *, now: float, first: bool,
                 note: Optional[dict] = None, batch: int = 1, last: bool = False) -> tuple[list, Optional[int]]:
    """分包的单号一包一包告诉达人 (the 聚水潭 sync, actor system): the waybills of the packages of a split order that left
    since its last batch (``ships``: ``(carrier, waybill)`` each) into the deal, and one shipping notice for them that
    waits for a person (``text``: ``parcels.notice_text``; None: none, its waybills recorded only).  ``first``: no
    package of the order was in the deal yet: the first waybill goes in the console's way (``add_shipment``: 已寄出);
    every other waybill, and every one of a later batch, is a shipment of its own and an event, the stage as it is (no
    second sample stage, no notice put out of date: each batch's stands).  ``(shipments, packet_id)``."""
    deal = _deal(store, deal_id)
    pairs = []
    for carrier, waybill in ships:
        carrier, waybill = str(carrier or "").strip() or "快递", str(waybill or "").strip()
        if len(carrier) > 20 or "\n" in carrier or not _WAYBILL.match(waybill) or waybill in {w for _, w in pairs}:
            continue
        pairs.append((carrier, waybill))
    if not pairs:
        raise DealError("运单号只能是 6–30 位字母、数字或短横线")
    rows = []
    for n, (carrier, waybill) in enumerate(pairs):
        if first and n == 0:
            shipment, _ = add_shipment(store, deal["id"], carrier, waybill, now=now, actor="system", review=True,
                                       notice=False, note=note)
        else:
            shipment = store.add_shipment(deal["id"], carrier, waybill, now)
            store.add_event(deal["id"], deal["party_id"], "shipment",
                            {"carrier": carrier, "waybill": waybill, **(note or {})}, actor="system", now=now)
        rows.append(shipment)
    if text is None:
        return rows, None
    order = str((note or {}).get("order") or "")
    packet_id = _notice_packet(
        store, store.deal(deal["id"]) or deal, pairs[0][0], pairs[0][1], pairs[1:], text, review=True, note=note,
        shipment=rows[0], now=now,
        reason=(f"聚水潭寄样单 {order} 拆成了几个包裹，第 {batch} 批发出了{'（最后一批）' if last else ''}："
                "系统自动填上、按模板生成这一批的发货通知，要人看过再发"),
        meta={PACKAGE: {"order": order, "batch": batch, "last": bool(last)}})
    if first:
        store.supersede(deal["id"], now, keep=packet_id, system_kind="shipping_notice")   # an earlier order's
    return rows, packet_id


def package_waybill(store: PrmStore, packet: dict) -> str:
    """A batch's notice (``meta.package``): the waybill of its own shipment (each batch's notice stands when a later
    package goes into the deal); "" for any other packet, or when that shipment is not the deal's."""
    meta = packet.get("meta") or {}
    if not isinstance(meta.get(PACKAGE), dict) or not packet.get("deal_id"):
        return ""
    shipment = next((s for s in store.shipments(int(packet["deal_id"])) if s["id"] == meta.get("shipment_id")), None)
    return str(shipment["waybill"]) if shipment else ""


def set_shipment_status(store: PrmStore, deal_id, status: str, *, now: float, actor: str = "console",
                        note: Optional[dict] = None) -> dict:
    deal = _deal(store, deal_id)
    if status not in SHIPMENT_STATES:
        raise DealError(f"不认识的物流状态 {status}")
    shipment = store.latest_shipment(deal["id"])
    if shipment is None:
        raise DealError("还没有填运单号")
    store.set_shipment_status(shipment["id"], status, now)
    store.add_event(deal["id"], deal["party_id"], "shipment_status",
                    {"status": status, "waybill": shipment["waybill"], **(note or {})}, actor=actor, now=now)
    return set_stage(store, deal["id"], status, now=now, actor=actor, note=note)


def route_for(store: PrmStore, kind: str, *, deal: dict, now: float, text: str, needs_attention: bool = False,
              unknown_tokens: Optional[list] = None, reason: str = "", waybill: str = "",
              attachments: Optional[list] = None, files_named: int = 0) -> tuple[str, str, Optional[float]]:
    """``(route, status, decided_at)`` of a new draft: ``auto`` / approved now when its kind has
    earned it and nothing about this draft needs a person (``files_named``: how many files it
    named; fewer came: a person); else ``review`` / pending."""
    gate = store.gate(kind)
    if gate is None or gate["locked"] or gate["route"] != gates.AUTO:
        return gates.REVIEW, PENDING, None
    why = gates.plain_reason(kind, needs_attention=needs_attention, mode=effective_mode(deal, now),
                             unknown_tokens=unknown_tokens or [], reason=reason, text=text, waybill=waybill,
                             attachments=attachments or [], files_named=files_named)
    if why:
        return gates.REVIEW, PENDING, None
    return gates.AUTO, APPROVED, now
