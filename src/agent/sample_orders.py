"""Keep one approvable sample per request. All filing decisions share the proposals write transaction."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from . import requirements as req
from .base import ToolError

SCHEMA = """
CREATE TABLE IF NOT EXISTS sample_turns(session TEXT, turn INTEGER, ordering INTEGER,
 PRIMARY KEY(session,turn,ordering));
CREATE TABLE IF NOT EXISTS sample_replies(reply INTEGER, ordering INTEGER, PRIMARY KEY(reply,ordering));
"""
SAMPLE = "jst.sample_order"
_PENDING = ("proposed", "approved")
_PROMISE = re.compile(r"安排|建单|下单|寄|发货|发出|单号|样品|已建|已发|快递")


class Reused(ToolError):
    """The tool removes its unused spec. The reference to the original must commit."""


def label(row):
    return f"#{row['bundle']} 第 {row['n']} 项"


def describe(spec):
    """Also works on a verified pre-upgrade spec. Never put an address or a telephone in the index."""
    platform = spec["creator_platform"]
    owner = (platform, spec.get("creator_uid"), (spec.get("creator_account") or "").lower())
    goods = {}
    photos = 0
    for hat in spec["hats"]:
        h = {"code": hat} if isinstance(hat, str) else hat
        key = h["code"].upper(), h.get("item_id", ""), h.get("sku_id", "")
        goods[key] = goods.get(key, 0) + h.get("qty", 1)
        photos += bool(h.get("photo"))
    receiver = req.fingerprint(spec["receiver"])
    shop = spec.get("shop") or platform
    cost = spec.get("cost_shop") or (platform if shop == "erp" else None)
    return {"owner": req.fingerprint(owner), "receiver": receiver, "goods": req.fingerprint(sorted(goods.items())),
            "order": req.fingerprint([owner, receiver, shop, cost, spec.get("logistics"), sorted(goods.items())]),
            "codes": sorted({req.fingerprint(k[0]) for k in goods}), "photos": photos}


def _description(book, p):
    if p.get("action") != SAMPLE:
        return None
    if p.get("sample_spec"):
        return p["sample_spec"]
    if not p.get("spec_sha256"):
        return None
    try:
        root = Path(book.settings.workspace).resolve()
        path = (root / p["spec"]).resolve()
        path.relative_to(root)
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() == p["spec_sha256"]:
            return describe(json.loads(data))
    except (ValueError, OSError, TypeError, KeyError, AttributeError, RuntimeError):
        pass
    return None


def _evidence(book, iid):
    rows = book._q("SELECT evidence FROM item_inputs WHERE item=?", iid)
    return json.loads(rows[0][0]) if rows else {}


def _independent(a, b):
    for site in (True, False):
        x, y = ({k for k in v if k != "owner" and k.startswith("site:") == site} for v in (a, b))
        if x and y:
            return x.isdisjoint(y)
    return False


def _changed(db, before, after):
    for key in before.keys() & after.keys():
        if before[key] == after[key]:
            continue
        if key != "owner" and not key.startswith("site:"):
            (v1, chat1), (v2, chat2) = before[key], after[key]
            if chat1 and chat2 and chat1[0] == chat2[0] and chat2[1] - chat1[1] >= v2 - v1:
                continue
        if key == "owner" and req.only_wording(db, before[key][0], after[key][0]):
            continue
        return True
    return False


def _related(book, payload, evidence, cutoff, exclude=0):
    info = _description(book, payload)
    if not info:
        return
    for row in book._q("SELECT * FROM items WHERE kind='order' AND id!=? AND released=0 AND "
                       "(state IN ('unknown','executing') OR (state='done' AND updated_at>=?) OR "
                       "(state IN ('proposed','approved','cancelled') AND created_at>=?)) ORDER BY id DESC",
                       exclude, cutoff, cutoff):
        other = book._item(row)
        p = other["payload"]
        old = _description(book, p)
        if not old or old["owner"] != info["owner"]:
            continue
        before = _evidence(book, row["id"])
        if _independent(before, evidence):
            continue
        a, b = payload.get("sample_identity"), p.get("sample_identity")
        same = a["order"] == b["order"] if a and b else info["order"] == old["order"]
        if payload.get("command") == "create-again" and other["state"] not in _PENDING:
            if p.get("command") != "create-again" or (a and b and a["after"] != b["after"]):
                continue
        if same or info["receiver"] == old["receiver"] or info["goods"] == old["goods"] or (
                (before.keys() & evidence.keys()) - {"owner"}):
            yield other, before, same, old["photos"], info["photos"]


def recover(book, cutoff, now, revised_why):
    """Index live pre-upgrade cards once, under execute.lock. Never change a settled order or grant approval."""
    db = book._db
    rows = book._q("SELECT i.* FROM items i WHERE kind='order' AND state='proposed' AND created_at>=? "
                   "AND NOT EXISTS (SELECT 1 FROM sample_turns t WHERE t.ordering=i.id) ORDER BY i.id", cutoff)
    for raw in rows:
        item = book._item(raw)
        if not _description(book, item["payload"]):
            continue
        if not book._q("SELECT 1 FROM items WHERE id=? AND state='proposed'", item["id"]):
            continue
        winner = item
        copies = []
        evidence = _evidence(book, item["id"])
        for other, before, same, _, _ in _related(book, item["payload"], evidence, cutoff, item["id"]):
            if other["state"] != "proposed":
                continue
            if same:
                copies.append(other)
            elif (other["bundle"] != item["bundle"] and (before.keys() & evidence.keys()) - {"owner"}
                  and not _changed(db, before, evidence)):
                # Conflicting old previews of the very same input: neither is a safe choice.
                db.execute("UPDATE items SET state='stale',updated_at=?,result=? WHERE id IN (?,?) AND state='proposed'",
                           (now, "同一需求有不同的旧寄样预览，请重新核对后出卡", item["id"], other["id"]))
        if not book._q("SELECT 1 FROM items WHERE id=? AND state='proposed'", item["id"]):
            continue
        if copies:
            copies.append(item)
            winner = max(copies, key=lambda r: (_description(book, r["payload"])["photos"], bool(r["images"]), -r["id"]))
        for row in copies or [item]:
            db.execute("INSERT OR IGNORE INTO sample_turns SELECT session,turn,? FROM bundles WHERE id=?",
                       (winner["id"], row["bundle"]))
            if row["id"] != winner["id"]:
                db.execute("UPDATE items SET state='stale',updated_at=?,result=? WHERE id=? AND state='proposed'",
                           (now, f"重复寄样已作废，请核对 {label(winner)}", row["id"]))
            for reply in book._items(row["bundle"]):
                if reply["kind"] != "send" or reply["payload"].get("deliver_at"):
                    continue
                if reply["state"] == "proposed":
                    db.execute("INSERT OR IGNORE INTO sample_replies VALUES(?,?)", (reply["id"], winner["id"]))
                elif reply["result"] == revised_why:
                    for newer in book._q("SELECT id,payload FROM items WHERE kind='send' AND state='proposed' AND id>?",
                                         reply["id"]):
                        p = json.loads(newer["payload"])
                        if not p.get("deliver_at") and p.get("ref") == reply["payload"].get("ref"):
                            db.execute("INSERT OR IGNORE INTO sample_replies VALUES(?,?)", (newer["id"], winner["id"]))


def _link(book, ctx, iid):
    book._db.execute("INSERT OR IGNORE INTO sample_turns VALUES(?,?,?)", (ctx.session, ctx.turn, iid))
    # A promise can be proposed before the tool discovers its order already exists on another card.
    _, items = book._bundle_of(ctx.session, ctx.turn)
    for reply in items:
        if reply["kind"] == "send" and _PROMISE.search("".join(reply["payload"].get("messages", []))):
            book._db.execute("INSERT OR IGNORE INTO sample_replies VALUES(?,?)", (reply["id"], iid))


def complete_batch(ctx, spec):
    """Carry forward a same-turn draft before preview. Never infer an addition from a colour swap."""
    new = describe(spec)
    key = (new["owner"], new["receiver"])
    if ctx.sample_drafts.get("turn") != ctx.turn:
        ctx.sample_drafts = {"turn": ctx.turn}
    earlier = ctx.sample_drafts.get(key)
    if not earlier:
        return
    before = {h["code"]: h for h in earlier["hats"]}
    after = {h["code"]: h for h in spec["hats"]}
    if len(after) != len(spec["hats"]):
        raise ToolError("重复编码请核实数量，用 qty 写件数。")
    if not before.keys() <= after.keys():
        if getattr(ctx, "sample_selection", None):
            raise ToolError("同批草稿和图单不一致，请核齐整批再预览。")
        if any(earlier.get(k) != spec.get(k) for k in ("shop", "cost_shop", "logistics", "allow_repeat")):
            raise ToolError("同批寄样来源、成本店、快递或重寄要求不同，请统一核对后整单预览。")
        added = after.keys() - before.keys()
        missing = before.keys() - after.keys()
        if added and (before.keys() & after.keys() or
                      {before[c]["photo"] for c in missing if before[c].get("photo")} &
                      {after[c]["photo"] for c in added if after[c].get("photo")}):
            raise ToolError("草稿同时减少和新增了款色，请核对是换色还是新增，整单重新预览。")
        if len(before.keys() | after.keys()) > 10:
            raise ToolError("整批超过单次容量，保留草稿等店主决定，不拆单。")
    for code, hat in before.items():
        if code not in after:
            after[code] = hat
        else:
            for field in ("photo", "qty", "reference"):
                if field in hat:
                    after[code].setdefault(field, hat[field])
    spec["hats"] = [after[c] for c in before] + [h for c, h in after.items() if c not in before]


def remember_batch(ctx, spec):
    info = describe(spec)
    ctx.sample_drafts[info["owner"], info["receiver"]] = {
        k: spec.get(k) for k in ("shop", "cost_shop", "logistics", "allow_repeat", "hats")}


def filing(book, ctx, payload, evidence, cutoff):
    """Resolve first, then invalidate. A losing preview cannot partially supersede a winning one."""
    db = book._db
    replace = []
    for row, before, same, photos, incoming in _related(book, payload, evidence, cutoff):
        state, at = row["state"], label(row)
        if state == "done":
            if same:
                raise ToolError(f"同一寄样已在 {at} 建好，不重复建。确需补寄请另做补寄预览。")
            continue
        if state in ("unknown", "executing"):
            _link(book, ctx, row["id"])
            raise Reused(f"寄样 {at} 还在执行或结果不确定，请先核对原单，不重复提交。")
        changed = _changed(db, before, evidence)
        if state == "cancelled":
            if same and not changed and getattr(ctx, "by", "") in ("look", "operator"):
                _link(book, ctx, row["id"])
                raise Reused(f"同一寄样 {at} 已取消，等新的寄样指令。")
            continue
        if any(before[k][0] > evidence[k][0] for k in before.keys() & evidence.keys()):
            raise ToolError(f"{at} 已根据较新的指令预览，请核对新卡。")
        if (same and not changed and photos >= incoming
                and payload.get("cooperation") == row["payload"].get("cooperation")
                and bool(payload.get("allow_repeat")) == bool(row["payload"].get("allow_repeat"))):
            _link(book, ctx, row["id"])
            raise Reused(f"同一寄样仍在 {at}，保留原预览和对图依据，不再列一项。只改话术就只提议回复。")
        if same and photos > incoming:
            raise ToolError(f"原寄样 {at} 的对图依据更完整，指令或权限有变化，请带原图重新预览。")
        if not same and not changed and book._q("SELECT 1 FROM bundles WHERE id=? AND session=? AND turn=?",
                                                row["bundle"], ctx.session, ctx.turn):
            old = _description(book, row["payload"])
            new = _description(book, payload)
            if old["receiver"] == new["receiver"] and set(old["codes"]).isdisjoint(new["codes"]):
                raise ToolError("同批还有其他款色，请合并全部图片与编码重新预览，不分开寄。")
        replace.append(row)
    return replace


def filed(book, ctx, iid, bundle, n, replace, now):
    _link(book, ctx, iid)
    for old in replace:
        why = f"寄样已重新预览，请核对 #{bundle} 第 {n} 项，旧项作废"
        book._db.execute("UPDATE items SET state='stale',result=?,updated_at=? WHERE state IN ('proposed','approved') "
                         "AND (id=? OR id IN (SELECT reply FROM sample_replies WHERE ordering=?))",
                         (why, now, old["id"], old["id"]))


def bind_reply(book, ctx, iid, payload, revised):
    ids = {r[0] for r in book._q("SELECT t.ordering FROM sample_turns t JOIN items i ON i.id=t.ordering "
                                "WHERE t.session=? AND t.turn=? AND i.state!='stale'", ctx.session, ctx.turn)}
    origin = getattr(ctx, "revises_send", ())
    for bundle, n in (revised + [origin] if origin else revised):
        old = book._q("SELECT id FROM items WHERE bundle=? AND n=?", bundle, n)[0]
        ids.update(r[0] for r in book._q("SELECT ordering FROM sample_replies WHERE reply=?", old[0]))
        if not ids:
            ids.update(r["id"] for r in book._items(bundle) if r["payload"].get("action") == SAMPLE)
    for oid in ids:
        evidence = _evidence(book, oid)
        chats = [k for k in evidence if k != "owner" and not k.startswith("site:")]
        if not chats or payload.get("ref") in chats:
            book._db.execute("INSERT OR IGNORE INTO sample_replies VALUES(?,?)", (iid, oid))


def dependencies(book, item):
    """Also protect old cards, and a promise filed before its order."""
    if item["kind"] != "send":
        return []
    ids = {r[0] for r in book._q("SELECT ordering FROM sample_replies WHERE reply=?", item["id"])}
    p = item["payload"]
    promise = _PROMISE.search("".join(p.get("messages", [])))
    if not ids:
        for row in book._items(item["bundle"]):
            if row["payload"].get("action") == SAMPLE and (row["n"] < item["n"] or promise):
                ids.add(row["id"])
    if promise and not ids and p.get("ref"):
        for row in book._q("SELECT i.id,i.payload,e.evidence FROM items i JOIN item_inputs e ON i.id=e.item "
                           "WHERE i.kind='order' AND i.state IN ('proposed','approved','executing','unknown')"):
            if p["ref"] in json.loads(row["evidence"]) and json.loads(row["payload"]).get("action") == SAMPLE:
                ids.add(row["id"])
    return [book._q("SELECT id,bundle,n,state FROM items WHERE id=?", i)[0] for i in sorted(ids)]


def replacement_notice(item):
    return "原寄样 " + "、".join(item["payload"]["replaces_samples"]) + " 已作废，请核对本项后重新确认。"


def note(rows):
    if not rows:
        return ""
    waiting = [r for r in rows if r["state"] in _PENDING]
    if any(r["state"] not in (*_PENDING, "done") for r in rows):
        return "关联寄样 " + "、".join(map(label, rows)) + " 未确认建好，暂停发送，请核对原单。"
    if waiting:
        return "寄样仍在 " + "、".join(map(label, waiting)) + "，请先确认寄样，建单核验成功后再发这条回复。"
    return ""


def blocked(book, item, age, *, daily_reply=False):
    if item["kind"] == "send":
        if daily_reply and item["payload"].get("auto_ok") is True:
            # auto_ok declares this reply independent of this turn's proposed order.
            # Keep actual cross-card links and unresolved results. Never guess from the prose.
            return note(book._q("SELECT i.id,i.bundle,i.n,i.state FROM sample_replies s JOIN items i "
                                "ON i.id=s.ordering WHERE s.reply=? AND (i.bundle!=? OR i.state!='proposed')",
                                item["id"], item["bundle"]))
        return note(dependencies(book, item))
    if item["kind"] != "order":
        return ""
    # Re-evaluate pre-upgrade cards, too. The execution lock and final claim serialize cross-card approvals.
    for row, before, same, photos, mine in _related(book, item["payload"], _evidence(book, item["id"]),
                                                  item["created_at"] - age, item["id"]):
        if same and row["state"] == "done":
            return f"同一寄样 {label(row)} 已建好，不重复提交。"
        if same and row["state"] in _PENDING and (photos, -row["id"]) > (mine, -item["id"]):
            return f"同一寄样请核对 {label(row)}，本项不能重复执行。"
    return ""
