"""老板私聊转来的聊天记录也算前提 (PRM_BOSS_PREMISE, 2026-11-23): what a boss forwards to this account in his PRIVATE chat
with it is the premise of the group he makes with her side; the platform accounts it names are kept on her deal.

Why (the real case, details invented): the boss forwarded his chat with a creator's agent to our account in his private
chat (a few lines: who she is, 25 %, the live date; and a screenshot of her 小红书 profile, 「小红书号：xiaomei_01」 only on
the picture), then made a group with the agent and us.  The bot drafts in that group but never looks at the boss's
private chat; six days later her side asked there for the 口令 and the draft asked her for her 小红书号.  The owner: the
boss will keep handing the premise over like this, and she must not be asked again for what he already sent.

PrmService (src/prm/service.py) does the looking: with the backend's read-only reader of 读聊天 (``chat_lines``: nothing is
marked seen, the poll loop never reads that chat) it takes only the forwarded 聊天记录 the boss himself sent there, at
most RECORDS_MAX, the newest first, whose people (``participants``) include somebody of her side of the group
(``of_her_side``).  This module is the pure part:

- ``record_of_line``: such a record as ``chat_lines`` gives it (with ``senders``: ``parsed``, the shape the poll loop hands
  on, src/wechat/chat_record.py ``parse``: names, words, the ids WeChat wrote of each person; an older reader's
  ``record``, chat_record ``whole``'s shape, read as that shape without ids).
- ``participants`` / ``of_her_side``: the names of a record's people (its title 「A和B的聊天记录」 and its items' names; NFKC,
  white space and case aside, as the bot compares names) and the ids its items carry.
- ``accounts_in``: the 小红书号, 抖音号 and 抖音 UID a text names (after their label, the colon optional, OCR's spaces
  tolerated); a phone number is never one, a 〈手机N〉 placeholder cannot be one.  Read BEFORE the masking: an 18-digit UID
  may look like an ID number to it.
- ``of_record``: one record's accounts, its typed words before the words read off its pictures (PRM_PICTURE_TEXT); two
  different values for one platform in it: that platform is in doubt.
- ``merge``: the deal's ``premise`` (``{"accounts": {kind: {"no", "source", "at"}}, "conflict": {kind: at}, "kept": [...],
  "read": [...]}``) with one record's accounts: one account a platform; another record (or one record) naming a
  different one keeps none for that platform from then on (``conflict``: a person decides).  ``kept`` / ``read``:
  ``key``s of the records kept as a group's context / whose accounts were taken (each once).
- ``told``: what a draft job carries (``meta.premise_accounts``): the accounts kept, but none for a platform the bot
  knows her account on from a verified source (a verified sample order, a linked 抖音号, the creator directory).

A number read off a picture is not verified: the platform preview checks it (the buyer is looked up; a 抖音 UID by the
commission's creators' check) and a person sees the preview before 「执行」.  The deal's record and the logs never hold
an account whole (``tail``: its last TAIL characters).
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
from typing import Iterable, Optional

from ..edge.text import RECORD_PREFIX

KINDS = ("xhs", "douyin", "uid")                 # the order a job tells them
LABELS = {"xhs": "小红书号", "douyin": "抖音号", "uid": "抖音 UID"}
TEXT, PICTURE = "text", "picture"                # where an account was read (a record's typed words, or a picture's)
KEY = "premise_accounts"                         # a draft job's meta (the worker's PREMISE_KEY: a test keeps them in step)
# The mark of a record the boss forwarded privately, kept as a line of the group's context: right after the record's
# head (「[聊天记录]（老板私聊转给我们的） 她：…」), so the line still starts with edge_text.RECORD_PREFIX (``line_chars``,
# the worker's ``_row_chars``) and still fits RECORD_LINE_CHARS (the record's own line is at most RECORD_CHARS)
MARK = "（老板私聊转给我们的）"
LINK_BACK_SEC = 86400            # a group linked: the records he forwarded this long before it (and up to the look)
LOOK_BACK_SEC = 14 * 86400       # a deal's draft job: the records of this long back (their accounts only)
LOOK_AGAIN_SEC = 3600            # a deal is looked for again this long after a look ...
RETRY_SEC = 600                  # ... after one that could not read the boss's chat
RECORDS_MAX = 2                  # records taken of one boss's chat (the newest)
READ_LINES = 100                 # lines of his chat read (``chat_lines``' ``last``; at most its PEEK_LAST_MAX)
KEYS_KEPT = 50                   # record keys a deal remembers (``kept``, ``read``)
TAIL = 4

_TOKEN_CHARS = "A-Za-z0-9_.\\-"
# After the label: an optional colon (half / full width) or 是 / 为, OCR's spaces around it, and the line separator the
# reader of PRM_PICTURE_TEXT puts between two lines it read (「小红书号： / xiaomei_01」: picture_text.JOIN)
_SEP = r"[\s:：]*(?:是|为)?[\s:：]*(?:/\s*)?"
_PLATFORM_NO = rf"([{_TOKEN_CHARS}]{{4,30}})(?![{_TOKEN_CHARS}])"
_PATTERNS = {
    "xhs": re.compile(r"小\s*红\s*书\s*号" + _SEP + _PLATFORM_NO),
    "douyin": re.compile(r"抖\s*音\s*号" + _SEP + _PLATFORM_NO),
    "uid": re.compile(r"(?<![A-Za-z])(?i:u\s?i\s?d)" + _SEP + r"([0-9]{6,25})(?![0-9])"),
}
_PHONE = re.compile(r"^(?:\+?86)?1[3-9][0-9]{9}$")
_RECORD_SUFFIX = "的聊天记录"


def name_key(name) -> str:
    """A name as it is compared: NFKC (full-width letters and digits as half-width), no white space, no case."""
    return "".join(unicodedata.normalize("NFKC", str(name or "")).split()).casefold()


def accounts_in(text) -> dict:
    """The platform accounts ``text`` names: ``{kind: [account, ...]}`` (each once, case aside, in order; a kind named
    nowhere is left out).  A phone number is never one."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    found: dict = {}
    for kind, pattern in _PATTERNS.items():
        for match in pattern.finditer(text):
            value = match.group(1)
            if _PHONE.match(value) or value.strip(".-_") == "":
                continue
            values = found.setdefault(kind, [])
            if value.casefold() not in {v.casefold() for v in values}:
                values.append(value)
    return found


def of_record(typed: Iterable, pictures: Iterable) -> tuple:
    """One record's accounts: ``({kind: (account, source)}, {kind in doubt: [the accounts]})``.  Its typed words first
    (``typed``: the items' texts), else the words read off its pictures (``pictures``); two different accounts for one
    platform in the same place: that platform is in doubt (nothing of it is kept)."""
    said = accounts_in(" \n ".join(str(t or "") for t in typed))
    read = accounts_in(" \n ".join(str(t or "") for t in pictures))
    found, doubt = {}, {}
    for kind in KINDS:
        for values, source in ((said.get(kind), TEXT), (read.get(kind), PICTURE)):
            if not values:
                continue
            if len(values) == 1:
                found[kind] = (values[0], source)
            else:
                doubt[kind] = list(values)
            break
    return found, doubt


def merge(premise: Optional[dict], found: dict, doubt: Iterable, at: float) -> tuple:
    """The deal's ``premise`` with one record's accounts (``of_record``): ``(premise, new, clashed)`` where ``new`` are
    the kinds kept for the first time now and ``clashed`` the kinds that are in doubt from now on (another account than
    the one kept, or doubt in the record itself): none is kept for them any more, whatever comes later (a person
    decides; the deal's record says so once)."""
    out = dict(premise or {})
    accounts = {k: dict(v) for k, v in (out.get("accounts") or {}).items() if isinstance(v, dict)}
    conflict = dict(out.get("conflict") or {})
    new, clashed = [], []
    for kind in KINDS:
        if kind in conflict:
            continue
        if kind in doubt:
            accounts.pop(kind, None)
            conflict[kind] = float(at)
            clashed.append(kind)
            continue
        if kind not in found:
            continue
        number, source = found[kind]
        had = accounts.get(kind)
        if had is None:
            accounts[kind] = {"no": number, "source": source, "at": float(at)}
            new.append(kind)
        elif str(had.get("no") or "").casefold() != number.casefold():
            accounts.pop(kind, None)
            conflict[kind] = float(at)
            clashed.append(kind)
        elif had.get("source") == PICTURE and source == TEXT:
            accounts[kind] = {**had, "no": number, "source": TEXT}     # (typed: the better reading of the same account)
    out["accounts"], out["conflict"] = accounts, conflict
    return out, new, clashed


def told(premise: Optional[dict], verified: Optional[dict] = None) -> list:
    """What a draft job carries (``meta.premise_accounts``): ``[{"kind", "no", "source"}]`` in KINDS' order, the accounts
    kept but none of a platform in doubt, nor of one the bot knows her account on from a verified source (``verified``:
    ``{kind: set of accounts}``; any account there wins); [] for none."""
    accounts = (premise or {}).get("accounts") or {}
    conflict = (premise or {}).get("conflict") or {}
    out = []
    for kind in KINDS:
        had = accounts.get(kind)
        if not isinstance(had, dict) or kind in conflict or (verified or {}).get(kind):
            continue
        number = str(had.get("no") or "")
        if number:
            out.append({"kind": kind, "no": number, "source": PICTURE if had.get("source") == PICTURE else TEXT})
    return out


def marked(line: str) -> str:
    """A record's line (src/edge/text.py ``record_line``: 「[聊天记录] 她：…」) with MARK right after its head; any other line
    as it is."""
    line = str(line or "")
    end = line.find("]")
    if not line.startswith(RECORD_PREFIX) or end < 0:
        return line
    return line[:end + 1] + MARK + line[end + 1:]


def tail(value) -> str:
    """An account as the deal's record and the logs may show it: 「…」 and its last TAIL characters."""
    value = str(value or "").strip()
    return value if len(value) <= TAIL else "…" + value[-TAIL:]


def key(chat: str, message_id) -> str:
    """A record's key (``kept``, ``read``): a hash of the chat it is in and its message id (no id is kept as it is)."""
    return hashlib.sha256(f"{chat}|{message_id}".encode("utf-8")).hexdigest()[:20]


def remember(keys, value: str) -> list:
    """``keys`` with ``value`` at the end, each once, the newest KEYS_KEPT."""
    kept = [k for k in keys or [] if isinstance(k, str) and k != value]
    return [*kept, value][-KEYS_KEPT:]


def record_of_line(line: dict) -> Optional[dict]:
    """The forwarded 聊天记录 of a line ``chat_lines`` gave, in chat_record ``parse``'s shape (``{"title", "count",
    "items": [{"name", "text", "ids"}], "partial"}``): the line's ``parsed`` (a reader with ``senders``), else its
    ``record`` (chat_record ``whole``'s shape) read as that shape (no ids; a text's words on one line, at most 300); None
    for any other line or a record with nothing in it."""
    if not isinstance(line, dict) or line.get("kind") != "record":
        return None
    parsed = line.get("parsed")
    if isinstance(parsed, dict) and isinstance(parsed.get("items"), list) and any(
            isinstance(i, dict) for i in parsed["items"]):
        return parsed
    whole = line.get("record")
    entries = whole.get("entries") if isinstance(whole, dict) else None
    if not isinstance(entries, list):
        return None
    items = [{"name": " ".join(str(e.get("who") or "").split())[:30],
              "text": " ".join(str(e.get("text") or "").split())[:300] or "[消息]", "ids": []}
             for e in entries[:50] if isinstance(e, dict)]
    if not items:
        return None
    try:
        count = int(whole.get("count") or len(items))
    except (TypeError, ValueError):
        count = len(items)
    return {"title": " ".join(str(whole.get("title") or "").split())[:60], "count": max(count, len(items)),
            "items": items, "partial": bool(whole.get("partial"))}


def title_names(title) -> set:
    """The names a record's title gives its people (「A和B的聊天记录」: A, B; a name with 和 in it is found too: every split
    at a 和), as ``name_key``s; none for any other title (「群聊的聊天记录」 gives 「群聊」: no member is named so)."""
    text = " ".join(str(title or "").split())
    if not text.endswith(_RECORD_SUFFIX):
        return set()
    text = text[:-len(_RECORD_SUFFIX)]
    names = {name_key(text)}
    for at, ch in enumerate(text):
        if ch == "和" and 0 < at < len(text) - 1:
            names |= {name_key(text[:at]), name_key(text[at + 1:])}
    return names - {""}


def participants(record: dict) -> tuple:
    """``(names, ids)`` of a record's people: its title's names and its items' (``name_key``), the ids its items carry
    (lower case)."""
    names = set(title_names(record.get("title")))
    ids: set = set()
    for item in record.get("items") or []:
        if not isinstance(item, dict):
            continue
        names.add(name_key(item.get("name")))
        ids |= {str(i).lower() for i in item.get("ids") or [] if str(i).strip()}
    return names - {""}, ids


def of_her_side(record: dict, people: list, hashes) -> bool:
    """Is one of ``people`` (her side of the group: ``[{"wxid", "name"}]``, names as this account sees them, her 称呼
    too) among the record's people (``participants``: by name, or by an id WeChat wrote of an item's person:
    ``hashes(wxid)``, the wxid or a hash of it)?"""
    names, ids = participants(record)
    for person in people or []:
        if name_key(person.get("name")) in names:
            return True
        if ids and ids & set(hashes(person.get("wxid"))):
            return True
    return False


def typed_words(record: dict) -> list:
    """The words of a record's items (what its people typed; a picture's item is 「[图片]」)."""
    return [str(i.get("text") or "") for i in record.get("items") or [] if isinstance(i, dict)]
