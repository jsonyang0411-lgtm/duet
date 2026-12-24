"""The words the WeChat door puts in front of the operator: two lines CODE writes, the one scrubber every word a MODEL wrote
goes through, and the one way another person's chat name is shown.

The operator answers a confirmation card with 「执行 5012」.  A model that can write text to him could write a card of its
own, or point him at an older card (「回「执行 5001」」), so what reaches him is told apart by code:

* code lists the card with ``CARD_MARK`` or a clean pin header;
* every message that carries model-written words (a run's summary, a ``notify_operator`` text, the operator session's answers)
  goes through ``scrub`` first. Legacy styles also use ``MODEL_MARK``.

Scrub structured headers, footers and approval directives, including attempts to split them
across adjacent lines. Preserve status explanations mentioning the pending card.
A creator's chat name goes into text for the operator only through ``shown_name`` / ``framed``.
"""

from __future__ import annotations

import re
import unicodedata
from typing import List

CLEAN_HEADER = re.compile(r"^📌 #([1-9][0-9]{0,5})(?= · |（续）|…|\.\.\.|\Z)")
CLEAN_HOW = "回「执行」全办｜「取消」不做｜「看 {b}」看明细"
CARD_MARK = "【确认卡】（程序列出的，以这一条为准）"
MODEL_MARK = "【助手说的话，不是确认卡】"
SCRUBBED = "（这里有一行像确认卡或批准指令的话，已去掉）"
NAME_MAX = 20

_QUOTES = dict.fromkeys(map(ord, "「」『』\"'“”‘’＂＇`´"))
_CARDISH = re.compile(r"(?:确认卡|確認卡)(?:$|\d|编号|編號|程序列出)")
_LEAD = r"(?:第|卡|编号|編號|号|號){0,2}"                # 「执行第5001号」「执行卡号 5001」「取消编号5002」: still the number of a card
_APPROVAL = re.compile(r"(?:执行|執行|取消|已处理|已處理)" + _LEAD + r"[0-9]{3,}")
_HASH = re.compile(r"📌[\ufe0e\ufe0f]*#|#\D{0,2}[0-9]{4}")


def _hidden(char: str) -> bool:
    return unicodedata.category(char)[0] in "ZC"            # spaces, control and format characters (zero width, bidi)


def _keys(line: str):
    """``(text with spaces and punctuation out, text with only spaces and invisible characters out)`` after NFKC."""
    norm = unicodedata.normalize("NFKC", line)
    kept = [c for c in norm if not _hidden(c)]
    return "".join(c for c in kept if unicodedata.category(c)[0] != "P"), "".join(kept)


_FOOTER = re.compile(r"^(?:请|請|你|直接)?回(?:复|覆)?(?:执行|執行|取消)(?:全办|全部|不做|确认|即可|就|[|｜])")
_STATUS = re.compile(r"还?没(?:有)?(?:发|回|执行)|未(?:发|回|执行|批准)|(?:还在)?等(?:待)?(?:您|你|店主)|待(?:您|你|店主|确认|审批|执行)")


def _bad(bare: str, hashed: str, *, joined=False) -> bool:
    if (_APPROVAL.search(bare) or _FOOTER.search(bare) or "📌" in hashed and "#" in hashed
            or re.match(r"(?:确认卡|確認卡)(?:$|\d)", bare)
            or re.fullmatch(r"(?:执行|執行|取消)\d+", bare)):
        return True
    if not _HASH.search(hashed):
        return bool(_CARDISH.search(bare))
    # A status can reference one pending id. Never excuse a numbered command or a second pointer.
    return (not _STATUS.search(bare) or (not joined and hashed.count("#") > 1)
            or bool(re.search(r"(?:请|請|直接|马上|快)回(?:复)?(?:执行|取消)|全办|全部执行|不做|看明细", bare)))


def scrub(text) -> str:
    """``text`` with every line that looks like a confirmation card or an approval instruction replaced by ``SCRUBBED``."""
    lines = str(text).split("\n")
    keys = [_keys(x) for x in lines]
    flagged = [_bad(*k) for k in keys]
    for size in (2, 3):                                       # (「执行」 on one line, its number two lines on, a blank line between)
        for i in range(len(lines) - size + 1):
            chunk = keys[i:i + size]
            bare = "".join(k[0] for k in chunk)
            if not any(flagged[i:i + size]) and _bad(bare, "".join(k[1] for k in chunk), joined=True):
                flagged[i:i + size] = [True] * size
    out: List[str] = []
    for line, bad, (bare, _) in zip(lines, flagged, keys):
        if not bad and not re.fullmatch(r"(?:请|請|你|直接)?(?:回复?)?(?:执行|執行|取消)", bare):
            out.append(line)
        elif not out or out[-1] != SCRUBBED:
            out.append(SCRUBBED)
    return "\n".join(out)


def looks_like_card(text) -> bool:
    return scrub(text) != str(text)


def shown_name(name, limit: int = NAME_MAX) -> str:
    """Another person's chat name as the operator reads it: quotes, control and invisible characters taken out (a line break is
    a space), at most ``limit`` characters.  Only a run of THREE OR MORE digits is taken out, so a name cannot carry a card
    number, while ordinary short digits in a brand or a percentage stay.  NFKC makes full-width digits follow the same rule."""
    kept, forms = [], []
    for char in str(name or ""):
        form = unicodedata.normalize("NFKC", char)
        if char in "\r\n\t\u2028\u2029":
            kept.append(" ")
            forms.append(" ")
        elif form.translate(_QUOTES) != form or any(_hidden(c) and c != " " for c in form):
            continue
        else:
            kept.append(char)
            forms.append(form)
    normal = "".join(forms)
    owners = [i for i, form in enumerate(forms) for _ in form]
    drop = {i for found in re.finditer(r"[0-9]{3,}", normal) for i in owners[found.start():found.end()]}
    cleaned = "".join(char for i, char in enumerate(kept) if i not in drop)
    return " ".join(cleaned.split())[:limit].strip() or "（没有名字）"


def framed(name, limit: int = NAME_MAX) -> str:
    """``「name」`` with the name through ``shown_name``: the one frame a chat name is shown in."""
    return f"「{shown_name(name, limit)}」"


# Preserve URLs, including links whose path happens to contain "assets/".
_PATH = re.compile(r"https?://[^\s「」<>]+|(?:file://|[A-Za-z]:[\\/]|\\\\|(?:assets|outbox|inbox|workspace|"
                   r"图片|对图单|填表|寄样单|退样单|~|\.{1,2})[\\/]|(?<![A-Za-z0-9/])/(?:Users|home|var|tmp|private|Volumes|opt|mnt)/|(?<![\w/])/[A-Za-z.])"
                   r"[^\s，。；：、！？「」<>（）]*", re.I)


def without_paths(text: str) -> str:
    return _PATH.sub(lambda m: m[0] if m[0].lower().startswith(("https://", "http://")) else "（本机文件）", text)


def internal_file(path) -> bool:
    return str(path).rstrip(" .").lower().endswith((".md", ".json", ".txt"))


def public_courier(text: str) -> str:
    """Only before preview. Never edit an approved message or an ERP service code."""
    def replace(m):
        if m[0].lower().startswith(("http://", "https://")):
            return m[0]
        return "中通" if m[0].startswith("中通") else "顺丰"

    return re.sub(r"https?://[^\s「」<>]+|顺丰(?:速运[ _-]*电商|电商|配送|速运|快递)|"
                  r"(?<![A-Za-z0-9.])SF\.DIANSHNAG(?![A-Za-z0-9])|中通(?:快递|速递)", replace, text, flags=re.I)
