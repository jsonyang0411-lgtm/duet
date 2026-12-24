"""P19. Bind a proposal to observed inputs. No chat text goes into the version ledger."""
from __future__ import annotations

import contextvars
import hashlib
import json
import re
import time
from dataclasses import dataclass, field

# The watcher marks bare short replies as implicit before normalizing them into an operator command.
explicit_card = contextvars.ContextVar("explicit_card", default=True)

SCHEMA = """
CREATE TABLE IF NOT EXISTS inbox(source TEXT, event_id INTEGER, event TEXT NOT NULL,
 PRIMARY KEY(source,event_id));
CREATE TABLE IF NOT EXISTS input_versions(source TEXT PRIMARY KEY, version INTEGER NOT NULL, marker TEXT);
CREATE TABLE IF NOT EXISTS item_inputs(item INTEGER PRIMARY KEY, evidence TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS claim_inputs(item INTEGER PRIMARY KEY, digest TEXT, versions TEXT, dependencies TEXT);
CREATE TABLE IF NOT EXISTS owner_scope(version INTEGER PRIMARY KEY, affected TEXT, summary TEXT);
CREATE TABLE IF NOT EXISTS wording_only(version INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS photo_only(version INTEGER PRIMARY KEY, chat_ref TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS approval_log(bundle INTEGER, scope TEXT, actor TEXT, approved_at REAL, verb TEXT);
"""
CHANGED = "需求已变，请重新预览"
UNREAD = "最新需求未核实，暂停执行"
# Accept whole acknowledgements only. In particular, never strip arbitrary
# bracketed words, digits, question marks, or a free-form suffix.
_GREETING = re.compile(
    r"(?:你好|您好|早上好|早安|晚安|谢谢|辛苦了|好的|好滴|好嘞|收到|ok)(?:啦|了|宝|老师|呀|哈)?",
    re.I)
_EMOJI = re.compile(r"\[(?:表情|微笑|抱拳|玫瑰|爱心|强|握手|呲牙|愉快|合十|OK)\]|"
                    r"[\U0001F600-\U0001F64F\U0001F44A-\U0001F44F\U0001F900-\U0001F9FF"
                    r"\U0001F3FB-\U0001F3FF☀☺❤✌✨👍👌🙏🌹💕💗🎉️]")
_FRIEND = re.compile(r"我通过了你的朋友验证请求[，,]?现在我们可以开始聊天了[。.!！]?")


def friend_notice(line):
    if line.get("who") == "me" or attached(line):
        return False
    words = "".join(str(line.get("text") or "").split())
    if line.get("kind") == "system":
        return bool(re.search(r"以上是打招呼的消息|通过了你的(?:好友|朋友)验证请求|你已添加了.+[，,](?:现在可以开始聊天了|以上是打招呼的)", words))
    return bool(line.get("kind") == "text" and _FRIEND.fullmatch(words))


def _has_material(line):
    return any(line.get(k) for k in ("card", "record", "has_image", "files", "file", "file_name", "url", "link", "image"))


def attached(line):
    return ("quote" in line or _has_material(line) or any(line.get(k) for k in (
        "quoted_server_id", "quoted_content", "quoted_preview", "quoted_image_id", "quoted_card", "quoted_kind")))


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


def stamp(items):
    return fingerprint([(i["n"], i["digest"], i["state"]) for i in items])[:12]


def observe(db, source, marker=None):
    db.execute("INSERT INTO input_versions VALUES(?,1,?) ON CONFLICT(source) DO UPDATE SET "
               "version=version+1,marker=excluded.marker WHERE excluded.marker IS NULL OR marker IS NOT excluded.marker",
               (source, marker))


def version(db, source):
    row = db.execute("SELECT version FROM input_versions WHERE source=?", (source,)).fetchone()
    return row[0] if row else 0


_PHOTOS_OK = r"(?:图片|照片|对图单?|认款|图)?(?:全对|都对|全部正确|确认无误)"
_WORDS = r"(?:群里?的?)?(?:回复|话术|回话)"
_EDIT = r"(?:重拟|重写|重新拟|重新写|改|修改)(?:一下)?"
_REWORD = rf"(?:只|仅)?(?:把)?(?:{_EDIT}{_WORDS}|{_WORDS}{_EDIT})"
_PHOTO_ACK = re.compile(rf"{_PHOTOS_OK}[。！!]*")


def reword_only(words):
    return bool(re.fullmatch(rf"(?:{_PHOTOS_OK}[,，。 ]*)?{_REWORD}[。！!]*", words.strip()))


def topic(line):
    """Never echo free-form text, filenames, phone numbers, addresses or link parameters."""
    stamp = line.get("at")
    when = time.strftime("%H:%M ", time.localtime(stamp)) if type(stamp) in (int, float) and 0 < stamp < 4102444800 else ""
    kind = line.get("kind")
    words = str(line.get("text") or "")
    if kind == "file" or line.get("file") or line.get("files"):
        return when + "收到新文件"
    if kind == "image" or line.get("has_image"):
        return when + "收到新图片"
    for pattern, description in ((r"暂停|先别|不要|取消|等一?下", "收到暂停或取消要求"),
                                 ("标题|前缀", "收到标题前缀要求"), ("款|颜色|色|尺码", "收到款色或尺码消息"),
                                 ("收件|电话|地址", "收到收件信息"), ("佣金|价格|折扣", "收到佣金或价格消息"),
                                 ("话术|回复", "收到回复修改要求"), ("撤回", "有消息撤回")):
        if re.search(pattern, words):
            return when + description
    return when + "收到新消息"


def subject_keys(payload, lines):
    action = payload.get("action")
    action = action if isinstance(action, dict) else {}
    names = [payload.get("name"), payload.get("creator_name"), payload.get("creator"), payload.get("nickname"), payload.get("source_chat"),
             action.get("creator_platform_id"), action.get("nickname"), payload.get("ref")]
    for value in lines:
        m = re.search(r"(?:昵称|达人昵称|达人姓名)[：:]\s*([^）(（；]+)", value)
        if m:
            names.append(m[1])
    for name in names:
        if name and isinstance(name, str):
            yield re.split(r"^ace7cn\s*[x×&]\s*", name.strip(), flags=re.I)[-1].casefold()
    prefix = action.get("title_prefix")
    if isinstance(prefix, str):
        yield prefix.strip("【】").removesuffix("专属").casefold()


_QUERY = re.compile(r"(?:说了什么|说的什么|说了啥|什么意思|怎么样了|怎么了|什么情况|进度如何|到哪了|"
                    r"(?:发|回复?|寄|处理|执行|办)(?:出去|过|完)?了?(?:吗|没|没有)|在吗)[呀呢啊嘛]?[?？。!！]*$")
_CHANGE = re.compile(r"换|改|调价|变更|取消|撤|停|不要|别|不发|不寄|先等|等等|加[一上]|减|删|追加|补|"
                     r"前缀|颜色|地址|先不|缓一缓|作废|按.+办|请发|快发|发给|确认执行|延后|暂缓|推迟|退货|拒绝|重[新做发出开]")
_HALT = re.compile(r"(?:请|你)?(?:先别|暂停|别发|不要发|别办|先不[发办做]|停办|停一下|不用发|别寄|不要寄|取消|作废)"
                   r"(?:发|寄|办|执行|处理|做)?(?:了|吧)?[！!。]*")


def status_query(line):
    if line.get("kind") != "text" or attached(line):
        return False
    words = "".join(str(line.get("text") or "").split())
    return bool(_QUERY.search(words) and not _CHANGE.search(words) and not re.search(r"[。！？?!；;].", words.rstrip("？！?!。！")))


def pending_reply(book, line):
    """Use a numbered send's actual state for a direct delivery question, never an older look's summary."""
    if not book or not status_query(line):
        return ""
    match = re.fullmatch(r"(?:卡号?)?#?(\d{1,8})(?:发|回复?)(?:出去|过)?了?(?:吗|没|没有)[?？。!！]*",
                         "".join(line["text"].split()))
    if match:
        sends = [i for i in book._items(int(match[1])) if i["kind"] == "send"]
        if sends and all(i["state"] == "proposed" for i in sends):
            return f"#{match[1]} 的回复尚未发出，还在等你确认。"
    return ""


def observe_owner(db, line, *, quoted_sheet=None):
    # Retain only affected item ids and a classified summary. Automatic claims still check the entire generation.
    parts = line.get("batch") or [line]
    with db:
        db.execute("BEGIN IMMEDIATE")
        observe(db, "owner")
        affected = set()
        rows = db.execute("SELECT id,bundle,payload,lines,kind FROM items WHERE state IN ('proposed','approved','executing')").fetchall()
        summary = "状态查询"
        for part in parts:
            if status_query(part):
                continue
            text = str(part.get("text") or "")
            words = (text + " " + str(part.get("quote") or "")).casefold()
            # A hex sheet id can start with digits. It never names an approval card.
            words = re.sub(r"(?:对图单|退样图鉴)\s*#?[a-f0-9]{4,12}(?![a-z0-9])", "", words)
            numbered = {int(x) for x in re.findall(r"(?:#|卡号?\s*)(\d{1,8})(?!\d)", words)}
            numbered.update(int(x) for x in re.findall(r"(?:^|[\s、和])([1-9]\d{3,7})(?=\s|[、和先别改换停取消]|$)", words))
            matched = set()
            for iid, bundle, raw, lines, _ in rows:
                if bundle in numbered or any(k and k in words for k in subject_keys(json.loads(raw), json.loads(lines))):
                    matched.add(iid)
            if not numbered and not matched and _HALT.fullmatch(words.strip()):
                matched.update(i[0] for i in rows)
            if not numbered and not matched:
                # An unscoped rewrite still affects pending replies on a numbered approval.
                if reword_only(text):
                    matched.update(i[0] for i in rows if i[4] == "send")
                if attached(part) or re.search(r"改地址|换成|先别|暂停|取消|不要寄", words):
                    matched.update(i[0] for i in rows if json.loads(i[2]).get("action") == "jst.sample_order")
            if matched or not affected:
                summary = topic(part)
            affected.update(matched)
        rev = version(db, "owner")
        db.execute("INSERT INTO owner_scope VALUES(?,?,?)", (rev, json.dumps(sorted(affected)), summary))
        # A quoted sheet is context, but an actual attachment is a new input.
        if all(p.get("kind") == "text" and "record" not in p and not _has_material(p) for p in parts):
            texts = [str(p.get("text") or "").strip() for p in parts]
            if all(_PHOTO_ACK.fullmatch(t) for t in texts):
                refs = {quoted_sheet(p) for p in parts if attached(p)} if quoted_sheet else set()
                if None not in refs and len(refs) <= 1:
                    db.execute("INSERT INTO photo_only VALUES(?,?)", (rev, next(iter(refs), "")))
            elif all(_PHOTO_ACK.fullmatch(t) or reword_only(t) for t in texts):
                db.execute("INSERT INTO wording_only VALUES(?)", (rev,))


def only_wording(db, old, now):
    """Neither a photo confirmation nor a wording edit changes a sample order."""
    return now >= old and db.execute(
        "SELECT count(*) FROM (SELECT version FROM wording_only UNION ALL SELECT version FROM photo_only) "
        "WHERE version>? AND version<=?", (old, now)).fetchone()[0] == now - old


def _sample_peers(db, item):
    # A sheet caption may name the creator on the order but not the reply's chat, or vice versa.
    if item.get("kind") != "send" and item.get("payload", {}).get("action") != "jst.sample_order":
        return set()
    return {r[0] for r in db.execute(
        "SELECT id FROM items WHERE bundle=? AND EXISTS (SELECT 1 FROM sample_replies WHERE "
        "(reply=? AND ordering=items.id) OR (ordering=? AND reply=items.id))", (item["bundle"], item["id"], item["id"]))}


def _unchanged_sample(db, item, peers, evidence, old, now):
    order = item.get("payload", {}).get("action") == "jst.sample_order"
    if not order and not (peers and item.get("explicit") and item.get("kind") == "send"):
        return False
    refs = [r[0] for r in db.execute("SELECT chat_ref FROM photo_only WHERE version>? AND version<=?", (old, now))]
    if order:
        return all(not ref or ref in evidence for ref in refs) and only_wording(db, old, now)
    # Legacy wording_only rows cannot prove the owner left the reply unchanged.
    return len(refs) == now - old and all(not ref or ref == item["payload"].get("ref") for ref in refs)


def greeting(line):
    if line.get("batch"):
        return all(greeting(part) for part in line["batch"])
    if attached(line):
        return False
    kind = line.get("kind")
    words = str(line.get("text") or "").strip()
    if friend_notice(line):
        return True
    if kind == "system":
        if re.search(r"撤回|撤销|revoke|recall|删除|先别|等一?下|取消|不要|换|改(?:地址|色|款|价)|价格|排期|"
                     r"https?://|\[(?:图片|文件|链接)\]", words, re.I):
            return False
        return bool(words and (not re.search(r"\d", words) or
                               re.search(r"修改.*群.*名|群.*名.*改|加入.*群|邀请.*群|拍了拍", words)))
    if kind not in ("text", "other", "emoji") or not words:
        return False
    rest = _EMOJI.sub("", words).strip(" ！!。～~，,")
    return bool((_EMOJI.search(words) and not rest) or (kind == "text" and _GREETING.fullmatch(rest)))


def event_lines(relay, ref, at, count):
    """Events carry no content. Only trust a complete same-second match.
    Missing, mixed or folded bursts keep the ordinary version fence."""
    try:
        page = relay.chat(ref, 30)
        lines = page["lines"]
        if not lines or (page.get("more") and lines[0]["at"] >= at):
            return []
        matched = [line for line in lines if line["at"] == at and line.get("who") != "me"]
        return matched if len(matched) == count else []
    except Exception:
        return []


@dataclass(frozen=True)
class ChatSnapshot:
    """One look only. Freeze nested JSON too, never keep unmasked text in logs or a session."""
    rev: int
    owner_rev: int
    _data: str = field(repr=False)

    @classmethod
    def read(cls, book, relay, ref):
        from .wechat import RelayError

        # Take the generations *before* the request. An event racing a slow GET must stay visible.
        rev = owner = 0
        if book is not None:
            with book._mutex:
                rev, owner = version(book._db, ref), version(book._db, "owner")
        body = relay.chat(ref, 30)
        if not valid_page(body, ref):
            raise RelayError("机器人没有说这个聊天是谁", 0)
        return cls(rev, owner, json.dumps(body, ensure_ascii=False))

    def page(self) -> dict:
        return json.loads(self._data)


def valid_page(body, ref):
    return (isinstance(body, dict) and isinstance(body.get("chat"), dict) and body["chat"].get("ref") == ref
            and isinstance(body.get("lines"), list) and all(isinstance(line, dict) for line in body["lines"]))


def chat(relay, ref, *, observe_page=None):
    """Live read. Approval and execution checks have no snapshot parameter."""
    try:
        return _marker(relay.chat(ref, 30), observe_page)
    except Exception:
        return None


def _marker(body, observe_page):
    try:
        if observe_page is not None:
            observe_page(body)
        lines = body["lines"]
        if not isinstance(lines, list):
            return None
        lines = [line for line in lines if line.get("who") != "me" or line.get("kind") == "system"]
        for i, line in enumerate(reversed(lines)):
            if greeting(line):
                continue
            return [fingerprint([line.get(k) for k in ("id", "at", "kind", "who", "text", "quote")]), i]
        return None if body.get("more") else ["empty", len(lines)]
    except Exception:
        return None


def prefix_check(book, evidence, action):
    """Only explicit instructions in the bound chat count. Never infer a prefix from a nickname."""
    requested = set()
    for ref in evidence:
        if ref == "owner" or ref.startswith("site:"):
            continue
        page = book._relay.chat(ref, 30)
        for line in reversed(page["lines"]):
            if line.get("who") == "me" or line.get("kind") != "text":
                continue
            match = re.search(r"(?:标题)?前缀[\s:：用为是改成写]*[「“]?(【[^】\n]+】)", str(line.get("text") or ""))
            if match:
                requested.add(match[1])
                break
    return not requested or requested == {action.get("title_prefix")}


def replace_platform(book, bundle, action, evidence, *, operator=False):
    """One row per product. A revised preview replaces only its corresponding pending action."""
    for row in book._q("SELECT i.id,i.payload,x.evidence,i.bundle FROM items i JOIN item_inputs x ON x.item=i.id "
                       "WHERE i.bundle<>? AND i.kind='platform' AND i.state='proposed'", bundle):
        old = json.loads(row[1]).get("action") or {}
        if old.get("action") not in ("dy.channel_goods", "dy.designated_commission") or old.get("creator_platform_id") != action.get("creator_platform_id"):
            continue
        if operator:
            if (row[3] < bundle and action.get("creator_platform_id") and action.get("item_id")
                    and old.get("item_id") == action["item_id"]
                    and old["action"] == action["action"]):
                book._set(row[0], "state='proposed'", state="stale", result=f"已被 #{bundle} 替代")
            continue
        for source, (_, before) in json.loads(row[2]).items():
            if source not in evidence or not before or source.startswith("site:") or source == "owner":
                continue
            latest = evidence[source][1]
            if latest and latest[0] != before[0] and evidence[source][0] >= version(book._db, source):
                book._set(row[0], "state='proposed'", state="stale", result=f"{CHANGED}，同一聊天新要求已转到 #{bundle}")
                break


def capture(book, ref, *, observe_page=None, prefetched_page=None):
    snapshot = isinstance(prefetched_page, ChatSnapshot)
    if snapshot:
        rev, prefetched_page = prefetched_page.rev, prefetched_page.page()
    else:
        with book._mutex:
            rev = version(book._db, ref)
    if prefetched_page is not None:
        return [rev, _marker(prefetched_page, observe_page) if valid_page(prefetched_page, ref) else None]
    return [rev, chat(book._relay, ref, observe_page=observe_page) if book._relay else None]


def check(book, item, *, after_execution=False):
    """All remote reads outside the claim transaction. Return the exact generations to compare inside it."""
    rows = book._q("SELECT evidence FROM item_inputs WHERE item=?", item["id"])
    if not rows:
        return "旧卡缺少需求版本，请重新预览"
    if getattr(book, "_owner_unread", lambda: False)():
        return UNREAD
    evidence = json.loads(rows[0][0])
    item["checked"] = {}
    admin = getattr(book, "_admin_ref", "")
    for source, (old, before) in evidence.items():
        # Old cards may also carry the raw owner chat. Exclude it from both
        # the live reads and the subsequent locked generation comparison.
        if admin and source == admin and "owner" in evidence:
            continue
        with book._mutex:
            now = version(book._db, source)
        item["checked"][source] = now
        if source.startswith("site:") or source == "owner":
            if now == old:
                continue
            if source != "owner":
                return f"{CHANGED}（选款站有新提交或选款内容更新）"
            with book._mutex:
                peers = _sample_peers(book._db, item)
                if _unchanged_sample(book._db, item, peers, evidence, old, now):
                    continue
            changes = book._q("SELECT affected,summary FROM owner_scope WHERE version>? AND version<=? ORDER BY version DESC", old, now)
            targets = peers | {item["id"]}
            relevant = [r[1] for r in changes if targets.intersection(json.loads(r[0]))]
            if item.get("explicit") and explicit_card.get() and len(changes) == now - old and not relevant:
                continue
            message = (relevant or [r[1] for r in changes] or ["收到新指令"])[0]
            return f"{CHANGED}（店主私聊{message}）"
        relay = book._relay
        if relay is None and hasattr(book.kinds.get("send"), "relay"):
            relay = book.kinds["send"].relay()
        if (item.get("payload", {}).get("friend_catalogue") and not after_execution
                and item["payload"]["ref"] == source):
            from . import friend_followup
            page = {}
            latest = chat(relay, source, observe_page=page.update) if relay else None
            if friend_followup.sent(page.get("lines") or []):
                return f"{CHANGED}（货盘已发过）"
        else:
            page = {}
            latest = chat(relay, source, observe_page=page.update) if relay else None
        if before is None or latest is None:
            return UNREAD
        if latest[0] != before[0] or now != old and latest[1] - before[1] < now - old:
            from .words import shown_name
            from .phones import mask_phones
            target = page.get("chat") or {}
            name = shown_name(mask_phones(target.get("name") or "目标聊天"))
            label = "群" if target.get("kind") == "group" else "聊天"
            last = next((x for x in reversed(page["lines"]) if x.get("who") != "me" and not greeting(x)), {})
            return f"{CHANGED}（{label}「{name}」{topic(last)}）"
    return ""


def locked(db, item):
    return all(version(db, source) == rev for source, rev in item["checked"].items())


def reading(book, ctx, target):
    """Bind chat_read before the model sees it. Do not replace an earlier read from this turn."""
    relay = getattr(book, "_relay", None)
    if not relay or not isinstance(target, str):
        return None
    ref = target.strip()
    if not re.fullmatch("[0-9a-f]{12}", ref):
        try:
            found = relay.chats(ref, 20)
            if len(found) != 1:
                return None
            ref = found[0]["ref"]
        except Exception:
            return None
    if ref == getattr(book, "_admin_ref", "") or not re.fullmatch("[0-9a-f]{12}", ref):
        return None
    return ref, ctx.input_versions.get(ref) or capture(book, ref)
