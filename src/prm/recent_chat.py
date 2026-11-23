"""起草时带上最近的聊天原话 (PRM_DRAFT_RECENT_CHAT, 2026-11-20).

Each draft is a fresh model run: before this it knew the chat only by the case file's notes, our last replies
(``meta.sent``) and what was said while a person had the chat (``meta.history``); the operator asked whether the drafts
know what was said, so that a reply fits and does not repeat itself.  With PRM_DRAFT_RECENT_CHAT = N (1..LINES_MAX; 0,
the default, is off) a creator's draft job carries ``meta.recent_chat``: the chat's last N messages before the job's own,
oldest first, read off WeChat's database by the reader of 读聊天 (WcdbBackend ``chat_lines`` with ``senders``), each
``{"who": "her" | "us" | (in a group) the role the group code uses (PRM_BOSS_CALL, 群成员, 她那边), "at": "MM-DD HH:MM",
"text"}``: both sides' real messages only (never WeChat's own lines), a picture, file, voice, link or sticker as the
placeholder the job lines use (「[图片]」「[文件] 名字」…), each at most TEXT_CHARS, none older than MAX_AGE_SEC, numbers
masked like her words and the bosses' names hidden (PrmService ``_recent_chat``).  The worker shows it as <recent_chat>
(tools/claude_relay/worker.py ``recent_chat_block``).

A message that quotes another (WeChat 引用) says what it quotes, on a line of its own after her words in the job's
text (``quote_note``: 「（她引用了我方的话：…）」, 「（她引用了一张我方发的图片）」), and the same inside a ``recent_chat``
line (without the subject: the line's ``who`` says who quoted).  Before, the quoted part never reached a draft (only
the admin's commands read it).

Where it cannot be had (the Mac's edge backend reads no WeChat database; a reader that fails) the job is as before.
"""

from __future__ import annotations

import re
import time
from typing import Callable, Iterable, Optional

KEY = "recent_chat"
LINES_MAX = 60                 # PRM_DRAFT_RECENT_CHAT's bound (config check)
TEXT_CHARS = 300               # a line's words, cut
QUOTE_CHARS = 60               # what a quote says of the quoted words
MAX_AGE_SEC = 7 * 86400        # no line older than this (by this PC's clock)
READ_MARGIN = 20               # read this many more than N: her new lines, WeChat's own lines are left out
READ_MAX = 200                 # the reader's most (WcdbBackend PEEK_LAST_MAX)
HER, US = "her", "us"          # ``who`` in a private chat (and her / us in a group)

# A quoted thing's measure word and name (``quote_note``)
_KIND_WORDS = {"image": ("张", "图片"), "voice": ("条", "语音"), "video": ("段", "视频"), "sticker": ("个", "表情"),
               "file": ("个", "文件"), "link": ("条", "链接"), "record": ("份", "聊天记录"), "card": ("张", "名片"),
               "location": ("个", "位置"), "message": ("条", "消息")}
# A line of the job's text that is a quote's note (``ack_only`` leaves it out: 「好滴」 quoting us is still only 好滴)
QUOTE_LINE = re.compile(r"^（(?:她|她那边的人)引用了.*）$")
_STAMP = re.compile(r"^\[(\d{2})-(\d{2}) (\d{2}):(\d{2})\]", re.M)


def lines_wanted(raw) -> int:
    """PRM_DRAFT_RECENT_CHAT as a number of lines: 0 (off) for anything that is not a whole number, cut to 0..LINES_MAX."""
    try:
        return min(max(int(raw or 0), 0), LINES_MAX)
    except (TypeError, ValueError):
        return 0


def quote_note(kind: str, words: str = "", whose: str = "", subject: str = "") -> str:
    """The note of what a message quotes: 「（{subject}引用了{whose}的话：{words}）」 for words (at most QUOTE_CHARS, 「…」
    after a cut), 「（{subject}引用了一张{whose}发的图片）」 for a picture, 「…一个{whose}发的文件：{name}）」 for a file (a link,
    a 聊天记录 likewise with their titles).  ``whose``: 我方, 她自己, 她, the boss's call … ("" when it is not known:
    「引用了一句话」, 「引用了一张图片」); ``subject``: who quoted (她, 她那边的人; "" inside a ``recent_chat`` line).  ""
    without a kind (no quote)."""
    if not kind:
        return ""
    words = " ".join(str(words or "").split())
    if len(words) > QUOTE_CHARS:
        words = words[:QUOTE_CHARS] + "…"
    if kind == "text" and words:
        return f"（{subject}引用了{whose + '的话' if whose else '一句话'}：{words}）"
    measure, noun = _KIND_WORDS.get(kind, _KIND_WORDS["message"])
    return f"（{subject}引用了一{measure}{whose + '发的' if whose else ''}{noun}{'：' + words if words else ''}）"


def message_ids(msg: dict) -> tuple:
    """The message ids a message handed to PRM stands for: a burst's (src/wechat/burst.py ``_burst_message_ids``), else its
    own."""
    ids = msg.get("_burst_message_ids")
    if isinstance(ids, (list, tuple)) and ids:
        return tuple(str(i) for i in ids if i)
    return (str(msg.get("message_id")),) if msg.get("message_id") else ()


def earliest_stamp(text: str, now: float) -> Optional[float]:
    """When the earliest line of a job's text was written (its 「[MM-DD HH:MM]」, this PC's time zone; a year back when the
    date would be ahead of ``now`` by more than a day), or None without one."""
    year = time.localtime(now).tm_year
    times = []
    for match in _STAMP.finditer(str(text or "")):
        month, day, hour, minute = (int(g) for g in match.groups())
        for y in (year, year - 1):
            try:
                at = time.mktime((y, month, day, hour, minute, 0, 0, 0, -1))
            except (OverflowError, ValueError):
                continue
            if at <= now + 86400:
                times.append(at)
                break
    return min(times) if times else None


def _at(line: dict) -> float:
    try:
        return float(line.get("at") or 0)
    except (TypeError, ValueError):
        return 0.0


def build(lines: Iterable, n: int, *, role: Callable[[dict], tuple], whose: Callable[[str, str], str],
          mask: Callable[[str], str], now: float, local: Callable[[float], float], ids: Iterable = (),
          until: Optional[float] = None, own_from: Optional[float] = None) -> list[dict]:
    """``meta.recent_chat`` from a chat's lines as ``chat_lines`` gives them with ``senders`` (oldest first).  The job's
    own messages are left out: everything from the first line whose id is one of ``ids`` on (her new message, a burst's
    messages), or, when none is there, every line written at ``until`` or later; ``own_from`` (the earliest line her
    job carries from drafts it outdated: ``earliest_stamp``): her side's lines from that minute on (they are in the job's
    text).  WeChat's own lines (no ``who``, kind system) and lines older than MAX_AGE_SEC (``local``: WeChat's time on
    this PC's clock) are left out; the newest ``n`` of the rest.  ``role(line)`` -> ``(who, hers)`` ("" who: left out;
    ``hers``: her side's, whose lines her job text holds), ``whose(quoted sender, who)`` names whose line a reply quotes,
    ``mask`` makes the words safe for the Mac (her placeholders, the bosses' names)."""
    lines = [line for line in lines or [] if isinstance(line, dict)]
    ids = {str(i) for i in ids or () if i}
    cut = next((k for k, line in enumerate(lines) if str(line.get("id") or "") in ids), None) if ids else None
    if cut is not None:
        lines = lines[:cut]
    elif until is not None:
        lines = [line for line in lines if _at(line) < float(until)]
    out = []
    for line in lines:
        if not line.get("who") or line.get("kind") == "system":
            continue
        at = _at(line)
        if not at or now - local(at) > MAX_AGE_SEC:
            continue
        who, hers = role(line)
        if not who or (hers and own_from is not None and at >= own_from):
            continue
        text = " ".join(str(line.get("text") or "").split())
        if line.get("quote_kind"):
            # (the quoted words masked before they are cut: a number or a boss's name cut in two would pass)
            text += quote_note(str(line["quote_kind"]), str(mask(str(line.get("quote_text") or "")) or ""),
                               whose(str(line.get("quote_sender") or ""), who))
        text = " ".join(str(mask(text) or "").split())
        if not text:
            continue
        if len(text) > TEXT_CHARS:
            text = text[:TEXT_CHARS - 1] + "…"
        out.append({"who": who, "at": time.strftime("%m-%d %H:%M", time.localtime(at)), "text": text})
    return out[-n:] if n > 0 else []
