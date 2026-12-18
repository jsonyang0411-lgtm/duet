"""What the console's buttons do, said in WeChat (P14 补): so the operator never has to open the page.

* 「取消 5012 口径不对」「取消 5012 的 2，认错款了」, or quoting the card 「取消，她已经买了」: a 「取消」 with its reason.  The
  command part is the ordinary whole-line 「取消 …」 (``proposals.parse_line``), the rest is the reason; the 「取消」 still
  goes through his session like any typed one, and the reason is kept with the feedback row (and told to his session's model).
  Said again after a bare 「取消 5012」, the reason is added to that cancel.
* 「改成 5012：新的话」 (or 「改成 5012 的 2：…」, or quoting the card 「改成：…」): new words for a reply that waits: filed
  through ``propose_wechat_send`` as a new card, the old item cancelled (the console's 「改话术」).
* 「改 5012：快递改顺丰」 (or 「改 5012 的 1、2：…」, or quoting the card 「改：…」): the items are cancelled and his words go to
  his session's model with what the card said, which proposes again (the console's 「按你说的改」).

Only parsing here: no state, no side effects.  A card number is always written, or the card is quoted: a bare 「取消，…」
or 「改成：…」 is never guessed onto some card.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional, Tuple

from ..proposals import parse_line
from .store import TAGS

LINE_MAX = 200                                     # a 「取消」 with its reason: one line, this long at most
WORDS_MAX = 2000                                   # what 「改成」 / 「改」 carries
_FULL = str.maketrans({"０": "0", "１": "1", "２": "2", "３": "3", "４": "4", "５": "5", "６": "6", "７": "7", "８": "8",
                       "９": "9", "＃": "#", "　": " ", " ": " "})
_GAPS = " \t，,：:；;。！!、"                       # what may stand between the command and its reason
_WORD = re.compile(r"[^\d\s、,，\-－–—~～〜。！!：:；;的第项条]")    # a reason has at least one real word in it
_ITEMS = (r"[1-9][0-9]{0,2}(?:[ \t]*(?:[-－–—~～〜]|到|至)[ \t]*[1-9][0-9]{0,2})?"
          r"(?:[ \t]*[、,，][ \t]*[1-9][0-9]{0,2}(?:[ \t]*(?:[-－–—~～〜]|到|至)[ \t]*[1-9][0-9]{0,2})?)*")
_QUOTED_CANCEL = re.compile(
    r"^(?:这张|这条|这个|这项|这些)?[ \t]*(?:取消|不发|不建|不做|跳过|不用做|不用|不要)(?:了|吧)?[ \t]*"
    rf"(?:(?:的[ \t]*)?第?[ \t]*(?P<items>{_ITEMS})(?:[ \t]*(?:项|条)|(?=[ \t，,：:；;。])))?(?P<rest>.*)$")
_CHANGE = re.compile(
    rf"^改(?P<to>成)?[ \t]*#?[ \t]*(?P<bundle>[1-9][0-9]{{0,5}})(?:[ \t]*的[ \t]*第?[ \t]*(?P<items>{_ITEMS})[ \t]*(?:项|条)?)?"
    r"[ \t]*[：:，,][ \t]*(?P<words>.+)$", re.S)
_CHANGE_QUOTED = re.compile(
    rf"^改(?P<to>成)?[ \t]*(?:(?:的[ \t]*)?第?[ \t]*(?P<items>{_ITEMS})[ \t]*(?:项|条)?)?[ \t]*[：:，,][ \t]*(?P<words>.+)$", re.S)
_KEYS = (("认错款", ("认错", "错款", "不是这款", "不是这个款", "款不对", "认成", "对错")),
         ("已手动处理", ("手动", "我自己", "自己发", "自己回", "自己建", "自己处理", "自己寄", "已经发了", "已经回了", "已经建了",
                         "已经寄了", "处理过", "我来")),
         ("口径不对", ("口径", "价格", "价不对", "报价", "佣金", "快递", "赠品", "折扣", "活动价", "直播价", "不对")))


@dataclass
class Reason:
    cmd: str          # the whole-line 「取消 …」 his session gets (``parse_line`` reads it)
    bundle: int
    tag: str          # one of ``store.TAGS``
    reason: str       # his words ("" when they were only the tag)


@dataclass
class Change:
    text: bool        # 「改成」: these are the new words of the reply; 「改」: what to change, for the model
    bundle: int
    items: str        # the items as written (「2」「1、3」), "" for the card's waiting ones
    words: str


def _items(spec: Optional[str]) -> str:
    return re.sub(r"[ \t]*[、,，][ \t]*", "、", (spec or "").strip())


def tag_of(words: str) -> Tuple[str, str]:
    """``(tag, reason)``: a reason that begins with one of ``TAGS`` is that tag (and the rest); else a tag guessed from its
    words (「认错」→ 认错款, 「我自己发了」→ 已手动处理, 「价格」「快递」→ 口径不对), else 其他; the words are kept whole then."""
    for tag in TAGS:
        if words.startswith(tag) and (len(words) == len(tag) or words[len(tag)] in _GAPS):
            return tag, words[len(tag):].strip(_GAPS)
    for tag, keys in _KEYS:
        if any(k in words for k in keys):
            return tag, words
    return "其他", words


def _item_like(number: int, quoted: int) -> bool:
    """Quoting card ``quoted``, a number of three digits at most that is not that card is one of its items (as 「执行1」 is
    in a quote: ``watch.resolve_quoted_approval``)."""
    return int(number) != int(quoted) and len(str(int(number))) <= 3


def _cuts(line: str):
    """Where a command may end and its reason begin, the last first: before a gap, or where digits stop."""
    for i in range(len(line) - 1, 0, -1):
        if line[i] in _GAPS or (line[i - 1].isdigit() and not line[i].isdigit()):
            yield i


def parse_reason(text, quoted: Optional[int] = None) -> Optional[Reason]:
    """「取消 5012 口径不对」 → ``Reason("取消 5012", 5012, "口径不对", "")``; with ``quoted`` (the card his line quotes) also
    「取消，她已经买了」「不发第 2 项 认错款」.  None for anything else: a plain command (no reason), several lines, or words
    that only look like it (「取消 5012 3」: no reason in it)."""
    if not isinstance(text, str):
        return None
    line = text.translate(_FULL).strip()
    if not line or "\n" in line or "\r" in line or len(line) > LINE_MAX or parse_line(line) is not None:
        return None
    for i in _cuts(line):
        head, rest = line[:i].strip(), line[i:].strip(_GAPS)
        cmd = parse_line(head)
        if cmd is not None and cmd[0] == "取消" and _WORD.search(rest):
            if quoted and _item_like(cmd[1], quoted):
                break                                   # (quoting a card, 「取消 3 …」 is its item 3: below)
            return Reason(head, cmd[1], *tag_of(rest))
    if quoted:
        found = _QUOTED_CANCEL.match(line)
        rest = found.group("rest").strip(_GAPS) if found else ""
        if found and _WORD.search(rest):
            items = _items(found.group("items"))
            cmd = f"取消 {int(quoted)}" + (f" 的 {items}" if items else "")
            if parse_line(cmd) is not None:
                return Reason(cmd, int(quoted), *tag_of(rest))
    return None


def parse_change(text, quoted: Optional[int] = None) -> Optional[Change]:
    """「改成 5012：新的话」「改 5012 的 1、2：都发顺丰」 (or, quoting a card, 「改成：…」「改第 2 项：…」) → ``Change``; else None.
    The card's number (or the quote) and the 「：」 after it are needed: 「改一下表格」 is ordinary words for the model."""
    if not isinstance(text, str):
        return None
    body = text.strip()
    head, sep, tail = body.partition("\n")
    head = head.translate(_FULL)
    found = _CHANGE.match(head + sep + tail)
    bundle = int(found.group("bundle")) if found else 0
    if found is not None and quoted and _item_like(bundle, quoted):
        found = None                                    # (quoting a card, 「改 2：…」 is its item 2)
    if found is None and quoted:
        found, bundle = _CHANGE_QUOTED.match(head + sep + tail), int(quoted)
    if found is None:
        return None
    words = found.group("words").strip()
    items = _items(found.group("items"))
    if not words or len(words) > WORDS_MAX or (items and parse_line(f"取消 {bundle} 的 {items}") is None):
        return None
    return Change(bool(found.group("to")), bundle, items, words)
