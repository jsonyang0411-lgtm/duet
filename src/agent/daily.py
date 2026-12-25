"""Limited owner grant. Never a model flag, trust promotion or general approval."""
from __future__ import annotations

import re
import unicodedata
from pathlib import PurePosixPath

from . import watch_instance
from .phones import mask_phones, phone_in
from .sendkind import ATTACH_TYPES, MAX_MESSAGES, NOT_FOR_OTHERS

OPEN = "开启日常自动"
CLOSE = "关闭日常自动"
STATUS = "日常自动状态"
COMMANDS = (OPEN, CLOSE, STATUS)
SUMMARY = ("旧待批卡和开启前已排队的发货不会自动发。新查到的发货核实后，同轮同平台账号同聊天合成一条。"
           "助手核实后可自行回复私聊和群聊、发常规素材和自检通过的成品。起名开启时可为归属明确的无名群起名并续发。私聊或单达人合作群主动询问时可报标准 25% 佣金和直播机制。可发新好友开场白和对应平台的单张 TOP30 货盘。拿不准会私信问你，建单和平台操作仍需确认。"
           "重启回人工，回「关闭日常自动」停止。")

INSTRUCTION = """
【日常自动】你先读上下文、查证事实，再像运营一样自然回复，不必套固定句式。
有把握的承接、记录、跟进、追问颜色尺码或账号、私聊补收件信息、回答材质退样，
用一次 propose_wechat_send 提议给当前聊天，空行分成最多两条，标 auto_ok=true。新好友开场白和货盘可标 auto_ok=true。先用 asset_list 核实对应平台的单张 TOP30 图，平台不明或冲突留 auto_ok=false。群里不发手机号。
仅达人在私聊或单达人合作群主动询问时，可直接报标准 25% 佣金、直播日常价 9 折、核实的当期活动及截止日、赠品小配件。跨月不承诺续期。超过 25%、坑位、保底、8.5 折等特批仍问店主。
普通寄样默认按直播带货，勿因没写直播或超过三款就问店主。已谈定置换的选款先记 cooperation，累计超三款由程序提议公司限款提醒，属于常规回复，无须另发。
特批、改价、保价、额外福利或抽奖、虚拟库存为零或不明、口径冲突、纠纷、款色或对象拿不准，查完仍需拍板就留 auto_ok=false，
用 notify_operator(level="need_decision") 私信店主。不可编运单号或把提议说成已办。
同轮建单或平台写入等确认，独立的接话和追问可以先发。依赖办理结果的回复须留 auto_ok=false，未核实不报成功。"""

_CARRIER = re.compile(r"顺丰|中通|圆通|韵达|申通|京东|极兔|邮政|EMS|德邦")
# A look has no ERP parcel evidence. Match identifiers, not a discussion of shipping.
_PARCEL_CODE = re.compile(r"(?:SF|ZTO?|YTO?|JD|JT|STO?|YD|EMS|DB|YP)\d{5,}|\d{10,}", re.I)
_LABEL = re.compile(r"单号|运单|快递|物流|" + _CARRIER.pattern, re.I)
_LABELLED_CODE = re.compile(r"\d{5,}|(?=[a-z0-9]{6,})(?=(?:[a-z]*\d){3})[a-z0-9]+", re.I)


def _unverified_number(words):
    # clean_text already rejects non-shop phones. A private return address is not a waybill.
    compact = re.sub(r"[\s-]", "", unicodedata.normalize("NFKC", mask_phones(words)))
    return bool(_PARCEL_CODE.search(compact) or (_LABEL.search(compact) and _LABELLED_CODE.search(compact)))


def parcel(event, target, text):
    """Evidence for the deterministic ERP formatter only. No free-form postscript."""
    from .ships import sent_parcels, format_sent_message
    from .words import public_courier
    parcels = sent_parcels(event)
    if not parcels or format_sent_message(event, target["kind"] == "private") != text:
        return None
    if not all(_CARRIER.fullmatch(public_courier({"ZTO": "中通", "SF": "顺丰"}.get(c, c))) for c, _ in parcels):
        return None
    counts = [event.get(k) for k in ("total_hats", "sent_hats", "remaining_hats")]
    if any(v is not None for v in counts):
        if (not all((type(v) is int or (type(v) is float and v.is_integer())) and v >= 0 for v in counts)
                or not counts[1] or counts[0] != counts[1] + counts[2]):
            return None
    if len(set(w for _, w in parcels)) != len(parcels):
        return None
    return target["ref"], target["kind"], text


def _attachment(settings, file):
    """Only file_entry snapshots. SendKind rechecks confinement and exact bytes before delivery."""
    from .autonomy import _reviewed
    if not isinstance(file, dict) or not re.fullmatch(r"[0-9a-f]{64}", str(file.get("sha256") or "")):
        return ""
    path = str(file.get("path") or "").replace("\\", "/")
    parts = path.split("/")
    if (len(parts) < 2 or any(not part or part.startswith(".") for part in parts)
            or any(part in NOT_FOR_OTHERS for part in parts) or phone_in(parts[-1])
            or "对图单" in parts[-1] or "寄样单" in parts[-1]
            or PurePosixPath(path).suffix.lower()[1:] not in ATTACH_TYPES):
        return ""
    if parts[0] == "assets":
        return "asset"
    return _reviewed(settings, file) if parts[0] == "outbox" else ""


def attachment_unit(settings, files, allow_handcards):
    """Re-read review records at approval and again when a deferred send comes due."""
    kinds = {_attachment(settings, f) for f in files}
    if "" in kinds or ("handcard" in kinds and not allow_handcards):
        return ""
    if "xlsx" in kinds:
        return "office.sheet_clean"
    return "send.clean_handcard" if "handcard" in kinds else "send.standard_qa"


_LEAD = r"(?:请|麻烦)?(?:你)?(?:帮我)?(?:直接|再)?"
_REPLY = re.compile(_LEAD + r"(?:回(?:复)?(?:一下)?(?:给)?|发给)(.{1,60}?)(?:说|[：:，,])(.+)")
_TO = re.compile(_LEAD + r"(?:给|在|去)(.{1,60}?)(?:里)?(?:回复?|发消息|发一句|说)(?:一下)?[：:，,]?(.+)")
_FOLLOW = re.compile(_LEAD + r"(?:回复?(?:他|她)?(?:说)?|(?:然后)?补充一下)(.+)")


def operator_target(relay, request, items, previous=None):
    """Resolve the owner's words independently of the model. Never use the proposal alone as authority."""
    if not request or len(items) != 1 or items[0]["kind"] != "send":
        return None
    if re.search(r"[\n?？]|别[发回]|不(?:要|用)[发回]|先不|等我|草稿|先拟|拟一|能否|是否|还是|或者|分别|同时|定时|"
                 r"发之前|先问我|待确认|先确认|能不能|怎么|说了什么|说了啥|(?:吗|没|没有|呢|如何|什么)[。！!]*$", request):
        return None
    payload = items[0]["payload"]
    ref, kind, name = payload.get("ref"), payload.get("chat_kind"), payload.get("name")
    match = _REPLY.fullmatch(request) or _TO.fullmatch(request)
    follow = _FOLLOW.fullmatch(request)
    if match and match[1] not in ("他", "她", "群里", "稍等", "稍等一下"):
        label = match[1].strip(" 「」“”")
        expected = "group" if label.endswith("群") else "private" if label.endswith("私聊") else ""
        query = label.removesuffix("群").removesuffix("私聊").strip(" 「」“”")
        if (not query or query in ("他", "她", "这个", "那个", "对方", "他们", "她们")
                or (expected and expected != kind) or not match[2].strip()):
            return None
    elif previous and previous[:3] == (ref, kind, name) and follow:
        # One immediately adjacent continuation of a verified owner-directed delivery.
        body = follow[1].lstrip(" ：:，,")
        if not body or not any(body in text for text in payload.get("messages", [])):
            return None
        query = previous[3]
        expected = kind
    else:
        return None
    if not name or query.casefold() not in name.casefold():
        return None
    found = relay.chats(query, 20)
    if len(found) >= 20:
        return None
    matches = [r for r in found if not expected or r.get("kind") == expected]
    if len(matches) != 1 or (matches[0].get("ref"), matches[0].get("kind"), matches[0].get("name")) != (ref, kind, name):
        return None
    return ref, kind, name, query


def unit(settings, item, by, ref, evidence, *, allow_handcards=True):
    """A daily grant uses the model's decision, never the legacy trust ladder's wording tests."""
    p = item.get("payload") or {}
    messages, files = p.get("messages"), p.get("files", [])
    if (item.get("kind") != "send" or p.get("auto_ok") is not True or p.get("deliver_at")
            or p.get("pipeline") or not ref or p.get("ref") != ref or p.get("chat_kind") not in ("group", "private")
            or not isinstance(messages, list) or not 1 <= len(messages) <= MAX_MESSAGES
            or not all(isinstance(m, str) for m in messages) or not isinstance(files, list)):
        return ""
    from .autosend import NOT_HERS, OTHER_CHAT
    words = "\n".join(messages)
    lines = item.get("lines") or []
    if (not words.strip() and not files) or (p["chat_kind"] == "group" and phone_in(words)):
        return ""
    if "⚠" in words or any("⚠" in line or line in (NOT_HERS, OTHER_CHAT) for line in lines):
        return ""
    if by == "ships":
        if not files and p.get("verified_waybill") is True and (ref, p["chat_kind"], words) == evidence:
            return "send.waybill"
        return ""
    if by not in ("look", "operator") or "verified_waybill" in p or _unverified_number(words):
        return ""
    if not files:
        return "send.routine_ack"
    return attachment_unit(settings, files, allow_handcards)


def held(settings, item, eff, pol=None):
    """Only filters explicitly supplied by the owner apply to a daily reply."""
    from .autonomy import _held_word
    from .autosend import blocked_pattern, policy_of
    if pol is None:
        pol = policy_of(settings, daily=True)
    body = "\n".join(item["payload"]["messages"])
    return _held_word(item, eff["hold_words"]) or blocked_pattern(
        body, [*(pol.get("block_patterns") or ()), *eff["block_patterns"]])


class DailyApproval:
    """Bound to the exact send previews selected from one turn and a live authorization."""
    def __init__(self, watcher, context, items, by):
        self.watcher = watcher
        self.token = context.daily
        self.by, self.decisions = by, context.decisions
        self.ref = (context.look or {}).get("ref") if by == "look" else (context.parcel or ("",))[0]
        self.evidence = context.parcel
        self.chat_kind = (context.look or {}).get("kind") if by == "look" else None
        if by == "operator" and context.owner_target:
            self.ref, self.chat_kind = context.owner_target[:2]
        self.identities = {(i["id"], i["bundle"], i["digest"]) for i in items
                           if i["state"] == "proposed" and i["kind"] in ("send", "wechat.name_group")}

    def eligible(self, item):
        from . import autonomy as a
        w = self.watcher
        if (not self.token or self.token != w._daily or w.stopping or watch_instance.grant()
                or w._save_misses or w.state["recovery"] or not w.admin_ref or not w._own_mail
                or not w.trust or self.decisions or self.by not in ("ships", "look", "operator")
                or (item["id"], item["bundle"], item["digest"]) not in self.identities):
            return ""
        eff = a.effective(w.settings, w.state)
        if eff["mode"] != "daily" or "send" not in eff["auto_kinds"]:
            return ""
        pol = a.policy_of(w.settings, daily=True)
        if ("send" not in pol["allowed_kinds"] or pol["max_items"] < 1
                or (self.by == "ships" and not pol["allow_ships_auto"])
                or (self.by in ("look", "operator") and item["payload"].get("chat_kind") != self.chat_kind)):
            return ""
        if item["kind"] == "wechat.name_group":
            p = item["payload"]
            if (self.by == "look" and self.chat_kind == "group" and p["ref"] == self.ref
                    and w.settings.auto_name_group and not w._daily_quiet(self.by)
                    and not held(w.settings, dict(item, lines=[p["name"]], payload=dict(p, messages=[p["name"]])), eff, pol)):
                return "wechat.name_group"
            return ""
        action = unit(w.settings, item, self.by, self.ref, self.evidence,
                      allow_handcards=eff["allow_outbox_clean_handcards"])
        return action if action and not held(w.settings, item, eff, pol) else ""

    def authorize(self, db, item, schedule=None):
        w = self.watcher
        action = self.eligible(item)
        if not action or (schedule is None and w._daily_quiet(self.by)):
            return False
        w.trust._sync(db)
        if not w._daily_clean(db):
            return False
        if action == "wechat.name_group":
            return schedule is None
        db.execute("INSERT INTO trust_attempts(item,unit,schedule) VALUES(?,?,?)", (item["id"], action, schedule))
        return True

    __call__ = authorize
