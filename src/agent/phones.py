"""The ONE phone-number reader of the agent (``sendkind.phone_in`` is this function): every tool that writes words that leave this
computer (a send, ``xlsx_fill``, ``pptx_fill``, ``handcard_make``, a file's name) refuses a text this finds a number in, and
every tool that shows the model a file or a chat file's name (``xlsx_read``, ``pptx_read``, ``chat_files``, ``chat_file``) masks
what it finds (``mask_phones``).  Standard library only (the office child process uses it too).

What is read, in this order:

1. NFKC (full-width digits, circled digits, wide punctuation), every other decimal digit of Unicode as 0-9, and the Chinese
   numerals ``零一二三四五六七八九〇壹贰叁肆伍陆柒捌玖幺两`` (and their traditional forms) as digits; ONLY for this reading: the
   text itself is never changed.
2. Invisible characters (zero-width, bidi marks, combining marks, fillers) are nothing; spaces of any kind, newlines, tabs and
   ``- . , * ( ) : | ~ · / \\`` and their look-alikes are separators.
3. A *chain* is digit groups joined by separators only.  A number is a run of WHOLE groups of the chain whose digits, joined,
   are exactly 11 starting 1[3-9], or exactly 13 starting 861[3-9] (``+86``, ``86-``), or exactly 15 starting 00861[3-9].  A
   group is never cut: a 19-digit product id, a 14-digit waybill or a 12-digit run is NOT a phone, but ``13800138000, 13`` is
   one (and ``138 0013 8000 8`` too).

``spans`` give the places in the RAW text (so a mask replaces exactly what the person wrote, separators included).
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any, Iterator, List, Tuple

MASK = "（手机号，已遮）"
_NUMERALS = {"零": "0", "〇": "0", "一": "1", "二": "2", "三": "3", "四": "4", "五": "5", "六": "6", "七": "7", "八": "8", "九": "9",
             "壹": "1", "贰": "2", "貳": "2", "叁": "3", "參": "3", "肆": "4", "伍": "5", "陆": "6", "陸": "6", "柒": "7", "捌": "8",
             "玖": "9", "幺": "1", "两": "2"}
_SEPARATORS = set("-_·•・‧∙⋅.,，、;；/\\*():|~‐‑‒–—―−﹣")
INVISIBLE = set("\u3164\u115f\u1160\u2800\u034f\u180e\u17b4\u17b5\uffa0")      # (look like a space or like nothing, are not format characters)
_PHONE_SHAPE = {11: re.compile(r"1[3-9]\d{9}\Z"), 13: re.compile(r"861[3-9]\d{9}\Z"), 15: re.compile(r"00861[3-9]\d{9}\Z")}
_LONGEST = 15
_DIGITISH = re.compile("[\\d" + "".join(_NUMERALS) + "]")
MAX_SPANS = 200                    # (a text of thousands of numbers is masked up to here: the rest is cut by the caller's own limit)


def _tokens(text: str) -> Iterator[Tuple[str, str, int, int]]:
    """``(kind, char, raw start, raw end)``; kind ``d`` a digit (``char`` is 0-9), ``s`` a separator, ``x`` anything else.
    Invisible characters give no token at all."""
    for index, raw in enumerate(text):
        for ch in unicodedata.normalize("NFKC", raw):
            category = unicodedata.category(ch)
            if category == "Nd":
                yield "d", str(unicodedata.decimal(ch)), index, index + 1
            elif ch in _NUMERALS:
                yield "d", _NUMERALS[ch], index, index + 1
            elif ch in INVISIBLE or (category in ("Cf", "Mn", "Me", "Mc", "Cc") and not ch.isspace()):
                continue
            elif ch.isspace() or ch in _SEPARATORS:
                yield "s", ch, index, index + 1
            else:
                yield "x", ch, index, index + 1


def _chains(text: str) -> Iterator[List[Tuple[str, int, int]]]:
    """Each chain as ``[(digits, raw start, raw end)]`` per group."""
    chain: List[Tuple[str, int, int]] = []
    digits, start, end = "", 0, 0
    for kind, ch, a, b in _tokens(text):
        if kind == "d":
            if not digits:
                start = a
            digits, end = digits + ch, b
            continue
        if digits:
            chain.append((digits, start, end))
            digits = ""
        if kind == "s":
            continue
        if chain:
            yield chain
            chain = []
    if digits:
        chain.append((digits, start, end))
    if chain:
        yield chain


def _readings(text: Any) -> List[Tuple[int, int, str]]:
    """Every way a phone number can be read in ``text``: ``(raw start, raw end, its 11 national digits)``, not merged (two
    readings may overlap: ``86 138…`` is one with the country code and one without)."""
    text = text if isinstance(text, str) else str(text)
    if len(_DIGITISH.findall(unicodedata.normalize("NFKC", text))) < 11:        # (a number has 11 digits at least: most texts end here, fast)
        return []
    found: List[Tuple[int, int, str]] = []
    for chain in _chains(text):
        for i in range(len(chain)):
            joined = ""
            for j in range(i, len(chain)):
                joined += chain[j][0]
                if len(joined) > _LONGEST:
                    break
                shape = _PHONE_SHAPE.get(len(joined))
                if shape is not None and shape.match(joined):
                    found.append((chain[i][1], chain[j][2], joined[-11:]))
        if len(found) > MAX_SPANS * 4:
            break
    return found


def phone_numbers(text: Any) -> List[str]:
    """The numbers written in ``text``, each as its 11 national digits (``+86 138-0013-8000`` is ``13800138000``), every reading
    of it, in the order they are met.  What a whitelist of the shop's own numbers is compared with (P8.6)."""
    return [number for _, _, number in _readings(text)]


def foreign_phone_in(text: Any, own: Any = ()) -> bool:
    """A phone number in ``text`` that is NOT one of ``own`` (11-digit numbers).  Every reading must be one of them: a number
    that can also be read as somebody else's is somebody else's.  With no ``own`` this is ``phone_in``."""
    own = set(own or ())
    return any(number not in own for number in phone_numbers(text))


def phone_spans(text: Any) -> List[Tuple[int, int]]:
    """The places of ``text`` (raw offsets, merged, in order) where a phone number is written."""
    found = [(a, b) for a, b, _ in _readings(text)]
    merged: List[Tuple[int, int]] = []
    for a, b in sorted(found):
        if merged and a <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], b))
        else:
            merged.append((a, b))
    return merged[:MAX_SPANS]


def phone_in(text: Any) -> bool:
    """A phone number in ``text`` as a person would read it (see the module's rules)."""
    return bool(phone_spans(text))


def mask_phones(text: Any) -> str:
    """``text`` with every number found replaced by ``（手机号，已遮）``."""
    text = text if isinstance(text, str) else str(text)
    spans = phone_spans(text)
    if not spans:
        return text
    out, at = [], 0
    for a, b in spans:
        out += [text[at:a], MASK]
        at = b
    out.append(text[at:])
    return "".join(out)


def texts_of(value: Any) -> List[str]:
    """What to read for a value a model gave in a place of words: a string as it is, a number as its text (13800138000 and
    13800138000.0 and 1.3800138e10 are one number); ``True`` / ``False`` / ``None`` and the rest nothing."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, bool) or value is None:
        return []
    if isinstance(value, int):
        return [str(value)]
    if isinstance(value, float):
        out = [repr(value)]
        if value == value and value not in (float("inf"), float("-inf")) and value == int(value):
            out.append(str(int(value)))
        return out
    return []
