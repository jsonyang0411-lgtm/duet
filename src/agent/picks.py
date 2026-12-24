"""Quick answers (P12): 「退样 1E 2F 3G」 / 「退样全对」 to a return 图鉴, 「认款 1A 2B 3A」 / 「全对」 to a grouped comparison
sheet, 「按推荐」 / 「1B 2A」 to a decision card: turned into what they stand for BY CODE before his words reach a model.

A sheet he can answer this way comes with a small file beside it (``<sheet>.picks.json``, written by
tools/assistant/assist.py when it draws the sheet): which number is which of her pictures, which letter which hat.  When
the door sends such a sheet to the operator it keeps the map in ``watch.json`` (``pending_picks``: the newest
``PICKS_KEPT``, each answerable for ``agent.quick_answer_hours``).  His whole-line answer is read here (``parse``) and
spelled out against the newest map of its kind (``expand``): the model reads every number and letter as the code it
stands for, with the order and the item it came from, and his own words under it.  A number or a letter the sheet does
not have is said back to him by code; nothing is guessed.

A decision card is a notice the model wrote as 「【需拍板 · …】」 with lettered options (playbook 08).  When the door sends
one it is kept the same way (``decisions``); his 「按推荐」 / 「1B 2A」 is put together with the one card it answers
(``anchor``) when exactly one waits, else his words go on as they are.

Standard library only.
"""

from __future__ import annotations

import hashlib
import json
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .base import wrap_untrusted
from .words import framed

PICKS_KEPT = 5                                   # sheets whose map is kept (the newest)
DECISIONS_KEPT = 5                               # decision cards kept (the newest)
ANSWER_HOURS = 24.0                              # agent.quick_answer_hours: how long either can be answered
SIDECAR = ".picks.json"                          # beside the sheet: ``<sheet>.picks.json``
KINDS = ("return", "sample")
KIND_WORDS = {"return": "退样图鉴", "sample": "对图单"}
VERBS = {"return": "退样", "sample": "认款"}
PICTURES_MAX = 24
CHOICES_MAX = 52
DECISION_MARK = "【需拍板"
BARE_ALL = "  （店主只回了「全对」，没说退样还是认款，只适用于上面列出的编码，不能当成批准执行。）"
DECISION_CHARS = 1200

_FULL = str.maketrans("０１２３４５６７８９ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ　，、",
                      "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz   ")
_PAIR = r"[1-9][0-9]?[ ]*[A-Za-z]{1,2}"
_ALL_WORDS = r"(?:全对|全部对|都对|全都对)"
_RETURN = re.compile(rf"^(?:退样|退回)[ ]*(?:(?P<all>{_ALL_WORDS})|(?P<pairs>{_PAIR}(?:[ ]*{_PAIR})*))$")
_SAMPLE = re.compile(rf"^(?:认款|选款)[ ]*(?:(?P<all>{_ALL_WORDS})|(?P<pairs>{_PAIR}(?:[ ]*{_PAIR})*))$")
_ALL = re.compile(rf"^{_ALL_WORDS}$")
_PAIRS_ONLY = re.compile(rf"^{_PAIR}(?:[ ]*{_PAIR})*$")
_FOLLOW = re.compile(r"^(?:按推荐|照推荐|就按推荐|按推荐办|按推荐的办)$")
_ONE = re.compile(r"([1-9][0-9]?)[ ]*([A-Za-z]{1,2})")
_LETTER = re.compile(r"^[A-Z]{1,2}$")
_OPTION = re.compile(r"(?:^|[\s｜|：:])([A-Z])[.．、]")
_SEGMENT = re.compile(r"^\s*(?:[0-9]{1,2}[.．、]\s*)?([A-Z])[.．、]\s*(.*)$")
_BEST = re.compile(r"[\[［【(（]\s*推荐\s*[\]］】)）]")
SHEET_PATH_MAX = 400
_CODE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z_-]{2,63}$")
_SHA = re.compile(r"^[0-9a-f]{64}$")


def answer_sec(settings: Any) -> float:
    """``agent.quick_answer_hours`` in seconds (a settings object without it: the default)."""
    hours = getattr(settings, "quick_answer_hours", ANSWER_HOURS)
    if isinstance(hours, bool) or not isinstance(hours, (int, float)) or not 0 < hours <= 72:
        hours = ANSWER_HOURS
    return float(hours) * 3600.0


def _clean(text: Any) -> str:
    """His line as these answers are read: one line, at most 80 characters, full-width letters and digits made plain, the
    end's 「。！～」 dropped; "" for anything else."""
    if not isinstance(text, str) or "\n" in text.strip() or "\r" in text or len(text) > 80:
        return ""
    return " ".join(text.translate(_FULL).strip().rstrip("。！!～~").split())


def _pairs(text: str) -> Optional[List[Tuple[str, str]]]:
    """``[(number, LETTERS)]`` in the order written; None when a number is named twice."""
    out: List[Tuple[str, str]] = []
    for number, letter in _ONE.findall(text or ""):
        if any(n == number for n, _ in out):
            return None
        out.append((number, letter.upper()))
    return out or None


def parse(text: Any) -> Optional[Tuple[Optional[str], Any]]:
    """His whole line as an answer to a sheet: ``(kind, "all" | [(number, LETTERS)])`` (kind None: 「全对」 alone, the
    newest sheet of either kind), or None when the line is not one (then it is ordinary words)."""
    line = _clean(text)
    if not line:
        return None
    if _ALL.match(line):
        return None, "all"
    for kind, pattern in (("return", _RETURN), ("sample", _SAMPLE)):
        found = pattern.match(line)
        if found is None:
            continue
        if found.group("all"):
            return kind, "all"
        pairs = _pairs(found.group("pairs"))
        return (kind, pairs) if pairs else None
    return None


_TAG = re.compile(r"(对图单|退样图鉴)\s*#?([a-fA-F0-9]{4,12})(?![a-zA-Z0-9])")


def sheet_reply(text, quote=None):
    """Never silently fall back from an explicit (even malformed) reference."""
    line = text.strip() if isinstance(text, str) else ""
    tag = _TAG.match(line)
    parsed = parse(line[tag.end():] if tag else line)
    if parsed is None:
        if re.match(r"^(?:对图单|退样图鉴)\s*#", line) and re.search(_ALL_WORDS + r"[。！!～~]*$", line):
            return (None, "all"), False
        return None, None
    refs = _TAG.findall(quote) if isinstance(quote, str) else []
    if quote and (not refs or "多张图单" in quote):
        return parsed, False
    if tag:
        refs.append(tag.groups())
    if not refs:
        return parsed, None
    label, pid = max(refs, key=lambda pair: len(pair[1]))
    if any(k != label or not pid.lower().startswith(v.lower()) for k, v in refs):
        return parsed, False
    return parsed, (label, pid.lower())


def short_tag(entry, kept):
    pid = entry["id"]
    for n in range(4, len(pid) + 1):
        if sum(e["id"].startswith(pid[:n]) for e in kept) == 1:
            break
    return f"{KIND_WORDS[entry['kind']]} #{pid[:n]}"


def reply_hint(entry, kept):
    tag = short_tag(entry, kept)
    m = entry["map"]
    if m.get("mode") == "all":
        chosen, why = chosen_of(m, "all")
        if why:
            return why
        count = len({letters_of(m, n)[letter]["code"] for n, letter in chosen})
        return f"整单全部 {count} 个编码（含同图各色），回「{tag} 全对」"
    missing = sorted(set(m["pictures"]) - set(m["best"]), key=int)
    if missing:
        number = missing[0]
        letter = next(iter(letters_of(m, number)), "A")
        return f"按图选字母，例如「{tag} {VERBS[m['kind']]} {number}{letter}」"
    return f"每图只认首选，回「{tag} 全对」"


def options(entries, kept, names):
    from .phones import mask_phones
    rows = []
    for e in entries:
        who = e["creator"] or names.get(e["chat_ref"]) or "未标名"
        rows.append(f"{mask_phones(_text(who, 40))} · {reply_hint(e, kept)}")
    return "\n".join(rows)


def resolve(state, pid):
    for e in state["pending_picks"]:
        if e["id"] == pid:
            e["done"] = True


def settle_orders(state, book, window, now):
    """Only a uniquely corresponding order can retire a map. A newer
    version, a different chat or a different order kind is never inferred."""
    entries = live(state, window, now, include_done=True)
    if not any(not e.get('done') for e in entries) or not book:
        return
    rows = book._q("SELECT i.payload, i.created_at, x.evidence FROM items i JOIN item_inputs x ON x.item=i.id "
                   "WHERE i.kind='order' AND i.created_at>=? AND i.state IN "
                   "('proposed','approved','executing','done','unknown')", min(e["at"] for e in entries))
    for row in rows:
        payload, evidence = json.loads(row["payload"]), json.loads(row["evidence"])
        kind = {"jst.sample_order": "sample", "jst.return_order": "return"}.get(payload.get("action"))
        creator = str(payload.get("creator") or "").casefold()
        refs = {key for key in evidence if re.fullmatch("[0-9a-f]{12}", key)}
        choices = [e for e in entries if e["kind"] == kind and e["at"] <= row["created_at"]
                   and (not refs or not e["chat_ref"] or e["chat_ref"] in refs)]
        exact = [e for e in choices if creator and creator == e["creator"].casefold()]
        matches = exact or [e for e in choices if refs == {e["chat_ref"]} and not (creator and e["creator"])]
        if len(matches) == 1:
            resolve(state, matches[0]["id"])


def _digest(text):
    return hashlib.sha256(text.strip().encode()).hexdigest()


def delivered(state, msg, owner, now):
    """Record the caption and attachment positions only after a successful send."""
    recorded = False
    for e in state["pending_picks"]:
        if e["sheet"] in msg["files"] and e["id"] in msg["text"]:
            e["receipt"] = dict(owner=owner, at=now, caption=_digest(msg["text"]),
                                index=msg["files"].index(e["sheet"]), count=len(msg["files"]))
            recorded = True
    return recorded


def bind_receipts(state, owner, lines):
    """Read back our exact numbered caption and its ordered attachments.
    The relay sends text first. Never infer a sheet from a timestamp alone."""
    for e in state["pending_picks"]:
        receipt = e.get("receipt")
        if not receipt or receipt["owner"] != owner or (receipt.get("image_id") and receipt.get("text_id")):
            continue
        matches = [i for i, line in enumerate(lines) if line.get("who") == "me" and line.get("kind") == "text"
                   and e["id"] in str(line.get("text")) and _digest(line["text"]) == receipt["caption"]]
        if len(matches) != 1:
            continue
        i = matches[0]
        caption = lines[i]
        parts = lines[i+1:i+1+receipt["count"]]
        if caption.get("server_id"):
            receipt.update(text_id=str(caption["server_id"]), text_at=caption.get("at"))
        if len(parts) != receipt["count"] or not all(
                x.get("who") == "me" and x.get("kind") in ("image", "file") for x in parts):
            continue
        image = parts[receipt["index"]]
        if image.get("server_id"):
            receipt.update(image_id=str(image["server_id"]), image_at=image.get("at"))


def referenced(kept, owner, server_id):
    return [e for e in kept if (e.get("receipt") or {}).get("owner") == owner and
            str(server_id) in (e["receipt"].get("text_id"), e["receipt"].get("image_id"))]


def parse_decision(text: Any) -> Optional[Any]:
    """His whole line as an answer to a decision card: "follow" (「按推荐」) or ``[(number, LETTER)]`` (「1B 2A」); None."""
    line = _clean(text)
    if not line:
        return None
    if _FOLLOW.match(line):
        return "follow"
    if _PAIRS_ONLY.match(line):
        pairs = _pairs(line)
        return pairs if pairs and all(len(letter) == 1 for _, letter in pairs) else None
    return None


# ── the maps beside the sheets ───────────────────────────────────────────────────────────────────────────────────────

def sidecar_of(sheet: Any) -> Path:
    return Path(str(sheet) + SIDECAR)


def _text(value: Any, most: int = 120) -> str:
    return " ".join(str(value if value is not None else "").split())[:most]


def _choice(value: Any) -> Optional[Dict[str, str]]:
    """One hat of a map: ``{"code", "colour", "name", "order", "n", "sent"}`` (only the code is needed)."""
    if not isinstance(value, dict) or not isinstance(value.get("code"), str) or not _CODE.match(value["code"].strip()):
        return None
    out = {"code": value["code"].strip().upper()}
    for key, most in (("colour", 40), ("name", 40), ("order", 40), ("n", 4)):
        if value.get(key) not in (None, ""):
            out[key] = _text(value[key], most)
    if value.get("sent") in (True, "1"):                 # (True in the sheet's file; "1" once checked: kept when read again)
        out["sent"] = "1"
    return out


def _letters(value: Any) -> Optional[Dict[str, Dict[str, str]]]:
    if not isinstance(value, dict) or not value or len(value) > CHOICES_MAX:
        return None
    out = {}
    for letter, choice in value.items():
        got = _choice(choice)
        if not isinstance(letter, str) or not _LETTER.match(letter) or got is None:
            return None
        out[letter] = got
    return out


def clean_map(value: Any) -> Optional[Dict[str, Any]]:
    """A map as a sheet's file or ``watch.json`` holds it, checked part by part; None when it is not one:
    ``{"kind", "creator", "pictures": {"1": label}, "shas": {"1": sha256}, "letters": {"A": choice} | "groups": {"1":
    {"A": choice}}, "best": {"1": "A"}}`` (``letters``: one set for every picture, the return 图鉴; ``groups``: each
    picture's own, the comparison sheet; ``best``: the hat the sheet marked first for a picture)."""
    if not isinstance(value, dict) or value.get("kind") not in KINDS:
        return None
    pictures = value.get("pictures")
    if not isinstance(pictures, dict) or not pictures or len(pictures) > PICTURES_MAX \
            or any(not (isinstance(k, str) and k.isdigit() and 1 <= int(k) <= 99 and str(int(k)) == k) for k in pictures):
        return None
    out: Dict[str, Any] = {"kind": value["kind"], "creator": _text(value.get("creator"), 40),
                           "pictures": {k: _text(v) for k, v in pictures.items()}}
    shas = value.get("shas") if isinstance(value.get("shas"), dict) else {}
    out["shas"] = {k: v for k, v in shas.items() if k in out["pictures"] and isinstance(v, str) and _SHA.match(v)}
    if "letters" in value:
        letters = _letters(value["letters"])
        if letters is None:
            return None
        out["letters"] = letters
    elif isinstance(value.get("groups"), dict):
        groups = {}
        for k, group in value["groups"].items():
            got = _letters(group)
            if k not in out["pictures"] or got is None:
                return None
            groups[k] = got
        if not groups:
            return None
        out["groups"] = groups
    else:
        return None
    # Unmarked maps predate whole-sheet confirmation. Multiple letters alone are never evidence of it.
    if value.get("mode", "candidate") not in ("candidate", "all"):
        return None
    if value.get("mode") == "all":
        if out["kind"] != "sample" or set(out.get("groups", {})) != set(pictures):
            return None
        out.update(mode="all", best={})
        return out
    best = value.get("best") if isinstance(value.get("best"), dict) else {}
    out["best"] = {k: v for k, v in best.items() if k in out["pictures"] and isinstance(v, str) and v in letters_of(out, k)}
    return out


def letters_of(m: Dict[str, Any], number: str) -> Dict[str, Dict[str, str]]:
    """The hats a picture of the map may be answered with."""
    return m["letters"] if "letters" in m else (m.get("groups") or {}).get(number) or {}


def read_sidecar(sheet: Any) -> Optional[Dict[str, Any]]:
    """The map beside a sheet the door is sending (None: none, or not one)."""
    try:
        data = json.loads(sidecar_of(sheet).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return clean_map(data)


def _at(value: Any) -> Optional[float]:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value == value else None


def _sheet(value: Any) -> str:
    """(P14) the sheet's own file, kept beside its map so the approval console can show it ("" when not known)."""
    return value if isinstance(value, str) and 0 < len(value) <= SHEET_PATH_MAX and "\x00" not in value else ""


def clean_picks(value: Any) -> List[Dict[str, Any]]:
    """``pending_picks`` of a saved ``watch.json``: each ``{id, kind, chat_ref, creator, map, at, sheet}`` that is right,
    the newest ``PICKS_KEPT``."""
    out = []
    for e in value if isinstance(value, list) else []:
        if not isinstance(e, dict) or not isinstance(e.get("id"), str) or _at(e.get("at")) is None:
            continue
        m = clean_map(e.get("map"))
        if m is None:
            continue
        out.append({"id": _text(e["id"], 16), "kind": m["kind"], "chat_ref": _text(e.get("chat_ref"), 64),
                    "task": _text(e.get("task"), 64), "creator": m["creator"], "map": m, "at": _at(e["at"]), "sheet": _sheet(e.get("sheet"))})
        if e.get("done") is True:
            out[-1]["done"] = True
        r = e.get("receipt")
        if (isinstance(r, dict) and isinstance(r.get("owner"), str) and _at(r.get("at")) is not None
                and isinstance(r.get("caption"), str) and _SHA.fullmatch(r["caption"])
                and type(r.get("index")) is int and type(r.get("count")) is int and 0 <= r["index"] < r["count"] <= 9):
            out[-1]["receipt"] = {k: r[k] for k in ("owner", "caption", "index", "count", "at")}
            for key in ("text", "image"):
                sid = r.get(key + "_id")
                if isinstance(sid, str) and 0 < len(sid) <= 64 and sid != "0":
                    out[-1]["receipt"][key + "_id"] = sid
                    out[-1]["receipt"][key + "_at"] = _at(r.get(key + "_at"))
    return out[-PICKS_KEPT:]


def remember(state: dict, m: Dict[str, Any], *, chat_ref: str = "", now: Optional[float] = None, sheet: str = "",
             task: str = "") -> str:
    """Keep a sent sheet's map (``state["pending_picks"]``): its id.  The same map sent again moves to the end.  ``sheet``
    (P14): the sheet's file, for the approval console's picture."""
    now = time.time() if now is None else float(now)
    pid = hashlib.sha256(json.dumps([chat_ref, task, m], ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:12]
    previous = clean_picks(state.get("pending_picks"))
    if any(e["id"] == pid and e.get("done") for e in previous):
        return pid
    kept = [e for e in previous if e["id"] != pid]
    kept.append({"id": pid, "kind": m["kind"], "chat_ref": _text(chat_ref, 64), "creator": m["creator"], "map": m,
                 "task": task, "at": now, "sheet": _sheet(str(sheet) if sheet else "")})
    state["pending_picks"] = kept[-PICKS_KEPT:]
    return pid


def live(state: dict, window: float, now: Optional[float] = None, *, include_done=False) -> List[Dict[str, Any]]:
    """(P14) every kept sheet that can still be answered, newest first."""
    now = time.time() if now is None else float(now)
    return [e for e in reversed(clean_picks(state.get("pending_picks"))) if 0 <= now - e["at"] <= window
            and (include_done or not e.get("done"))]


def newest(state: dict, kind: Optional[str], window: float, now: Optional[float] = None) -> Optional[Dict[str, Any]]:
    now = time.time() if now is None else float(now)
    live = [e for e in clean_picks(state.get("pending_picks")) if not e.get("done") and 0 <= now - e["at"] <= window
            and (kind is None or e["kind"] == kind)]
    return live[-1] if live else None


def said_of(choice: Dict[str, str]) -> str:
    """One hat as the model reads it: the code, colour and name, the order and the item when the map knows them."""
    where = (f"（寄样单 {choice['order']} 第 {choice['n']} 顶）" if choice.get("order") and choice.get("n")
             else f"（寄样单 {choice['order']}）" if choice.get("order") else "")
    sent = "（已寄样）" if choice.get("sent") else ""
    return " ".join(x for x in (choice["code"], choice.get("colour", ""), choice.get("name", "")) if x) + where + sent


def chosen_of(m: Dict[str, Any], picks: Any) -> Tuple[List[Tuple[str, str]], str]:
    """``([(number, letter)], "")`` his answer stands for on this map, or ``([], why not)``."""
    numbers = sorted(m["pictures"], key=int)
    verb, what = VERBS[m["kind"]], KIND_WORDS[m["kind"]]
    if m.get("mode") == "all":
        if m["kind"] != "sample" or any(not m.get("groups", {}).get(n) for n in numbers):
            return [], "整单图色不完整，请重新出对图单。"
        if picks != "all":
            return [], "这张是整单多色对图单，未确认任何图。请按编号回复「全对」，有改动请说明后重新出图。"
        return [(n, letter) for n in numbers for letter in m["groups"][n]], ""
    if picks == "all":
        missing = [n for n in numbers if n not in m["best"]]
        if missing:
            return [], (f"{what}上第 {'、'.join(missing)} 张图没有首选（图库没认出来）：「全对」没法照办，请按图上的字母回，"
                        f"比如「{verb} {missing[0]}{next(iter(letters_of(m, missing[0])), 'A')}」。")
        return [(n, m["best"][n]) for n in numbers], ""
    bad = [f"{n}{letter}" for n, letter in picks if n not in m["pictures"] or letter not in letters_of(m, n)]
    if bad:
        return [], (f"{what}上没有 {'、'.join(bad)}：这句没有照办。图上的图是第 {'、'.join(numbers)} 张，"
                    f"字母照图上写的回（比如「{verb} 1A」）。")
    return list(picks), ""


def expand(state: dict, parsed: Tuple[Optional[str], Any], words: str, *, window: float,
           now: Optional[float] = None, entry_id: str = "") -> Tuple[str, str, Optional[Dict[str, Any]]]:
    """``(what the model reads, "", entry)`` for his answer against the newest map of its kind (``entry_id``, P14: against
    that one sheet, which the console showed him), or ``("", what he is told, None)`` when there is none or the answer names
    what the sheet does not have.  ``words``: his own line."""
    kind, picks = parsed
    if entry_id:
        entry = next((e for e in live(state, window, now) if e["id"] == entry_id), None)
        if entry is None:
            return "", (f"那张单已经超过 {int(window // 3600)} 小时（或者换成了新的一张）：这次没有照办，请看最新的那张再点。"), None
        kind = entry["kind"]
    else:
        entry = newest(state, kind, window, now)
    if entry is None:
        what = KIND_WORDS.get(kind or "", "对图单或退样图鉴")
        return "", (f"最近 {int(window // 3600)} 小时没有发过能这样回的{what}：这句没有照办。"
                    "请直接说哪张图是哪个编码，或者让我重新出一张。"), None
    m = entry["map"]
    chosen, why = chosen_of(m, picks)
    if why:
        return "", why, None
    when = time.strftime("%m-%d %H:%M", time.localtime(entry["at"]))
    head = (f"（程序把店主这句回复照 {when} 发给他的{KIND_WORDS[m['kind']]}翻成了编码"
            + (f"，达人{framed(m['creator'])}" if m["creator"] else "")
            + (f"，聊天 {entry['chat_ref']}" if entry["chat_ref"] else "")
            + "：这是店主认过的，照它办，不用再问是哪几顶）")
    lines = [head + "只确认本单明示的图与编码，不推断其他图、尺码或数量，建单和发送仍须另行审批。"]
    if m.get("mode") == "all":
        lines.append("整单多色已确认，同图所列各色都要，按编码去重后一起预览。")
    for n, letter in chosen:
        lines.append(f"  第 {n} 张图 {m['pictures'][n]} → {letter}：{said_of(letters_of(m, n)[letter])}")
    left = [n for n in sorted(m["pictures"], key=int) if n not in {c[0] for c in chosen}]
    if left:
        lines.append(f"  没说的图：第 {'、'.join(left)} 张（店主没认：不写进单子，要的话问他）")
    if kind is None:
        lines.append(BARE_ALL)
    lines.append(f"店主原话：{words.strip()}")
    return "\n".join(lines), "", entry


def confirmed_codes(entry: Dict[str, Any], parsed: Tuple[Optional[str], Any]) -> Dict[str, str]:
    """``{picture sha256: code}`` his answer confirmed (for ``sheetseen``: the same picture later needs no new sheet)."""
    m = entry["map"]
    chosen, why = chosen_of(m, parsed[1])
    if why:
        return {}
    codes = {}
    for n, letter in chosen:
        if n in m["shas"]:
            codes.setdefault(m["shas"][n], set()).add(letters_of(m, n)[letter]["code"])
    return {sha: next(iter(group)) for sha, group in codes.items() if len(group) == 1}


def scope(entry):
    ref = entry.get("task") or entry["chat_ref"]
    return ref if entry["kind"] == "sample" else "return:" + ref


def record_confirmation(settings, entry, parsed, now):
    from . import sheetseen
    codes = confirmed_codes(entry, parsed)
    multiple = set(entry["map"]["shas"].values()) - set(codes) if entry["map"].get("mode") == "all" else ()
    sheetseen.confirm(settings, codes, now=now, scope=scope(entry), multiple=multiple)


# ── decision cards ───────────────────────────────────────────────────────────────────────────────────────────────────

def is_decision(text: Any) -> bool:
    return isinstance(text, str) and text.lstrip().startswith(DECISION_MARK)


def clean_decisions(value: Any) -> List[Dict[str, Any]]:
    out = []
    for e in value if isinstance(value, list) else []:
        if isinstance(e, dict) and isinstance(e.get("text"), str) and e["text"].strip() and _at(e.get("at")) is not None:
            row = {"text": e["text"][:DECISION_CHARS], "at": _at(e["at"]), "done": e.get("done") is True}
            if isinstance(e.get("shas"), list) and isinstance(e.get("scope"), str):
                row.update(scope=_text(e["scope"], 64), shas=[s for s in e["shas"][:PICTURES_MAX]
                                                              if isinstance(s, str) and re.fullmatch("[a-f0-9]{64}", s)])
            out.append(row)
    return out[-DECISIONS_KEPT:]


def remember_decision(state: dict, text: str, now: Optional[float] = None, *, scope="", shas=()) -> None:
    now = time.time() if now is None else float(now)
    kept = clean_decisions(state.get("decisions"))
    kept.append({"text": text.strip()[:DECISION_CHARS], "at": now, "done": False})
    if shas:
        kept[-1].update(scope=scope, shas=list(shas))
    state["decisions"] = kept[-DECISIONS_KEPT:]


def options_of(text: str) -> List[set]:
    """The letters each numbered point of a decision card offers (its lines after the first, in order)."""
    rows = [line for line in text.splitlines()[1:] if _OPTION.search(line)]
    return [set(_OPTION.findall(line)) for line in rows]


def live_decisions(state: dict, window: float, now: Optional[float] = None) -> List[Dict[str, Any]]:
    """(P14) the decision cards not answered yet and still answerable, newest first."""
    now = time.time() if now is None else float(now)
    return [e for e in reversed(clean_decisions(state.get("decisions"))) if not e["done"] and 0 <= now - e["at"] <= window]


def decision_rows(text: str) -> List[Dict[str, Any]]:
    """(P14) the points of a decision card as buttons: ``[{"n": 1, "options": [{"letter", "text", "best"}]}]``, one per
    line after the first that offers lettered options (「1. A.[推荐] … ｜ B. …」)."""
    rows = []
    for line in str(text or "").splitlines()[1:]:
        if not _OPTION.search(line):
            continue
        options = []
        for part in re.split(r"[｜|]", line):
            found = _SEGMENT.match(part)
            if found is None:
                continue
            words = found.group(2).strip()
            best = bool(_BEST.search(words))
            options.append({"letter": found.group(1), "text": _BEST.sub("", words).strip() or words, "best": best})
        if options:
            rows.append({"n": len(rows) + 1, "options": options})
    return rows


def anchor(state: dict, answer: Any, words: str, *, window: float, now: Optional[float] = None,
           at: Optional[float] = None, settings=None) -> Tuple[str, str]:
    """``(what the model reads, "")`` when exactly one decision card waits (his line goes with it, and the card is marked
    answered); ``("", what he is told)`` when his 「1B 2A」 names an option that card does not have; ``("", "")`` when no
    card or several wait (his words then go on as they are).  ``at`` (P14): the one card the console showed him (its time),
    whatever else waits; ``("", what he is told)`` when that one was answered meanwhile or is too old."""
    now = time.time() if now is None else float(now)
    kept = clean_decisions(state.get("decisions"))
    live = [e for e in kept if not e["done"] and 0 <= now - e["at"] <= window]
    if at is not None:
        live = [e for e in live if abs(e["at"] - float(at)) < 1e-6]
        if not live:
            return "", "那张决策卡已经回过了，或者放太久了：这次没有照办。"
    if len(live) != 1:
        return "", ""
    card = live[0]
    if isinstance(answer, list):
        options = options_of(card["text"])
        bad = [f"{n}{letter}" for n, letter in answer if not (int(n) <= len(options) and letter in options[int(n) - 1])]
        if bad:
            return "", f"那张决策卡上没有 {'、'.join(bad)}：这句没有照办，请照卡上的序号和字母回（比如「1A」）。"
    if settings is not None and card.get("shas") and answer == "follow":
        from . import sheetseen
        sheetseen.handled(settings, card["scope"], card["shas"], now)
    card["done"] = True
    state["decisions"] = kept
    when = time.strftime("%m-%d %H:%M", time.localtime(card["at"]))
    head = ("店主照推荐办（每一条都选卡上标「推荐」的那个）" if answer == "follow"
            else "店主选了：" + "，".join(f"第 {n} 条选 {letter}" for n, letter in answer) + "（没说的条照推荐）")
    return (f"（程序：店主这句是在回 {when} 发给他的那张决策卡，{head}。照他选的办，不用再问是哪件事；"
            f"只选方案，未确认图片、规格或授权执行。要对外做的仍然先提议）\n{wrap_untrusted(card['text'])}\n店主原话：{words.strip()}"), ""
