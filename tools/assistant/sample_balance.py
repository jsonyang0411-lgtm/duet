"""Piece allocation shared by her-orders --still-out and sample-based XHS previews."""


def still_out(entries: list, returns: list, back: list, sent_states) -> dict:
    """Her pieces still out: every order of hers that went out (``sent_states``), oldest first, each item's
    pieces sent less the ones the warehouse got back (her 退样单's items, by code) less the ones said back this time
    (``back``: codes, once a piece).  ``{"orders": [{"entry", "out", "items": [{"item", "sent", "got", "back", "left"}]}],
    "left", "got_extra", "back_extra", "shared"}``."""
    got: dict = {}
    for row in returns:
        for item in row.get("items") or []:
            code = str((item or {}).get("itemCode") or "").strip().upper() if isinstance(item, dict) else ""
            count = item.get("count") if isinstance(item, dict) else None
            if code:
                got[code] = got.get(code, 0) + (count if isinstance(count, int) and not isinstance(count, bool)
                                                and count > 0 else 1)
    now: dict = {}
    for code in back:
        now[code] = now.get(code, 0) + 1
    left_got, left_now, orders, holders = dict(got), dict(now), [], {}
    for entry in sorted(entries, key=lambda e: e.get("applied_at") or 0):
        went = entry.get("status") in sent_states
        items = []
        for item in entry.get("items") or []:
            code = str(item.get("code") or "").upper()
            sent = item.get("sent") if isinstance(item.get("sent"), int) else item.get("count")
            sent = sent if went and isinstance(sent, int) and sent > 0 else 0
            g = min(sent, left_got.get(code, 0)) if code else 0
            b = min(sent - g, left_now.get(code, 0)) if code else 0
            if code:
                left_got[code] = left_got.get(code, 0) - g
                left_now[code] = left_now.get(code, 0) - b
                if sent:
                    holders[code] = holders.get(code, 0) + 1
            items.append({"item": item, "sent": sent, "got": g, "back": b, "left": sent - g - b})
        orders.append({"entry": entry, "out": went, "items": items})
    shared = sorted(c for c, n in holders.items() if n > 1 and (got.get(c) or now.get(c)))
    return {"orders": orders[::-1], "left": sum(i["left"] for o in orders for i in o["items"]),
            "got_extra": {c: n for c, n in left_got.items() if n > 0},
            "back_extra": {c: n for c, n in left_now.items() if n > 0}, "shared": shared}
