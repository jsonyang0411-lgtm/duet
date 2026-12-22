"""Name only uniquely identified groups. No window or database access to WeChat here."""
from __future__ import annotations

import contextlib
import json
import re
import unicodedata
from types import SimpleNamespace

from .base import Ctx, ToolError
from .dossier import Dossiers
from .kinds import Kind, Outcome, Preview
from .scope import IGNORE
from .sendkind import nameless
from . import requirements as req

NAME = "wechat.name_group"


def formatted(template, nickname):
    raw = unicodedata.normalize("NFKC", nickname)
    raw = "".join(c for c in raw if not unicodedata.category(c).startswith("C"))
    raw = re.sub(r"wxid_[a-z0-9_-]+|〈[^〉]*〉", " ", raw, flags=re.I)
    raw = re.sub(r"^(?:(?:抖音|小红书|红书|快手|淘宝|微信|视频号|dy|xhs)(?:号|达人)?[\s:：/_-]*)+", "", raw.strip(), flags=re.I)
    raw = re.sub(r"(?:\+?86[- ]?)?1[3-9](?:[- ]?\d){9}|\d{6,}", "", raw)
    raw = re.sub(r"(?i)(?<![a-z0-9_-])(?=[a-z0-9_-]*\d)[a-z0-9_-]{6,}(?![a-z0-9_-])|\d{5,}", " ", raw)
    raw = " ".join(raw.split()).strip(" &_-‐‑‒–—―·|/、，,.。:：~～")
    limit = 30 - len(template.replace("{达人名}", ""))
    name = template.replace("{达人名}", raw[:max(0, limit)].strip())
    if (template.count("{达人名}") != 1 or limit < 1 or not template.replace("{达人名}", "").strip()
            or not re.search(r"[A-Za-z\u4e00-\u9fff]", raw[:limit]) or name.strip() == raw
            or re.search(r"\d{6}|[{}]|[\x00-\x1f]", name) or name != " ".join(name.split())):
        return ""
    return name


def identity(settings, ref, members):
    path = settings.agent_home / "dossiers.db"
    if not path.is_file() or not members:
        return None
    with contextlib.closing(Dossiers(path)) as store:
        ids = {r[0] for r in store.db.execute(
            "SELECT DISTINCT creator_id FROM links WHERE ref IN (" + ",".join("?" for _ in members) + ") AND kind='private'", members)}
        ids.update(r[0] for r in store.db.execute("SELECT creator_id FROM links WHERE ref=?", (ref,)))
        if len(ids) != 1:
            return None
        cid = ids.pop()
        name = formatted(settings.group_name_template, store.get(cid)["name"])
        if name:
            return dict(ref=ref, chat_kind="group", members=members, creator=cid, name=name)


def bind(settings, p, name):
    if identity(settings, p["ref"], p["members"]) != p:
        return False
    with contextlib.closing(Dossiers(settings.agent_home / "dossiers.db")) as store:
        store.link_chat(p["creator"], p["ref"], name, "group")
        return store.has_link(p["creator"], p["ref"])


class GroupName(Kind):
    name = NAME
    names_others = True
    recheck_always = True

    def __init__(self, settings, book):
        super().__init__(settings)
        self.book = book

    def title(self, p):
        return f"无名群 …{p['ref'][-4:]}（档案 #{p['creator']}）起名「{p['name']}」"

    def targets(self, p, run):
        return [NAME + "|" + p["ref"]]

    def duplicate(self, payload, others, now):
        return "此群已有起名提议" if any(o["payload"]["ref"] == payload["ref"] for o in others) else ""

    def preview(self, payload, held=None):
        if self.s.auto_name_group:
            info = self.book._relay.group_request(payload["ref"])
            if info.get("ok") and not info.get("name") and identity(self.s, payload["ref"], info["members"]) == payload:
                return Preview(True, [])
        return Preview(False, problems=["群名、成员、归属或授权已变，暂停起名"])

    def execute(self, item, key, say, held):
        p = item["payload"]
        try:
            response = self.book._relay.group_request(p["ref"], p["name"], p["members"])
        except Exception:
            response = {"reason": "unverified"}
        reason = response.get("reason")
        if response.get("ok") and response.get("name") == p["name"]:
            try:
                linked = bind(self.s, p, p["name"])
            except Exception:
                linked = False
            msg = self.title(p) + ("，已补绑" if linked else "，档案未绑，请核对")
            return Outcome("done", [msg], msg, {"linked": linked}, msg)
        msg = {"refused": "仅群主或管理员能改，请手动起名", "unverified": "群名未读回，请核对微信，勿重复改名"}.get(
            reason, "未能起名，请检查群名或手动修改")
        return Outcome("unknown" if reason == "unverified" else "failed", [msg], msg, {"reason": reason}, msg)


def propose(w, session, ref):
    book = w.proposals
    if not book or NAME not in book.kinds or not w.settings.auto_name_group or not hasattr(w.relay, "group_request"):
        return
    try:
        info = w.relay.group_request(ref)
        if not info.get("ok") or info.get("name"):
            return
        p = identity(w.settings, ref, info["members"])
        if p:
            book.propose(session.ctx, NAME, book.kinds[NAME].title(p), [], p)
        else:
            w.tell("无名群 …" + ref[-4:] + " 未能唯一确认达人，请核对档案归属并起名。")
    except ToolError:
        return
    except Exception:
        w.tell("无名群 …" + ref[-4:] + " 未能核实群资料，请核对。")


def tick(w):
    book, now = w.proposals, w.clock()
    if not book or w.stopping or now < getattr(w, "_next_resume", 0) or book._paused():
        return
    w._next_resume = now + 20
    rows = book._q("SELECT * FROM items WHERE kind='send' AND state IN ('failed','proposed') "
                   "AND updated_at BETWEEN ? AND ? AND record LIKE '%wait_name%' ORDER BY id DESC", now - 1800, now)
    for row in rows:
        item = book._item(row)
        ref = item["payload"]["ref"]
        if ref not in w._in_flight and ref not in w.state["pending"] and item["record"].get("wait_name"):
            w._submit_task(lambda i=item: resume(w, i), w._in_flight, ref)


def resume(w, item):
    book, p = w.proposals, item["payload"]
    ref, iid = p["ref"], item["id"]
    try:
        page = w.relay.chat(ref, 30)
        chat = page["chat"]
        if chat.get("kind") != "group" or chat.get("ref") != ref or nameless(chat.get("name")):
            return
    except Exception:
        return  # a read failure leaves the original wake-up pending
    with w._state_lock:
        w._names[ref] = chat["name"]
        ignored = w._scope_for_event(ref) == IGNORE
    why = req.check(book, item)
    if why == req.UNREAD:
        return
    if not book._q("UPDATE items SET record=? WHERE id=? AND state=? AND record=?",
                   json.dumps(dict(item["record"], wait_name=False)), iid, item["state"], json.dumps(item["record"]))[0]:
        return
    if (why or w.clock() - item["updated_at"] > 1800 or ignored
            or any(x.get("who") == "me" and x.get("kind") != "system" and (x.get("at") or 0) >= int(item["updated_at"])
                   for x in page["lines"])
            or any(book._item(r)["payload"].get("ref") == ref for r in book._q(
                "SELECT * FROM items WHERE kind='send' AND id>?", iid))):
        w.tell(f"#{item['bundle']} 群已起名，未续发。" + (why or "请核对后续回复。"))
        return
    with w._using_run() as context:
        context.look = {"ref": ref, "kind": "group"}
        try:
            if item["state"] == "proposed":
                # The failed rename interrupted a bundle before the send. Keep its original dependencies.
                sid, turn = book._q("SELECT session,turn FROM bundles WHERE id=?", item["bundle"])[0]
                for old in book._items(item["bundle"]):
                    if old["kind"] != NAME or old["payload"]["ref"] != ref or not w.settings.auto_name_group:
                        continue
                    live = w.relay.group_request(ref)
                    if (live.get("name") != chat["name"] or live.get("members") != old["payload"]["members"]
                            or not bind(w.settings, old["payload"], chat["name"])):
                        raise ToolError("群成员或归属已变")
                ctx = SimpleNamespace(turn=turn)
            else:
                sid = f"resume-{iid}"
                ctx = Ctx(settings=w.settings, session=sid, workspace=w.settings.workspace, proposals=book,
                          turn=1, by="look", focus=ref)
                ctx.input_versions = json.loads(book._q("SELECT evidence FROM item_inputs WHERE item=?", iid)[0][0])
                kind = book.kinds["send"]
                pv = kind.preview(p)
                if not pv.ok or kind.verify(p):
                    raise ToolError("附件或目标已变")
                updated = dict(p, **pv.payload, resumed_from=iid)
                book.propose(ctx, "send", kind.title(updated), pv.lines, updated, images=pv.images)
            session = SimpleNamespace(id=sid, ctx=ctx, shown=[])
            if ((context.daily or context.delegation) and not p.get("verified_waybill") and not p.get("pipeline")
                    and w._try_auto_send(session, False, label="改名续发", resume=True)):
                return
            card = w._card_of(session)
            if card:
                w._send_card(card, w._card_files(session, card))
        except Exception:
            w.tell(f"#{item['bundle']} 群已起名，续发未能核实，请先核对微信和确认卡。")
