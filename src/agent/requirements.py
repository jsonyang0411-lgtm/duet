"""P19. Bind a proposal to observed inputs. No chat text goes into the version ledger."""
from __future__ import annotations

import hashlib
import json
import re

SCHEMA = """
CREATE TABLE IF NOT EXISTS inbox(source TEXT, event_id INTEGER, event TEXT NOT NULL,
 PRIMARY KEY(source,event_id));
CREATE TABLE IF NOT EXISTS input_versions(source TEXT PRIMARY KEY, version INTEGER NOT NULL, marker TEXT);
CREATE TABLE IF NOT EXISTS item_inputs(item INTEGER PRIMARY KEY, evidence TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS claim_inputs(item INTEGER PRIMARY KEY, digest TEXT, versions TEXT, dependencies TEXT);
CREATE TABLE IF NOT EXISTS wording_only(version INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS approval_log(bundle INTEGER, scope TEXT, actor TEXT, approved_at REAL, verb TEXT);
"""
CHANGED = "需求已变，请重新预览"
UNREAD = "最新需求未核实，暂停执行"
_GREETING = re.compile(r"(?:你好|您好|早上好|早安|晚安|谢谢|谢谢啦|辛苦了)[！!。～~]*")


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
_WORDING = re.compile(rf"(?:{_PHOTOS_OK}(?:[,，。 ]*{_REWORD})?|{_REWORD})[。！!]*")


def reword_only(words):
    return bool(re.fullmatch(rf"(?:{_PHOTOS_OK}[,，。 ]*)?{_REWORD}[。！!]*", words.strip()))


def observe_owner(db, line):
    # Preserve the owner fence for everything else, including unparsed edits and mixed batches.
    parts = line.get("batch") or [line]
    with db:
        db.execute("BEGIN IMMEDIATE")
        observe(db, "owner")
        if all(p.get("kind") == "text" and not p.get("has_image") and not p.get("files")
               and _WORDING.fullmatch(str(p.get("text", "")).strip()) for p in parts):
            db.execute("INSERT INTO wording_only VALUES(?)", (version(db, "owner"),))


def only_wording(db, old, now):
    return now >= old and db.execute("SELECT count(*) FROM wording_only WHERE version>? AND version<=?",
                                     (old, now)).fetchone()[0] == now - old


def greeting(line):
    return bool(line.get("kind") == "text" and not line.get("quote") and not line.get("has_image")
                and _GREETING.fullmatch(str(line.get("text", "")).strip()))


def chat(relay, ref, *, observe_page=None):
    try:
        body = relay.chat(ref, 30)
        if observe_page is not None:
            observe_page(body)
        lines = body["lines"]
        if not isinstance(lines, list):
            return None
        lines = [line for line in lines if line.get("who") != "me"]
        for i, line in enumerate(reversed(lines)):
            if greeting(line):
                continue
            return [fingerprint([line.get(k) for k in ("id", "at", "kind", "who", "text", "quote")]), i]
        return None if body.get("more") else ["empty", len(lines)]
    except Exception:
        return None


def capture(book, ref, *, observe_page=None):
    with book._mutex:
        rev = version(book._db, ref)
    return [rev, chat(book._relay, ref, observe_page=observe_page) if book._relay else None]


def check(book, item):
    """All remote reads outside the claim transaction. Return the exact generations to compare inside it."""
    rows = book._q("SELECT evidence FROM item_inputs WHERE item=?", item["id"])
    if not rows:
        return "旧卡缺少需求版本，请重新预览"
    if getattr(book, "_owner_unread", lambda: False)():
        return UNREAD
    evidence = json.loads(rows[0][0])
    item["checked"] = {}
    for source, (old, before) in evidence.items():
        with book._mutex:
            now = version(book._db, source)
        item["checked"][source] = now
        if source.startswith("site:") or source == "owner":
            if now != old and source == "owner" and item.get("payload", {}).get("action") == "jst.sample_order":
                with book._mutex:
                    if only_wording(book._db, old, now):
                        continue
            if now != old:
                label = "店主指令" if source == "owner" else "选款"
                return f"{CHANGED}（{label}版本 {old} → {now}）"
            continue
        relay = book._relay
        if relay is None and hasattr(book.kinds.get("send"), "relay"):
            relay = book.kinds["send"].relay()
        latest = chat(relay, source) if relay else None
        if before is None or latest is None:
            return UNREAD
        if latest[0] != before[0] or now != old and latest[1] - before[1] < now - old:
            return f"{CHANGED}（原预览 {item['digest'][:8]}，消息 {before[0][:8]} → {latest[0][:8]}，版本 {old} → {now}）"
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
    if not re.fullmatch("[0-9a-f]{12}", ref):
        return None
    return ref, ctx.input_versions.get(ref) or capture(book, ref)
