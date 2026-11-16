"""Friend manager: accepting friend requests and adding friends in the WeChat PC window.

It drives the real window with keystrokes and mouse clicks and finds the buttons by
OCR, so every step is guarded:

- the window lock of the send path is shared, so a friend action never interleaves
  with a reply being typed;
- nothing is typed or clicked unless the WeChat window is in the foreground;
- nothing is clicked blind: a button OCR cannot find ends the action with a reason (the
  exceptions are the few WeChat PC 4.0 steps that have no text to read, see
  _add_friend_wechat4);
- an action is only reported as done when the screen shows it (the button is gone,
  the dialog is closed).

Features:
- accept_friend_requests: Contacts -> 新的朋友, accepts the pending requests (at most
  MAX_ACCEPT_PER_RUN per call); each accept is told to ``on_accepted`` (when, and the text
  beside its button) so the new-friend scan can say which friends the bot let in.
- add_friend: searches the wxid / phone number, opens the card, "添加到通讯录", fills the
  greeting and sends the application.  Without OCR it does not start.  On the single-window
  UI everything is found on the screen (the search box, every button, every dialog).  On
  WeChat PC 4.0 the add dialog and the application dialog are windows of their own: they are
  found by window class / size / title and read by handle, the (+) button and the input boxes
  are clicked by position, and so is the confirm button when OCR does not read it.
- AutoFriendService: periodic background worker for accept_friend_requests.
"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, Iterable, Iterator

from .keyboard import press_key, send_combo
from .quiet_send import title_names_chat
from .rail_watch import RailWatcher

logger = logging.getLogger(__name__)

VK_BACK = 0x08
VK_ESCAPE = 0x1B
VK_CONTROL = 0x11
VK_A = 0x41
VK_V = 0x56

MAX_ACCEPT_PER_RUN = 10      # a burst of requests is taken in a few runs, not all at once
# AUTO_ACCEPT_DAILY_MAX's default.  WeChat holds back accounts that take on friends in bulk (「操作过于频繁」,
# then days without adding friends); people who run business accounts keep automated accepting to a few
# dozen a day.  50 covers a normal day of creators asking; past it the admin accepts by hand (同意好友).
DAILY_MAX_DEFAULT = 50
STUCK_RUNS = 3               # auto-accept checks in a row whose request stayed pending: it pauses
MAX_KEYWORD_CHARS = 64
MIN_INTERVAL_SEC = 10        # same floor as AUTO_ACCEPT_INTERVAL_SEC in config validation
POSTPONE_RETRY_SEC = 15      # while the user is busy, look again this often (not once per interval)
SAME_SPOT = 0.02             # two OCR rows whose centres differ by less are "the same spot"
SEARCH_BOX_MAX_X0 = 0.40     # where the OCR reader looks for the search box's "搜索": top left
SEARCH_BOX_MAX_Y0 = 0.12

NEW_FRIENDS_LABELS = ("新的朋友", "好友申请")
ACCEPT_LABELS = ("接受", "通过", "同意", "前往验证")
PENDING_REQUEST_LABELS = ("等待验证",)
ACCEPT_MIN_X0 = 0.40         # the accept button sits on the right side of its row
CONFIRM_LABELS = ("确定", "完成")
SEARCH_ENTRY_LABELS = ("网络查找", "查找微信号", "查找手机号")
NOT_FOUND_MARKERS = ("该用户不存在", "用户不存在", "查找失败", "无法找到该用户", "请检查你填写的账号是否正确")
ALREADY_FRIEND_MARKERS = ("音视频通话", "语音聊天", "视频聊天", "朋友资料")   # next to "发消息" on a friend's card
ADD_BUTTON_LABELS = ("添加到通讯录", "加为朋友", "加为联系人")
SEND_LABELS = ("发送", "确定", "完成")
# What WeChat shows when it holds an account back (frequency / risk control), matched in text that was not on
# the screen before the click (a greeting in 「新的朋友」 may say anything).  「操作过于频繁，请稍后再试」 is the
# one widely reported; the others are WeChat's words for a restricted account elsewhere, kept as a guess
# (none of them read on this account yet).  「稍后再试」 also ends a network error: stopping then is the safe side.
RISK_MARKERS = (
    "过于频繁", "太频繁", "操作频繁", "频繁操作", "频率过快", "稍后再试",
    "帐号存在异常", "账号存在异常", "帐号异常", "账号异常", "被限制", "限制使用",
    "暂时无法添加", "无法添加朋友", "安全风险", "被盗风险", "已达上限", "达到上限",
)
ADD_DIALOG_TITLES = ("添加朋友", "Add Friend")   # title of WeChat 4.0's add-friend window (read on a real machine);
                                                # exact, because the application window is "申请添加朋友"
# Some WeChat 4.x builds title the add-friend window plainly 「微信」 / 「Weixin」 (geigp, 2026-10-29). So are other
# windows of the process, so these titles count ONLY for a window that appears right after our click on 「添加朋友」,
# never for one that was already open (taking such a window for the dialog made the keys go elsewhere: 「the dialog
# … is not the window in front」).
GENERIC_DIALOG_TITLES = ("微信", "Weixin")
# WeChat 4.0's other dialogs, matched exactly (a chat opened in a window of its own has the same process and
# class, and its title is the chat's name: 「达人朋友群」, 「小朋友」 must never be taken for one).
APPLY_DIALOG_TITLES = ("申请添加朋友",)         # the application window (probe-apply.txt, real machine 2026-10-23)
ACCEPT_DIALOG_TITLES = ("通过朋友验证",)         # what 「前往验证」 opens (its title not read on a real machine yet:
                                                # a window that appears with another title is logged, never used)
DIALOG_CLASS = "Qt51514QWindowIcon"
DIALOG_LOOKS = 10                                # a dialog is looked for this many times, 0.1 s apart
# add_friend's ``remark`` (备注; 加百应达人微信 asks for 「抖音-<百应昵称>」): only in WeChat 4.0's application window, whose
# controls UIA cannot see (probe-apply.txt), and nobody has looked yet where its remark field is.  So it is found by OCR or
# not at all: a row reading exactly one of REMARK_LABELS (a trailing colon aside), nothing beside it on its line, and the
# first row right below it (within REMARK_REACH label heights, overlapping it horizontally: normally her pre-filled
# nickname) is the input.  A row below that reads like another part of the window (APPLY_WORDS) is no input.
REMARK_LABELS = ("备注", "备注名", "设置备注")
REMARK_REACH = 3.0
APPLY_WORDS = ("标签", "权限", "朋友圈", "仅聊天", "不让", "不看", "确定", "取消", "发送", "完成")
# Words of the application window worth naming in the log when no remark field was seen (never anything she wrote)
APPLY_LANDMARKS = ("发送添加朋友申请", *REMARK_LABELS, "标签", "朋友权限", "设置朋友权限", "确定", "取消")
REMARK_MAX_CHARS = 32
# 三方群 (src/prm/three_party.py, 2026-10-30): a group of this account and a few contacts, made through WeChat 4.0's (+)
# menu → 「发起群聊」 → its contact picker, a window of its own.  Neither the menu item's place nor the picker's layout
# was read on a real machine yet, so the item is found by OCR (by its place, the menu's top one, only when OCR reads
# nothing of the menu) and in the picker nothing is clicked that OCR does not read: its search box (「搜索」), each
# member's one row reading exactly that name in the list (its left part), 「完成」.  Before 「完成」 what is picked (its
# right part) is read back: exactly the members.
# The picker is a window that appears after the click on the item: titled one of GROUP_PICKER_TITLES (2026-11-12: every
# run on the real PC ended in no_picker because its title, 「微信发起群聊」, was not among them), or any new window of
# WeChat's whose OCR shows a search box and 「完成」 (for builds that title it otherwise; with the item clicked by its
# place, not one titled plainly 「微信」, which may be the add-friend window).  It is waited for longer
# (GROUP_PICKER_LOOKS), the item is clicked once more when nothing opened and the menu is still there
# (GROUP_RECLICK_LOOK), and when there is none one log line says what was seen (each new window's class, size and kind
# of title, never its text).
# The menu is a popup that closes when WeChat loses the focus, and reading it takes a second or two (2026-11-14, the
# packaged bot on the real PC: the item was read, the click on it opened nothing and the menu was gone; the likely
# cause, not watched on the PC itself: each OCR opened a PowerShell console window, ``win_ocr.no_window`` ends that).
# So the menu is looked at again before the click: one that closed meanwhile is opened once more and the item clicked
# at once at the place it was read at.
GROUP_MENU_LABELS = ("发起群聊",)
# 「微信发起群聊」: the picker's title as read on the real machine (Windows, WeChat 4.1, 2026-11-12: a new top-level
# window, class Qt51514QWindowIcon, 794 x 610); the other three are guesses kept for other builds.
GROUP_PICKER_TITLES = ("微信发起群聊", "发起群聊", "选择联系人", "创建群聊")
GROUP_MENU_ITEM_Y = 0.17          # 「发起群聊」 in the (+) menu: the top of its three items (添加朋友 is at 0.51)
GROUP_PICKER_LOOKS = 30           # the picker is looked for this many times, 0.1 s apart (about 3 s after the click)
GROUP_RECLICK_LOOK = 2            # at this look (0.3 + 2 × 0.1 = 0.5 s after the click) no new window and the (+) menu
                                  # still open: the item is clicked once more (once only)
GROUP_PICKER_MIN_PX = 300         # a window taken for the picker by what it shows is at least this wide and this high
GROUP_CONTENT_TRIES = 2           # such a window is read (OCR, nothing clicked) at most this many times,
GROUP_CONTENT_GAP = 5             # this many looks apart (it may not be drawn yet the first time)
GROUP_SPLIT_X = 0.5               # a picker row whose centre is left of this is in the list, else among the picked
GROUP_DONE = re.compile(r"(完成|确定)([(（]\d+[)）])?")
GROUP_CANCEL_LABELS = ("取消", "cancel")
GROUP_COUNT = re.compile(r"已选择(\d+)个?联系人")   # the picker's own count of the picked ones (「已选择2个联系人」)
GROUP_GREEN_MIN = 0.04            # 「完成」 found by its colour is at least this wide (of the window's width)
GROUP_QUOTES_OPEN = "\"'“‘「『《"   # a row that is the searched name between two of these only repeats what was
GROUP_QUOTES_CLOSE = "\"'”’」』》"  # typed (``_is_query_echo``)
GROUP_DASHES = "-‐‑‒–—―－_"       # a dash in a name (「抖音-小美」): OCR may read it as the character 「一」 (``_name_keys``)
GROUP_INK_GAIN = 3.0              # ``_dark_ink``: a green 85 or more greener than grey (WeChat's: 97) is drawn black
GROUP_TOKEN_MIN = 2               # a part of a name searched on its own (``_search_token``) has this many characters
GROUP_COLUMN_ROWS = 3             # the names of the picker's list start where this many of its rows start (``_name_column``)
GROUP_COLUMN_GAP = 0.006          # ... within this much of each other (of the window's width),
GROUP_NAMES_FROM = 0.09           # right of the checkboxes (a search's headings start at about 0.05: real PC 2026-11-16)
GROUP_AVATAR_GAP = 0.006          # an avatar and the name beside it are at least this far apart (0.010 on the real PC,
                                  # 2026-11-16); two letters of one name are not (0.001-0.002 there) (``_name_of_row``)
GROUP_SHAPE_ROWS = 30             # a picker's rows in a log line (``_picker_shapes``): this many at most,
GROUP_SHAPE_CHARS = 24            # each cut to this many characters
GROUP_PICKER_WORDS = ("搜索", "完成", "取消", "确定", "发起群聊", "选择联系人", "创建群聊", "已选择", "联系人", "请勾选",
                      "群聊", "最近", "星标", "全选", "多选", "添加成员")
GROUP_MEMBERS_MAX = 4
GROUP_NAME_MAX_CHARS = 30


class _Abort(Exception):
    """The window action cannot go on safely (WeChat lost the foreground, a click failed)."""


class AcceptResult(list):
    """What ``accept_friend_requests`` returns: one ``{"status": "accepted", "timestamp"}`` per request
    accepted (a list, as before), and why the run ended early: ``error`` (an unexpected error: a pywin32
    error, a window handle gone; logged with its traceback), ``risk`` (what WeChat said when it held the
    account back, RISK_MARKERS), ``stuck`` (a request stayed pending after its click)."""

    error: str = ""
    risk: str = ""
    stuck: bool = False


def _clean_text(text) -> str:
    """Strip all whitespace and lower-case, so OCR spacing never breaks a match."""
    return "".join(str(text or "").split()).lower()


def _is_search_placeholder(text) -> bool:
    """Exactly the search field's placeholder ("搜索" / "Search"), also when the magnifier is read as a letter.

    Stricter than the OCR reader's test on purpose: this one decides where to click.
    """
    t = _clean_text(text).lstrip("0123456789q⌕🔍o")
    return t in ("搜索", "search")


def _centre(row: dict) -> tuple[float, float]:
    return (row["x0"] + row["x1"]) / 2, (row["y0"] + row["y1"]) / 2


# WeChat 4.1's (+) menu has an icon left of each item that OCR reads as a character or few: 「0发起群聊」「&+添加朋友」
# (real PC 2026-11-02: 「先试一下」 clicked nothing, the item was never read exactly).  A menu item is matched with the
# one to three characters before its first Chinese one dropped (``_menu_item``).
_MENU_ICON = re.compile(r"^[^\u4e00-\u9fff]{1,3}(?=[\u4e00-\u9fff])")


def _menu_item(rows: list[dict], *labels: str) -> dict | None:
    """The topmost OCR row of a menu that reads exactly one of ``labels`` once the icon before it (one to three
    characters that are not Chinese: 「0发起群聊」) is dropped; anything more or else around it is no such item."""
    found = [row for row in rows if _MENU_ICON.sub("", _clean_text(row.get("t", ""))) in labels]
    return min(found, key=lambda r: r.get("y0", 0.0)) if found else None


def _find_row(rows: list[dict], *labels: str, exact: bool = False, min_x0: float = 0.0) -> dict | None:
    """The topmost OCR row whose text is (exact) or contains one of ``labels``."""
    found = []
    for row in rows:
        text = _clean_text(row.get("t", ""))
        if row.get("x0", 0.0) < min_x0:
            continue
        if (text in labels) if exact else any(label in text for label in labels):
            found.append(row)
    return min(found, key=lambda r: r.get("y0", 0.0)) if found else None


def _still_there(rows: list[dict], row: dict) -> bool:
    """Is a row with the same text still at the spot of ``row``?"""
    text = _clean_text(row.get("t", ""))
    cx, cy = _centre(row)
    for other in rows:
        if _clean_text(other.get("t", "")) != text:
            continue
        ox, oy = _centre(other)
        if abs(ox - cx) < SAME_SPOT and abs(oy - cy) < SAME_SPOT:
            return True
    return False


def _row_label(rows: list[dict], button: dict) -> str:
    """The text left of an accept button on its row of 新的朋友 (the requester's name and greeting as
    OCR read them).  Only to tell which new friend the bot let in (src/wechat/new_friends.py); it may
    hold a phone number, so it is never logged."""
    top, bottom = float(button.get("y0", 0.0)), float(button.get("y1", 0.0))
    reach = max(0.0, bottom - top)
    parts = [r for r in rows if r is not button
             and float(r.get("x1", 1.0)) <= float(button.get("x0", 0.0)) + SAME_SPOT
             and float(r.get("y1", 0.0)) >= top - reach and float(r.get("y0", 1.0)) <= bottom + reach
             and _clean_text(r.get("t", "")) not in ACCEPT_LABELS]
    parts.sort(key=lambda r: (r.get("y0", 0.0), r.get("x0", 0.0)))
    return " ".join(str(r.get("t", "")).strip() for r in parts)[:200]


def _label_text(row: dict) -> str:
    """A row's cleaned text without a trailing colon (a label may be read 「备注：」)."""
    return _clean_text(row.get("t", "")).rstrip(":：")


def _remark_field(rows: list[dict]) -> tuple[dict | None, str]:
    """The remark's input among the OCR rows of WeChat 4.0's application window, and why there is none ("" when found):
    the first row right below a label reading exactly 备注 / 备注名 / 设置备注 (the topmost such label), its top at most
    REMARK_REACH label heights under the label's bottom, overlapping the label horizontally.  Nothing is guessed: no
    such label, a row beside the label on its line (another layout: the row below would be the next field), nothing
    right below it, or a row below that reads like another part of the window (标签, 朋友权限, a button, a second
    label) give None."""
    labels = [r for r in rows if _label_text(r) in REMARK_LABELS]
    if not labels:
        return None, "no 备注 label"
    label = min(labels, key=lambda r: (float(r.get("y0", 0.0)), float(r.get("x0", 0.0))))
    x0, x1 = float(label.get("x0", 0.0)), float(label.get("x1", 0.0))
    y0, y1 = float(label.get("y0", 0.0)), float(label.get("y1", 0.0))
    height = max(y1 - y0, 1e-6)
    middle = (y0 + y1) / 2
    others = [r for r in rows if r is not label]
    if any(float(r.get("x0", 0.0)) >= x1 and float(r.get("y0", 1.0)) <= middle <= float(r.get("y1", 0.0))
           for r in others):
        return None, "something beside the label on its line"
    below = [r for r in others
             if float(r.get("y0", 0.0)) >= y1 - 0.25 * height
             and float(r.get("y0", 0.0)) - y1 <= REMARK_REACH * height
             and float(r.get("x0", 1.0)) <= x1 and float(r.get("x1", 0.0)) >= x0]
    if not below:
        return None, "nothing right below the label"
    field = min(below, key=lambda r: (float(r.get("y0", 0.0)), float(r.get("x0", 0.0))))
    text = _label_text(field)
    if not text or text in REMARK_LABELS or any(word in text for word in APPLY_WORDS):
        return None, "the row below the label is another part of the window"
    return field, ""


def _landmarks(rows: list[dict]) -> str:
    """The application window's own words OCR read and where (``APPLY_LANDMARKS`` only: never her nickname or our
    greeting), for the log line of a remark field that was not seen."""
    seen = [f"{_label_text(r)}@{float(r.get('y0', 0.0)):.2f}" for r in rows if _label_text(r) in APPLY_LANDMARKS]
    return ", ".join(seen[:12]) or "none of its labels"


def _failure(target: str, reason: str, message: str) -> dict:
    return {"ok": False, "target": target, "reason": reason, "message": message}


def _risk_line(rows: list[dict], seen=frozenset()) -> str:
    """The first OCR row that reads like WeChat holding the account back (RISK_MARKERS) and is not in
    ``seen`` (the cleaned texts that were on the screen before the click); "" when there is none."""
    for r in rows or []:
        text = _clean_text(r.get("t", ""))
        if text and text not in seen and any(marker in text for marker in RISK_MARKERS):
            return " ".join(str(r.get("t", "")).split())[:100]
    return ""


def _risk_failure(keyword: str, risk: str) -> dict:
    return _failure(keyword, "risk", f"微信提示「{risk}」，可能是操作太频繁被限制了，已停止：先别再加好友、同意好友，"
                                     "过几个小时再试")


def _name_key(text) -> str:
    """A contact's name as OCR reads it back: letters, digits and CJK only (no emoji, symbols or spaces), no case
    (src/wechat/wcdb_backend.py's ``_ocr_key``, the send path's check of the chat it opened)."""
    return "".join(ch for ch in str(text or "") if ch.isalnum()).casefold()


def _pick_key(text) -> str:
    """``_name_key`` for the 「发起群聊」 window: the long-vowel mark 「ー」 counts as 「一」 (both are what OCR makes
    of a dash)."""
    return _name_key(text).replace("ー", "一")


def _name_keys(name) -> frozenset:
    """Every way OCR reads a contact's name back in the 「发起群聊」 window (``_pick_key``): as it is (a dash read as a
    sign, or not at all), and with a dash of it (GROUP_DASHES; the first four) read as the character 「一」.  Real PC
    2026-11-16: 「抖音-<昵称>」 typed into the search box was read back with a Chinese character where the dash is."""
    text = str(name or "")
    spots = [i for i, ch in enumerate(text) if ch in GROUP_DASHES][:4]
    keys = set()
    for n in range(2 ** len(spots)):
        chars = list(text)
        for bit, at in enumerate(spots):
            if n >> bit & 1:
                chars[at] = "一"
        keys.add(_pick_key("".join(chars)))
    return frozenset(k for k in keys if k)


def _search_token(name) -> str:
    """The part of a name to search for when the whole name did not show its row: its longest run of letters, digits
    and CJK (the later one of two as long), GROUP_TOKEN_MIN characters at least; "" for a name that is one run (the
    whole name was that search).  Real PC 2026-11-16 (WeChat 4.1): 「抖音-<昵称>」 was searched as two words, 「抖音」
    and the nickname, each with a list of its own under the word in quotation marks; the nickname alone is one list."""
    runs = re.findall(r"[^\W_]+", str(name or ""))
    if len(runs) < 2:
        return ""
    best = max(reversed(runs), key=len)
    return best if len(best) >= GROUP_TOKEN_MIN else ""


def _dark_ink(image):
    """The picture with everything green drawn dark, for a second read (``WindowsOcrEngine.again``): the part of a name
    a search matched is drawn in WeChat's green beside the rest in black, and the recognizer left the green part out
    (real PC 2026-11-16: 「抖音-<昵称>」 was read without 「抖音」 in the list of the search; inferred from the rows
    read, not seen).  How green a pixel is (the least of green over red and green over blue) is how far it goes to
    black; grey, black, white and every other colour stay as they are."""
    from PIL import Image, ImageChops

    rgb = image.convert("RGB")
    r, g, b = rgb.split()
    green = ImageChops.darker(ImageChops.subtract(g, r), ImageChops.subtract(g, b))
    mask = green.point(lambda v: min(255, int(v * GROUP_INK_GAIN)))
    return Image.composite(Image.new("RGB", rgb.size, (0, 0, 0)), rgb, mask)


def _name_column(rows: list[dict], top: float = 0.0) -> float | None:
    """Where the names of the picker's list start (x, of the window's width): where the most of its rows start,
    GROUP_COLUMN_ROWS of them at least within GROUP_COLUMN_GAP (of two places as good, the one further right); rows
    that start left of GROUP_NAMES_FROM are no contacts' rows (the headings of a search's lists).  A row
    that starts left of it has something in front of the name: an avatar's picture read as letters (real PC
    2026-11-16: one contact's row read 「9a<name>」 in the list as it opened and 「aa<name>」 in a search).  None when
    the list shows too few rows to tell."""
    starts = sorted(float(r.get("x0", 0.0)) for r in rows
                    if _centre(r)[0] < GROUP_SPLIT_X and float(r.get("y0", 0.0)) >= top
                    and float(r.get("x0", 0.0)) >= GROUP_NAMES_FROM and len(_name_key(r.get("t"))) >= 2)
    best: list[float] = []
    for i, x in enumerate(starts):
        group = [s for s in starts[i:] if s - x <= GROUP_COLUMN_GAP]
        if len(group) >= GROUP_COLUMN_ROWS and len(group) >= len(best):
            best = group
    return sum(best) / len(best) if best else None


def _name_of_row(row: dict, column: float | None) -> str:
    """What a row of the picker's list reads as without what was read left of where the names start (``column``:
    ``_name_column``): the words of the row (``words``, only the second read gives them: ``WindowsOcrEngine.again``)
    whose middle is at the column or right of it, when the words left of it end GROUP_AVATAR_GAP or more before
    those begin (an avatar is that far from its name; a letter of the name itself is not: a column taken too far to
    the right must not cut a name's first letter off).  The row as it is when it does not start left of the column,
    nothing says where its words are, or there is no such gap.  What is left must still read as the member's whole
    name."""
    words = row.get("words")
    if column is None or not words or float(row.get("x0", 0.0)) >= column - GROUP_COLUMN_GAP:
        return str(row.get("t", ""))
    kept = [w for w in words if (float(w.get("x0", 0.0)) + float(w.get("x1", 0.0))) / 2 >= column - GROUP_COLUMN_GAP]
    left = [w for w in words if w not in kept]
    if (not kept or not left
            or float(kept[0].get("x0", 0.0)) - max(float(w.get("x1", 0.0)) for w in left) < GROUP_AVATAR_GAP):
        return str(row.get("t", ""))
    return "".join(str(w.get("t", "")) for w in kept)


def _left_of_column(rows: list[dict], column: float | None, top: float = 0.0) -> str:
    """For the log of a try (numbers only): the list's rows of a second read that start left of where the names start,
    each with where it starts, how many of its words are left of the column and how far those end before the next
    word begins (the gap ``_name_of_row`` wants to be GROUP_AVATAR_GAP at least); or that the column is not known."""
    if column is None:
        return "where the names start is not known"
    seen = []
    for r in rows:
        words = r.get("words") or []
        if (_centre(r)[0] >= GROUP_SPLIT_X or float(r.get("y0", 0.0)) < top or not words
                or float(r.get("x0", 0.0)) >= column - GROUP_COLUMN_GAP):
            continue
        left = [w for w in words if (float(w.get("x0", 0.0)) + float(w.get("x1", 0.0))) / 2 < column - GROUP_COLUMN_GAP]
        rest = [w for w in words if w not in left]
        gap = (float(rest[0].get("x0", 0.0)) - max(float(w.get("x1", 0.0)) for w in left)) if left and rest else None
        seen.append(f"x={float(r.get('x0', 0.0)):.3f} y={_centre(r)[1]:.2f} {len(left)} word(s) left, "
                    + ("no gap to measure" if gap is None else f"gap {gap:.3f}"))
    return (f"names start at {column:.3f}; rows that start left of it: " + ("; ".join(seen[:8]) or "none"))


def _group_failure(reason: str, message: str, **extra) -> dict:
    return {"ok": False, "reason": reason, "message": message, **extra}


def _picker_landmarks(rows: list[dict]) -> str:
    """The 「发起群聊」 window's own words OCR read and where (``GROUP_PICKER_WORDS`` only: never a contact's name), for
    the log line of a picker that did not look as expected."""
    seen = [f"{_label_text(r)}@({_centre(r)[0]:.2f},{_centre(r)[1]:.2f})" for r in rows
            if any(word in _label_text(r) for word in GROUP_PICKER_WORDS)]
    return ", ".join(seen[:12]) or "none of its words"


def _shape(text) -> str:
    """A text for the log with every character that could be part of a name hidden: a Chinese character is 「中」, any
    other letter ``a``, a digit ``9``; spaces go, signs stay as read (an icon read as 「○」「×」「&+」 shows)."""
    out = []
    for ch in str(text or ""):
        if ch.isspace():
            continue
        out.append("中" if "\u4e00" <= ch <= "\u9fff" else "a" if ch.isalpha() else "9" if ch.isdigit() else ch)
    return "".join(out)[:GROUP_SHAPE_CHARS]


def _picker_shapes(rows: list[dict], members: Iterable[str] = (), column: float | None = None) -> str:
    """Every row of the 「发起群聊」 window for the log of a step that did not go as expected, with no name in it: the
    window's own words as read (``GROUP_PICKER_WORDS``); a row holding one of ``members`` as 「〈名字〉」 with the shape
    (``_shape``) of what OCR read before and after it (「9〈名字〉」: something read as a digit in front of her name);
    a row that reads as one of them without holding the name letter for letter (``_name_keys``) as 「〈名字≈〉」, one
    that does once what was read left of the names' ``column`` is left out (``_name_of_row``) as the shape of that
    and 「|〈名字≈〉」; any other row as its shape.  Each with L (the list) or R (the picked ones) and where it is; GROUP_SHAPE_ROWS at
    most."""
    names = [n for n in (_clean_text(m) for m in members) if n]
    out = []
    for r in rows[:GROUP_SHAPE_ROWS]:
        label = _label_text(r)
        raw = _clean_text(r.get("t", ""))
        name = next((n for n in names if n in raw), None)
        if any(word in label for word in GROUP_PICKER_WORDS):
            text = label[:GROUP_SHAPE_CHARS]
        elif name is not None:
            at = raw.index(name)
            text = _shape(raw[:at]) + "〈名字〉" + _shape(raw[at + len(name):])
        elif any(_pick_key(raw) in _name_keys(n) for n in names):
            text = "〈名字≈〉"                           # her name, not letter for letter (a dash read as 「一」, a mark)
        elif any(_pick_key(_name_of_row(r, column)) in _name_keys(n) for n in names):
            kept = _clean_text(_name_of_row(r, column))  # her name once what is left of the names' column is left out
            text = _shape(raw[:max(0, len(raw) - len(kept))]) + "|〈名字≈〉"
        else:
            text = _shape(raw)
        x, y = _centre(r)
        out.append(f"{'L' if x < GROUP_SPLIT_X else 'R'} {text}@({x:.2f},{y:.2f})")
    more = len(rows) - GROUP_SHAPE_ROWS
    return "; ".join(out) + (f"; and {more} more" if more > 0 else "") if out else "no row"


def _picked_count(rows: list[dict]) -> int | None:
    """How many contacts the 「发起群聊」 window says are picked (「已选择2个联系人」, among the picked ones on its right);
    None when it does not say.  Real PC 2026-11-14: the picked ones' names are not read there (drawn as pictures, or
    too small), the count is: a pick is checked by it."""
    for r in rows:
        m = GROUP_COUNT.search(_clean_text(r.get("t", "")))
        if m and _centre(r)[0] >= GROUP_SPLIT_X:
            return int(m.group(1))
    return None


def _is_button_green(pixel) -> bool:
    """WeChat's green of a button that can be pressed (about #07C160); the pale green of a disabled one is not it."""
    r, g, b = (int(v) for v in pixel[:3])
    return g >= 140 and g - r >= 60 and g - b >= 40


def _colour_runs(line: list, x_from: int, width: int, most: int = 6) -> str:
    """A row of pixels for the log: its widest stretches of one colour that is not the commonest one (the window's
    background), each as 「0.62-0.70 #07c160」 (where, of the window's width)."""
    if not line or width <= 0:
        return "nothing"
    coarse = [tuple(int(v) // 16 * 16 for v in px[:3]) for px in line]
    background = max(set(coarse), key=coarse.count)
    runs, start = [], 0
    for i in range(1, len(coarse) + 1):
        if i == len(coarse) or coarse[i] != coarse[start]:
            if coarse[start] != background:
                runs.append((i - start, start, i, coarse[start]))
            start = i
    widest = sorted(sorted(runs, reverse=True)[:most], key=lambda run: run[1])
    return ", ".join(f"{(x_from + a) / width:.2f}-{(x_from + b) / width:.2f} #{c[0]:02x}{c[1]:02x}{c[2]:02x}"
                     for _, a, b, c in widest) or "one colour only"


def _is_query_echo(row: dict, member: str) -> bool:
    """A row of the picker that only repeats what was typed, in quotation marks (「"<name>"」, 「“<name>”」): the line
    WeChat 4.1 shows between its search box and the list while a name is searched.  Real PC 2026-11-14: read as
    「"<name>"」 above the one contact of that name (read 「“<name>」, a mark before it), which made two rows of that
    name and stopped the try as a namesake.  Never a contact to click; a mark on one side only is not this line."""
    raw = _clean_text(row.get("t", ""))
    return (len(raw) >= 3 and raw[0] in GROUP_QUOTES_OPEN and raw[-1] in GROUP_QUOTES_CLOSE
            and _pick_key(raw[1:-1]) in _name_keys(member))


def _group_cancel(rows: list[dict]) -> dict | None:
    """The 「发起群聊」 window's 「取消」 as OCR read it (the lowest one): beside 「完成」, and readable when 「完成」 is
    not (greyed out while nobody is picked: real PC 2026-11-14)."""
    found = [r for r in rows if _label_text(r) in GROUP_CANCEL_LABELS]
    return max(found, key=lambda r: r.get("y0", 0.0)) if found else None


def print_main_window(hwnd: int):
    """A picture of the window taken without bringing it forward (Windows only)."""
    from .ocr.win_ocr import print_window
    return print_window(hwnd)


def _safe_ensure_default_desktop():
    try:
        from .keyboard import _ensure_default_desktop
        _ensure_default_desktop()
    except Exception:
        pass


def _ensure_dpi_aware() -> None:
    """Ensure process is Per-Monitor DPI Aware to prevent DPI virtualization coordinate skew on Windows."""
    if sys.platform == "win32":
        try:
            import ctypes
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            try:
                import ctypes
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass


def _get_window_scale(hwnd: int) -> float:
    """Return the DPI scaling factor for the given window (e.g. 1.0 for 100%, 2.0 for 200%)."""
    if sys.platform != "win32" or not hwnd:
        return 1.0
    try:
        import ctypes
        dpi = ctypes.windll.user32.GetDpiForWindow(hwnd)
        if dpi:
            return dpi / 96.0
    except Exception:
        pass
    return 1.0


def post_click_window(hwnd: int, screen_x: int, screen_y: int) -> bool:
    """Send WM_LBUTTONDOWN and WM_LBUTTONUP directly to hwnd's message queue without moving cursor."""
    if sys.platform != "win32":
        return False
    try:
        import win32con, win32gui
        _safe_ensure_default_desktop()
        _ensure_dpi_aware()
        if not (win32gui.IsWindow(hwnd) and win32gui.IsWindowVisible(hwnd)):
            return False
        cx, cy = win32gui.ScreenToClient(hwnd, (int(screen_x), int(screen_y)))
        lParam = (cy << 16) | (cx & 0xFFFF)
        win32gui.PostMessage(hwnd, win32con.WM_LBUTTONDOWN, win32con.MK_LBUTTON, lParam)
        time.sleep(0.04)
        win32gui.PostMessage(hwnd, win32con.WM_LBUTTONUP, 0, lParam)
        return True
    except Exception as e:
        logger.debug("post_click_window failed for HWND=%s (%s, %s): %s", hwnd, screen_x, screen_y, e)
        return False


def window_rect(hwnd: int) -> tuple[int, int, int, int]:
    """The window rectangle in screen pixels (Windows only)."""
    import win32gui
    return win32gui.GetWindowRect(hwnd)


def click_screen(x: int, y: int) -> bool:
    """Send a left mouse click at absolute screen coordinates."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes
        import win32con
        from .keyboard import _ensure_default_desktop
        _ensure_default_desktop()
        _ensure_dpi_aware()
        ctypes.windll.user32.SetCursorPos(int(x), int(y))
        time.sleep(0.05)
        ctypes.windll.user32.mouse_event(win32con.MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        time.sleep(0.05)
        ctypes.windll.user32.mouse_event(win32con.MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
        return True
    except Exception as e:
        logger.warning("click_screen(%s, %s) failed: %s", x, y, e)
        return False


class FriendManager:
    """Accepts friend requests and sends new ones in the WeChat PC window.

    ``ui_lock`` is the lock the send path holds while it types (the backend's
    window lock); without one the manager only excludes itself.  ``clicker``,
    ``rect_of`` and ``sleeper`` are seams for tests.  ``on_accepted(at, label)`` hears every
    request it accepted (AUTO_ACCEPT_FRIENDS and the admin's 同意好友 both come here): when, and
    what OCR read beside its button (the new-friend scan tells the bot's accepts from a person's).
    ``chat_names()`` lists the chats' names (the backend's ``chat_names``): a window titled like one of
    them is a chat open in a window of its own, never one of WeChat's dialogs.
    """

    def __init__(
        self,
        window_controller=None,
        ocr_engine=None,
        ui_lock=None,
        clicker: Callable[[int, int], bool] | None = None,
        rect_of: Callable[[int], tuple[int, int, int, int]] = window_rect,
        sleeper: Callable[[float], None] = time.sleep,
        grab_window: Callable[[int], object] = print_main_window,
        on_accepted: Callable[[float, str], None] | None = None,
        chat_names: Callable[[], Iterable[str]] | None = None,
        idle_gate=None,
    ):
        self._window = window_controller
        self._ocr = ocr_engine
        self._ui_lock = ui_lock if ui_lock is not None else threading.Lock()
        self._idle_gate = idle_gate
        self._clicker = clicker or click_screen
        self._rect_of = rect_of
        self._sleep = sleeper
        self._grab_window = grab_window
        self._rail = RailWatcher(self._grab_main_window)
        self._on_accepted = on_accepted
        self._chat_names = chat_names
        self._remark_told = False                    # the single-window UI's "no remark here" is logged once

    def _tell_accepted(self, at: float, label: str) -> None:
        if self._on_accepted is None:
            return
        try:
            self._on_accepted(at, label)
        except Exception:
            logger.warning("Friend management: an accept could not be written down", exc_info=True)

    # ── Looking without touching the screen ─────────────────────────────

    def look_for_news(self) -> str:
        """Has a red badge appeared in WeChat's left rail since the last clean check?

        ``"changed"`` / ``"unchanged"`` / ``"unknown"`` (the window cannot be pictured: minimized,
        not found).  Only a picture of the window is taken: nothing is brought forward,
        clicked or typed, so the user sees nothing.
        """
        return self._rail.look() if self._window is not None else RailWatcher.UNKNOWN

    def _grab_main_window(self):
        hwnd = self._window.find_hwnd(wake=False)
        if not hwnd:
            raise RuntimeError("the WeChat window was not found")
        return self._grab_window(hwnd)

    # ── Window session ──────────────────────────────────────────────────

    @contextmanager
    def _ui_session(self) -> Iterator[int | None]:
        """The WeChat window in front, under the shared lock; ``None`` if it cannot be shown.

        The window is put back the way it was found (minimized / hidden) and the focus goes back
        to the window the user was in.
        """
        _safe_ensure_default_desktop()
        with self._ui_lock:
            if getattr(self, "_idle_gate", None) is not None:
                try:
                    self._idle_gate.wait()
                except Exception:
                    pass
            window = self._window
            hwnd = window.find_hwnd(force=True) if window is not None else None
            if not hwnd:
                logger.warning("Friend management: the WeChat window was not found")
                yield None
                return
            snapshot = window._capture_window_state(hwnd)
            previous = self._foreground_window()
            try:
                if window._activate_for_send(hwnd):
                    yield hwnd
                else:
                    logger.warning("Friend management: WeChat could not be brought to the front")
                    yield None
            finally:
                try:
                    window._restore_window_state(snapshot, hwnd)
                except Exception as e:
                    logger.warning("Friend management: the WeChat window could not be put back: %s", e)
                self._return_focus(previous)

    def _foreground_window(self) -> int:
        try:
            return int(self._window._desktop.foreground_window() or 0)
        except Exception:
            return 0

    def _return_focus(self, previous: int) -> None:
        """Back to the user's window (the controller leaves it alone if the user went elsewhere meanwhile)."""
        if not previous:
            return
        try:
            self._window._return_focus(previous)
        except Exception as e:
            logger.debug("Friend management: focus could not be returned to %s: %s", previous, e)

    def _foreground(self, hwnd: int, exact: bool = False) -> None:
        """The window must be in front.  ``exact`` (a dialog of its own): that very window, not just any window
        of WeChat's process (a chat open in a window of its own is one too, and keys sent to it go out)."""
        if exact:
            if self._window._foreground_matches(hwnd):
                return
            # Another window of WeChat's own process is in front (the main window, the closing (+) menu, a focus
            # change still under way): bring the dialog forward once and look again.  Any other program in front
            # stops it as before: keys never go to the user's own window.
            if self._is_wechat_foreground(hwnd):
                try:
                    self._window.activate(hwnd)
                except Exception as e:
                    logger.debug("Friend management: the dialog could not be brought forward: %s", e)
                self._sleep(0.2)
                if self._window._foreground_matches(hwnd):
                    logger.info("Friend management: the dialog (HWND=%s) was brought in front again", hwnd)
                    return
            raise _Abort(f"the dialog (HWND={hwnd}) is not the window in front")
        if not self._is_wechat_foreground(hwnd):
            if self._window is not None:
                try:
                    self._window.activate(hwnd)
                except Exception as e:
                    logger.debug("Friend management: activate failed in _foreground: %s", e)
                self._sleep(0.2)
            if not self._is_wechat_foreground(hwnd):
                raise _Abort("the WeChat window is not in the foreground")

    def _is_wechat_foreground(self, hwnd: int) -> bool:
        if self._window._foreground_matches(hwnd):
            return True
        if sys.platform == "win32":
            try:
                import win32gui, win32process
                fg = win32gui.GetForegroundWindow()
                if fg and win32gui.IsWindow(fg):
                    _, fg_pid = win32process.GetWindowThreadProcessId(fg)
                    _, main_pid = win32process.GetWindowThreadProcessId(hwnd)
                    if fg_pid == main_pid:
                        return True
            except Exception:
                pass
        return False

    # ── Guarded input ───────────────────────────────────────────────────

    def _key(self, hwnd: int, vk: int, exact: bool = False) -> None:
        self._foreground(hwnd, exact)
        press_key(vk)

    def _combo(self, hwnd: int, mod_vk: int, key_vk: int, exact: bool = False) -> None:
        self._foreground(hwnd, exact)
        send_combo(mod_vk, key_vk)

    def _paste(self, hwnd: int, text: str, exact: bool = False) -> None:
        self._foreground(hwnd, exact)                  # before the clipboard is touched
        self._window._clipboard_text(text, hwnd)
        self._sleep(0.15)
        self._combo(hwnd, VK_CONTROL, VK_V, exact)

    def _click_at(self, hwnd: int, x: int, y: int, required: bool = True, exact: bool = True) -> bool:
        """A click at a position of a dialog of its own, only while that very window is in front (``exact``;
        otherwise a window of WeChat's process will do: a click only moves the focus, the keys after it are
        checked exactly).  ``required``: a click that is not delivered stops the action; otherwise it is reported."""
        self._foreground(hwnd, exact)
        delivered = bool(self._clicker(x, y))          # ONE click: a posted click before it made every button get two
        if not delivered and required:
            raise _Abort("the click was not delivered")
        return delivered

    def _click_row(self, hwnd: int, row: dict, exact: bool = False) -> None:
        self._foreground(hwnd, exact)
        rx, ry = _centre(row)
        try:
            left, top, right, bottom = self._rect_of(hwnd)
        except Exception as e:
            raise _Abort(f"the window position is unknown ({e})") from e
        x = left + int(rx * max(1, right - left))
        y = top + int(ry * max(1, bottom - top))
        if not self._clicker(x, y):                    # ONE click (see _click_at)
            raise _Abort("the click was not delivered")

    def _dismiss(self, hwnd: int) -> None:
        """Esc closes a leftover card / search; best effort, nothing to report."""
        try:
            self._key(hwnd, VK_ESCAPE)
        except _Abort:
            pass

    def _capture_ocr(self, hwnd: int | None = None) -> list[dict]:
        """The OCR rows of the WeChat window (empty if OCR fails)."""
        try:
            rows = self._ocr.capture(hwnd=hwnd) if hwnd is not None else self._ocr.capture()
            return rows or []
        except Exception as e:
            logger.warning("Friend management: OCR capture failed: %s", e)
            return []

    # ── Accept friend requests ──────────────────────────────────────────

    def accept_friend_requests(self, limit: int | None = None) -> AcceptResult:
        """Open 'New Friends' and accept the pending requests, one by one (at most ``limit``, and at most
        MAX_ACCEPT_PER_RUN; a limit of 0 does not touch the window).

        The screen is read again after every click (the list moves), and a request
        counts as accepted only when its button is gone afterwards.  What WeChat says when it holds the
        account back (RISK_MARKERS, text new after the click) ends the run (``risk``).

        Returns:
            One ``{"status": "accepted", "timestamp": ...}`` per accepted request (``AcceptResult``).
        """
        if self._ocr is None:
            logger.warning("accept_friend_requests: no OCR engine, so nothing can be clicked safely")
            return AcceptResult()
        accepted = AcceptResult()
        runs = MAX_ACCEPT_PER_RUN if limit is None else max(0, min(MAX_ACCEPT_PER_RUN, int(limit)))
        if runs == 0:
            return accepted
        try:
            self._accept_in_window(accepted, runs)
        except Exception as e:
            # Not an _Abort: a pywin32 error, a window handle gone.  The session put the window back and
            # gave the focus back; a dialog it opened was closed (_confirm_dialog).  The caller hears why.
            logger.exception("accept_friend_requests failed")
            accepted.error = f"{type(e).__name__}: {e}"[:200]
        if not accepted:
            logger.info("accept_friend_requests: nothing accepted")
        return accepted

    def _accept_in_window(self, accepted: AcceptResult, runs: int = MAX_ACCEPT_PER_RUN) -> None:
        """``accept_friend_requests`` in the window session; the accepted ones go into ``accepted``."""
        clean = False                 # the list was read to its end: no accept button was left
        with self._ui_session() as hwnd:
            if hwnd is None:
                return
            try:
                self._open_new_friends(hwnd)
                rows = self._capture_ocr()
                # In WeChat 4.0, if no accept button is visible, click pending item under "新的朋友"
                if _find_row(rows, *ACCEPT_LABELS, exact=True, min_x0=ACCEPT_MIN_X0) is None:
                    pending = _find_row(rows, *PENDING_REQUEST_LABELS)
                    if pending is not None and pending.get("x0", 0.0) < ACCEPT_MIN_X0:
                        self._click_row(hwnd, pending)
                        self._sleep(0.6)
                        rows = self._capture_ocr()

                for _ in range(runs):
                    button = _find_row(rows, *ACCEPT_LABELS, exact=True, min_x0=ACCEPT_MIN_X0)
                    if button is None:
                        clean = True
                        break
                    label = _row_label(rows, button)          # read before the click: the list moves
                    seen = {_clean_text(r.get("t", "")) for r in rows}     # the screen's text before the click
                    before = self._window_snapshot(hwnd)      # a dialog is a window that appears after it
                    self._click_row(hwnd, button)
                    self._sleep(0.5)
                    risk = self._confirm_dialog(hwnd, before)
                    rows = self._capture_ocr()
                    risk = risk or _risk_line(rows, seen)
                    if not risk and _still_there(rows, button):
                        for _ in range(3):
                            self._sleep(0.4)
                            rows = self._capture_ocr()
                            risk = _risk_line(rows, seen)
                            if risk or not _still_there(rows, button):
                                break
                    risk = risk or self._risk_in_new_windows(hwnd, before)
                    if risk:
                        logger.warning("accept_friend_requests: WeChat says %r (it holds the account back?); "
                                       "stopping", risk)
                        accepted.risk = risk
                        break
                    if _still_there(rows, button):
                        logger.warning("accept_friend_requests: a request is still pending after "
                                       "the click; stopping")
                        accepted.stuck = True
                        break
                    accepted_at = time.time()
                    accepted.append({"status": "accepted", "timestamp": accepted_at})
                    self._tell_accepted(accepted_at, label)
                    logger.info("Friend request accepted")
                if clean:
                    self._sleep(0.5)          # the badge goes when the list has been seen
                    self._rail.settle()       # the badges on the screen now are "nothing to do"
            except _Abort as e:
                logger.warning("accept_friend_requests stopped: %s", e)

    def _scroll_contacts_top(self, hwnd: int) -> None:
        """Scroll the contacts navigation list back to the top to reveal '新的朋友'."""
        if sys.platform != "win32":
            return
        try:
            left, top, right, bottom = self._rect_of(hwnd)
            target_x = left + int(0.13 * max(1, right - left))
            target_y = top + int(0.30 * max(1, bottom - top))
            import ctypes
            ctypes.windll.user32.SetCursorPos(target_x, target_y)
            self._sleep(0.05)
            # Send mouse wheel up events (0x0800 = MOUSEEVENTF_WHEEL, 120 = 1 notch up)
            for _ in range(12):
                ctypes.windll.user32.mouse_event(0x0800, 0, 0, 120, 0)
                self._sleep(0.02)
        except Exception as e:
            logger.debug("Failed to scroll contacts list to top: %s", e)

    def _open_new_friends(self, hwnd: int) -> None:
        if not self._window._goto_contacts_tab(hwnd):
            raise _Abort("the Contacts tab did not open")
        self._sleep(0.4)
        row = _find_row(self._capture_ocr(), *NEW_FRIENDS_LABELS)
        if row is None:
            self._scroll_contacts_top(hwnd)
            self._sleep(0.4)
            row = _find_row(self._capture_ocr(), *NEW_FRIENDS_LABELS)
        if row is None:
            raise _Abort("'新的朋友' is not on the screen")
        self._click_row(hwnd, row)
        self._sleep(0.6)

    def _confirm_dialog(self, hwnd: int, before: set | None = None) -> str:
        """Click the confirmation of the accept dialog, if one opened: on the screen of the main window, or
        (WeChat 4.0) a dialog window that appeared after the click (``before``: the windows until then).  A
        dialog that cannot be confirmed safely is closed (cancelled) and the run stops.  Returns what WeChat
        said in a dialog still open after its 确定 when that reads like a risk prompt (it is closed), else ""."""
        row = _find_row(self._capture_ocr(), *CONFIRM_LABELS, exact=True)
        if row is not None:
            self._click_row(hwnd, row)
            self._sleep(0.5)
            return ""
        popup_hwnd = self._find_popup_dialog(hwnd, before)
        if not popup_hwnd:
            return ""
        try:
            self._confirm_popup_dialog(popup_hwnd)
        except Exception:
            self._close_window(popup_hwnd)            # cancelled: nothing typed anywhere else
            raise
        self._sleep(0.5)
        if self._is_window_visible(popup_hwnd):       # still there after 确定: what does it say?
            risk = _risk_line(self._capture_ocr(popup_hwnd))
            if risk:
                self._close_window(popup_hwnd)
                return risk
        return ""

    def _risk_in_new_windows(self, main_hwnd: int, before: set | None) -> str:
        """A window of WeChat's that appeared since ``before`` and reads like a risk prompt (a message box of
        its own): its text (it is closed), else ""."""
        if before is None or sys.platform != "win32":
            return ""
        try:
            fresh = [h for h in self._process_windows(main_hwnd) if h not in before]
        except Exception:
            return ""
        for h in fresh:
            risk = _risk_line(self._capture_ocr(h))
            if risk:
                self._close_window(h)
                return risk
        return ""

    # ── WeChat 4.0's dialogs: windows of their own ─────────────────────

    def _process_windows(self, main_hwnd: int) -> list[int]:
        """The visible top-level windows of WeChat's process besides the main one (Windows only)."""
        import win32gui, win32process
        _, main_pid = win32process.GetWindowThreadProcessId(main_hwnd)
        found: list[int] = []

        def _enum(h, _):
            if h != main_hwnd and win32gui.IsWindow(h) and win32gui.IsWindowVisible(h):
                _, pid = win32process.GetWindowThreadProcessId(h)
                if pid == main_pid:
                    found.append(h)
        win32gui.EnumWindows(_enum, None)
        return found

    def _window_snapshot(self, main_hwnd: int) -> set | None:
        """WeChat's windows before a click that may open a dialog: only a window that is not among them can be
        that dialog.  None when they cannot be listed (then no window is taken for a dialog)."""
        if sys.platform != "win32":
            return None
        try:
            return set(self._process_windows(main_hwnd))
        except Exception as e:
            logger.warning("Friend management: WeChat's windows could not be listed: %s", e)
            return None

    def _is_chat_title(self, title: str) -> bool:
        """Is this window title a chat's name (with or without a member count)?  Such a window is a chat
        open in a window of its own."""
        try:
            names = list(self._chat_names() or ()) if self._chat_names is not None else []
        except Exception:
            logger.debug("Friend management: the chats' names could not be read", exc_info=True)
            names = []
        return any(title_names_chat(title, str(name or "")) for name in names)

    def _find_new_dialog(self, main_hwnd: int, before: set | None, titles: tuple, *,
                         cls: str | None = None, exclude: tuple = ()) -> int | None:
        """A window of WeChat's process that appeared since ``before`` whose title is exactly one of
        ``titles`` (and whose class is ``cls``) and is not a chat's name; None if there is none (yet)."""
        if before is None or sys.platform != "win32":
            return None
        try:
            import win32gui
            for h in self._process_windows(main_hwnd):
                if h in before or h in exclude:
                    continue
                title = str(win32gui.GetWindowText(h) or "").strip()
                if title not in titles or (cls and win32gui.GetClassName(h) != cls):
                    continue
                if self._is_chat_title(title):
                    logger.warning("Friend management: a window titled like a chat (%r) is not taken for a dialog",
                                   title[:20])
                    continue
                return h
        except Exception as e:
            logger.warning("Friend management: looking for a dialog failed: %s", e)
        return None

    def _wait_for_dialog(self, main_hwnd: int, before: set | None, titles: tuple, what: str, *,
                         cls: str | None = None, exclude: tuple = ()) -> int | None:
        """``_find_new_dialog``, looked for DIALOG_LOOKS times; when it never shows, the titles of the windows
        that did appear are logged (a WeChat version that titles the dialog otherwise is seen in the log)."""
        if before is None or sys.platform != "win32":
            return None
        for look in range(DIALOG_LOOKS):
            found = self._find_new_dialog(main_hwnd, before, titles, cls=cls, exclude=exclude)
            if found:
                return found
            if look + 1 < DIALOG_LOOKS:
                self._sleep(0.1)
        try:
            import win32gui
            others = [str(win32gui.GetWindowText(h) or "")[:20] for h in self._process_windows(main_hwnd)
                      if h not in before and h not in exclude]
        except Exception:
            others = []
        logger.info("Friend management: no %s appeared%s", what,
                    f" (new WeChat windows: {others}; not used)" if others else "")
        return None

    def _find_popup_dialog(self, hwnd: int, before: set | None = None) -> int | None:
        """WeChat 4.0's confirmation of an accept (「通过朋友验证」): a window that appeared after the click on
        the accept button (``before``), titled exactly so, not a chat's name.  It used to be the first window
        of the process whose title contained 验证 / 确定 / 朋友: a chat open in a window of its own
        (「达人朋友群」, 「小朋友」) was clicked into and got an Enter."""
        return self._wait_for_dialog(hwnd, before, ACCEPT_DIALOG_TITLES, "confirmation dialog 「通过朋友验证」")

    def _confirm_popup_dialog(self, popup_hwnd: int) -> None:
        """Click its 确定 and press Enter, only while that very window is in front (SetForegroundWindow may
        fail: the click and the Enter would go to whatever window is in front).  ``_Abort`` otherwise."""
        if sys.platform != "win32":
            return
        self._focus_window(popup_hwnd)
        left, top, right, bottom = self._rect_of(popup_hwnd)
        cx = left + int(0.318 * (right - left))
        cy = top + int(0.930 * (bottom - top))
        if not self._click_at(popup_hwnd, cx, cy, required=False):
            logger.info("Friend management: the click on 确定 was not delivered; Enter confirms instead")
        self._sleep(0.2)
        self._key(popup_hwnd, 0x0D, exact=True)

    # ── Add friend ──────────────────────────────────────────────────────

    def add_friend(self, keyword: str, message: str = "", remark: str = "") -> dict:
        """Search and add a new WeChat friend by phone number or WeChat ID.

        Args:
            keyword: Target phone number, wxid, or search keyword.
            message: Greeting / verification message to send.
            remark: The remark (备注) she gets on our side (加百应达人微信: 「抖音-<百应昵称>」).  Only WeChat 4.0's
                application window gets it, typed into its 「备注」 field when OCR shows that field (``_fill_remark``);
                otherwise nothing is clicked for it and the request goes without it.  "" (the admin's 添加好友):
                the window is driven exactly as it always was.

        Returns:
            Result dict with keys: 'ok' (bool), 'target' (str), 'message' (str), 'reason' (str, on failure);
            with a ``remark`` also 'remark_set' (bool: it was typed into the 「备注」 field).
        """
        remark = " ".join(str(remark or "").split())[:REMARK_MAX_CHARS]
        result = self._add_friend(keyword, message, remark)
        if remark:
            result = {**result, "remark_set": bool(result.get("remark_set"))}
        return result

    def _add_friend(self, keyword: str, message: str, remark: str) -> dict:
        keyword = " ".join(str(keyword or "").split())
        message = " ".join(str(message or "").split())
        if not keyword:
            return _failure(keyword, "invalid", "请输入有效的微信号或手机号")
        if len(keyword) > MAX_KEYWORD_CHARS:
            return _failure(keyword[:MAX_KEYWORD_CHARS], "invalid", "微信号或手机号过长")
        if self._ocr is None:
            return _failure(keyword, "no_ocr", "好友管理需要屏幕识别（OCR），当前不可用")

        try:
            with self._ui_session() as hwnd:
                if hwnd is None:
                    return _failure(keyword, "no_window", "未找到微信主窗口或无法切到前台，请确保微信已启动")
                try:
                    return self._add_friend_in_window(hwnd, keyword, message, remark)
                except _Abort as e:
                    logger.warning("add_friend stopped: %s", e)
                    return _failure(keyword, "aborted", f"微信窗口状态异常，已中止：{e}")
        except Exception:
            # Not an _Abort: a pywin32 error, a window handle gone.  The dialogs it opened were closed
            # (_add_friend_wechat4), the window put back and the focus returned (_ui_session).
            logger.exception("add_friend failed")
            return _failure(keyword, "error", "添加好友时出错，已中止（详见日志）：请在微信里看一下申请发出去没有")

    def _find_search_box(self) -> dict | None:
        """The search field's placeholder row in the top left of the window (topmost, then leftmost)."""
        boxes = [
            r for r in self._capture_ocr()
            if r.get("y0", 1.0) < SEARCH_BOX_MAX_Y0 and r.get("x0", 1.0) < SEARCH_BOX_MAX_X0
            and _is_search_placeholder(r.get("t", ""))
        ]
        return min(boxes, key=lambda r: (r["y0"], r["x0"])) if boxes else None

    def _is_wechat4(self, hwnd: int) -> bool:
        if sys.platform != "win32":
            return False
        try:
            import win32gui
            if not win32gui.IsWindow(hwnd):
                return False
            cls = win32gui.GetClassName(hwnd)
            return "Qt" in cls
        except Exception:
            return False

    def _focus_window(self, hwnd: int) -> None:
        if sys.platform == "win32":
            _safe_ensure_default_desktop()
            if self._window is not None:
                try:
                    if self._window.activate(hwnd):
                        self._sleep(0.2)
                        return
                except Exception as e:
                    logger.debug("_focus_window activate failed: %s", e)
            import ctypes
            ctypes.windll.user32.SetForegroundWindow(hwnd)
            self._sleep(0.2)

    def _close_window(self, hwnd: int) -> None:
        """Close one of WeChat's dialog windows.

        Alt+F4 goes to whatever window has the keyboard, so it is only sent once this very
        window has it; otherwise the window is asked to close by message (it cannot hit
        another window).
        """
        if sys.platform != "win32":
            return
        try:
            import win32con
            import win32gui
            if not (win32gui.IsWindow(hwnd) and win32gui.IsWindowVisible(hwnd)):
                return
            self._focus_window(hwnd)
            if win32gui.GetForegroundWindow() == hwnd:
                send_combo(0x12, 0x73)  # Alt+F4
            else:
                win32gui.PostMessage(hwnd, win32con.WM_CLOSE, 0, 0)
            self._sleep(0.3)
        except Exception as e:
            logger.warning("Friend management: closing window %s failed: %s", hwnd, e)

    def _is_window_visible(self, hwnd: int) -> bool:
        if sys.platform != "win32":
            return False
        try:
            import win32gui
            return bool(win32gui.IsWindow(hwnd) and win32gui.IsWindowVisible(hwnd))
        except Exception:
            return False

    def _find_apply_dialog(self, main_hwnd: int, dialog_hwnd: int, before: set | None = None) -> int | None:
        """WeChat 4.0's application window (「申请添加朋友」): a window that appeared after the click on
        「添加到通讯录」 (``before``), titled exactly so, of the dialogs' class, not the add-friend window, not
        a chat's name.  It used to be the first window of that class whose title contained 申请 / 验证 / 朋友:
        a chat open in a window of its own got its input box cleared and the greeting sent into it."""
        return self._find_new_dialog(main_hwnd, before, APPLY_DIALOG_TITLES, cls=DIALOG_CLASS, exclude=(dialog_hwnd,))

    def _plus_menu(self, main_hwnd: int) -> int | None:
        """WeChat 4.0's (+) menu beside the search box (添加朋友, 发起群聊): the main window in front, Ctrl+1 (the chat
        tab, where the (+) is), then the (+) clicked by its place until the menu shows (a window of WeChat's process
        of class …ToolSaveBits; one open already is used), at most twice.  Its window, or None (a click not
        delivered, no menu)."""
        import win32gui, win32process
        _, main_pid = win32process.GetWindowThreadProcessId(main_hwnd)

        # 确保微信主窗口被激活并置于前台
        if self._window is not None:
            try:
                self._window.activate(main_hwnd)
            except Exception as e:
                logger.debug("activate main_hwnd failed: %s", e)

        self._combo(main_hwnd, VK_CONTROL, 0x31)    # Ctrl+1: the chat tab, where the (+) is
        self._sleep(0.3)

        self._foreground(main_hwnd)
        rect = self._rect_of(main_hwnd)
        scale = _get_window_scale(main_hwnd)
        plus_x = rect[0] + int(280 * scale)
        plus_y = rect[1] + int(56 * scale)
        self._sleep(0.2)

        def _find_menu() -> int | None:
            found = None
            def _enum_menu(h, _):
                nonlocal found
                if h != main_hwnd and win32gui.IsWindow(h) and win32gui.IsWindowVisible(h):
                    _, pid = win32process.GetWindowThreadProcessId(h)
                    if pid == main_pid and "Qt51514QWindowToolSaveBits" in win32gui.GetClassName(h):
                        found = h
            win32gui.EnumWindows(_enum_menu, None)
            return found

        menu_hwnd = _find_menu()
        if not menu_hwnd:
            for attempt in range(2):
                if not self._clicker(plus_x, plus_y):
                    return None
                for _ in range(15):
                    self._sleep(0.06)
                    menu_hwnd = _find_menu()
                    if menu_hwnd:
                        break
                if menu_hwnd:
                    break
                self._sleep(0.2)

        if not menu_hwnd:
            logger.warning("Friend management: the (+) popup menu was not found after clicking (+)")
            return None
        return menu_hwnd

    def _open_add_friend_dialog_wechat4(self, main_hwnd: int) -> int | None:
        if sys.platform != "win32":
            return None
        _safe_ensure_default_desktop()
        import win32gui

        # Class and size also fit a chat opened in a window of its own, so a window that is
        # already open is used only if its title says it is the add-friend window (one left
        # over from an earlier run); otherwise only a window that appears now counts.
        before = self._add_dialog_candidates(main_hwnd)
        for h in before:
            title = win32gui.GetWindowText(h)
            if title in ADD_DIALOG_TITLES and not self._is_chat_title(title):
                return h

        menu_hwnd = self._plus_menu(main_hwnd)
        if not menu_hwnd:
            return None

        self._foreground(main_hwnd)
        m_rect = win32gui.GetWindowRect(menu_hwnd)
        add_friend_x = m_rect[0] + int(0.5 * (m_rect[2] - m_rect[0]))
        add_friend_y = m_rect[1] + int(0.51 * (m_rect[3] - m_rect[1]))

        if not self._clicker(add_friend_x, add_friend_y):
            return None
        self._sleep(0.3)

        for _ in range(25):
            fresh = [h for h in self._add_dialog_candidates(main_hwnd) if h not in before]
            if fresh:
                return fresh[0]
            self._sleep(0.08)
        return None

    def _add_dialog_candidates(self, main_hwnd: int) -> list[int]:
        """Visible windows of WeChat's process, besides the main one, that may be the add-friend window.

        The title is the sure sign.  Without it the class and a size band decide, which only
        holds in the logical pixels of a process that is not DPI aware (a real machine showed the
        window at 746x1133 physical pixels, 373x566 logical) and also fits a chat of its own.
        """
        import win32gui, win32process
        _, main_pid = win32process.GetWindowThreadProcessId(main_hwnd)
        found: list[int] = []

        def _enum(h, _):
            if h != main_hwnd and win32gui.IsWindow(h) and win32gui.IsWindowVisible(h):
                _, pid = win32process.GetWindowThreadProcessId(h)
                if pid == main_pid and win32gui.GetClassName(h) == DIALOG_CLASS:
                    title = win32gui.GetWindowText(h)
                    if self._is_chat_title(title):
                        return                               # a chat open in a window of its own
                    if title in ADD_DIALOG_TITLES or title in GENERIC_DIALOG_TITLES:
                        found.append(h)                      # (a generic title is used only if the window is new)
                        return
                    r = win32gui.GetWindowRect(h)
                    if 300 <= r[2] - r[0] <= 600 and 400 <= r[3] - r[1] <= 800:
                        found.append(h)
        win32gui.EnumWindows(_enum, None)
        return found

    def _add_friend_wechat4(self, hwnd: int, keyword: str, message: str, remark: str = "") -> dict:
        """WeChat 4.0: the add-friend window and the application window are windows of their own.  Every key
        and paste goes to one of them only while that very window is in front (a chat open in a window of its
        own belongs to the same process; a click only moves the focus, so WeChat in front is enough for it, as
        before); the application window is one that appears after the click on 「添加到通讯录」, titled exactly
        「申请添加朋友」.  When the action stops, both are closed.  A ``remark`` goes into that window's 「备注」 field
        before the greeting, only when OCR shows the field (``_fill_remark``; the answer then has ``remark_set``)."""
        dialog_hwnd = self._open_add_friend_dialog_wechat4(hwnd)
        if not dialog_hwnd:
            return _failure(keyword, "no_window", "无法打开微信「添加朋友」窗口")

        apply_hwnd = None
        try:
            self._focus_window(dialog_hwnd)
            d_rect = self._rect_of(dialog_hwnd)
            w = d_rect[2] - d_rect[0]
            h = d_rect[3] - d_rect[1]

            input_x = d_rect[0] + int(0.35 * w)
            input_y = d_rect[1] + int(0.118 * h)
            self._click_at(dialog_hwnd, input_x, input_y, exact=False)   # the search input box
            self._sleep(0.2)

            self._combo(dialog_hwnd, VK_CONTROL, VK_A, exact=True)
            self._sleep(0.05)
            self._key(dialog_hwnd, VK_BACK, exact=True)
            self._sleep(0.05)
            self._paste(dialog_hwnd, keyword, exact=True)
            self._sleep(0.2)
            self._key(dialog_hwnd, 0x0D, exact=True)
            self._sleep(1.5)

            rows = self._capture_ocr(dialog_hwnd)
            card_text = "".join(_clean_text(r.get("t", "")) for r in rows)

            risk = _risk_line(rows)
            if risk:
                self._close_window(dialog_hwnd)
                return _risk_failure(keyword, risk)

            if any(marker in card_text for marker in NOT_FOUND_MARKERS):
                self._close_window(dialog_hwnd)
                return _failure(keyword, "not_found", f"未找到用户「{keyword}」，请核实微信号或手机号")

            if any(marker in card_text for marker in ALREADY_FRIEND_MARKERS):
                self._close_window(dialog_hwnd)
                return _failure(keyword, "already_friend", f"用户「{keyword}」已是您的微信好友，无需重复添加")

            add_button = _find_row(rows, *ADD_BUTTON_LABELS)
            if add_button is None:
                self._close_window(dialog_hwnd)
                return _failure(keyword, "no_add_button", f"没有找到「{keyword}」的「添加到通讯录」按钮，已中止")

            before = self._window_snapshot(hwnd)                 # the application window appears after the click
            self._click_row(dialog_hwnd, add_button)
            self._sleep(0.8)

            # 3. Application modal dialog
            for _ in range(DIALOG_LOOKS):
                apply_hwnd = self._find_apply_dialog(hwnd, dialog_hwnd, before)
                if apply_hwnd:
                    break
                self._sleep(0.1)

            target_dialog = apply_hwnd if apply_hwnd else dialog_hwnd
            self._focus_window(target_dialog)
            app_rows = self._capture_ocr(target_dialog)

            confirm_labels = ("确定", "发送", "完成")
            send_button = _find_row(app_rows, *confirm_labels, exact=True)
            if send_button is None and not apply_hwnd:
                self._close_window(dialog_hwnd)
                return _failure(keyword, "no_dialog", "没有出现填写附言的申请窗口（对方可能无需验证，或界面不同），请在微信里确认是否已发出")

            extra = {"remark_set": False} if remark else {}      # (the answer has it only when a remark was asked)
            if apply_hwnd:
                a_rect = self._rect_of(apply_hwnd)
                a_w = a_rect[2] - a_rect[0]
                a_h = a_rect[3] - a_rect[1]
                if remark:                                       # before the greeting: OCR read the window as it is
                    extra = {"remark_set": self._fill_remark(apply_hwnd, app_rows, a_rect, remark)}
                if message:
                    # Focus the greeting input box near top (cx=0.30, cy=0.18)
                    input_x = a_rect[0] + int(0.30 * a_w)
                    input_y = a_rect[1] + int(0.18 * a_h)
                    if self._click_at(apply_hwnd, input_x, input_y, required=False, exact=False):
                        self._sleep(0.1)
                        self._combo(apply_hwnd, VK_CONTROL, VK_A, exact=True)
                        self._sleep(0.05)
                        self._key(apply_hwnd, VK_BACK, exact=True)
                        self._sleep(0.05)
                        self._paste(apply_hwnd, message, exact=True)
                        self._sleep(0.2)

                if send_button:
                    self._click_row(apply_hwnd, send_button)
                else:
                    # Default position for WeChat 4.0 green "确定" button (cx=0.337, cy=0.933)
                    btn_x = a_rect[0] + int(0.337 * a_w)
                    btn_y = a_rect[1] + int(0.933 * a_h)
                    self._click_at(apply_hwnd, btn_x, btn_y, required=False, exact=False)
                self._sleep(0.2)
                self._key(apply_hwnd, 0x0D, exact=True)
                self._sleep(1.0)

                for _ in range(15):
                    if not self._is_window_visible(apply_hwnd):
                        break
                    self._sleep(0.1)

                if self._is_window_visible(apply_hwnd):
                    risk = _risk_line(self._capture_ocr(apply_hwnd))
                    self._close_window(apply_hwnd)
                    self._close_window(dialog_hwnd)
                    if risk:
                        return {**_risk_failure(keyword, risk), **extra}
                    return {**_failure(keyword, "not_sent", "申请窗口还在，申请可能没发出去，请在微信里确认"), **extra}
            else:
                if remark:
                    logger.info("Friend management: no application window of its own appeared, so no remark field "
                                "(备注) was seen; the request goes without it")
                if message:
                    self._combo(target_dialog, VK_CONTROL, VK_A, exact=True)
                    self._sleep(0.05)
                    self._paste(target_dialog, message, exact=True)
                    self._sleep(0.3)
                self._click_row(target_dialog, send_button)
                self._sleep(0.8)
                if _still_there(self._capture_ocr(target_dialog), send_button):
                    self._close_window(dialog_hwnd)
                    return _failure(keyword, "not_sent", "申请窗口还在，申请可能没发出去，请在微信里确认")

            self._close_window(dialog_hwnd)
            return {
                "ok": True,
                "target": keyword,
                "message": f"已成功向「{keyword}」发送好友申请" + (f"（附言：{message}）" if message else ""),
                **extra,
            }
        except Exception:                             # _Abort, or a pywin32 error: no dialog is left open
            for opened in (apply_hwnd, dialog_hwnd):
                if opened:
                    self._close_window(opened)
            raise

    def _fill_remark(self, apply_hwnd: int, rows: list[dict], rect, remark: str) -> bool:
        """The remark into the 「备注」 field of the application window: its input row (``_remark_field`` over the OCR
        rows read when the window opened) is clicked like the greeting box, then Ctrl+A, Backspace and the remark
        pasted, each into that very window (exact foreground checks, as for the greeting).  True when it was typed.
        No field seen: nothing is clicked for it (an INFO line says so, with the window's own labels OCR read).  The
        remark never stops the request: a click not delivered or an error is logged and the request goes without it;
        only ``_Abort`` (that window lost the foreground) ends the add, as it does for the greeting."""
        field, why = _remark_field(rows)
        if field is None:
            logger.info("Friend management: no remark field (备注) was seen in the application window (%s; read: %s); "
                        "the request goes without it", why, _landmarks(rows))
            return False
        try:
            left, top, right, bottom = rect
            rx, ry = _centre(field)
            x = left + int(rx * max(1, right - left))
            y = top + int(ry * max(1, bottom - top))
            if not self._click_at(apply_hwnd, x, y, required=False, exact=False):
                logger.info("Friend management: the click on the remark field was not delivered; "
                            "the request goes without the remark")
                return False
            self._sleep(0.1)
            self._combo(apply_hwnd, VK_CONTROL, VK_A, exact=True)
            self._sleep(0.05)
            self._key(apply_hwnd, VK_BACK, exact=True)
            self._sleep(0.05)
            self._paste(apply_hwnd, remark, exact=True)
            self._sleep(0.2)
        except _Abort:
            raise
        except Exception:
            logger.warning("Friend management: the remark could not be typed; the request goes without it",
                           exc_info=True)
            return False
        logger.info("Friend management: the remark was typed into the field below the 备注 label (y %.2f)",
                    float(field.get("y0", 0.0)))
        return True

    def _add_friend_in_window(self, hwnd: int, keyword: str, message: str, remark: str = "") -> dict:
        if self._is_wechat4(hwnd):
            return self._add_friend_wechat4(hwnd, keyword, message, remark)
        if remark and not self._remark_told:
            self._remark_told = True
            logger.info("Friend management: the remark (备注) is typed only into WeChat 4.0's application window; "
                        "this WeChat window is not 4.0's, so requests go without it (said once)")
        # 1. The search box is found on the screen and clicked; nothing is typed before it is seen
        box = self._find_search_box()
        if box is None:
            return _failure(keyword, "no_search_box", "屏幕上没有认出搜索框（写着「搜索」的那一行），已中止，什么也没输入")
        self._click_row(hwnd, box)
        self._sleep(0.3)
        self._combo(hwnd, VK_CONTROL, VK_A)
        self._sleep(0.05)
        self._key(hwnd, VK_BACK)
        self._sleep(0.05)
        self._paste(hwnd, keyword)
        self._sleep(0.8)

        # 2. The network search entry of the dropdown
        entry = _find_row(self._capture_ocr(), *SEARCH_ENTRY_LABELS)
        if entry is None:
            self._dismiss(hwnd)
            return _failure(keyword, "no_search_entry", "搜索结果里没有「网络查找」入口，已中止（没有发出任何申请）")
        self._click_row(hwnd, entry)
        self._sleep(1.2)

        # 3. The profile card
        card = self._capture_ocr()
        card_text = "".join(_clean_text(r.get("t", "")) for r in card)
        risk = _risk_line(card)
        if risk:
            self._dismiss(hwnd)
            return _risk_failure(keyword, risk)
        if any(marker in card_text for marker in NOT_FOUND_MARKERS):
            self._dismiss(hwnd)
            return _failure(keyword, "not_found", f"未找到用户「{keyword}」，请核实微信号或手机号")
        if "发消息" in card_text and any(marker in card_text for marker in ALREADY_FRIEND_MARKERS):
            self._dismiss(hwnd)
            return _failure(keyword, "already_friend", f"用户「{keyword}」已是您的微信好友，无需重复添加")
        add_button = _find_row(card, *ADD_BUTTON_LABELS)
        if add_button is None:
            self._dismiss(hwnd)
            return _failure(keyword, "no_add_button", f"没有找到「{keyword}」的「添加到通讯录」按钮，已中止")
        self._click_row(hwnd, add_button)
        self._sleep(0.8)

        # 4. The application dialog: the greeting is pasted only once it is on the screen
        send_button = _find_row(self._capture_ocr(), *SEND_LABELS, exact=True)
        if send_button is None:
            self._dismiss(hwnd)
            return _failure(keyword, "no_dialog", "没有出现填写附言的申请窗口（对方可能无需验证，或界面不同），请在微信里确认是否已发出")
        if message:
            self._combo(hwnd, VK_CONTROL, VK_A)
            self._sleep(0.05)
            self._paste(hwnd, message)
            self._sleep(0.3)
        self._click_row(hwnd, send_button)
        self._sleep(0.8)

        # 5. The dialog must be gone, or the application did not go out
        if _still_there(self._capture_ocr(), send_button):
            self._dismiss(hwnd)
            return _failure(keyword, "not_sent", "申请窗口还在，申请可能没发出去，请在微信里确认")
        self._dismiss(hwnd)
        return {
            "ok": True,
            "target": keyword,
            "message": f"已成功向「{keyword}」发送好友申请" + (f"（附言：{message}）" if message else ""),
        }

    # ── 三方群: a group of this account and a few contacts (WeChat 4.0) ──

    def create_group(self, members: Iterable[str], *, dry_run: bool = False) -> dict:
        """A WeChat group of this account and ``members``: the names to search in WeChat 4.0's 「发起群聊」 window (her
        chat's name and the people of PRM_GROUP_WITH, src/prm/three_party.py), each of which must be exactly one row of
        the picker's list; at most GROUP_MEMBERS_MAX, none twice.  ``dry_run`` (「先试一下」): everything up to 「完成」
        (each one found and picked, the picked ones read back), then the window is closed and nothing is made.

        Nothing is said in the group and it is not renamed (the bot never speaks in groups; WeChat's chat-info icon has
        no text to read).  Returns ``{"ok": True, "message", "picked"}`` (and ``dry_run``), or ``{"ok": False, "reason",
        "message"}``: invalid / no_ocr / no_window / unsupported / no_picker / not_found / namesake / not_picked / extra
        / no_done / aborted (nothing was made, the window it opened is closed) or not_created / risk / error (「完成」 may
        have been clicked: the message says to look in WeChat).  Names are never logged."""
        names = [" ".join(str(m or "").split()) for m in members or ()]
        keys = [_name_key(n) for n in names]
        if (not names or len(names) > GROUP_MEMBERS_MAX or not all(keys) or len(set(keys)) != len(keys)
                or any(len(n) > MAX_KEYWORD_CHARS for n in names)):
            return _group_failure("invalid", f"要拉进群的人不对：1～{GROUP_MEMBERS_MAX} 个不重复的名字，"
                                             "每个名字里要有字母、数字或汉字")
        if self._ocr is None:
            return _group_failure("no_ocr", "拉群需要屏幕识别（OCR），当前不可用")
        try:
            with self._ui_session() as hwnd:
                if hwnd is None:
                    return _group_failure("no_window", "未找到微信主窗口或无法切到前台，请确保微信已启动")
                if not self._is_wechat4(hwnd):
                    return _group_failure("unsupported", "这台电脑的微信不是 4.0 的界面，机器人只会在 4.0 里拉群：请在微信里手动建")
                try:
                    return self._create_group_wechat4(hwnd, names, dry_run)
                except _Abort as e:
                    logger.warning("create_group stopped: %s", e)
                    return _group_failure("aborted", f"微信窗口状态异常，已中止，没有建群：{e}")
        except Exception:
            # Not an _Abort: a pywin32 error, a window handle gone.  The picker it opened was closed
            # (_create_group_wechat4), the window put back and the focus returned (_ui_session).
            logger.exception("create_group failed")
            return _group_failure("error", "拉群时出错，已中止（详见日志）：请在微信里看一下群建了没有")

    def _create_group_wechat4(self, hwnd: int, members: list[str], dry_run: bool) -> dict:
        """``create_group`` in the window session: the picker (``_open_group_picker_wechat4``), its search box and
        「完成」 or 「取消」 read before anything is typed (「完成」 is greyed out, unread, while nobody is picked), each
        member picked (``_pick_member``), the picked ones read back (every member, nobody else: ``_extra_pick``), then
        「完成」, read now, once and the picker must close.  A try (``dry_run``) stops before 「完成」 and says whether it
        was read (``done_read``).  The picker is closed whenever it stops before that; a step that stops logs the rows
        it read without a name (``_picker_shapes``)."""
        picker, why = self._open_group_picker_wechat4(hwnd)
        if not picker:
            return _group_failure("no_picker", "没打开微信的「发起群聊」窗口，什么也没勾，没有建群" + why)
        try:
            self._focus_window(picker)
            rows = self._capture_ocr(picker)
            box = min((r for r in rows if _is_search_placeholder(r.get("t", ""))),
                      key=lambda r: (r.get("y0", 0.0), r.get("x0", 0.0)), default=None)
            column = _name_column(rows, float(box.get("y1", 0.0))) if box is not None else None
            if logger.isEnabledFor(logging.DEBUG):
                logger.debug("Friend management: 「发起群聊」: as it opened (rows: %s; the list's rows start at %s: the "
                             "names at %s)", _picker_shapes(rows),
                             ", ".join(sorted(f"{float(r.get('x0', 0.0)):.3f}" for r in rows
                                              if _centre(r)[0] < GROUP_SPLIT_X)[:GROUP_SHAPE_ROWS]) or "nothing",
                             "an unknown place" if column is None else f"{column:.3f}")
            # 「完成」 is greyed out while nobody is picked and OCR does not read it (real PC 2026-11-14: read were
            # 「0搜索」「联系人」「发起群聊」「取消」): the search box with 「取消」 is the picker too.  「完成」 itself is
            # read again once everybody is picked, before it is clicked.
            if box is None or (_group_done(rows) is None and _group_cancel(rows) is None):
                logger.info("Friend management: the window that opened does not look like 「发起群聊」 (no 搜索 box, or "
                            "neither 完成 nor 取消 read; read: %s); closed, nothing picked", _picker_landmarks(rows))
                self._close_window(picker)
                return _group_failure("no_picker", "打开的窗口不像「发起群聊」（没认出搜索框和「完成」/「取消」），已关掉，什么也没勾，没有建群")
            for already, member in enumerate(members):
                failure = self._pick_member(picker, box, member, already, column)
                if failure is not None:
                    self._close_window(picker)
                    return failure
            rows = self._capture_ocr(picker)
            if logger.isEnabledFor(logging.DEBUG):
                logger.debug("Friend management: 「发起群聊」: the read-back once everybody is picked (rows: %s)",
                             _picker_shapes(rows, members))
            picked = [r for r in rows if _centre(r)[0] >= GROUP_SPLIT_X]
            wanted = {key for m in members for key in _name_keys(m)}
            missing = [m for m in members if not any(_pick_key(r.get("t")) in _name_keys(m) for r in picked)]
            extra = [r for r in picked if _extra_pick(r, wanted)]
            count = _picked_count(rows)
            if count is not None and count != len(members):
                logger.info("Friend management: 「发起群聊」: the window says %d are picked, %d were (read: %s; rows: %s); "
                            "closed, no group made", count, len(members), _picker_landmarks(rows),
                            _picker_shapes(rows, members))
                self._close_window(picker)
                return _group_failure("extra" if count > len(members) else "not_picked",
                                      f"勾完以后微信显示已选择 {count} 个，应该是 {len(members)} 个，已关掉，没有建群：请在微信里手动建")
            if missing and not extra and count == len(members):
                missing = []                   # their names are not shown there (real PC 2026-11-14): the window's own
                                               # count is right, and each one was checked when she was clicked
            if missing or extra:
                logger.info("Friend management: 「发起群聊」: the picked ones read back are not the members (%d missing, %d "
                            "other row(s) at %s; read: %s; rows: %s); closed, no group made", len(missing), len(extra),
                            [f"{_centre(r)[1]:.2f}" for r in extra[:6]], _picker_landmarks(rows),
                            _picker_shapes(rows, members))
                self._close_window(picker)
                if extra:
                    return _group_failure("extra", "已选的人里除了要拉的，还读到了别的名字，已关掉，没有建群：请在微信里手动建")
                return _group_failure("not_picked", f"已选的人里没读到「{missing[0]}」，已关掉，没有建群")
            done, done_by, seen = _group_done(rows), "text", ""
            if done is None:                   # its text is not read (real PC: never, greyed out or not): by its colour
                done, seen = self._done_by_colour(rows)
                done_by = "colour" if done is not None else ""
            if dry_run:
                self._close_window(picker)
                logger.info("Friend management: 「发起群聊」 tried: %d member(s) found and picked, closed without 完成 "
                            "(完成 %s)", len(members), f"found by its {done_by}" if done is not None else
                            f"NOT found: a real run would stop here; along 取消's line: {seen}; read: "
                            f"{_picker_landmarks(rows)}; rows: {_picker_shapes(rows, members)}")
                return {"ok": True, "dry_run": True, "picked": list(members), "done_read": done is not None,
                        "done_by": done_by,
                        "message": "试过了：「发起群聊」打得开，" + "、".join(f"「{m}」" for m in members)
                                   + "都搜得到、勾得上；没有点「完成」，没有建群"
                                   + ("" if done is not None else "。注意：勾好以后没认出「完成」按钮，真拉的时候会停在这一步，"
                                                                 "请把日志里「Friend management: 「发起群聊」 tried」那一行发回来")}
            if done is None:
                logger.info("Friend management: 「发起群聊」: 完成 was not read after picking, nor found by its colour "
                            "(along 取消's line: %s; read: %s; rows: %s)", seen, _picker_landmarks(rows),
                            _picker_shapes(rows, members))
                self._close_window(picker)
                return _group_failure("no_done", "勾好以后没认出「完成」，已关掉，没有建群")
            if done_by == "colour":
                logger.info("Friend management: 「发起群聊」: 完成 was not read; clicked where the window is green left of "
                            "取消 (%.2f-%.2f of its width)", done["x0"], done["x1"])
            before = self._window_snapshot(hwnd)
            self._click_row(picker, done)                  # ONE click; from here on the group may exist
            for _ in range(30):
                if not self._is_window_visible(picker):
                    break
                self._sleep(0.1)
            if self._is_window_visible(picker):
                risk = _risk_line(self._capture_ocr(picker))
                self._close_window(picker)
                if risk:
                    return _group_failure("risk", f"微信提示「{risk}」，可能是操作太频繁被限制了：群可能没建成，请在微信里看一眼，"
                                                  "先别再加好友、拉群")
                return _group_failure("not_created", "点了「完成」以后「发起群聊」窗口还在：群可能没建成，请在微信里看一眼")
            risk = self._risk_in_new_windows(hwnd, before)
            if risk:
                return _group_failure("risk", f"微信提示「{risk}」，可能是操作太频繁被限制了：群可能没建成，请在微信里看一眼，"
                                              "先别再加好友、拉群")
            logger.info("Friend management: a group of %d member(s) was made in 「发起群聊」", len(members))
            return {"ok": True, "picked": list(members), "message": "群建好了：" + "、".join(f"「{m}」" for m in members)}
        except Exception:                                  # _Abort, or a pywin32 error: the picker is not left open
            self._close_window(picker)
            raise

    def _pick_member(self, picker: int, box: dict, member: str, already: int = 0,
                     column: float | None = None) -> dict | None:
        """One member picked in the 「发起群聊」 window: her name searched (``_search_member``; no row reading as her
        name: the longest part of her name once more, ``_search_token``), the ONE row of the list below the box that
        reads as her whole name (``_name_keys``; ``column``: what was read left of where the list's names start does not
        count, ``_name_of_row``) clicked, then the pick checked: her name read among the picked ones,
        or (the names are not read there: real PC 2026-11-14) the window's own count 「已选择N个联系人」 one more than
        the ``already`` picked before her; neither at the first look: looked at once more (the window may not have
        drawn it yet).  A count that says more, or one that does not fit before she is clicked, stops it.  None when
        picked, else the failure (nothing more is clicked)."""
        keys = _name_keys(member)
        hits, rows, inked, risk = self._search_member(picker, box, member, member, keys, column)
        token = _search_token(member)
        if len(hits) != 1 and not risk and token:
            # Real PC 2026-11-16: 「抖音-<昵称>」 was searched as two words, each with a list of its own (her row can be
            # in both, or in neither as her whole name).  The longest part of her name alone is one list; the row that
            # is clicked still has to read as her whole name, and be the only one.
            logger.info("Friend management: 「发起群聊」: %d row(s) read as the member after her whole name was typed; "
                        "the longest part of it (%d of its %d characters) is searched once more", len(hits), len(token),
                        len(member))
            hits, rows, inked, risk = self._search_member(picker, box, token, member, keys, column)
        if risk:
            return _group_failure("risk", f"微信提示「{risk}」，可能是操作太频繁被限制了，已停止，没有建群：先别再加好友、拉群")
        if not hits:
            logger.info("Friend management: 「发起群聊」: a member's name was not read in the list (%d row(s); read: %s; "
                        "rows: %s; with the green drawn dark: %s)", len(rows), _picker_landmarks(rows),
                        _picker_shapes(rows, [member]), _picker_shapes(inked, [member], column))
            return _group_failure("not_found", f"在「发起群聊」里没搜到「{member}」，没有建群：看看这个微信号的通讯录里"
                                               "是不是叫这个名字")
        if len(hits) > 1:
            logger.info("Friend management: 「发起群聊」: %d rows of the list read as the member's name (rows: %s)",
                        len(hits), _picker_shapes(rows, [member]))
            return _group_failure("namesake", f"「{member}」在「发起群聊」里搜出 {len(hits)} 个同名的，没有勾，没有建群："
                                              "给要拉的那位设一个不重名的备注")
        shown = _picked_count(rows)
        if shown is not None and shown != already:     # somebody is picked that this run did not pick (or one is gone)
            logger.info("Friend management: 「发起群聊」: the window says %d are picked before a member is clicked, %d were "
                        "(rows: %s)", shown, already, _picker_shapes(rows, [member]))
            return _group_failure("extra" if shown > already else "not_picked",
                                  f"勾「{member}」以前微信显示已选择 {shown} 个，应该是 {already} 个，已关掉，没有建群：请在微信里手动建")
        self._click_row(picker, hits[0])
        count = None
        for look in range(2):
            self._sleep(0.5 if not look else 0.6)
            rows = self._capture_ocr(picker)
            if logger.isEnabledFor(logging.DEBUG):
                logger.debug("Friend management: 「发起群聊」: after the click on the member's row (rows: %s)",
                             _picker_shapes(rows, [member]))
            count = _picked_count(rows)
            if count is not None and count > already + 1:
                logger.info("Friend management: 「发起群聊」: the window says %d are picked after one click, %d before it "
                            "(rows: %s)", count, already, _picker_shapes(rows, [member]))
                return _group_failure("extra", f"点了「{member}」以后微信显示已选择 {count} 个（之前是 {already} 个），"
                                               "多勾了别的，已关掉，没有建群：请在微信里手动建")
            if count == already + 1 or any(_centre(r)[0] >= GROUP_SPLIT_X and _pick_key(r.get("t")) in keys
                                           for r in rows):
                return None
        logger.info("Friend management: 「发起群聊」: a member was clicked but neither read among the picked ones nor "
                    "counted (the window's count: %s, %d before her; read: %s; rows: %s)",
                    "none" if count is None else count, already, _picker_landmarks(rows), _picker_shapes(rows, [member]))
        if count is not None:
            return _group_failure("not_picked", f"点了「{member}」，微信显示的已选人数没有变（还是 {count} 个），已关掉，没有建群")
        return _group_failure("not_picked", f"点了「{member}」，已选的人里没读到，已关掉，没有建群")

    def _search_member(self, picker: int, box: dict, typed: str, member: str, keys: frozenset,
                       column: float | None = None) -> tuple:
        """``typed`` (the member's name, or the longest part of it: ``_search_token``) put into the picker's search box
        (clicked where OCR read it before anything was typed; Ctrl+A, Backspace and the paste only while the picker
        itself is in front) and the list below it read, twice at most (it may still be filtering).  Returns the rows
        that read as ``member`` (``keys``: ``_name_keys``; never the line repeating what was typed), the rows of the
        last look, what that look read with the green drawn dark ([] when it was not needed), and WeChat's own warning
        when one shows (nothing more is typed or clicked then).  A look with no such row is read once more with the
        green drawn dark (``_read_inked``): the same picture, the same places; that read says where each word is, and
        what it read left of where the list's names start (``column``, or where most rows of that read start when the
        list as it opened was too short to tell: an avatar read as letters in front of her name, real PC 2026-11-16)
        is left out of a row before it is compared (``_name_of_row``)."""
        self._click_row(picker, box)
        self._sleep(0.2)
        self._combo(picker, VK_CONTROL, VK_A, exact=True)
        self._sleep(0.05)
        self._key(picker, VK_BACK, exact=True)
        self._sleep(0.05)
        self._paste(picker, typed, exact=True)
        self._sleep(0.8)
        top = float(box.get("y1", 0.0))

        def of_her(read: list[dict], names_at: float | None = None) -> list[dict]:
            return [r for r in read if _centre(r)[0] < GROUP_SPLIT_X and float(r.get("y0", 0.0)) >= top
                    and (_pick_key(r.get("t")) in keys or _pick_key(_name_of_row(r, names_at)) in keys)
                    and not _is_query_echo(r, member)]
        hits, rows, inked, names_at = [], [], [], column
        for look in range(2):                          # the list may still be filtering: one more look after a pause
            if look:
                self._sleep(0.8)
            rows, inked = self._capture_ocr(picker), []
            risk = _risk_line(rows)
            if risk:
                return [], rows, [], risk
            hits = of_her(rows)
            if not hits:
                inked = self._read_inked()
                # (the list as it opened was too short to say where names start: this list's own rows may)
                names_at = column if column is not None else _name_column(inked, top)
                hits = of_her(inked, names_at)
            if hits:
                break
        if logger.isEnabledFor(logging.DEBUG):             # tools/friend_admin.py --group-try: every step shown
            logger.debug("Friend management: 「发起群聊」: after the search %d row(s) read as the member%s (rows: %s%s)",
                         len(hits), " (the longest part of her name was typed)" if typed != member else "",
                         _picker_shapes(rows, [member]),
                         f"; read again with the green drawn dark: {_picker_shapes(inked, [member], names_at)}; "
                         f"{_left_of_column(inked, names_at, top)}" if inked else "")
        return hits, rows, inked, ""

    def _read_inked(self) -> list[dict]:
        """The picture of the last capture read once more with everything green drawn dark (``_dark_ink``); [] when the
        engine cannot read a picture again (only the Windows one can) or the read fails."""
        again = getattr(self._ocr, "again", None)
        if again is None:
            return []
        try:
            return again(_dark_ink) or []
        except Exception as e:
            logger.warning("Friend management: the picture could not be read again with the green drawn dark: %s", e)
            return []

    def _done_by_colour(self, rows: list[dict]) -> tuple[dict | None, str]:
        """「完成」 by what it looks like, for a window whose 「完成」 OCR does not read (real PC 2026-11-14, WeChat 4.1:
        not read greyed out, not read with somebody picked either; 「取消」 beside it is): the widest stretch of the
        button's green (``_is_button_green``: the one that can be pressed, not a disabled one's pale green) left of
        「取消」 at 「取消」's height, in the picture the capture that gave ``rows`` took (the engine's ``last_image``),
        at least GROUP_GREEN_MIN wide and green a little above and below too (a button, not a line).  Returns the row to
        click (or None) and what that line of the picture shows, for the log (``_colour_runs``: places and colours)."""
        image = getattr(self._ocr, "last_image", None)
        cancel = _group_cancel(rows)
        if image is None or cancel is None:
            return None, "no picture of the window kept" if image is None else "取消 not read"
        try:
            width, height = image.size
            y = min(height - 1, max(0, int(_centre(cancel)[1] * height)))
            x_from, x_to = int(GROUP_SPLIT_X * width), min(width, int(float(cancel["x0"]) * width))
            line = [image.getpixel((x, y)) for x in range(x_from, x_to)]
            seen = _colour_runs(line, x_from, width)
            runs, start = [], None
            for i, pixel in enumerate([*line, (255, 255, 255)]):
                green = _is_button_green(pixel)
                if green and start is None:
                    start = i
                elif not green and start is not None:
                    runs.append((i - start, start, i))
                    start = None
            if not runs:
                return None, seen
            length, a, b = max(runs)
            middle = x_from + (a + b) // 2
            if length < GROUP_GREEN_MIN * width or not all(
                    _is_button_green(image.getpixel((middle, min(height - 1, max(0, y + dy))))) for dy in (-4, 4)):
                return None, seen
        except Exception as e:                             # (a picture of another shape: no guess is made)
            return None, f"the picture could not be looked at ({type(e).__name__})"
        return {"t": "完成", "x0": (x_from + a) / width, "x1": (x_from + b) / width,
                "y0": float(cancel["y0"]), "y1": float(cancel["y1"])}, seen

    def _open_group_picker_wechat4(self, main_hwnd: int) -> tuple[int | None, str]:
        """WeChat 4.0's 「发起群聊」 window, and when there is none why not (a clause for the operator's message, "" when
        it is found): the (+) menu (``_plus_menu``), its 「发起群聊」 clicked where OCR reads it (a menu read without it
        is closed; one OCR reads nothing of is clicked at the item's place, GROUP_MENU_ITEM_Y; a menu that closed while
        it was read is opened once more and the item clicked at once at the same place in it), then GROUP_PICKER_LOOKS
        looks, 0.1 s apart, for a window that appeared after the click and is not a chat's name: titled exactly one of
        GROUP_PICKER_TITLES (with the item read, a dialog titled plainly 「微信」 / 「Weixin」 too), or showing the
        picker's search box and 「完成」 (``_picker_by_content``).  Nothing new at GROUP_RECLICK_LOOK and the menu still
        open: the item is clicked once more, once.  No picker: one log line says what was seen (``_picker_miss``); an
        add-friend window that opened instead is closed, any other new window is left alone."""
        if sys.platform != "win32":
            return None, ""
        _safe_ensure_default_desktop()
        import win32gui
        before = self._window_snapshot(main_hwnd)
        if before is None:
            return None, "（列不出微信的窗口，什么也没点）"
        menu_hwnd = self._plus_menu(main_hwnd)
        if not menu_hwnd:
            return None, "（点了「+」，菜单没有出来）"
        left, top, right, bottom = win32gui.GetWindowRect(menu_hwnd)
        read_from = time.monotonic()
        rows = self._capture_ocr(menu_hwnd)
        item = _menu_item(rows, *GROUP_MENU_LABELS)
        if item is not None:
            cx, cy = _centre(item)
        elif any(_clean_text(r.get("t", "")) for r in rows):
            logger.info("Friend management: the (+) menu was read without 「发起群聊」 (read: %s); nothing clicked",
                        ", ".join(_label_text(r) for r in rows[:6]))
            self._dismiss(main_hwnd)
            return None, "（「+」菜单里没认出「发起群聊」这一项，什么也没点）"
        else:
            cx, cy = 0.5, GROUP_MENU_ITEM_Y
        reopened = False
        if not self._is_window_visible(menu_hwnd):
            # The menu is a popup: it closes as soon as WeChat loses the focus, and reading it takes a second or two
            # (real PC 2026-11-14: the item was read, the click opened nothing, the menu was gone).  It is opened once
            # more and the item clicked at once at the place it was read at, with nothing read in between: the way
            # 「添加朋友」 is clicked, which works there.
            logger.info("Friend management: the (+) menu closed while it was read (%.1f s): opened once more, the "
                        "item is clicked at the place it was read at", time.monotonic() - read_from)
            reopened = True
            menu_hwnd = self._plus_menu(main_hwnd)
            if not menu_hwnd:
                return None, "（「+」菜单在认字的时候自己关了，再点「+」菜单没有出来，什么也没点）"
            left, top, right, bottom = win32gui.GetWindowRect(menu_hwnd)
        x, y = left + int(cx * max(1, right - left)), top + int(cy * max(1, bottom - top))
        self._foreground(main_hwnd)
        if not self._clicker(x, y):
            return None, "（菜单上的那一项没点上）"
        self._sleep(0.3)
        looked: dict[int, dict] = {}                     # what _picker_by_content read in each new window
        again = False
        for look in range(GROUP_PICKER_LOOKS):
            how = "its title"
            picker = self._find_new_dialog(main_hwnd, before, GROUP_PICKER_TITLES, exclude=(menu_hwnd,))
            if picker is None and item is not None:      # the item was read: a new dialog titled plainly 「微信」 too
                picker = self._find_new_dialog(main_hwnd, before, GENERIC_DIALOG_TITLES, cls=DIALOG_CLASS,
                                               exclude=(menu_hwnd,))
            if picker is None:
                how = "what it shows"
                picker = self._picker_by_content(main_hwnd, before, menu_hwnd, item is not None, looked, look)
            if picker:
                logger.info("Friend management: the 「发起群聊」 window was found by %s at look %d%s", how, look + 1,
                            " (after a second click)" if again else "")
                return picker, ""
            if (look == GROUP_RECLICK_LOOK and not self._new_windows(main_hwnd, before, menu_hwnd)
                    and self._is_window_visible(menu_hwnd)):
                logger.info("Friend management: nothing opened after the click on 「发起群聊」 and the (+) menu is still "
                            "open: clicked once more")
                again = True
                self._foreground(main_hwnd)
                if not self._clicker(x, y):
                    logger.info("Friend management: the second click on 「发起群聊」 was not delivered")
            if look + 1 < GROUP_PICKER_LOOKS:
                self._sleep(0.1)
        return None, self._picker_miss(main_hwnd, before, menu_hwnd, (left, top, right, bottom), item is not None,
                                       again, looked, reopened)

    def _new_windows(self, main_hwnd: int, before: set, menu_hwnd: int) -> list[int]:
        """WeChat's visible windows that were not there before the click (``before``), the (+) menu aside; [] when
        they cannot be listed."""
        try:
            return [h for h in self._process_windows(main_hwnd) if h not in before and h != menu_hwnd]
        except Exception:
            logger.debug("Friend management: WeChat's windows could not be listed", exc_info=True)
            return []

    def _title_kind(self, title: str) -> str:
        """What a window's title is, for the log (never its text: a chat's title is somebody's name): ``empty``,
        ``chat`` (a chat's name), ``generic`` (「微信」 / 「Weixin」), ``known`` (the picker's, one of the add-friend
        dialogs'), else ``other(<n> chars)``."""
        title = str(title or "").strip()
        if not title:
            return "empty"
        if self._is_chat_title(title):
            return "chat"
        if title in GENERIC_DIALOG_TITLES:
            return "generic"
        if title in (*GROUP_PICKER_TITLES, *ADD_DIALOG_TITLES, *APPLY_DIALOG_TITLES, *ACCEPT_DIALOG_TITLES):
            return "known"
        return f"other({len(title)} chars)"

    def _picker_by_content(self, main_hwnd: int, before: set, menu_hwnd: int, generic_ok: bool, looked: dict,
                           look: int) -> int | None:
        """A window that appeared after the click on 「发起群聊」 and shows the picker's search box
        (``_is_search_placeholder``) and 「完成」 (``_group_done``), whatever its title and class: not the menu, at least
        GROUP_PICKER_MIN_PX wide and high, titled neither like a chat nor like one of the add-friend dialogs, nor
        plainly 「微信」 / 「Weixin」 unless the item was read (``generic_ok``; clicked by its place, the add-friend
        window, which some builds title so, may have opened).  Each window is only pictured and read (OCR: nothing is
        clicked, typed or closed), at most GROUP_CONTENT_TRIES times, GROUP_CONTENT_GAP looks apart; ``looked`` keeps
        what was read in it (``_picker_miss`` logs it)."""
        import win32gui
        for h in self._new_windows(main_hwnd, before, menu_hwnd):
            seen = looked.setdefault(h, {"tries": 0, "at": 0, "search": False, "done": False})
            if seen["tries"] >= GROUP_CONTENT_TRIES or (seen["tries"] and look - seen["at"] < GROUP_CONTENT_GAP):
                continue
            try:
                title = str(win32gui.GetWindowText(h) or "").strip()
                cls = str(win32gui.GetClassName(h) or "")
                wl, wt, wr, wb = win32gui.GetWindowRect(h)
            except Exception:                            # gone meanwhile
                continue
            if (wr - wl < GROUP_PICKER_MIN_PX or wb - wt < GROUP_PICKER_MIN_PX
                    or title in (*ADD_DIALOG_TITLES, *APPLY_DIALOG_TITLES, *ACCEPT_DIALOG_TITLES)
                    or (title in GENERIC_DIALOG_TITLES and not generic_ok) or self._is_chat_title(title)):
                continue
            seen["tries"] += 1
            seen["at"] = look
            rows = self._capture_ocr(h)
            seen["search"] = any(_is_search_placeholder(r.get("t", "")) for r in rows)
            seen["done"] = _group_done(rows) is not None
            if seen["search"] and seen["done"]:
                logger.info("Friend management: a new WeChat window (%s, %dx%d, title %s) shows a 搜索 box and 完成: "
                            "taken for 「发起群聊」", cls, wr - wl, wb - wt, self._title_kind(title))
                return h
        return None

    def _picker_miss(self, main_hwnd: int, before: set, menu_hwnd: int, menu_rect: tuple, item_read: bool,
                     again: bool, looked: dict, reopened: bool = False) -> str:
        """No 「发起群聊」 window after the wait: ONE log line with what was seen (the item read or clicked by its place,
        whether the menu had closed while it was read and was opened again (``reopened``),
        a second click, the menu still open at the end, every new window of WeChat's — class, size, kind of title
        (``_title_kind``, never its text), what ``_picker_by_content`` read in it — and from one OCR of the main window
        whether it reads 「发起群聊」, a search box and 完成 / 确定: a picker drawn inside it), then the clause for the
        operator's message.  An add-friend window that opened instead is closed; every other window is left alone."""
        import win32gui
        fresh = self._new_windows(main_hwnd, before, menu_hwnd)
        described, add_friend = [], []
        for h in fresh:
            try:
                title = str(win32gui.GetWindowText(h) or "").strip()
                wl, wt, wr, wb = win32gui.GetWindowRect(h)
                text = f"{win32gui.GetClassName(h)} {wr - wl}x{wb - wt} title {self._title_kind(title)}"
            except Exception:
                described.append("(could not be looked at)")
                continue
            read = looked.get(h) or {}
            if read.get("tries"):
                text += (f" read {read['tries']}x: 搜索 {'yes' if read['search'] else 'no'}, "
                         f"完成 {'yes' if read['done'] else 'no'}")
            described.append(text)
            if title in ADD_DIALOG_TITLES:
                add_friend.append(h)
        menu_open = self._is_window_visible(menu_hwnd)
        rows = self._capture_ocr(main_hwnd)
        main_item = _menu_item(rows, *GROUP_MENU_LABELS) is not None
        main_search = any(_is_search_placeholder(r.get("t", "")) for r in rows)
        main_done = _group_done(rows) is not None
        logger.info("Friend management: no 「发起群聊」 window appeared after the click on 「发起群聊」 (item: %s; the menu "
                    "closed while it was read: %s; second "
                    "click: %s; the (+) menu (%dx%d) still open at the end: %s; new WeChat windows: %s; the main window "
                    "reads 「发起群聊」 %s, a 搜索 box %s, 完成/确定 %s)",
                    "read in the menu" if item_read else "the menu's top item, OCR read nothing of the menu",
                    "yes, opened again" if reopened else "no",
                    "yes" if again else "no", menu_rect[2] - menu_rect[0], menu_rect[3] - menu_rect[1],
                    "yes" if menu_open else "no", "; ".join(described) or "none",
                    "yes" if main_item else "no", "yes" if main_search else "no", "yes" if main_done else "no")
        for h in add_friend:
            logger.info("Friend management: the add-friend window opened instead of 「发起群聊」; closed")
            self._close_window(h)
        did = ("" if item_read else "菜单上的字没认出来，") + ("菜单在认字的时候关过一次、重新打开以后" if reopened else "") + \
              ("点了两次" if again else "点了") + ("「发起群聊」" if item_read else "最上面一项")
        if add_friend:
            return f"（{did}，打开的却是「添加朋友」，已关掉）"
        if menu_open:
            return f"（{did}，菜单没有关）"
        if main_item and main_done:
            return f"（{did}，选人的界面像是开在微信主窗口里，机器人还不会在那里选人）"
        if fresh:
            return f"（{did}，出现了 {len(fresh)} 个认不出的窗口，没有动它们）"
        return f"（{did}以后什么窗口也没出现）"


def _group_done(rows: list[dict]) -> dict | None:
    """The 「发起群聊」 window's 「完成」 (or 确定, a count beside it) as OCR read it: the lowest one."""
    found = [r for r in rows if GROUP_DONE.fullmatch(_label_text(r))]
    return max(found, key=lambda r: r.get("y0", 0.0)) if found else None


def _extra_pick(row: dict, wanted: set) -> bool:
    """A row among the picked ones that is neither a member nor the window's own words (a button, 「已选择…」, a count):
    somebody else would be in the group."""
    key = _pick_key(row.get("t"))
    if not key or key in wanted or key.isdigit():
        return False
    return not any(word in _label_text(row) for word in GROUP_PICKER_WORDS)


class AutoFriendService:
    """Background worker that accepts friend requests without getting in the user's way.

    Every ``interval_sec`` it first looks, silently, whether a red badge has appeared in
    WeChat's rail (``watch``); if nothing changed it does nothing at all.  Only when something
    may be waiting (or the window cannot be pictured) does it need the screen, and then only
    once the user has not touched keyboard or mouse for ``idle_sec`` seconds (``idle_gate``);
    until then it asks again every POSTPONE_RETRY_SEC.  ``full_check_sec`` forces a full check
    even when nothing changed, so a badge that is not recognised delays a request that long at most.

    It accepts at most ``daily_max`` (AUTO_ACCEPT_DAILY_MAX) a day (this computer's calendar day), then
    rests until the next day; what WeChat says when it holds the account back (``AcceptResult.risk``), or
    a request that stays pending STUCK_RUNS checks in a row, pauses it until it is switched on again
    (``enable``: the admin's 自动同意好友 开).  ``notify(text)`` tells the admin (once per day for the cap).
    The day's count and a pause are kept in ``state_path`` (JSON), so a restart does not start over.
    """

    def __init__(
        self,
        friend_manager: FriendManager,
        interval_sec: int = 300,
        enabled: bool = True,
        idle_gate=None,
        idle_sec: float = 0,
        watch: bool = True,
        full_check_sec: float = 900,
        clock: Callable[[], float] = time.monotonic,
        daily_max: int = DAILY_MAX_DEFAULT,
        state_path=None,
        notify: Callable[[str], object] | None = None,
        wall_clock: Callable[[], float] = time.time,
    ):
        self._manager = friend_manager
        self._interval = max(MIN_INTERVAL_SEC, int(interval_sec))
        self._enabled = enabled
        self._idle_gate = idle_gate
        self._idle_sec = max(0.0, float(idle_sec))
        self._watch = watch
        self._full_check_sec = max(0.0, float(full_check_sec))
        self._clock = clock
        self._last_full_check = clock()
        self.postponed = False            # the last tick found the user busy and left it for later
        self._postponed_since: float | None = None
        self._thread: threading.Thread | None = None
        self._stop_event = threading.Event()
        self._state_lock = threading.Lock()
        self._daily_max = max(1, int(daily_max))
        self._state_path = Path(state_path) if state_path else None
        self._notify = notify
        self._wall_clock = wall_clock
        self._day_lock = threading.Lock()
        self._day = self._load_day()

    @property
    def enabled(self) -> bool:
        return self._enabled

    def enable(self) -> None:
        """Switch on (a pause after a risk prompt is lifted: the admin decided); also starts the worker if it
        was never started (the config had it off).  The day's count stays: WeChat counts the day, not us."""
        with self._day_lock:
            if self._day.get("paused") or self._day.get("stuck"):
                self._day["paused"] = None
                self._day["stuck"] = 0
                self._save_day()
        self._enabled = True
        self.start()
        logger.info("AutoFriendService enabled")

    # ── the day's count and a pause (kept in state_path) ───────────────

    def _today(self) -> str:
        return time.strftime("%Y-%m-%d", time.localtime(self._wall_clock()))

    def _load_day(self) -> dict:
        day = {"day": "", "accepted": 0, "cap_told": False, "paused": None, "stuck": 0}
        if self._state_path is not None and self._state_path.is_file():
            try:
                saved = json.loads(self._state_path.read_text(encoding="utf-8"))
                if isinstance(saved, dict):
                    day.update({k: saved[k] for k in day if k in saved})
            except (OSError, ValueError):
                logger.warning("AutoFriendService: %s could not be read; starting the day's count afresh",
                               self._state_path)
        return day

    def _save_day(self) -> None:
        if self._state_path is None:
            return
        try:
            self._state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._state_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._day, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self._state_path)
        except OSError:
            logger.warning("AutoFriendService: %s could not be written", self._state_path, exc_info=True)

    def _roll_day(self) -> None:
        today = self._today()
        if self._day.get("day") != today:
            self._day.update(day=today, accepted=0, cap_told=False)

    def accepted_today(self) -> int:
        with self._day_lock:
            self._roll_day()
            return int(self._day.get("accepted") or 0)

    def status_note(self) -> str:
        """For 查状态 and the switch's answer: where the day stands, or why it is paused."""
        with self._day_lock:
            self._roll_day()
            paused = self._day.get("paused")
            accepted = int(self._day.get("accepted") or 0)
        if paused:
            return f"已暂停：{paused.get('why', '')}；发「自动同意好友 开」恢复"
        if accepted >= self._daily_max:
            return f"今天已自动同意 {accepted} 个，到了上限 {self._daily_max}，明天继续"
        return f"今天已自动同意 {accepted}/{self._daily_max}"

    def paused_why(self) -> str:
        """Why it is paused ("" when it is not); only reads (加百应达人微信 asks before every add, src/prm/friend_adds.py)."""
        with self._day_lock:
            paused = self._day.get("paused")
        return str(paused.get("why") or "已暂停") if isinstance(paused, dict) else ("已暂停" if paused else "")

    def pause(self, why: str, tell: bool = True) -> None:
        """Stop accepting until switched on again (``enable``), also after a restart; ``tell``: the admin hears it."""
        with self._day_lock:
            self._day["paused"] = {"at": self._wall_clock(), "why": str(why)[:200]}
            self._save_day()
        logger.warning("AutoFriendService paused: %s", why)
        if tell:
            self._tell(f"自动同意好友已暂停：{why}。先别再加好友、同意好友，过几个小时再看；"
                       "要恢复自动同意，发「自动同意好友 开」。")

    def _tell(self, text: str) -> None:
        if self._notify is None:
            return
        try:
            self._notify(text)
        except Exception:
            logger.warning("AutoFriendService: the admin could not be told", exc_info=True)

    def _count(self, result) -> None:
        """Add a check's accepts to the day; a risk prompt or a request stuck STUCK_RUNS checks in a row
        pauses; reaching the cap tells the admin (once a day)."""
        risk = getattr(result, "risk", "")
        risk = risk if isinstance(risk, str) else ""
        stuck = getattr(result, "stuck", False) is True
        with self._day_lock:
            self._roll_day()
            self._day["accepted"] = int(self._day.get("accepted") or 0) + len(result)
            self._day["stuck"] = 0 if len(result) or not stuck else int(self._day.get("stuck") or 0) + 1
            stuck_runs = self._day["stuck"]
            self._save_day()
        if risk:
            self.pause(f"微信提示「{risk}」，可能是操作太频繁被限制了")
        elif stuck_runs >= STUCK_RUNS:
            self.pause(f"连续 {STUCK_RUNS} 次点了「接受」申请还在（可能是微信在限制，也可能是界面识别出了问题，详见日志）")
        self._tell_cap()

    def _tell_cap(self) -> None:
        with self._day_lock:
            accepted = int(self._day.get("accepted") or 0)
            if accepted < self._daily_max or self._day.get("cap_told"):
                return
            self._day["cap_told"] = True
            self._save_day()
        logger.info("AutoFriendService: %d accepted today, the daily cap %d: resting until tomorrow",
                    accepted, self._daily_max)
        self._tell(f"自动同意好友：今天已自动同意 {accepted} 个申请，到了每天的上限 {self._daily_max}"
                   "（AUTO_ACCEPT_DAILY_MAX），今天不再自动同意，明天自动继续。还有申请的话可以发「同意好友」手动同意。")

    def disable(self) -> None:
        self._enabled = False
        logger.info("AutoFriendService disabled")

    def start(self) -> None:
        """Start the background worker (no-op if it already runs)."""
        with self._state_lock:
            if self._thread and self._thread.is_alive():
                return
            self._stop_event.clear()
            self._thread = threading.Thread(target=self._run, name="auto-friend-service", daemon=True)
            self._thread.start()
        logger.info("AutoFriendService worker started (interval=%ds, enabled=%s)", self._interval, self._enabled)

    def stop(self) -> None:
        """Stop the background worker."""
        self._stop_event.set()
        with self._state_lock:
            thread, self._thread = self._thread, None
        if thread:
            thread.join(timeout=2.0)

    def run_once(self) -> list[dict]:
        """One tick now (does nothing while disabled); never raises.

        Looks silently first; only a screen-taking check waits for the user to be idle.
        ``postponed`` says whether the tick left a check for later.
        """
        if not self._enabled:
            return []
        with self._day_lock:
            self._roll_day()
            paused = bool(self._day.get("paused"))
            remaining = self._daily_max - int(self._day.get("accepted") or 0)
        if paused:
            return []                          # until the admin switches it on again
        if remaining <= 0:
            self._tell_cap()
            return []                          # the day's cap: the window is not touched
        try:
            if self._watch and not self._full_check_due() and self._manager.look_for_news() == RailWatcher.UNCHANGED:
                self._postponed_since = None
                self.postponed = False
                return []
            if not self._user_is_idle():
                if self._postponed_since is None:
                    self._postponed_since = self._clock()
                    logger.info("AutoFriendService: something may be waiting, but you are at the "
                                "computer; the check waits until you pause for %.0fs", self._idle_sec)
                self.postponed = True
                return []
            if self._postponed_since is not None:
                logger.info("AutoFriendService: you paused after %.0fs; checking now",
                            self._clock() - self._postponed_since)
            self._postponed_since = None
            self.postponed = False
            accepted = self._manager.accept_friend_requests(limit=remaining)
            self._last_full_check = self._clock()
            self._mark_own_input()
        except Exception:
            logger.warning("AutoFriendService: the check failed", exc_info=True)
            return []
        if accepted:
            logger.info("AutoFriendService: accepted %d friend request(s)", len(accepted))
        self._count(accepted)
        return accepted

    def _full_check_due(self) -> bool:
        return self._full_check_sec > 0 and self._clock() - self._last_full_check >= self._full_check_sec

    def _user_is_idle(self) -> bool:
        if self._idle_gate is None or self._idle_sec <= 0:
            return True
        try:
            return self._idle_gate.idle_seconds() >= self._idle_sec
        except Exception as e:
            logger.warning("AutoFriendService: idle time unavailable (%s); not waiting for the user", e)
            return True

    def _mark_own_input(self) -> None:
        """The check's own clicks and keys are not the user: they must not make the user look busy."""
        try:
            if self._idle_gate is not None:
                self._idle_gate.mark_own_input()
        except Exception:
            pass

    def _run(self) -> None:
        # The first tick comes one interval after the start, not while the bot is still starting up.
        wait = self._interval
        while not self._stop_event.wait(wait):
            self.run_once()
            wait = POSTPONE_RETRY_SEC if self.postponed else self._interval
