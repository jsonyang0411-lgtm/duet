"""Two chores in the WeChat window (2026-12-03): opening a picture WeChat has not downloaded yet, and naming a group
nobody named.  Built like 「发起群聊」 (src/wechat/friend_manager.py ``create_group``): the same window session (the
backend's window lock: never while a reply is typed; the idle gate; the window put back, the focus returned), the same
guarded input (nothing typed or clicked unless WeChat — or that very dialog — is in front), nothing clicked that was not
recognised first (OCR, the window's title, class and size), an unrecognised window the click opened closed and the
chore given up, and a log line per step with shapes only (never a name, never a word of a chat).

1. Opening a picture (PRM_OPEN_PICTURES, src/prm/open_pictures.py).  The shop owner, 2026-12-03: 「有时候我发现它能读取
   到图片，有时候又读取不到，必须要我点开」.  WeChat downloads the pictures of a forwarded 聊天记录 only when someone opens
   the record (src/wechat/record_pictures.py; the worker's RECORD_ABSENT_LINE asks the operator to), and a picture
   message's full picture often only once it is opened in the viewer (src/relay/attachments.py takes no thumbnail: the
   draft job then gets a screenshot of the chat, 「（图片没取到）」 for the task stage).  So:

   - ``open_record``: the chat opened by WeChat's search (the send path's own navigation, ``navigate_to_chat``: the
     chat's name, never anything else, typed into the search box), its title read back (OCR: the chat asked for, else
     Esc and nothing more); what opening the chat alone brings is waited for (``present``); the record's card found by
     OCR in the conversation (a row reading the record's title with a 「聊天记录」 row under it, the newest such card:
     only when the record is the chat's newest of that title, ``newest``); the card's title clicked; the window that
     opens recognised (a new window of WeChat's whose title is the record's title or says 聊天记录, or a plain 「微信」 one
     that shows the record's title) — anything else it opened is closed and the chore ends; the files waited for
     (``present``, up to FILE_WAIT_SEC); the viewer closed.
   - ``open_picture``: the chat opened and read back the same way; ``present`` waited for; then the picture's bubble
     found by what it shows: the message's own thumbnail (``thumb``: the backend's file of THAT message, a thumbnail
     allowed) looked for in the conversation pane (``match_picture``: at every size, the places compared exactly, a
     place of its own with the pane's colour around it, clearly better than any other); no thumbnail, no such place,
     two alike: nothing clicked.  The thumbnail's part looked for at the pane's top / bottom edge too; the best place
     cut off (or touching the edge), or none like it: the conversation scrolled a little (PICTURE_NOTCHES,
     PICTURE_SCROLLS_MAX times at most: up for one cut at the top or none seen, down for one cut at the bottom) and
     read again; only a whole place is clicked; the conversation scrolled back down to its newest messages at the end
     (``_leftovers``, WeChat brought in front again for it: ``_front_again``; not done: said in the result).  Real
     PC 2026-12-04: the picture's upper 37 % above the pane; then whole, but a phone screenshot's white bottom ran into
     the background and the scroll bar joined every message: cutting the pane into blocks never found it.  The place
     clicked once; the window that opens (a new window of WeChat's,
     viewer closed (none opened: Esc, nothing more).

2. Naming a group (PRM_GROUP_AUTO_NAME, src/prm/group_auto_name.py).  The shop owner, 2026-12-03: 「这个取名能不能自动
   取名？不然每拉一个新群，我都要手动改一个名字」.  A group nobody named cannot be found by WeChat's search (the send path
   refuses it: GROUP_NO_NAME), so it is opened from the session list: ``name_group``:

   - Ctrl+1 (the chats); the session list read (OCR); the ONE row whose text is the name WeChat makes for a group with no
     name — its members' names joined by 「、」 (``auto_name_fits``: every name in it one of THIS group's members, at
     least two, a last one cut off by 「…」 a beginning of one) — and that no other group with no name could show too
     (``others``: their members); two or more: nothing clicked; none: the list scrolled down and read again (at most
     SCROLL_STEPS_MAX times, only when no other group with no name could show a row reading as its: ``rows_alike``,
     the expected rows compared, not the members shared), none still: nothing clicked;
   - the row clicked; the chat's title read back: that name with the group's member count 「(N)」, else Esc;
   - the chat's 「…」 (its info) clicked where OCR reads it on the title's line (not read: nothing is clicked); the
     panel that opens recognised: 「群聊名称」 read, and at least two of the group's members' names (the panel lists
     them): another group's panel never matches; else Esc;
   - 「群聊名称」's value clicked; a dialog that opens (NAME_DIALOG_TITLES, or a plain 「微信」 one showing 群聊名称)
     or the panel's own field; WeChat's refusal (NAME_REFUSED: only the owner may rename) read: Esc, ``refused``;
   - a try (``dry_run``, tools/friend_admin.py --name-try) stops here: Esc, Esc, nothing typed;
   - Ctrl+A and the name pasted, only while that window is in front; read back: the name in the dialog or next to
     「群聊名称」 in the panel, and NOT in the chat's input box (the bottom of the conversation: it went there, so it is
     cleared, Esc, nothing confirmed, never Enter); then confirmed (the dialog's 确定 read, else Enter into the dialog;
     the panel's field: Enter); a refusal after it read; the panel closed (Esc).
   It counts as named only when WeChat's database says so (the caller reads ``group_name`` back).

Review 2026-12-03 (d1225ed..b64a40e): whatever way a chore ends, the windows it opened and recognised (a viewer, the name
dialog) are closed by WM_CLOSE and Esc goes to the main window (``_leftovers``: a window left open would be taken by the
next send's search); a window it did not recognise is never closed (a call); the picture's viewer is recognised by
title / class / OCR (VIEWER_TITLES, CALL_WORDS), never by its size alone; the screen is read again right before each
click and the thing clicked must be at the same spot (``_click_again``); the 「…」 is clicked only where it is read;
群聊名称's value must be no other row of the panel (PANEL_LABELS) and show no name (NO_NAME_VALUES / the members'
names); the name typed must read back as the field's whole text; a window that appears while typing into the panel stops
it; with SEND_QUIET the quiet session begins before WeChat is activated (``_ui_session``).

Real PC 2026-12-04 (WeChat 4.1, 200 %, Windows OCR), both tries with the bot stopped: (1) the right group opened, its
title read with one latin letter more in its brand, 「％」 for 「%」 and 「（9）」 after it, and was refused: the title is
now judged by ``title_match`` (NFKC, a member count whole or cut off, no case, no space; a slip or two in its latin
letters only, never in a digit or a Han character, only with the title's shape right and only when no other chat of this
account — the backend hands them on, groups and private chats — reads as well); (2) the group to name was not on the
session list's first screen: ``name_group`` scrolls the list down (the mouse wheel over it, SCROLL_STEPS_MAX times at
most, each screen read again, stopping at the end of the list) when no other group with no name could show a row that
reads as its (``rows_alike``: the rows WeChat makes of the members' names compared; the second PC try the same day: all
five groups with no name were the boss, this account and one creator, sharing two members, and sharing was too
strict), and scrolls it back up at the end (``_leftovers``).

Real PC 2026-12-04, try 4: the picture found, clicked, its viewer opened, 「the file did not come」 (the try asked
nothing: tools/friend_admin.py now asks the backend's ``picture_present`` for 12 s at most, and the backend says what
came and where: ``open_chat_picture``'s diagnosis); the scroll back said and not seen; a click on a session row that
changed nothing taken for the wrong chat.  So: before every click and turn of the wheel the window must be in front and
the screen point WeChat's (``_click_row`` / ``_wheel_at`` → ``_point_is_wechats``: ``not_in_front``), the click's point
is in the steps; a session row's click that leaves the title as it was is ``click_no_effect``; the viewer is pictured
once while open (VIEWER_LOOK_SEC, what it says of VIEWER_NOTICES); the scroll back is seen on fresh pictures
(``_scroll_back_down``) or the result says it was not.

Real PC 2026-12-04, try 5: the session row's click (the same helper as the picture's, which worked) at the right
point changed nothing, three pictures alike.  So: each click says the monitor, its work area, the virtual screen and
where the pointer was read back; a point on no work area is not clicked (``off_screen``), a row below the screen is
scrolled up first (``_work_band``); after a row's click the window is read twice (0.4 s, then CLICK_LOOK_AGAIN_SEC
later, each with how long after the click), and when nothing changed and the row is where it was, one slow click more
(``_slow_clicker``: the pointer moved away and back, resting, one press: never a double click).

Real PC 2026-12-04, try 6: the row's click took; the right group's title read with a stray latin letter in front
(「a中中、中中中（3）」): a group with no name is taken with one latin slip when the names (every Han character, every
digit) and the member count are exact and no other group with no name reads so (``auto_name_slips``); the info panel
counts a member's name cut off or with a stray letter (``_member_read``); the 「…」 is found by its picture (three dots,
``_more_by_picture``) when OCR does not read it; each panel step says what it read, where, and where it clicked.

Windows only; WeChat 4 only (the main window's class).  Names are never logged.
"""

from __future__ import annotations

import difflib
import logging
import re
import time
import unicodedata
from contextlib import contextmanager
from typing import Callable, Iterable, Iterator, Optional

from . import friend_manager as fm
from .friend_manager import (DIALOG_CLASS, GENERIC_DIALOG_TITLES, SAME_SPOT, VK_A, VK_BACK, VK_CONTROL, VK_ESCAPE,
                             FriendManager, _Abort, _centre, _clean_text, _is_search_placeholder, _label_text,
                             _name_key, _risk_line, _safe_ensure_default_desktop, _shape, _still_there)

logger = logging.getLogger(__name__)

VK_RETURN = 0x0D
SEARCH_KEY = 0x46                  # Ctrl+F: WeChat's search box
CHAT_TAB = 0x31                   # Ctrl+1: WeChat 4's chats, with the session list
HEADER_Y1 = 0.10                   # the chat's title bar: rows that start above this (of the window's height)
TITLE_JOIN_GAP = 0.05              # two blocks of the title bar closer than this are one title (reader._title_parts)
LIST_X1_MAX = 0.45                 # the session list ends left of this
SCROLL_STEPS_MAX = 3               # name_group: the session list scrolled down this many times at most to find the row
SCROLL_NOTCHES = 6                 # a scroll: this many notches of the mouse wheel over the session list
SLOW_AWAY_PX = 40                  # a slow click (a second try on a session row): the pointer this far above first
SLOW_REST_SEC = 0.3                # … then on the point, resting this long
SLOW_PRESS_SEC = 0.08              # … the button held this long
CLICK_LOOK_AGAIN_SEC = 1.0         # a session row's click that shows nothing: looked at again after this long
WHEEL_DELTA = 120                  # one notch (WM_MOUSEWHEEL)
INPUT_Y0 = 0.72                    # the chat's input box: rows that start below this, left of the panel
LOOK_SEC = 1.0                     # how often ``present`` is asked while waiting
SETTLE_SEC = 2.0                   # what opening the chat alone brings is waited for this long
FILE_WAIT_SEC = 12.0               # after the viewer opened: the files waited for this long
WINDOW_LOOKS = 20                  # a window opened by a click is looked for this many times, 0.1 s apart
WINDOW_MIN_PX = 200                # a viewer is at least this wide and high
RECORD_WORD = "聊天记录"            # a record card's foot, and what its viewer's title says
CARD_REACH = 0.35                  # a card's 「聊天记录」 is at most this far (of the window's height) below its title
CUT_MARKS = ("...", "…", "..", "。。。")
MORE_TEXTS = ("...", "…", "···", "•••", "⋯", "..", "。。。", "·· ·")
NAME_LABELS = ("群聊名称",)
# The other rows of WeChat's group info panel (2026-12-03 review #2): never taken for 群聊名称's value, never clicked
PANEL_LABELS = ("群聊名称", "群公告", "备注", "我在本群的昵称", "群管理", "群二维码", "显示群成员昵称", "消息免打扰",
                "置顶聊天", "保存到通讯录", "折叠该群聊", "查找聊天内容", "清空聊天记录", "退出群聊", "删除并退出", "投诉",
                "群聊邀请确认", "群成员", "添加", "移出", "查看全部群成员", "聊天信息")
NO_NAME_VALUES = ("未命名", "未命名群聊", "")     # what 群聊名称 may show for a group nobody named (or its members' names)
# … and what WeChat 4.1 shows there (real PC 2026-12-05, the first try that reached the panel): the grey hint under the
# label, no name at all.  Read with its punctuation dropped; NO_NAME_HINT_FIT of it is enough (small grey text: OCR may
# slip a character), which no name of a group comes near.
NO_NAME_HINT = "修改后将在群内通知其他成员"
NO_NAME_HINT_FIT = 0.8
# The picture viewer (2026-12-03 review #5): only a window titled so, or titled plainly 「微信」 that shows none of the words
# of a call (a voice / video call window is never taken for it, nor closed); its real title not read on the PC yet
VIEWER_TITLES = ("图片查看", "图片查看器", "图片和视频", "图片", "Image Viewer", "Photo Viewer")
VIEWER_LOOK_SEC = 2.0              # the viewer is pictured this long after it opened when the file did not come yet
# What a viewer may say instead of showing the picture (WeChat's own words; any read is said in the steps)
VIEWER_NOTICES = ("已过期", "过期", "已被清理", "已清理", "已失效", "无法查看", "加载失败", "下载失败", "加载中",
                  "正在加载", "原图")
CALL_WORDS = ("接听", "挂断", "拒绝", "语音通话", "视频通话", "通话中", "邀请你", "等待对方接受", "静音", "免提")
NAME_DIALOG_TITLES = ("修改群聊名称", "群聊名称", "修改群名称", "编辑群聊名称", "修改群名")
NAME_CONFIRM = ("确定", "保存", "完成")
# WeChat 4.1 (real PC 2026-12-06, the owner's screenshot 2026-12-07): Enter in the panel's name field does not rename yet;
# WeChat asks 「修改群聊名称？」 with a green 「修改」 and a grey 「取消」 side by side under it.  The bot never read it:
# the name sat in the field, unconfirmed, until the owner clicked 修改 by hand.  The question is a row whose text, the
# question mark aside, is one of NAME_ASK; its yes is a row reading one of NAME_ASK_YES below it, on the line of a
# 取消 (NAME_ASK_NO), both under the question's span; nothing else is ever clicked for it.
NAME_ASK = ("修改群聊名称", "修改群聊名称吗", "确定修改群聊名称", "确认修改群聊名称", "修改群名称", "修改群名")
NAME_ASK_YES = ("修改", "确定", "确认")
NAME_ASK_NO = ("取消",)
ASK_LINE = 0.03                    # the yes and the 取消 rows' middles at most this far apart (of the window's height)
ASK_REACH = 0.30                   # ... and their line at most this far below the question
NAME_REACH = 0.08                  # 群聊名称's value: a row at most this far below the label (of the window's height)
# What WeChat says when this account may not rename the group (only the owner / admins may: 群管理 → 仅群主或管理员可修改
# 群名称).  Guessed from WeChat's wording, none read on this account yet: read in a text that was not there before the
# click, any of them stops the chore (``refused``: the admin's line about a group with no name stays as it is).
NAME_REFUSED = ("仅群主", "只有群主", "群主或管理员", "群主、管理员", "群主和管理员", "没有权限", "无权修改", "不能修改",
                "无法修改", "不支持修改")
# Real PC 2026-12-05 (try 10, the first that reached the name's field): Esc cancels the field and leaves the panel open;
# the chat's 「…」 clicked once more closes it.  The panel counts as open while this many of its own rows read right of
# PANEL_X0_MIN (it is the window's right fifth).
PANEL_OPEN_MIN = 2
PANEL_X0_MIN = 0.6
SHAPE_WORDS = frozenset(PANEL_LABELS) | {"搜索", "搜索群成员"}     # what a step's rows may show as read in the log
PANEL_MEMBERS_MIN = 2              # the panel shows at least this many of the group's members' names (fewer members: all)
NAME_MAX_CHARS = 30
MORE_DOT_MAX_W = 0.006             # the 「…」 found by its picture: each dot this wide at most (of the window's width)
MORE_DOT_CONTRAST = 60             # … this many greys darker / lighter than the title bar
# match_picture: the conversation pane's places against the message's own thumbnail
MATCH_SIZE = 24                    # both compared at this many pixels a side, grey
MATCH_MAX = 22.0                   # mean difference (0-255) a place may have from the thumbnail at most
MATCH_MARGIN = 6.0                 # the best place is clearly better than the next: by this much
PICTURE_DETAIL_PLACES = 4          # a picture not found: the log names this many of the best places looked at
EDGE_PX = 2                        # a place this close to the pane's top / bottom is cut off by it (match_picture)
PART_MIN_SPREAD = 12               # a thumbnail (or the part of it looked for) showing less than this is not looked for
FIND_CHECKED = 60                  # the coarse places compared exactly, the best first
CLIP_RATIOS = (0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9)   # how much of a picture cut off by an edge is looked for
FIND_WIDTH = 240                   # the pane is searched at this many pixels wide first (coarse), the thumbnail with it
FIND_GRID = 8                      # … the thumbnail sampled on this many points a side there (C-level image sums only)
FIND_STEP = 1.08                   # … at sizes this far apart (the picture's width on the screen is not known)
FIND_MIN_SIDE = 6                  # … its shorter side at least this many coarse pixels
FIND_MAX_WIDTH = 0.6               # … its width at most this much of the pane's, its height at most the pane's
FIND_KEEP = 2                      # … the best places of each size kept for the exact comparison
RING_FAR = 0.04                    # a picture of its own: the pane's colour this far (of its width) around it
RING_MIN_PX = 3                    # … this many pixels at least
RING_SHARE = 0.7                   # … at this share of the ring's points
RING_TOLERANCE = 12                # … within this many greys
PANE_TOP_GAP = 0.015               # the conversation starts this far (of the window's height) under the title's row
PANE_RIGHT = 0.985                 # … and ends here (of the window's width): its scroll bar is no part of it
INPUT_LINE_SAMPLES = 24            # the input box's top border: an even grey row across the pane's width
INPUT_LINE_GAPS = 2                # … these many of its points may differ (a bubble's edge, the cursor)
PICTURE_SCROLLS_MAX = 3            # open_picture: the conversation scrolled this many times at most to show it whole
PICTURE_NOTCHES = 2                # … each time this many notches of the wheel
BACK_CHECKS = 3                    # … then this many more turns of BACK_CHECK_NOTCHES at most to see it at its end
BACK_CHECK_NOTCHES = 3
PICTURE_BACK_EXTRA = 10            # … and at the end scrolled down this many notches more than up (the newest shown)


class _Stopped(Exception):
    """The bot stopped while the chore waited for the user's pause (SEND_QUIET): nothing was done."""


class _Stop(Exception):
    """A chore ends here: ``reason`` for the caller, ``message`` in Chinese for a person, nothing more is done."""

    def __init__(self, reason: str, message: str):
        super().__init__(reason)
        self.reason, self.message = reason, message


def _result(ok: bool, reason: str, message: str, **extra) -> dict:
    return {"ok": ok, "reason": reason, "message": message, **extra}


def _windows() -> bool:
    return fm.sys.platform == "win32"


# ── what the window shows ─────────────────────────────────────────────────────────────────────────────────────────

def list_edge(rows: list[dict]) -> float:
    """Where the session list ends (x, of the window's width): the right of its search box (「搜索」 at the top left);
    0 when there is none (a chat in a window of its own)."""
    boxes = [r for r in rows if float(r.get("y0", 1.0)) < 0.12 and float(r.get("x0", 1.0)) < 0.40
             and _is_search_placeholder(r.get("t", ""))]
    return max((float(r.get("x1", 0.0)) for r in boxes), default=0.0)


def header_title(rows: list[dict]) -> tuple[str, list]:
    """The chat's title as the title bar shows it (``(text, rows)``): the leftmost block right of the session list in
    the band at the top (HEADER_Y1), with the blocks beside it on its line; the 「…」 and the like are no part of it.
    ("", []) when none is read."""
    edge = list_edge(rows)
    top = sorted((r for r in rows if float(r.get("y0", 1.0)) < HEADER_Y1 and float(r.get("x0", 0.0)) > edge + 0.005
                  and _clean_text(r.get("t", "")) not in MORE_TEXTS and not _is_search_placeholder(r.get("t", ""))
                  and _clean_text(r.get("t", ""))), key=lambda r: float(r.get("x0", 0.0)))
    if not top:
        return "", []
    parts = [top[0]]
    for r in top[1:]:
        last = parts[-1]
        if (float(r["x0"]) - float(last["x1"]) < TITLE_JOIN_GAP
                and abs(float(r["y0"]) - float(last["y0"])) < 0.03):
            parts.append(r)
        else:
            break
    return "".join(str(r.get("t", "")) for r in parts).strip(), parts


_COUNT = re.compile(r"^(.*?)\s*[(（]\s*(\d+)\s*(?:人)?\s*[)）]$")
# A member count at the end of a title (after NFKC: the full-width brackets are half-width then), whole or cut off by
# OCR: 「(9)」「(12人)」「(9」「(」 (src/wechat/wcdb_backend.py ``_CUT_COUNT``, the send path's)
_TAIL_COUNT = re.compile(r"\s*\(\s*(?:\d+\s*人?\s*)?\)?\s*$")
NEAR_PER_CHARS = 8                 # one OCR slip in the chat's title allowed per this many characters of its name


def split_count(title: str) -> tuple[str, Optional[int]]:
    """A chat title and the member count after it (「…(3)」), None when it has none."""
    m = _COUNT.match(str(title or "").strip())
    return (m.group(1).strip(), int(m.group(2))) if m else (str(title or "").strip(), None)


def names_chat(title: str, name: str) -> bool:
    """Is a title read off the screen the chat ``name`` (a member count after it allowed; letters, digits and CJK only:
    an emoji or a space OCR does not read does not matter)?"""
    text, _ = split_count(title)
    return bool(_name_key(name)) and _name_key(text) == _name_key(name)


def _title_key(text: str) -> str:
    """A chat's name as OCR reads it back, for ``title_match``: NFKC (full-width letters, digits and signs as half-width:
    「％」 is 「%」), then letters, digits and CJK only, no case (``_name_key``: a sign, an emoji, a space OCR drops or
    adds does not matter)."""
    return _name_key(unicodedata.normalize("NFKC", str(text or "")))


def _cut_count(title: str) -> tuple[str, bool]:
    """``(the title without a member count at its end, whether it had one)``: NFKC first, a count whole or cut off by
    OCR (``_TAIL_COUNT``)."""
    raw = " ".join(unicodedata.normalize("NFKC", str(title or "")).split())
    cut = _TAIL_COUNT.sub("", raw)
    return cut, cut != raw


def _latin(ch: str) -> bool:
    return "a" <= ch <= "z"


def ocr_distance(read: str, want: str, cap: int) -> Optional[int]:
    """How far the key of a title read (``_title_key``) is from a chat name's key in OCR slips, ``cap`` at most (None:
    further, or not reachable): a latin letter added, dropped or read as another latin letter is one slip; every other
    character (a digit, a Han character, any other script) must be there, in its place, as it is — a digit, a Han
    character never slips (two chats differing by a number, 「…25%」 and 「…35%」, or by one Han character, 「小美」 and
    「小米」, are two chats; a letter OCR splits in two, the real PC's brand of six read with a letter more, is one)."""
    if abs(len(read) - len(want)) > cap:
        return None
    big = cap + 1
    previous = [0] * (len(want) + 1)
    for j in range(1, len(want) + 1):
        previous[j] = min(big, previous[j - 1] + 1) if _latin(want[j - 1]) else big
    for i in range(1, len(read) + 1):
        current = [min(big, previous[0] + 1) if _latin(read[i - 1]) else big] + [0] * len(want)
        for j in range(1, len(want) + 1):
            a, b = read[i - 1], want[j - 1]
            same = previous[j - 1] if a == b else (previous[j - 1] + 1 if _latin(a) and _latin(b) else big)
            drop = previous[j] + 1 if _latin(a) else big            # a letter OCR added
            add = current[j - 1] + 1 if _latin(b) else big           # a letter OCR dropped
            current[j] = min(big, same, drop, add)
        previous = current
    return previous[-1] if previous[-1] <= cap else None


def title_match(title: str, name: str, *, is_group: Optional[bool] = None,
                others: Iterable[tuple] = ()) -> tuple[str, int]:
    """Is the chat title read off the screen (after WeChat's search opened a chat) the chat ``name``?  ``(verdict,
    slips)``; the verdicts:

    - ``ok``: it reads as the name (``_title_key``: NFKC, letters, digits and CJK only, no case; a member count at its
      end, whole or cut off, is not part of it);
    - ``near``: it reads as the name with a few OCR slips (``ocr_distance``: latin letters only, at most one per
      NEAR_PER_CHARS characters of the name: none for a name shorter than that), only with the title's shape right
      (a group asked for, ``is_group``: its member count read; a private chat: none read);
    - ``other``: another chat this account has (``others``: ``(name, is_group)``; a group with no name has no name)
      reads as well or better: a group only when the title shows a member count (a private chat's title never does),
      either kind when it shows none (a group's count OCR lost) — never a guess between two chats, also when it reads
      as the name exactly;
    - ``no``: anything else (nothing read, too far, a Han character or a digit not the name's).

    Real PC 2026-12-04 (WeChat 4.1, 200 %, Windows OCR): the group 「<brand of six letters and digits>&<four Han
    characters><two digits>%」 read as 「<seven: a letter more>&<the same four><the same two>％（9）」: ``near``."""
    want = _title_key(name)
    shown, counted = _cut_count(title)
    read = _title_key(shown)
    if not want or not read:
        return "no", 0
    slips = ocr_distance(read, want, len(want) // NEAR_PER_CHARS)
    if slips is None:
        return "no", 0
    if slips and is_group is not None and counted != bool(is_group):
        return "no", slips
    for other, other_group in others or ():
        key = _title_key(other)
        if not key or (counted and other_group is False):
            continue
        theirs = ocr_distance(read, key, slips)
        if theirs is not None and theirs <= slips:
            return "other", slips
    return ("ok" if slips == 0 else "near"), slips


def _facts_said(facts: dict) -> str:
    """``ChatChores._screen_facts`` for the steps: numbers only."""
    def rect(r) -> str:
        return f"({r[0]},{r[1]})-({r[2]},{r[3]})" if r else "none"
    v = facts.get("virtual") or (0, 0, 0, 0)
    return (f"the monitor {rect(facts.get('monitor'))}, its work area {rect(facts.get('work'))}, the virtual screen "
            f"{v[2]}x{v[3]} at ({v[0]},{v[1]})")


def _same_picture(a, b, box: Optional[tuple] = None) -> bool:
    """Do two pictures of the window show the same (``box``: only that part, window pixels)?  False when one is
    missing or they differ in size."""
    if a is None or b is None or a.size != b.size:
        return False
    try:
        from PIL import ImageChops
        if box is not None:
            a, b = a.crop(box), b.crop(box)
        return ImageChops.difference(a.convert("RGB"), b.convert("RGB")).getbbox() is None
    except Exception:
        return False


def _list_middle(listed: list, edge: float) -> float:
    """Where the session list's middle is (x, of the window's width): halfway between where its rows' texts begin and
    end (the rows of the list read: their avatars are left of the texts, the left rail further left); without rows,
    half the list's search word's right edge, never in the left rail (LIST_X1_MAX / 3 at least)."""
    if listed:
        return (min(float(r.get("x0", 0.0)) for r in listed) + max(float(r.get("x1", 0.0)) for r in listed)) / 2
    return max(LIST_X1_MAX / 3, float(edge or 0.0) / 2)


def rows_alike(members: Iterable[str], other: Iterable[str]) -> bool:
    """Could another group with no name (``other``: its members' names) show a session row that reads as this one's
    (``members``)?  WeChat shows a group with no name as its members' names joined by 「、」 (``auto_name_fits``), in an
    order not known here and cut off with 「…」 when long: the two rows can read alike when the names of one group are
    all names of the other (the same names, OCR's way: ``_title_key``, or a slip apart: ``ocr_distance``), either way
    round: the same names, a group of fewer of the same names (its row fits this group), or of more (its row cut off
    may show only these).  Two groups sharing some names and each with one of its own (the shop's: the boss, this
    account and one creator each; real PC 2026-12-04) never read alike: their rows differ in that name."""
    def keys(names) -> set:
        return {k for k in (_title_key(n) for n in names or ()) if k}

    ours, theirs = keys(members), keys(other)
    if not ours or not theirs:
        return False

    def same(a: str, b: str) -> bool:
        return a == b or ocr_distance(a, b, max(len(a), len(b)) // NEAR_PER_CHARS) is not None

    def within(names: set, others: set) -> bool:
        return all(any(same(a, b) for b in others) for a in names)

    return within(ours, theirs) or within(theirs, ours)


def auto_name_fits(text: str, members: Iterable[str]) -> bool:
    """Could ``text`` be the name WeChat makes for a group nobody named whose members are ``members`` (the names this
    account sees them by)?  Its members' names joined by 「、」, cut off with 「…」 when long: every whole part one of
    ``members`` (``_name_key``: no case, no space, no emoji), none twice, at least two parts or one part and the cut, a
    cut last part (GROUP_TOKEN_MIN characters at least) the beginning of one of the others.  Nothing else fits: a word
    of a chat, a name of a group, a single name."""
    keys = {_name_key(m) for m in members if _name_key(m)}
    raw = " ".join(str(text or "").split())
    cut = False
    for mark in CUT_MARKS:
        if raw.endswith(mark):
            raw, cut = raw[:-len(mark)].rstrip(), True
            break
    parts = [p for p in re.split(r"[、,，]", raw)]
    if not keys or not parts or any(not _name_key(p) for p in parts):
        return False
    whole = parts[:-1] if cut else parts
    if any(_name_key(p) not in keys for p in whole) or len({_name_key(p) for p in whole}) != len(whole):
        return False
    if cut:
        last = _name_key(parts[-1])
        if len(last) < fm.GROUP_TOKEN_MIN or not any(k.startswith(last) for k in keys - {_name_key(p) for p in whole}):
            return False
        return len(parts) >= 2
    return len(whole) >= 2


def auto_name_slips(text: str, members: Iterable[str]) -> Optional[int]:
    """How far ``text`` is from a name WeChat makes for a group with no name of these ``members``
    (``auto_name_fits``): 0 when it is one, 1 when it is one with ONE latin letter taken out of it (an OCR slip
    anywhere: a stray letter read in front of the first name, real PC 2026-12-04: 「a中中、中中中（3）」 for 「中中、中中中
    (3)」), None otherwise.  Full and half width alike (NFKC); every other character (Han, digits, the names'
    own letters) exactly as WeChat shows it."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    if auto_name_fits(text, members):
        return 0
    for at, ch in enumerate(text):
        if "a" <= ch.lower() <= "z" and ch.isascii() and auto_name_fits(text[:at] + text[at + 1:], members):
            return 1
    return None


def _member_read(text: str, keys: set) -> str:
    """The member (of ``keys``: ``_name_key``) a row of the info panel reads as: the same, cut off with 「…」 (its
    beginning, two characters at least: the panel cuts long names), or with one stray latin letter OCR added; "" none."""
    raw = " ".join(unicodedata.normalize("NFKC", str(text or "")).split())
    cut = any(raw.endswith(m) for m in CUT_MARKS)
    key = _name_key(raw)
    if not key:
        return ""
    if key in keys:
        return key
    if cut and len(key) >= 2:
        starts = [k for k in keys if k.startswith(key)]
        if len(starts) == 1:
            return starts[0]
    for at, ch in enumerate(key):
        if "a" <= ch <= "z" and key[:at] + key[at + 1:] in keys:
            return key[:at] + key[at + 1:]
    return ""


def _members_read(text: str, keys: set, joined: bool = False) -> set:
    """The members a row of the info panel reads as: the whole row one member (``_member_read``); ``joined`` (a row
    above 群聊名称, where the names stand under the pictures): every member whose name stands in it.  Real PC
    2026-12-05, twice: OCR reads those names as ONE line (「名字 名字 ACE 添加」) and gives a Chinese line with a space
    after every character, so nothing in the text says where one name ends; the one member counted both times was
    this account's own name, read under 我在本群的昵称.  A name of two characters at least, whole; or cut off with
    「…」 (the panel cuts long names): the three characters or more before the mark the beginning of one member only."""
    whole = _member_read(text, keys)
    if whole or not joined:
        return {whole} if whole else set()
    raw = unicodedata.normalize("NFKC", str(text or ""))
    row = _name_key(raw)
    found = {k for k in keys if len(k) >= 2 and k in row}
    marks = sorted(CUT_MARKS, key=len, reverse=True)
    pieces = re.split("|".join(re.escape(m) for m in marks), raw)[:-1]
    for piece in pieces:                                   # (what stands before each 「…」)
        said = _name_key(piece)
        for size in range(min(len(said), max((len(k) for k in keys), default=0)), 2, -1):
            starts = [k for k in keys if k.startswith(said[-size:]) and k != said[-size:]]
            if starts:
                if len(starts) == 1:
                    found.add(starts[0])
                break
    return found


def no_name_hint(text: str) -> bool:
    """Is ``text`` WeChat's hint under 群聊名称 for a group nobody named (NO_NAME_HINT)?"""
    said = "".join(ch for ch in unicodedata.normalize("NFKC", str(text or "")) if ch.isalnum())
    return bool(said) and difflib.SequenceMatcher(None, said, NO_NAME_HINT).ratio() >= NO_NAME_HINT_FIT


def _more_by_picture(image, title_rows: list, height_reach: float = 0.02) -> Optional[dict]:
    """The chat's 「…」 found by its picture when OCR does not read it (an icon: real PC 2026-12-04 shows three dots of
    6 pixels, 6 apart, at the title bar's right end): on the title's line right of the title, the rightmost three
    small dark marks of one size, side by side at even gaps (MORE_DOT_MAX_W of the window's width at most each);
    an OCR-like row of their box, or None.  Never a place guessed: no such three marks, nothing."""
    if image is None or not title_rows:
        return None
    try:
        grey = image.convert("L")
        w, h = grey.size
        cy = _centre(title_rows[0])[1] * h
        y0, y1 = max(0, int(cy - height_reach * h)), min(h, int(cy + height_reach * h) + 1)
        x_from = int(float(title_rows[-1]["x1"]) * w) + 1
        band = grey.crop((x_from, y0, w, y1))
        hist = band.histogram()
        background = max(range(256), key=lambda v: hist[v])
        dark = band.point(lambda v, b=background: 255 if abs(v - b) > MORE_DOT_CONTRAST else 0)
        bw, bh = dark.size
        runs, start = [], None
        for x in range(bw):
            busy = dark.crop((x, 0, x + 1, bh)).getbbox() is not None
            if busy and start is None:
                start = x
            elif not busy and start is not None:
                runs.append((start, x))
                start = None
        if start is not None:
            runs.append((start, bw))
        boxes = []
        for a, b in runs:
            box = dark.crop((a, 0, b, bh)).getbbox()
            if box:
                boxes.append((a, box[1], b, box[3]))
        limit = max(2, int(MORE_DOT_MAX_W * w))
        for k in range(len(boxes) - 3, -1, -1):
            three = boxes[k:k + 3]
            widths = [b[2] - b[0] for b in three]
            heights = [b[3] - b[1] for b in three]
            gaps = [three[1][0] - three[0][2], three[2][0] - three[1][2]]
            if (max(widths) <= limit and max(widths) - min(widths) <= 2 and max(heights) <= 2 * max(widths)
                    and max(abs(b[1] - three[0][1]) for b in three) <= 2 and min(gaps) >= 1
                    and max(gaps) - min(gaps) <= 2 and max(gaps) <= 3 * max(widths)):
                x0, x1 = x_from + three[0][0], x_from + three[2][2]
                yy0, yy1 = y0 + min(b[1] for b in three), y0 + max(b[3] for b in three)
                return {"t": "…", "x0": x0 / w, "x1": x1 / w, "y0": yy0 / h, "y1": yy1 / h}
    except Exception:
        return None
    return None


def record_cards(rows: list[dict], title: str) -> list[dict]:
    """The rows of the record cards in the conversation that show ``title``, top to bottom: a row reading the record's
    title (cut off with 「…」: its beginning, 6 characters at least) right of the session list and above the input box,
    with a row reading exactly 「聊天记录」 under it within CARD_REACH, overlapping it from the left."""
    want = _name_key(title)
    if not want:
        return []
    edge = list_edge(rows)
    foots = [r for r in rows if _label_text(r) == RECORD_WORD]
    titles = []
    for r in rows:
        if float(r.get("x0", 0.0)) <= edge or not HEADER_Y1 <= float(r.get("y0", 0.0)) < INPUT_Y0:
            continue
        raw = " ".join(str(r.get("t", "")).split())
        key = _name_key(raw)
        cut = any(raw.endswith(m) for m in CUT_MARKS)
        if key == want or (cut and len(key) >= 6 and want.startswith(key)):
            titles.append(r)
    found = []
    for f in foots:                                    # (a foot's card is the nearest such title above it)
        above = [r for r in titles if 0 < float(f["y0"]) - float(r["y1"]) <= CARD_REACH
                 and float(r["x0"]) - 0.03 <= float(f["x0"]) <= float(r["x1"])]
        if above:
            nearest = max(above, key=lambda r: float(r["y1"]))
            if nearest not in found:
                found.append(nearest)
    return sorted(found, key=lambda r: float(r.get("y0", 0.0)))


def _pane_box(rows: list[dict], width: int, height: int, image=None) -> Optional[tuple]:
    """The conversation pane in pixels: right of the session list (the title's left edge, a little less), from just
    under the title's row (PANE_TOP_GAP) to the input box's top border (``_input_top``: read off the window's picture;
    INPUT_Y0 when none is seen), left of the scroll bar (PANE_RIGHT).  None when the title is not read.  Real PC
    2026-12-04 (200 %): the pane was taken as y 0.10–0.72 of the window where the conversation is 0.08–0.85."""
    _, title_rows = header_title(rows)
    if not title_rows:
        return None
    left = int(max(0.0, float(title_rows[0]["x0"]) - 0.02) * width)
    top = int(min(HEADER_Y1, max(float(r.get("y1", 0.0)) for r in title_rows) + PANE_TOP_GAP) * height)
    right = max(left + 1, int(PANE_RIGHT * width))
    bottom = _input_top(image, left, right, top) if image is not None else None
    return left, top, right, bottom if bottom else int(INPUT_Y0 * height)


def _input_top(image, left: int, right: int, top: int) -> Optional[int]:
    """The y (window pixels) of the input box's top border: the first row under the middle of the window, inside the
    pane's width, that is one even grey across (all but INPUT_LINE_GAPS of INPUT_LINE_SAMPLES points within 3 of each
    other) and not the pane's own colour; None when none is."""
    try:
        grey = image.convert("L")
        w, h = grey.size
        xs = [left + (right - left) * (k + 1) // (INPUT_LINE_SAMPLES + 1) for k in range(INPUT_LINE_SAMPLES)]
        background = grey.getpixel((xs[len(xs) // 2], max(top, h // 2)))
        for y in range(max(top + 1, h // 2), int(h * 0.97)):
            values = [grey.getpixel((x, y)) for x in xs]
            middle = sorted(values)[len(values) // 2]
            even = sum(1 for v in values if abs(v - middle) <= 3)
            if even >= INPUT_LINE_SAMPLES - INPUT_LINE_GAPS and abs(middle - background) > 6:
                return y
    except Exception:
        return None
    return None


def _difference(a, b) -> float:
    from PIL import ImageChops, ImageStat

    one = a.convert("L").resize((MATCH_SIZE, MATCH_SIZE))
    two = b.convert("L").resize((MATCH_SIZE, MATCH_SIZE))
    return float(ImageStat.Stat(ImageChops.difference(one, two)).mean[0])


def find_picture(image, rows: list[dict], thumb) -> tuple[Optional[dict], str]:
    """Where the conversation shows the picture ``thumb`` (a PIL image: the message's own thumbnail), whole: ``(row,
    why)`` (``match_picture`` without the edge)."""
    box, why, _ = match_picture(image, rows, thumb)
    return box, why


def match_picture(image, rows: list[dict], thumb) -> tuple[Optional[dict], str, Optional[str]]:
    """Where the conversation shows the picture ``thumb`` (a PIL image: the message's own thumbnail): ``(row, why,
    edge)``, ``row`` a box in fractions of the window (as an OCR row: what ``_click_row`` clicks) or None, ``why`` for the
    log (sizes and numbers only), ``edge`` "top" / "bottom" when the best place is the picture cut off by that edge of the
    conversation pane (it is never clicked: the caller scrolls and looks again), else None.

    The thumbnail is looked for, not cut out of the pane (real PC 2026-12-04: a phone screenshot's white bottom ran into
    the light background, the scroll bar joined every message: the picture was no block of its own): the pane and the
    thumbnail in grey, the pane at FIND_WIDTH pixels wide, the thumbnail at every size FIND_STEP apart that fits
    (``_places``: the mean difference on FIND_GRID x FIND_GRID of its points at every place, by image sums), the
    FIND_KEEP best places of each size, and the thumbnail's bottom (top) part at the pane's top (bottom) edge, as much of
    it as CLIP_RATIOS say; then each of those compared exactly as before (``_difference``, around the place and its size
    a little), the same places merged.  The best one counts when it is within MATCH_MAX and MATCH_MARGIN better than the
    best one elsewhere; one at the pane's top or bottom edge (cut off, or touching it) only says where to scroll."""
    if image is None or thumb is None:
        return None, "no picture of the window" if image is None else "no thumbnail", None
    try:
        width, height = image.size
        box = _pane_box(rows, width, height, image)
        if box is None:
            return None, "the chat's title was not read", None
        pane = image.crop(box).convert("L")
        picture = thumb.convert("L")
        found, sizes = _find_places(pane, picture)
    except Exception as e:                                  # (a picture of another shape: no guess is made)
        return None, f"the window's picture could not be looked at ({type(e).__name__})", None
    seen = ", ".join(f"{d:.1f}" + (f" (cut at the {e})" if e else "") for d, _, e in found[:4]) or "nothing"
    detail = (lambda: _picture_detail((width, height), box, picture.size, sizes, found))
    if not found or found[0][0] > MATCH_MAX:
        return None, f"no place of the conversation is the picture (differences: {seen}); {detail()}", None
    if len(found) > 1 and found[1][0] - found[0][0] < MATCH_MARGIN:
        return None, f"two places of the conversation look like the picture (differences: {seen}); {detail()}", None
    if found[0][2]:
        return None, (f"the picture is cut off at the {found[0][2]} of the conversation (differences: {seen}); "
                      f"{detail()}"), found[0][2]
    x0, y0, x1, y1 = found[0][1]
    left, top = box[0], box[1]
    return ({"t": "", "x0": (left + x0) / width, "x1": (left + x1) / width, "y0": (top + y0) / height,
             "y1": (top + y1) / height}, f"found (difference {found[0][0]:.1f}; others: {seen})", None)


def _find_places(pane, picture) -> tuple[list, int]:
    """``([(difference, (x0, y0, x1, y1) in the pane, edge or None)], sizes looked at)``: the places of the pane (grey)
    that could be the picture (grey), best first, one a place (``_same_place``), each compared exactly
    (``_difference``); ``edge`` when it is at the pane's top / bottom edge (cut off by it, or touching it)."""
    from PIL import Image

    pw, ph = pane.size
    tw, th = picture.size
    if pw < 8 or ph < 8 or tw < 2 or th < 2:
        return [], 0
    f = min(1.0, FIND_WIDTH / pw)
    coarse = pane.resize((max(8, round(pw * f)), max(8, round(ph * f))), Image.BOX)
    cw, chh = coarse.size
    aspect = tw / th
    guesses = []                                        # (coarse difference, x, y, w, h, edge, part) coarse pixels
    sizes = 0
    w = float(max(FIND_MIN_SIDE, FIND_MIN_SIDE * aspect))
    while w <= cw * FIND_MAX_WIDTH:
        h = w / aspect
        iw, ih = int(round(w)), int(round(h))
        if min(iw, ih) >= FIND_MIN_SIDE:
            small = picture.resize((iw, ih), Image.BOX)
            if ih <= chh and _spread(small) >= PART_MIN_SPREAD:
                sizes += 1
                for d, x, y in _places(coarse, small, None, FIND_KEEP):
                    guesses.append((d, x, y, iw, ih, None, 1.0))
            for ratio in CLIP_RATIOS:                   # (cut off: a part of it at the top / bottom edge)
                part = max(FIND_MIN_SIDE // 2, int(round(ih * ratio)))
                if part > chh or part >= ih:
                    continue
                for edge, crop in (("top", small.crop((0, ih - part, iw, ih))), ("bottom", small.crop((0, 0, iw, part)))):
                    if _spread(crop) < PART_MIN_SPREAD:
                        continue                        # (a part that shows nothing: the background would match it)
                    for d, x, y in _places(coarse, crop, edge, 1):
                        guesses.append((d, x, y, iw, part, edge, ratio))
        w *= FIND_STEP
    guesses.sort(key=lambda g: g[0])
    distinct: list = []                                 # (the same coarse place at about one size: once, its best)
    for g in guesses:
        here = (g[1], g[2], g[1] + g[3], g[2] + g[4])
        if not any(o[5] == g[5] and abs(o[3] - g[3]) <= 0.1 * g[3] and abs(o[4] - g[4]) <= 0.1 * g[4]
                   and _same_place(here, (o[1], o[2], o[1] + o[3], o[2] + o[4])) for o in distinct):
            distinct.append(g)
        if len(distinct) >= FIND_CHECKED:
            break
    guesses = distinct
    histogram = pane.histogram()
    background = max(range(256), key=lambda v: histogram[v])
    found: list = []
    for d, x, y, iw, ih, edge, ratio in guesses:
        exact = _exact(pane, picture, (x / f, y / f, (x + iw) / f, (y + ih) / f), edge, ratio)
        if exact is None:
            continue
        diff, (x0, y0, x1, y1) = exact
        if edge is None and (y0 <= EDGE_PX or y1 >= ph - EDGE_PX):
            edge = "top" if y0 <= EDGE_PX else "bottom"          # (touching the edge: maybe cut off, never clicked)
        if not _ringed(pane, (x0, y0, x1, y1), edge, background):
            continue                                             # (a part of something bigger: no picture of its own)
        place = (diff, (x0, y0, x1, y1), edge)
        same = [i for i, other in enumerate(found) if _same_place(other[1], place[1])]
        if same:
            if all(diff < found[i][0] for i in same):
                found = [o for i, o in enumerate(found) if i not in same] + [place]
            continue
        found.append(place)
    found.sort(key=lambda p: p[0])
    return found, sizes


def _places(coarse, template, edge: Optional[str], keep: int) -> list:
    """The ``keep`` best places of ``template`` in ``coarse`` (both grey, the same scale): ``[(mean difference, x, y)]``
    on FIND_GRID x FIND_GRID of its points, every place (``edge`` "top": only at y 0; "bottom": only at the bottom),
    by image sums alone (no numpy in the packaged bot: build.spec excludes it): for each point, the pane shifted under
    it, its difference from the point's grey, the differences averaged two by two."""
    from PIL import Image, ImageChops

    cw, ch = coarse.size
    tw, th = template.size
    ow = cw - tw + 1
    if ow < 1 or th > ch:
        return []
    if edge == "top":
        y_from, oh = 0, 1
    elif edge == "bottom":
        y_from, oh = ch - th, 1
    else:
        y_from, oh = 0, ch - th + 1
    points = sorted({(min(tw - 1, int((i + 0.5) * tw / FIND_GRID)), min(th - 1, int((j + 0.5) * th / FIND_GRID)))
                     for i in range(FIND_GRID) for j in range(FIND_GRID)})
    layers, flat = [], {}
    for i, j in points:
        t = template.getpixel((i, j))
        if t not in flat:
            flat[t] = Image.new("L", (ow, oh), t)
        layers.append(ImageChops.difference(coarse.crop((i, y_from + j, i + ow, y_from + j + oh)), flat[t]))
    while len(layers) > 1:
        nxt = [ImageChops.add(layers[k], layers[k + 1], scale=2.0) for k in range(0, len(layers) - 1, 2)]
        if len(layers) % 2:
            nxt.append(layers[-1])
        layers = nxt
    acc = layers[0]
    out = []
    for _ in range(keep):
        low = acc.getextrema()[0]
        if low >= 255:
            break
        hit = acc.point(lambda v, low=low: 255 if v <= low else 0).getbbox()
        if not hit:
            break
        cut = acc.crop(hit)
        index = cut.tobytes().index(int(low))
        x, y = hit[0] + index % cut.size[0], hit[1] + index // cut.size[0]
        out.append((float(low), x, y_from + y))
        acc.paste(255, (max(0, x - tw // 2), max(0, y - th // 2), min(ow, x + tw // 2 + 1), min(oh, y + th // 2 + 1)))
    return out


def _exact(pane, picture, guess: tuple, edge: Optional[str], ratio: float) -> Optional[tuple]:
    """The exact comparison of a coarse place (``guess``: x0, y0, x1, y1 in pane pixels; ``edge`` for a picture cut
    off by the pane's top / bottom): ``(difference, box)``, the least ``_difference`` with the thumbnail (cut off: with
    the part of it the pane shows: its bottom when cut at the top, as much of it as the box's height is of the
    picture's at that width), the place moved a little one way after the other (the picture's end in the pane for a cut
    one: real PC 2026-12-04, 63 % of it shown, 60 % or 70 % compared did not match), then its size; None when nothing
    fits, or when the place shows much less than the thumbnail (``_spread``: the pane's own colour is no picture)."""
    pw, ph = pane.size
    tw, th = picture.size
    x0, y0, x1, y1 = guess
    step = max(1.0, (x1 - x0) / 24)

    def judge(x: float, y: float, w: float, end: float) -> Optional[tuple]:
        """The place at x of width w: whole at y (``end`` unused), or cut off with its far end at ``end``."""
        full = w * th / tw
        if edge is None:
            box = (int(round(x)), int(round(y)), int(round(x + w)), int(round(y + full)))
            part = picture
        else:
            shown = (end if edge == "top" else ph - end) / max(1.0, full)
            if not 0.2 <= shown <= 1.0:
                return None
            box = (int(round(x)), 0, int(round(x + w)), int(round(end))) if edge == "top" else \
                (int(round(x)), int(round(end)), int(round(x + w)), ph)
            cut = max(1, min(th, int(round(th * shown))))
            part = picture.crop((0, th - cut, tw, th)) if edge == "top" else picture.crop((0, 0, tw, cut))
        if box[0] < 0 or box[1] < 0 or box[2] > pw or box[3] > ph or box[2] - box[0] < 4 or box[3] - box[1] < 4:
            return None
        region = pane.crop(box)
        if _spread(region) < 0.5 * _spread(part):
            return None
        return _difference(region, part), box

    w = x1 - x0
    end = y1 if edge == "top" else y0 if edge == "bottom" else 0.0
    best = judge(x0, y0, w, end)
    moves = ([("y", d) for d in (-step, step)] if edge is None else
             [("end", d * step / 2) for d in (-4, -3, -2, -1, 1, 2, 3, 4)])
    moves += [("x", -step), ("x", step), ("w", -0.04 * w), ("w", -0.02 * w), ("w", 0.02 * w), ("w", 0.04 * w)]
    for _ in range(2):                                  # (one way after the other, twice over)
        for what, d in moves:
            nx, ny, nw, ne = x0, y0, w, end
            if what == "x":
                nx += d
            elif what == "y":
                ny += d
            elif what == "end":
                ne += d
            else:
                nx, nw = nx - d / 2, nw + d
            tried = judge(nx, ny, nw, ne)
            if tried is not None and (best is None or tried[0] < best[0]):
                best, (x0, y0, w, end) = tried, (nx, ny, nw, ne)
    return best


def _spread(image) -> float:
    """How much a grey picture shows: the standard deviation of its greys."""
    from PIL import ImageStat
    return float(ImageStat.Stat(image).stddev[0])


def _ringed(pane, box: tuple, edge: Optional[str], background: int) -> bool:
    """Is the place ``box`` a picture of its own: the pane's colour around it (RING_SHARE of the points of a ring
    RING_FAR of its width outside it, at least RING_MIN_PX, within RING_TOLERANCE greys of ``background``), the side
    at the pane's ``edge`` and the sides outside the pane not looked at?  A part of a bigger picture never is."""
    pw, ph = pane.size
    x0, y0, x1, y1 = box
    far = max(RING_MIN_PX, int(RING_FAR * (x1 - x0)))
    points = []
    step = max(1, (y1 - y0) // 24)
    for x in (x0 - far, x1 - 1 + far):
        if 0 <= x < pw:
            points += [(x, y) for y in range(max(0, y0), min(ph, y1), step)]
    step = max(1, (x1 - x0) // 24)
    for y, side in ((y0 - far, "top"), (y1 - 1 + far, "bottom")):
        if 0 <= y < ph and edge != side:
            points += [(x, y) for x in range(max(0, x0), min(pw, x1), step)]
    if not points:
        return True
    near = sum(1 for p in points if abs(pane.getpixel(p) - background) <= RING_TOLERANCE)
    return near >= RING_SHARE * len(points)


def _same_place(a: tuple, b: tuple) -> bool:
    """Two boxes of the pane are one place: they overlap by half the smaller one or more."""
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return False
    smaller = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return w * h >= 0.5 * max(1, smaller)


def _picture_detail(window: tuple, pane: tuple, thumb: tuple, sizes: int, found: list) -> str:
    """For the log of a picture not found (``match_picture``), numbers only: the thumbnail's size and shape, the
    window's size and the pane's place, how many sizes were searched and how many places compared, the
    PICTURE_DETAIL_PLACES best of those (difference, size, where in the pane, the edge that cuts it) and the thresholds."""
    pw, ph = max(1, pane[2] - pane[0]), max(1, pane[3] - pane[1])

    def where(b: tuple) -> str:
        x0, y0, x1, y1 = b
        return f"{x1 - x0}x{y1 - y0}@({x0 / pw:.2f},{y0 / ph:.2f})"

    tw, th = thumb
    cut = sum(1 for item in found if item[2])
    parts = [f"thumbnail {tw}x{th} (shape {tw / max(1, th):.2f})", f"window {window[0]}x{window[1]}",
             f"pane {pw}x{ph} at ({pane[0]},{pane[1]})", f"{sizes} size(s) searched, {len(found)} place(s) compared, "
             f"{cut} at the pane's top or bottom"]
    for n, item in enumerate(found[:PICTURE_DETAIL_PLACES], 1):
        parts.append(f"#{n} {item[0]:.1f} {where(item[1])}" + (f" at the {item[2]}" if item[2] else ""))
    parts.append(f"wanted {MATCH_MAX:.0f} at most and {MATCH_MARGIN:.0f} better than the second")
    return "; ".join(parts)


def name_ask(rows: list[dict]) -> tuple[Optional[dict], Optional[dict]]:
    """``(question, yes)``: WeChat's 「修改群聊名称？」 among the OCR rows (NAME_ASK) and its 修改 button (NAME_ASK_YES:
    below the question, at most ASK_REACH, with a 取消 on its line, both reaching under the question's span); the
    question read without such a button: ``(question, None)``; no question: ``(None, None)``.  The panel's own label
    「群聊名称」 is never the question (no 修改 in it)."""
    def cy(r):
        return (float(r.get("y0", 0.0)) + float(r.get("y1", 0.0))) / 2

    asks = [r for r in rows if _label_text(r).rstrip("?？").rstrip("吗") in NAME_ASK
            or _label_text(r).rstrip("?？") in NAME_ASK]
    if not asks:
        return None, None
    ask = asks[0]
    left, right = float(ask["x0"]) - 0.25, float(ask["x1"]) + 0.25
    under = [r for r in rows if r is not ask and 0 < cy(r) - float(ask["y1"]) <= ASK_REACH
             and float(r["x1"]) >= left and float(r["x0"]) <= right]
    noes = [r for r in under if _label_text(r) in NAME_ASK_NO]
    yeses = [r for r in under if _label_text(r) in NAME_ASK_YES
             and any(abs(cy(r) - cy(no)) <= ASK_LINE for no in noes)]
    return ask, (min(yeses, key=cy) if yeses else None)


def _refusal(rows: list[dict], seen=frozenset()) -> str:
    """WeChat refusing the rename (NAME_REFUSED) in a row that was not there before (``seen``: cleaned texts)."""
    for r in rows or []:
        text = _clean_text(r.get("t", ""))
        if text and text not in seen and any(marker in text for marker in NAME_REFUSED):
            return " ".join(str(r.get("t", "")).split())[:60]
    return ""


def _shapes(rows: list[dict], names: Iterable[str] = ()) -> str:
    """Every row for the log with no name in it: a row that is one of the window's own words and nothing else
    (SHAPE_WORDS; a stray first character allowed: the search box's glass reads as 「0」) as read, any other row as its
    shape (``_shape``), each with L / R and where it is, GROUP_SHAPE_ROWS at most.  Real PC 2026-12-05: with the group
    picker's words (a row *holding* 「群聊」 printed as read) WeChat's own line 「"…"邀请你和"…"加入了群聊」 went into
    the log with its two names."""
    out = []
    for r in rows[:fm.GROUP_SHAPE_ROWS]:
        label = _label_text(r)
        text = label if label in SHAPE_WORDS or label[1:] in SHAPE_WORDS else _shape(_clean_text(r.get("t", "")))
        x, y = _centre(r)
        out.append(f"{'L' if x < fm.GROUP_SPLIT_X else 'R'} {text}@({x:.2f},{y:.2f})")
    more = len(rows) - fm.GROUP_SHAPE_ROWS
    return "; ".join(out) + (f"; and {more} more" if more > 0 else "") if out else "no row"


def _panel_open(rows: list[dict]) -> bool:
    """The group's info panel shows: PANEL_OPEN_MIN of its own rows (PANEL_LABELS) read right of the conversation."""
    return len({_label_text(r) for r in rows or [] if _label_text(r) in PANEL_LABELS
                and float(r.get("x0", 0.0)) >= PANEL_X0_MIN}) >= PANEL_OPEN_MIN


class ChatChores(FriendManager):
    """``open_record`` / ``open_picture`` / ``name_group`` in the WeChat window (the module's docstring).  Made like the
    friend manager it is (the same window controller, OCR engine and the backend's window lock): ``from_manager``.
    Each returns ``{"ok", "reason", "message", "steps"}`` (``steps``: what was done, for a try's output) and never
    raises."""

    @classmethod
    def from_manager(cls, manager: FriendManager) -> "ChatChores":
        chores = cls.__new__(cls)
        chores.__dict__.update(manager.__dict__)
        return chores

    # ── the session every chore runs in ────────────────────────────────────────────────────────────────────────

    @contextmanager
    def _ui_session(self) -> Iterator[Optional[int]]:
        """The friend manager's window session, with SEND_QUIET's quiet session begun first, under the window lock and
        after the user's pause (review 2026-12-03 #9: the activation then takes the key-free path, as a send's does):
        ``_quiet_begin`` before the window is looked for, ``_quiet_end`` after it was put back.  The bot stopping while
        it waited: _Stopped (nothing is done)."""
        _safe_ensure_default_desktop()
        with self._ui_lock:
            if getattr(self, "_idle_gate", None) is not None:
                try:
                    self._idle_gate.wait()
                except Exception:
                    pass
            quiet = self._quiet_begin()
            if quiet is False:
                raise _Stopped()
            try:
                window = self._window
                hwnd = window.find_hwnd(force=True) if window is not None else None
                if not hwnd:
                    logger.warning("Window chores: the WeChat window was not found")
                    yield None
                    return
                snapshot = window._capture_window_state(hwnd)
                previous = self._foreground_window()
                try:
                    if window._activate_for_send(hwnd):
                        yield hwnd
                    else:
                        logger.warning("Window chores: WeChat could not be brought to the front")
                        yield None
                finally:
                    try:
                        window._restore_window_state(snapshot, hwnd)
                    except Exception as e:
                        logger.warning("Window chores: the WeChat window could not be put back: %s", e)
                    self._return_focus(previous)
            finally:
                self._quiet_end(quiet)

    def _chore(self, what: str, run: Callable[[int, list], dict]) -> dict:
        """One chore in the window session.  WeChat's windows are listed first; whatever way the chore ends (done, a
        stop, an _Abort, an error), the windows it opened and recognised as its own that are still there are closed
        (``_leftovers``: a viewer or a name dialog left open would be taken by the next send's search for the chat), and
        Esc goes to the main window when it is in front."""
        steps: list = []
        if self._ocr is None:
            return _result(False, "no_ocr", "需要屏幕识别（OCR），当前不可用", steps=steps)
        if not _windows():
            return _result(False, "unsupported", "只在 Windows 的微信上做", steps=steps)
        self._mine: set = set()
        self._viewer_seen: dict = {}
        self._steps = steps                            # (``_click_row`` writes its click point there)
        self._scrolled = 0                             # notches the session list was scrolled down (``_scroll_list``)
        self._convo_moved, self._convo_up = False, 0   # the conversation scrolled (``_scroll_conversation``)
        self._band = None                              # the part of the window on the screen (``_work_band``)
        try:
            with self._ui_session() as hwnd:
                if hwnd is None:
                    return _result(False, "no_window", "未找到微信主窗口或无法切到前台", steps=steps)
                if not self._is_wechat4(hwnd):
                    return _result(False, "unsupported", "这台电脑的微信不是 4.0 的界面", steps=steps)
                start = self._window_snapshot(hwnd)
                if start is None:
                    return _result(False, "no_windows", "列不出微信的窗口，什么都没做", steps=steps)
                self._unrestored = []
                try:
                    res = {**run(hwnd, steps), "steps": steps}
                except _Stop as stop:
                    res = _result(False, stop.reason, stop.message, steps=steps)
                except _Abort as e:
                    res = _result(False, "aborted", f"微信窗口状态异常，已中止：{e}", steps=steps)
                finally:
                    self._leftovers(hwnd, start, steps)
                if self._unrestored:                   # (said in the result too, not only in the log: PC 2026-12-04)
                    res["message"] = f"{res.get('message') or ''}（另外：{'；'.join(self._unrestored)}）"
                    res["restored"] = False
                logger.log(logging.WARNING if res.get("reason") == "aborted" else logging.INFO,
                           "Window chores: %s: %s (steps: %s)", what, res.get("reason"), ", ".join(steps))
                return res
        except _Stopped:
            return _result(False, "stopped", "机器人在停，什么都没做", steps=steps)
        except Exception:
            logger.exception("Window chores: %s failed (steps: %s)", what, ", ".join(steps))
            return _result(False, "error", "出错了，已中止（详见日志）", steps=steps)

    def _leftovers(self, hwnd: int, start: set, steps: list) -> None:
        """At the end of every chore (review 2026-12-03 #1, #5): each window of WeChat's that was not there at its start
        and that the chore recognised as its own (a viewer, a name dialog: ``_mine``) still there is closed by
        WM_CLOSE (``_post_close``: no focus needed, no key); a new window it did not recognise (a call, anything else)
        is never closed, only counted in the log; then Esc to the main window when it is in front.  Never raises."""
        try:
            fresh = [h for h in self._process_windows(hwnd) if h not in start]
        except Exception:
            fresh = []
        closed = [h for h in fresh if h in self._mine]
        for h in closed:
            self._post_close(h)
        others = len(fresh) - len(closed)
        if closed or others:
            steps.append(f"at the end: {len(closed)} window(s) of the chore closed, {others} other new window(s) "
                         "left alone")
        try:
            if self._window._foreground_matches(hwnd):
                self._key(hwnd, VK_ESCAPE, exact=True)
        except Exception:
            pass
        if getattr(self, "_convo_moved", False):       # (the conversation back at its newest messages, as it was)
            down, self._convo_moved, self._convo_up = getattr(self, "_convo_up", 0) + PICTURE_BACK_EXTRA, False, 0
            try:
                if not self._front_again(hwnd, steps):
                    steps.append("at the end: the conversation NOT scrolled back down (WeChat not in front)")
                    self._unrestored.append("聊天停在往上翻过的地方，没能翻回最新的消息（微信切不到最前面）")
                else:
                    self._scroll_back_down(hwnd, down, steps)
            except Exception:
                steps.append("at the end: the conversation could not be scrolled back down")
                self._unrestored.append("聊天停在往上翻过的地方，没能翻回最新的消息")
        if getattr(self, "_scrolled", 0):              # (the session list put back as it was: scrolled up again)
            notches, self._scrolled = self._scrolled, 0
            try:
                if not self._front_again(hwnd, steps):
                    steps.append("at the end: the session list NOT scrolled back (WeChat not in front)")
                    self._unrestored.append("聊天列表停在往下翻过的地方，没能翻回去（微信切不到最前面）")
                    return
                self._scroll_list(hwnd, getattr(self, "_list_x", 0.15), notches)
                steps.append(f"at the end: the session list scrolled back up ({notches} notches)")
            except Exception:
                steps.append("at the end: the session list could not be scrolled back")
                self._unrestored.append("聊天列表停在往下翻过的地方，没能翻回去")

    def _scroll_back_down(self, hwnd: int, down: int, steps: list) -> None:
        """The conversation scrolled back down ``down`` notches and that seen on fresh pictures of the window (real PC
        2026-12-04: 「scrolled back down (12 notches)」 was said and the conversation stayed up): it moved (its pane is
        not as before), then BACK_CHECK_NOTCHES more until nothing moves (its newest messages: BACK_CHECKS times at
        most).  The steps say what was seen; not seen to move: said in the result too (``_unrestored``)."""
        fx, fy = self._convo_point
        self._capture_ocr(hwnd)
        before = getattr(self._ocr, "last_image", None)
        self._wheel_at(hwnd, fx, fy, -down)
        rows = self._capture_ocr(hwnd)
        now = getattr(self._ocr, "last_image", None)
        box = _pane_box(rows, *now.size, now) if now is not None else None
        moved = before is not None and now is not None and not _same_picture(before, now, box)
        newest = False
        for _ in range(BACK_CHECKS):
            self._wheel_at(hwnd, fx, fy, -BACK_CHECK_NOTCHES)
            self._capture_ocr(hwnd)
            later = getattr(self._ocr, "last_image", None)
            if later is None or now is None:
                break
            if _same_picture(now, later, box):
                newest = True
                break
            moved, now = True, later
        if moved and newest:
            steps.append(f"at the end: the conversation scrolled back down ({down} notches): verified, it moved and "
                         "is at its newest messages")
        elif moved:
            steps.append(f"at the end: the conversation scrolled back down ({down} notches): it moved, its end "
                         f"not seen after {BACK_CHECKS} more")
            self._unrestored.append("聊天往下翻回去了，但没看到翻到最新的消息")
        else:
            steps.append(f"at the end: the conversation scrolled back down ({down} notches): could not verify, the "
                         "window's picture of it did not change")
            self._unrestored.append("聊天往下翻了，可截图上看不出有动静，可能还停在往上翻过的地方")

    def _front_again(self, hwnd: int, steps: list) -> bool:
        """WeChat's main window in front for the scroll back at the end: as it is, or brought there the way the chore
        brought it at its start (the window controller's ``_activate_for_send``; real PC 2026-12-04: the viewer closing
        left another window in front, and the conversation stayed scrolled up).  Never raises."""
        try:
            if self._window._foreground_matches(hwnd):
                return True
            self._window._activate_for_send(hwnd)
            self._sleep(0.2)
            if self._window._foreground_matches(hwnd):
                steps.append("at the end: WeChat brought in front again")
                return True
        except Exception:
            logger.debug("Window chores: WeChat could not be brought in front again", exc_info=True)
        return False

    def _scroll_list(self, hwnd: int, fx: float, notches: int) -> None:
        """The session list scrolled by the mouse wheel (``notches`` > 0: up, < 0: down), the pointer put on the list's
        middle (``fx``: ``_list_middle``, of the window's width; real PC 2026-12-04: half the search word's right edge
        was the left rail, and the wheel moved the conversation); the notches scrolled down are kept (``_scrolled``:
        ``_leftovers`` scrolls them back up)."""
        self._list_x = fx
        band = getattr(self, "_band", None)              # (on the screen: a window taller than it, its bottom off it)
        fy = 0.55 if band is None else min(max(0.55, band[1] + 0.05), max(band[1] + 0.05, band[3] - 0.05))
        self._wheel_at(hwnd, fx, fy, notches, say=True)  # (where: real PC 2026-12-05, the list did not move)
        if notches < 0:
            self._scrolled = getattr(self, "_scrolled", 0) - notches

    def _scroll_conversation(self, hwnd: int, rows: list, notches: int) -> None:
        """The conversation scrolled by the mouse wheel (``notches`` > 0: up, to older messages), the pointer over the
        middle of its pane (right of the title's left edge, between the title bar and the input box: ``_pane_box``);
        ``_leftovers`` scrolls it back down to the newest messages (``_convo_up`` notches and PICTURE_BACK_EXTRA more).
        _Stop when the pane is not known (the title not read): nothing is scrolled."""
        _, title_rows = header_title(rows)
        if not title_rows:
            raise _Stop("not_visible", "没认出聊天区在哪儿，没有翻，什么都没点")
        left = max(0.0, float(title_rows[0]["x0"]) - 0.02)
        point = ((left + 1.0) / 2, (HEADER_Y1 + INPUT_Y0) / 2)
        self._wheel_at(hwnd, point[0], point[1], notches)
        self._convo_point, self._convo_moved = point, True
        self._convo_up = getattr(self, "_convo_up", 0) + max(0, notches)

    def _wheel_at(self, hwnd: int, fx: float, fy: float, notches: int, say: bool = False) -> None:
        """``notches`` of the mouse wheel (> 0 up) with the pointer at (``fx``, ``fy``) of WeChat's main window, only
        while it is in front (the guarded input: ``_foreground``, exact).  _Abort when it is not in front or the wheel
        was not delivered."""
        self._foreground(hwnd, True)
        try:
            left, top, right, bottom = self._rect_of(hwnd)
        except Exception as e:
            raise _Abort(f"the window position is unknown ({e})") from e
        x = left + int(fx * max(1, right - left))
        y = top + int(fy * max(1, bottom - top))
        self._point_is_wechats(hwnd, x, y, "the wheel")
        steps = getattr(self, "_steps", None)
        if say and steps is not None:                  # (numbers only: where the wheel was turned)
            steps.append(f"wheel {notches:+d} notch(es) at ({fx:.3f},{fy:.3f}) of the window = screen ({x},{y})")
        if not self._send_wheel(x, y, notches):
            raise _Abort("the scroll was not delivered")
        self._sleep(0.5)

    def _click_row(self, hwnd: int, row: dict, exact: bool = False, slow: bool = False) -> None:
        """A click on ``row`` (fractions of the window ``hwnd``) as the friend manager clicks (one click at the row's
        middle in screen pixels: ``_clicker``; ``slow``: ``_slow_clicker``, the pointer moved away and back and left to
        rest first), here only while that very window is in front (exact, whatever ``exact`` says), the screen point is
        that window's (``_point_is_wechats``: no other window covers it) and on a monitor's work area (``_screen_facts``:
        a window larger than the screen, or under the taskbar: ``off_screen``).  The steps say the point (window
        fractions, screen pixels, the row's box), the monitor's and work area's rectangles, the virtual screen and where
        the pointer was read back after the click: numbers only.  Real PC 2026-12-04: a click on a session row low in a
        window 1935 pixels high changed nothing on the screen."""
        self._foreground(hwnd, True)
        rx, ry = _centre(row)
        try:
            left, top, right, bottom = self._rect_of(hwnd)
        except Exception as e:
            raise _Abort(f"the window position is unknown ({e})") from e
        x = left + int(rx * max(1, right - left))
        y = top + int(ry * max(1, bottom - top))
        self._point_is_wechats(hwnd, x, y, "the click")
        facts = self._screen_facts(x, y)
        steps = getattr(self, "_steps", None)
        said = (f"{'slow ' if slow else ''}click at ({rx:.3f},{ry:.3f}) of the window = screen ({x},{y}); the row's box "
                f"({float(row.get('x0', 0)):.3f},{float(row.get('y0', 0)):.3f})-"
                f"({float(row.get('x1', 0)):.3f},{float(row.get('y1', 0)):.3f}); the window at "
                f"({left},{top})-({right},{bottom})" + (f"; {_facts_said(facts)}" if facts else ""))
        if facts and not facts.get("inside"):
            if steps is not None:
                steps.append(said + ": the point is on no monitor's work area: not clicked")
            raise _Stop("off_screen", "要点的地方不在屏幕上（窗口比屏幕大，或者被任务栏挡着），什么都没点")
        if not (self._slow_clicker if slow else self._clicker)(x, y):
            raise _Abort("the click was not delivered")
        self._clicked_at = time.monotonic()
        pointer = self._pointer()
        if steps is not None:
            steps.append(said + (f"; the pointer read back at ({pointer[0]},{pointer[1]})" if pointer else ""))

    def _slow_clicker(self, x: int, y: int) -> bool:
        """One click at (x, y) the slow way (a session row of Qt's list: the pointer arriving and resting first): the
        pointer put SLOW_AWAY_PX above it, then on it, left there SLOW_REST_SEC, the button pressed, SLOW_PRESS_SEC,
        released.  One click only, never two (two on a session row open the chat in a window of its own).  Windows
        only."""
        if fm.sys.platform != "win32":
            return False
        try:
            import ctypes
            import win32con
            fm._ensure_dpi_aware()
            ctypes.windll.user32.SetCursorPos(int(x), int(y) - SLOW_AWAY_PX)
            self._sleep(0.15)
            ctypes.windll.user32.SetCursorPos(int(x), int(y))
            self._sleep(SLOW_REST_SEC)
            ctypes.windll.user32.mouse_event(win32con.MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
            self._sleep(SLOW_PRESS_SEC)
            ctypes.windll.user32.mouse_event(win32con.MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
            return True
        except Exception as e:
            logger.warning("Window chores: a slow click failed: %s", type(e).__name__)
            return False

    def _pointer(self) -> Optional[tuple]:
        """Where the pointer is on the screen (GetCursorPos); None when it cannot be told."""
        if fm.sys.platform != "win32":
            return None
        try:
            import win32api
            x, y = win32api.GetCursorPos()
            return int(x), int(y)
        except Exception:
            return None

    def _screen_facts(self, x: int, y: int) -> Optional[dict]:
        """The screen around the point (x, y): ``{"monitor", "work": (l, t, r, b) or None, "virtual": (x, y, w, h),
        "inside": on the work area of a monitor}``; None when it cannot be told (not Windows)."""
        if fm.sys.platform != "win32":
            return None
        try:
            import win32api
            virtual = tuple(int(win32api.GetSystemMetrics(i)) for i in (76, 77, 78, 79))
            try:
                monitor = win32api.MonitorFromPoint((int(x), int(y)), 0)          # MONITOR_DEFAULTTONULL
            except Exception:
                monitor = None
            if not monitor:
                return {"monitor": None, "work": None, "virtual": virtual, "inside": False}
            info = win32api.GetMonitorInfo(monitor)
            work = tuple(int(v) for v in info.get("Work"))
            return {"monitor": tuple(int(v) for v in info.get("Monitor")), "work": work, "virtual": virtual,
                    "inside": work[0] <= x < work[2] and work[1] <= y < work[3]}
        except Exception:
            return None

    def _work_band(self, hwnd: int) -> Optional[tuple]:
        """The part of the window ``hwnd`` on its monitor's work area, in fractions of the window (x0, y0, x1, y1);
        None when it cannot be told or all of it is there."""
        try:
            left, top, right, bottom = self._rect_of(hwnd)
            facts = self._screen_facts((left + right) // 2, (top + bottom) // 2)
        except Exception:
            return None
        if not facts or not facts.get("work"):
            return None
        wl, wt, wr, wb = facts["work"]
        w, h = max(1, right - left), max(1, bottom - top)
        band = (max(0.0, (wl - left) / w), max(0.0, (wt - top) / h), min(1.0, (wr - left) / w), min(1.0, (wb - top) / h))
        return None if band == (0.0, 0.0, 1.0, 1.0) else band

    def _point_is_wechats(self, hwnd: int, x: int, y: int, what: str) -> None:
        """The screen point (x, y) shows the window ``hwnd`` (``_point_root``: the root window under it), else _Stop
        ``not_in_front`` and nothing is clicked or turned: another window covers it, or WeChat is not in front.  When
        it cannot be told (not Windows), as before: the foreground check alone."""
        root = self._point_root(x, y)
        if root is not None and root != hwnd:
            steps = getattr(self, "_steps", None)
            if steps is not None:
                steps.append(f"{what} at screen ({x},{y}): another window is there, not WeChat's: nothing done")
            raise _Stop("not_in_front", "要点的地方不是微信的窗口（微信不在最前面，或者被别的窗口挡着），什么都没点")

    def _point_root(self, x: int, y: int) -> Optional[int]:
        """The root window under the screen point (x, y) (WindowFromPoint, GetAncestor GA_ROOT); None when it cannot be
        told."""
        if fm.sys.platform != "win32":
            return None
        try:
            import win32gui
            under = win32gui.WindowFromPoint((int(x), int(y)))
            return int(win32gui.GetAncestor(under, 2)) if under else None
        except Exception:
            return None

    def _send_wheel(self, x: int, y: int, notches: int) -> bool:
        """The pointer at (x, y) on the screen, then ``notches`` notches of the wheel (> 0 up).  Windows only."""
        if fm.sys.platform != "win32":
            return False
        try:
            import ctypes
            ctypes.windll.user32.SetCursorPos(int(x), int(y))
            self._sleep(0.05)
            step = WHEEL_DELTA if notches > 0 else -WHEEL_DELTA
            for _ in range(abs(int(notches))):
                ctypes.windll.user32.mouse_event(0x0800, 0, 0, ctypes.c_uint32(step).value, 0)   # MOUSEEVENTF_WHEEL
                self._sleep(0.03)
            return True
        except Exception as e:
            logger.warning("Window chores: the wheel could not be turned: %s", type(e).__name__)
            return False

    def _post_close(self, h: int) -> None:
        """WM_CLOSE posted to a window (no focus, no key).  Never raises."""
        try:
            import win32con
            import win32gui
            win32gui.PostMessage(h, win32con.WM_CLOSE, 0, 0)
        except Exception as e:
            logger.warning("Window chores: a window could not be closed: %s", type(e).__name__)

    def _quiet_begin(self):
        """SEND_QUIET on (the window controller's ``_quiet``): what a send does around its typing, done around a chore
        too (``_begin_quiet``: the user's clipboard saved, the chat's name and the group's name pasted out of the
        clipboard's history, the activation without the Alt key; ``_end_quiet`` after it: the clipboard written back
        once WeChat used it, the focus given back).  The session; None when SEND_QUIET is off (the clipboard left as the
        friend manager leaves it); False when the bot stopped while waiting for the user's pause (nothing is done)."""
        window = self._window
        if getattr(window, "_quiet", None) is None or not callable(getattr(window, "_begin_quiet", None)):
            return None
        try:
            return window._begin_quiet() or False
        except Exception:
            logger.warning("Window chores: the quiet session could not begin; the clipboard is not kept", exc_info=True)
            return None

    def _quiet_end(self, session) -> None:
        if not session:
            return
        try:
            self._window._end_quiet(session)
        except Exception:
            logger.warning("Window chores: the quiet session could not end", exc_info=True)

    def _step(self, steps: list, text: str, rows: Optional[list] = None) -> None:
        steps.append(text)
        if rows is not None and logger.isEnabledFor(logging.DEBUG):
            logger.debug("Window chores: %s (rows: %s)", text, _shapes(rows))

    def _wait(self, present: Callable[[], bool], seconds: float) -> bool:
        """``present()`` asked every LOOK_SEC for ``seconds`` (first right away); True once it says so."""
        looks = max(1, int(round(seconds / LOOK_SEC)) + 1)
        for look in range(looks):
            try:
                if present():
                    return True
            except Exception:
                logger.warning("Window chores: whether the file is there could not be asked", exc_info=True)
                return False
            if look + 1 < looks:
                self._sleep(LOOK_SEC)
        return False

    def _open_chat(self, hwnd: int, name: str, steps: list, is_group: Optional[bool] = None,
                   others: Iterable[tuple] = ()) -> int:
        """The chat ``name`` opened by WeChat's search the way the send path opens one (``navigate_to_chat``: the
        contacts tab, Ctrl+F, the name pasted into the search box, Enter on the first result), here through the guarded
        keys (only while WeChat's main window is in front, and quiet: the send path logs the name) and its title read
        back (the session list's search box read too: the title is what is right of it) and judged (``title_match``:
        the name, or the name with an OCR slip or two in its latin letters when no other chat of ``others`` reads as
        well; real PC 2026-12-04); Esc and _Stop when it is not that chat, or nothing is read."""
        try:
            self._window._goto_contacts_tab(hwnd)
        except Exception:
            logger.debug("Window chores: the contacts tab could not be opened first", exc_info=True)
        self._combo(hwnd, VK_CONTROL, SEARCH_KEY, exact=True)
        self._sleep(0.3)
        self._combo(hwnd, VK_CONTROL, VK_A, exact=True)
        self._paste(hwnd, name, exact=True)
        self._sleep(1.0)
        self._key(hwnd, VK_RETURN, exact=True)
        self._sleep(0.8)
        rows = self._capture_ocr(hwnd)
        title, _ = header_title(rows)
        verdict, slips = title_match(title, name, is_group=is_group, others=others) if list_edge(rows) else ("no", 0)
        if verdict not in ("ok", "near"):
            why = ("the session list not read" if not list_edge(rows) else
                   "another chat of this account reads as well" if verdict == "other" else "not the chat")
            self._step(steps, f"the chat opened, its title read as {_shape(title) or 'nothing'} "
                              f"(the name: {_shape(name)}): {why}", rows)
            self._dismiss_quietly(hwnd)
            raise _Stop("wrong_chat", "搜出来打开的不是这个聊天（标题对不上），什么都没点" if verdict != "other" else
                        "搜出来打开的聊天标题和别的聊天也对得上，分不清，什么都没点")
        self._step(steps, "the chat opened by the search and its title read back" if verdict == "ok" else
                   f"the chat opened by the search; its title read as {_shape(title)} (the name: {_shape(name)}): "
                   f"{slips} OCR slip(s) in its latin letters, no other chat reads as close: taken", rows)
        return hwnd

    def _new_window(self, hwnd: int, before: set, recognise: Callable[[int, str], bool],
                    steps: list, what: str) -> Optional[int]:
        """The window a click opened: a window of WeChat's that was not there before (``before``), looked for
        WINDOW_LOOKS times; the first one ``recognise(h, title)`` takes (it is the chore's own from then on: ``_mine``).
        New windows it does not take are never closed (a call's window is no viewer: review 2026-12-03 #5): _Stop,
        nothing more is done; none at all: None."""
        import win32gui

        fresh: list = []
        for look in range(WINDOW_LOOKS):
            fresh = [h for h in self._process_windows(hwnd) if h not in before]
            for h in fresh:
                try:
                    title = str(win32gui.GetWindowText(h) or "").strip()
                except Exception:
                    continue
                if not self._is_chat_title(title) and recognise(h, title):
                    self._mine.add(h)
                    self._step(steps, f"{what} opened (title {self._title_kind(title)})")
                    return h
            if look + 1 < WINDOW_LOOKS:
                self._sleep(0.1)
        if fresh:
            described = []
            for h in fresh:
                try:
                    l, t, r, b = win32gui.GetWindowRect(h)
                    described.append(f"{win32gui.GetClassName(h)} {r - l}x{b - t} title "
                                     f"{self._title_kind(str(win32gui.GetWindowText(h) or ''))}")
                except Exception:
                    described.append("(could not be looked at)")
            self._step(steps, f"{len(fresh)} window(s) opened that are not {what}, left alone ({'; '.join(described)})")
            raise _Stop("unknown_window", "点了以后出现的窗口认不出是什么，没有动它，已停下")
        return None

    def _big_enough(self, h: int) -> bool:
        import win32gui
        try:
            l, t, r, b = win32gui.GetWindowRect(h)
        except Exception:
            return False
        return r - l >= WINDOW_MIN_PX and b - t >= WINDOW_MIN_PX

    def _seen_once(self, h: int, judge: Callable[[], bool]) -> bool:
        """``judge()`` for a window, asked once a chore (review 2026-12-03 #11: an OCR of the same window each look)."""
        if h not in self._viewer_seen:
            self._viewer_seen[h] = bool(judge())
        return self._viewer_seen[h]

    def _picture_viewer(self, h: int, title: str) -> bool:
        """The picture's viewer: titled one of VIEWER_TITLES, or plainly 「微信」 / 「Weixin」, of the dialogs' class, big
        enough, showing none of a call's words (CALL_WORDS; a call's window is never taken for it)."""
        if title in VIEWER_TITLES:
            return True
        if title not in GENERIC_DIALOG_TITLES or not self._big_enough(h):
            return False
        try:
            import win32gui
            if win32gui.GetClassName(h) != DIALOG_CLASS:
                return False
        except Exception:
            return False
        return self._seen_once(h, lambda: not any(any(w in _clean_text(r.get("t", "")) for w in CALL_WORDS)
                                                  for r in self._capture_ocr(h)))

    def _click_again(self, hwnd: int, row: dict, rows_now: Callable[[list], list], steps: list, what: str) -> None:
        """Right before a click (review 2026-12-03 #4): the window read once more; ``rows_now(rows)`` must still give a
        row at the same spot (``_still_there``-like: SAME_SPOT), else Esc and _Stop (the screen moved); then the click."""
        rows = self._capture_ocr(hwnd)
        cx, cy = _centre(row)
        again = [r for r in rows_now(rows)
                 if abs(_centre(r)[0] - cx) < SAME_SPOT and abs(_centre(r)[1] - cy) < SAME_SPOT]
        if not again:
            self._step(steps, f"{what}: not at the same place when read again: not clicked", rows)
            self._dismiss_quietly(hwnd)
            raise _Stop("moved", "要点的东西在屏幕上挪了，什么都没点")
        self._click_row(hwnd, row, exact=True)

    # ── 1. opening a picture ───────────────────────────────────────────────────────────────────────────────────

    def open_record(self, name: str, title: str, present: Callable[[], bool], *, newest: bool = True,
                    wait: float = FILE_WAIT_SEC, is_group: Optional[bool] = None, others: Iterable[tuple] = ()) -> dict:
        """The forwarded 聊天记录 titled ``title`` of the chat ``name`` opened in its viewer, so WeChat downloads its
        pictures, until ``present()`` says the file wanted is there (``wait`` seconds at most), then the viewer closed.
        ``newest``: the record is the chat's newest of that title (the lowest card of that title is it); not: nothing is
        clicked.  ``is_group`` / ``others`` (the other chats of this account: ``(name, is_group)``): how the chat's
        title is judged (``title_match``).  ``ok`` True when ``present()`` said so."""
        name, title = " ".join(str(name or "").split()), " ".join(str(title or "").split())
        others = list(others or ())
        if not name or not title:
            return _result(False, "invalid", "没有聊天名或聊天记录的标题", steps=[])
        return self._chore("open a record", lambda hwnd, steps: self._open_record(hwnd, name, title, present, newest,
                                                                                  wait, steps, is_group, others))

    def _open_record(self, hwnd, name, title, present, newest, wait, steps, is_group=None, others=()) -> dict:
        hwnd = self._open_chat(hwnd, name, steps, is_group, others)
        if self._wait(present, SETTLE_SEC):
            self._step(steps, "the file came with the chat opened")
            return _result(True, "chat", "打开聊天以后图就有了")
        rows = self._capture_ocr(hwnd)
        cards = record_cards(rows, title)
        self._step(steps, f"{len(cards)} card(s) of the record read in the conversation", rows)
        if not cards:
            self._dismiss_quietly(hwnd)
            raise _Stop("not_visible", "聊天里没看到这份聊天记录（可能已经被后来的消息顶上去了），什么都没点")
        if not newest:
            self._dismiss_quietly(hwnd)
            raise _Stop("not_newest", "这份聊天记录后面还有同名的聊天记录，分不清是哪张卡片，什么都没点")
        card = cards[-1]
        before = self._window_snapshot(hwnd)
        if before is None:
            self._dismiss_quietly(hwnd)
            raise _Stop("no_windows", "列不出微信的窗口，什么都没点")
        self._click_again(hwnd, card, lambda now: record_cards(now, title)[-1:], steps, "the record's card")
        self._step(steps, "the newest card of the record clicked")
        title_key = _name_key(title)

        def is_viewer(h: int, shown: str) -> bool:
            if RECORD_WORD in shown or (title_key and _name_key(shown) == title_key):
                return True
            if shown in GENERIC_DIALOG_TITLES and self._big_enough(h):
                return self._seen_once(h, lambda: any(_name_key(r.get("t")) == title_key for r in self._capture_ocr(h)))
            return False

        viewer = self._new_window(hwnd, before, is_viewer, steps, "the record's viewer")
        if viewer is None:
            self._dismiss_quietly(hwnd)
            got = self._wait(present, 1.0)
            self._step(steps, "no viewer opened; Esc")
            return _result(got, "no_viewer" if not got else "chat", "点了卡片，没打开聊天记录的窗口" if not got
                           else "打开聊天以后图就有了")
        try:
            got = self._wait(present, wait)
            self._step(steps, f"the file {'came' if got else 'did not come'} while the viewer was open")
        finally:
            self._close_window(viewer)
            self._step(steps, "the viewer closed")
        return _result(got, "opened" if got else "not_downloaded",
                       "打开过聊天记录，图下载下来了" if got else "打开过聊天记录，图还是没下载下来")

    def open_picture(self, name: str, present: Callable[[], bool], thumb: Callable[[], Optional[str]], *,
                     wait: float = FILE_WAIT_SEC, is_group: Optional[bool] = None,
                     others: Iterable[tuple] = ()) -> dict:
        """The picture message of the chat ``name`` whose thumbnail is the file ``thumb()`` gives opened in its viewer,
        so WeChat downloads it, until ``present()`` says so (``wait`` seconds at most), then the viewer closed.  The
        chat opened alone may be enough (``present`` asked first).  ``is_group`` / ``others``: as ``open_record``.
        ``ok`` True when ``present()`` said so."""
        name = " ".join(str(name or "").split())
        others = list(others or ())
        if not name:
            return _result(False, "invalid", "没有聊天名", steps=[])
        return self._chore("open a picture", lambda hwnd, steps: self._open_picture(hwnd, name, present, thumb, wait,
                                                                                    steps, is_group, others))

    def _open_picture(self, hwnd, name, present, thumb, wait, steps, is_group=None, others=()) -> dict:
        hwnd = self._open_chat(hwnd, name, steps, is_group, others)
        if self._wait(present, SETTLE_SEC):
            self._step(steps, "the file came with the chat opened")
            return _result(True, "chat", "打开聊天以后图就有了")
        path = None
        try:
            path = thumb()
        except Exception:
            logger.warning("Window chores: the picture's thumbnail could not be found", exc_info=True)
        if not path:
            self._step(steps, "the picture's thumbnail is not on this PC: nothing to find it by")
            self._dismiss_quietly(hwnd)
            raise _Stop("no_thumbnail", "这张图连缩略图都没有，认不出它在聊天里的哪儿，什么都没点")
        try:
            from PIL import Image
            with Image.open(path) as opened:
                picture = opened.convert("RGB")
        except Exception as e:
            self._step(steps, f"the thumbnail could not be read ({type(e).__name__})")
            self._dismiss_quietly(hwnd)
            raise _Stop("no_thumbnail", "缩略图读不了，什么都没点") from None
        rows = self._capture_ocr(hwnd)
        box, why, edge = match_picture(getattr(self._ocr, "last_image", None), rows, picture)
        self._step(steps, f"the picture in the conversation: {why}", rows)
        scrolls = 0                       # (real PC 2026-12-04: the picture cut off by the top of the conversation)
        while box is None and scrolls < PICTURE_SCROLLS_MAX and (edge or why.startswith("no place")):
            up = edge != "bottom"         # (cut at the top, or not seen at all: the older messages above)
            self._scroll_conversation(hwnd, rows, PICTURE_NOTCHES if up else -PICTURE_NOTCHES)
            scrolls += 1
            rows = self._capture_ocr(hwnd)
            box, why, edge = match_picture(getattr(self._ocr, "last_image", None), rows, picture)
            self._step(steps, f"after {scrolls} scroll(s) of the conversation ({'up' if up else 'down'}, "
                              f"{PICTURE_NOTCHES} notches each): {why}", rows)
        if box is None:
            self._dismiss_quietly(hwnd)
            raise _Stop("not_visible", f"这张图在聊天区的{'上' if edge == 'top' else '下'}边被截掉了，翻了 {scrolls} 次还是"
                        "没露全，什么都没点" if edge else "聊天里没认准这张图在哪儿，什么都没点")
        before = self._window_snapshot(hwnd)
        if before is None:
            self._dismiss_quietly(hwnd)
            raise _Stop("no_windows", "列不出微信的窗口，什么都没点")

        def found_again(now: list) -> list:              # (the picture of this capture: the same box again, whole)
            again, _, _ = match_picture(getattr(self._ocr, "last_image", None), now, picture)
            return [again] if again is not None else []

        self._click_again(hwnd, box, found_again, steps, "the picture")
        self._step(steps, "the picture clicked")
        viewer = self._new_window(hwnd, before, self._picture_viewer, steps, "the picture's viewer")
        if viewer is None:
            self._dismiss_quietly(hwnd)
            got = self._wait(present, 1.0)
            self._step(steps, "no viewer opened; Esc")
            return _result(got, "no_viewer" if not got else "chat", "点了图，没打开查看图片的窗口" if not got
                           else "打开聊天以后图就有了")
        try:
            got = self._wait(present, min(wait, VIEWER_LOOK_SEC))
            if not got:                       # (a picture of the viewer while it is open: the try keeps it)
                shown = self._capture_ocr(viewer)
                notices = [w for w in VIEWER_NOTICES if any(w in _clean_text(r.get("t", "")) for r in shown)]
                self._step(steps, f"the viewer {VIEWER_LOOK_SEC:.0f} s after it opened: {len(shown)} text row(s) read"
                                  + (f", it says 「{'」「'.join(notices)}」" if notices else ""), shown)
                got = self._wait(present, max(0.0, wait - VIEWER_LOOK_SEC))
            self._step(steps, f"the file {'came' if got else 'did not come'} while the viewer was open "
                              f"({wait:.0f} s at most)")
        finally:
            self._close_window(viewer)
            self._step(steps, "the viewer closed")
        return _result(got, "opened" if got else "not_downloaded",
                       "点开过这张图，下载下来了" if got else "点开过这张图，还是没下载下来")

    def show_chat(self, name: str, present: Callable[[], bool], *, wait: float = SETTLE_SEC,
                  is_group: Optional[bool] = None, others: Iterable[tuple] = ()) -> dict:
        """取图排队 (PRM_PICTURE_FETCH, src/prm/picture_fetch.py, 2026-12-08): the chat ``name`` opened by WeChat's search
        (``_open_chat``: the send path's own navigation, its title read back and judged as ``open_picture``'s) so that
        WeChat downloads the pictures its conversation pane shows (measured on the PC, 2026-12-04: the full files came the
        second the chat was opened), then ``present()`` waited for, ``wait`` seconds at most.  Nothing is clicked in the
        conversation, nothing scrolled.  ``ok`` True when ``present()`` said so."""
        name = " ".join(str(name or "").split())
        others = list(others or ())
        if not name:
            return _result(False, "invalid", "没有聊天名", steps=[])
        return self._chore("show a chat", lambda hwnd, steps: self._show_chat(hwnd, name, present, wait, steps, is_group,
                                                                              others))

    def _show_chat(self, hwnd, name, present, wait, steps, is_group=None, others=()) -> dict:
        self._open_chat(hwnd, name, steps, is_group, others)
        got = self._wait(present, wait)
        self._step(steps, f"the files {'came' if got else 'did not come'} with the chat opened ({wait:.0f} s at most)")
        return _result(got, "chat" if got else "not_downloaded",
                       "打开聊天以后图就有了" if got else "打开过聊天，图还是没下载下来")

    def _title_kind(self, title: str) -> str:
        """``FriendManager._title_kind``, and a viewer's title (VIEWER_TITLES: WeChat's own words, never a name) said."""
        title = str(title or "").strip()
        if title in VIEWER_TITLES:
            return f"the viewer's 「{title}」"
        return super()._title_kind(title)

    def _dismiss_quietly(self, hwnd: int) -> None:
        try:
            self._key(hwnd, VK_ESCAPE, exact=True)
        except _Abort:
            pass

    # ── 2. naming a group ─────────────────────────────────────────────────────────────────────────────────────

    def name_group(self, members: Iterable[str], count: int, name: str, *, others: Iterable[Iterable[str]] = (),
                   dry_run: bool = False) -> dict:
        """The group nobody named whose members are ``members`` (``count`` of them, as WeChat counts them in the chat's
        title) named ``name`` in WeChat (the module's docstring); ``others``: the members of every other group with no
        name (a row that fits one of them too is not clicked).  ``dry_run``: up to the name's field, nothing typed.
        ``ok`` True: typed and confirmed (``reason`` typed; a try: tried) — named only once WeChat's database says so."""
        members = [" ".join(str(m or "").split()) for m in members or ()]
        members = [m for m in dict.fromkeys(members) if _name_key(m)]
        name = " ".join(str(name or "").split())
        others = [[str(m or "") for m in group] for group in others or ()]
        if len(members) < 2 or not name or len(name) > NAME_MAX_CHARS or not count:
            return _result(False, "invalid", "群成员、人数或群名不对", steps=[])
        return self._chore("name a group", lambda hwnd, steps: self._name_group(hwnd, members, int(count), name, others,
                                                                              dry_run, steps))

    def _name_group(self, hwnd, members, count, name, others, dry_run, steps) -> dict:
        self._combo(hwnd, VK_CONTROL, CHAT_TAB)
        self._sleep(0.4)
        rows = self._capture_ocr(hwnd)
        edge = list_edge(rows)
        if not edge:
            self._step(steps, "the session list was not read (no search box)", rows)
            raise _Stop("no_list", "没认出微信的聊天列表，什么都没点")

        _, title_rows = header_title(rows)              # (the list ends where the conversation's title begins)
        right = (float(title_rows[0]["x0"]) - 0.005 if title_rows and float(title_rows[0]["x0"]) > edge
                 else max(edge + 0.02, LIST_X1_MAX))
        right = min(LIST_X1_MAX, right)

        def fitting(read: list) -> tuple:
            listed = [r for r in read if float(r.get("x1", 1.0)) <= right
                      and float(r.get("y0", 0.0)) > 0.06 and not _is_search_placeholder(r.get("t", ""))]
            fits = [r for r in listed if auto_name_fits(r.get("t", ""), members)]
            alike = [r for r in fits if any(auto_name_fits(r.get("t", ""), group) for group in others)]
            return listed, fits, alike

        twins = sum(1 for group in others if rows_alike(members, group))
        band = self._work_band(hwnd)                    # (PC try 5: the window 1935 pixels high, its bottom off screen)
        self._band = band

        def on_screen(r: dict) -> bool:
            return band is None or band[1] + 0.005 <= _centre(r)[1] <= band[3] - 0.005

        screen, seen = 1, set()
        while True:
            listed, fits, alike = fitting(rows)
            texts = {_clean_text(r.get("t", "")) for r in listed}
            where = f" (screen {screen}, after {screen - 1} scroll(s))" if screen > 1 else ""
            hidden = sum(1 for r in listed if not on_screen(r))
            self._step(steps, f"session list read{where}: {len(listed)} row(s)"
                              f"{f' ({len(texts - seen)} new)' if screen > 1 else ''}"
                              f"{f', {hidden} below the screen' if hidden else ''}, "
                              f"{len(fits)} fit the group, {len(alike)} fit another group with no name too", rows)
            if alike or len(fits) > 1:
                raise _Stop("ambiguous", "聊天列表里不止一个没名字的群像它，分不清，什么都没点")
            if fits and on_screen(fits[0]):
                break
            if fits:                  # (it is there, under the screen's edge: the list scrolled to bring it up)
                self._step(steps, f"its row is at {_centre(fits[0])[1]:.3f} of the window, the screen shows "
                                  f"{band[1]:.3f}-{band[3]:.3f} of it: scrolling to bring it up")
                if twins:
                    raise _Stop("off_screen", "这个群那一行在屏幕外面（窗口比屏幕高），另有没名字的群会显示得和它一样，"
                                              "不往下翻，什么都没点")
            if twins:             # (another group with no name could show a row reading as its: no scrolling)
                raise _Stop("not_listed", "聊天列表里（第一屏）没找到这个没名字的群；另有没名字的群在列表里会显示得"
                                          "和它一样，不往下翻，什么都没点")
            if screen > SCROLL_STEPS_MAX:
                raise _Stop("not_listed", f"聊天列表里往下翻了 {SCROLL_STEPS_MAX} 次也没找到这个没名字的群，什么都没点")
            if screen == 2 and not texts - seen:  # (the first scroll moved nothing: the wheel missed the list)
                self._scrolled = 0                # (… so nothing is scrolled back: the wheel may be going elsewhere)
                self._step(steps, "the list did not move: nothing is scrolled back")
                raise _Stop("list_did_not_move", "往下翻了一次，聊天列表一点没动（滚轮可能没落在列表上），什么都没点")
            if screen > 2 and not texts - seen:
                raise _Stop("not_listed", "聊天列表翻到底了也没找到这个没名字的群，什么都没点")
            seen |= texts
            self._scroll_list(hwnd, _list_middle(listed, edge), -SCROLL_NOTCHES)
            screen += 1
            rows = self._capture_ocr(hwnd)
            if not list_edge(rows):
                self._step(steps, "the session list was not read after a scroll", rows)
                raise _Stop("no_list", "往下翻以后没认出微信的聊天列表，什么都没点")
        before_title, _ = header_title(rows)
        before_image = getattr(self._ocr, "last_image", None)

        def is_group(title: str) -> bool:
            """The title of this group's chat, read as it is taken below (the count, a stray latin letter, no rival)."""
            text, shown = split_count(title)
            slips = auto_name_slips(text, members) if shown == count else None
            return slips is not None and not (slips == 1 and any(auto_name_slips(text, g) is not None for g in others))

        # Real PC 2026-12-05 (the bot's first own try, ``click_no_effect``): the group's chat was open already (the try
        # before had left it open) and its title read with a stray letter, so the click "changed nothing".
        already = is_group(before_title)
        if already:
            self._step(steps, "the group's chat is open already (the title fits before the click)")
        unchanged = (lambda t: t == before_title and not already)
        still = (lambda now: [r for r in fitting(now)[1] if not fitting(now)[2]])
        self._click_again(hwnd, fits[0], still, steps, "the group's row")
        rows, title = self._after_click(hwnd, steps, 1, unchanged, before_image)
        if unchanged(title):                  # (PC try 5: no effect: once more, the slow way, if all is as it was)
            now = self._capture_ocr(hwnd)
            again = [r for r in still(now) if abs(_centre(r)[0] - _centre(fits[0])[0]) < SAME_SPOT
                     and abs(_centre(r)[1] - _centre(fits[0])[1]) < SAME_SPOT]
            if not again or header_title(now)[0] != before_title:
                self._step(steps, "the row is not where it was any more: not clicked again", now)
                raise _Stop("click_no_effect", "点了聊天列表里那一行，微信没有反应（打开的还是原来的聊天），什么都没改")
            self._click_row(hwnd, again[0], exact=True, slow=True)
            rows, title = self._after_click(hwnd, steps, 2, unchanged, before_image)
            if unchanged(title):
                raise _Stop("click_no_effect", "点了两次聊天列表里那一行（第二次慢慢点），微信都没有反应（打开的还是原来的聊天），"
                                               "什么都没改")
            self._step(steps, "the second (slow) click worked")
        title, title_rows = header_title(rows)
        text, shown = split_count(title)
        slips = auto_name_slips(text, members) if shown == count else None
        rival = slips == 1 and any(auto_name_slips(text, group) is not None for group in others)
        if slips is None or rival:
            self._step(steps, f"the chat opened, its title read as {_shape(title) or 'nothing'} ({shown} member(s), "
                              f"{count} expected): "
                              + ("another group with no name reads as close" if rival else "not the group"), rows)
            self._dismiss_quietly(hwnd)
            raise _Stop("wrong_chat", "点开的聊天标题对不上这个群（名字或人数），什么都没改")
        self._step(steps, f"the group opened: its title fits, {count} members" if not slips else
                   f"the group opened: its title read as {_shape(title)} with 1 stray latin letter, taken because the "
                   f"names and the member count ({count}) are exact and no other group with no name reads as close")
        seen = {_clean_text(r.get("t", "")) for r in rows}
        self._open_panel(hwnd, rows, title_rows, steps)
        target, label, rows = self._read_panel(hwnd, members, steps)
        return self._rename(hwnd, target, label, rows, name, seen, dry_run, steps)

    def _after_click(self, hwnd: int, steps: list, attempt: int, unchanged, before_image) -> tuple:
        """The window read after the click on a session row (``attempt``: the first, the second): after a moment, and
        once more CLICK_LOOK_AGAIN_SEC later when the title is still the one before (a repaint may lag); each read
        said with how long after the click it was taken and whether the window looks exactly as before.
        ``(rows, title)`` of the last read."""
        rows, title = [], ""
        for look, pause in enumerate((0.4, CLICK_LOOK_AGAIN_SEC)):
            self._sleep(pause)
            rows = self._capture_ocr(hwnd)
            title = header_title(rows)[0]
            ms = int((time.monotonic() - getattr(self, "_clicked_at", time.monotonic())) * 1000)
            same = _same_picture(before_image, getattr(self._ocr, "last_image", None))
            if not unchanged(title):
                self._step(steps, f"click {attempt}: read {ms} ms after it: the chat's title changed", rows)
                return rows, title
            self._step(steps, f"click {attempt}: read {ms} ms after it: the chat's title is the one before"
                              f"{', the window looks exactly as before' if same else ''}"
                              f"{': the click had no effect' if look else ''}", rows)
        return rows, title

    def _open_panel(self, hwnd: int, rows: list, title_rows: list, steps: list) -> None:
        """The chat's 「…」 clicked where OCR reads it on the title's line right of the title; not read: nothing is clicked
        (review 2026-12-03 #3: never a place near the window's own buttons), Esc and _Stop."""
        line = title_rows[0]
        cy = _centre(line)[1]
        right = [r for r in rows if abs(_centre(r)[1] - cy) < 0.03 and float(r["x0"]) > float(title_rows[-1]["x1"])]
        more = [r for r in right if _clean_text(r.get("t", "")) in MORE_TEXTS]
        how = "where OCR read it"
        if not more:                      # (an icon OCR may not read: its three dots, by the picture)
            found = _more_by_picture(getattr(self._ocr, "last_image", None), title_rows)
            more, how = ([found], "by its picture (three dots)") if found else ([], "")
        if not more:
            said = "; ".join(f"{_shape(r.get('t'))}@({_centre(r)[0]:.3f},{_centre(r)[1]:.3f})" for r in right) or "none"
            self._step(steps, f"the chat's 「…」 was not read nor seen: nothing clicked (on the title's line right of it: "
                              f"{said})", rows)
            self._dismiss_quietly(hwnd)
            raise _Stop("no_more_button", "没认出聊天右上角的「…」，什么都没点")
        button = max(more, key=lambda r: float(r["x0"]))
        self._step(steps, f"the chat's 「…」 found {how} at ({_centre(button)[0]:.3f},{_centre(button)[1]:.3f})")
        self._more = button                             # (``_close_panel`` clicks it once more)
        if _panel_open(rows):         # (left open by a person or an earlier run: a click now would close it)
            self._step(steps, "the panel is open already: 「…」 not clicked")
            return
        self._click_row(hwnd, button, exact=True)
        self._sleep(0.6)

    def _read_panel(self, hwnd: int, members: list, steps: list) -> tuple:
        """The info panel: ``(the row of 群聊名称's value to click, the label, rows)``; it must read 「群聊名称」 and at
        least PANEL_MEMBERS_MIN of the members' names (all of them when fewer) right of the conversation, and a value
        for it that is not another of the panel's labels (PANEL_LABELS) and says no name was given (NO_NAME_VALUES,
        or the members' names joined: ``auto_name_fits``; review 2026-12-03 #2); else Esc and _Stop."""
        rows = self._capture_ocr(hwnd)
        labels = [r for r in rows if _label_text(r) in NAME_LABELS]
        label = max(labels, key=lambda r: float(r.get("x0", 0.0))) if labels else None
        keys = {_name_key(m) for m in members}
        read = set()
        if label is not None:
            for r in rows:
                if float(r.get("x0", 0.0)) >= float(label["x0"]) - 0.05:
                    read |= _members_read(r.get("t"), keys, joined=float(r.get("y1", 0.0)) <= float(label["y0"]))
        need = min(PANEL_MEMBERS_MIN, len(keys))
        panel = [r for r in rows if label is not None and float(r.get("x0", 0.0)) >= float(label["x0"]) - 0.05]
        self._step(steps, f"the panel: 群聊名称 {'read' if label is not None else 'NOT read'}"
                          + (f" at ({_centre(label)[0]:.3f},{_centre(label)[1]:.3f}), {len(panel)} row(s) in its column"
                             if label is not None else
                             f" ({len([r for r in rows if float(r.get('x0', 0.0)) > 0.6])} row(s) right of 0.6: "
                             + ", ".join(_label_text(r) for r in rows if _label_text(r) in PANEL_LABELS)[:200] + ")")
                          + f", {len(read)} of the group's members' names read in it ({need} needed)", rows)
        if label is not None and len(read) < need:      # (what stood where the names are: shapes only, never a name)
            above = [r for r in panel if float(r.get("y1", 0.0)) <= float(label["y0"])]
            self._step(steps, "the panel above 群聊名称 read as: "
                              + (" | ".join(_shape(" ".join(str(r.get("t", "")).split())) for r in above[:12]) or "nothing"))
        if label is None or len(read) < need:
            self._close_panel(hwnd)
            raise _Stop("no_panel", "没认出这个群的「聊天信息」（没读到「群聊名称」或群成员），已关掉，什么都没改")
        below = [r for r in rows if r is not label and 0 <= float(r["y0"]) - float(label["y1"]) <= NAME_REACH
                 and float(r["x0"]) < float(label["x1"]) + 0.15 and float(r["x1"]) > float(label["x0"]) - 0.02]
        beside = [r for r in rows if r is not label and abs(_centre(r)[1] - _centre(label)[1]) < 0.015
                  and float(r["x0"]) > float(label["x1"])]
        value = min(below, key=lambda r: float(r["y0"])) if below else (min(beside, key=lambda r: float(r["x0"]))
                                                                          if beside else None)
        shown = " ".join(str((value or {}).get("t", "")).split())
        if value is not None:
            self._step(steps, f"群聊名称's value: {_shape(shown) or 'empty'} at ({_centre(value)[0]:.3f},"
                              f"{_centre(value)[1]:.3f}) ({'under' if below else 'beside'} the label)")
        if value is None or _label_text(value) in PANEL_LABELS:
            self._step(steps, "群聊名称's value was not read (nothing, or another row of the panel: "
                              f"{_label_text(value) if value is not None else 'nothing'})")
            self._close_panel(hwnd)
            raise _Stop("no_field", "没认出「群聊名称」那一栏，什么都没改")
        if (_clean_text(shown) not in NO_NAME_VALUES and not no_name_hint(shown)
                and auto_name_slips(shown, members) is None):
            self._step(steps, f"群聊名称 shows a name ({_shape(shown)}): not renamed")
            self._close_panel(hwnd)
            raise _Stop("has_name", "「群聊名称」那一栏已经有名字了，不改")
        return value, label, rows

    def _rename(self, hwnd, target, label, rows, name, seen, dry_run, steps) -> dict:
        seen = seen | {_clean_text(r.get("t", "")) for r in rows}
        before = self._window_snapshot(hwnd)
        if before is None:
            self._dismiss_quietly(hwnd)
            raise _Stop("no_windows", "列不出微信的窗口，什么都没点")
        self._click_row(hwnd, target, exact=True)
        self._step(steps, "群聊名称's value clicked")
        self._sleep(0.5)
        dialog = None
        for look in range(fm.DIALOG_LOOKS):            # (a dialog may take a moment: review 2026-12-03 #1)
            dialog = self._find_new_dialog(hwnd, before, NAME_DIALOG_TITLES)
            if dialog is None:
                plain = self._find_new_dialog(hwnd, before, GENERIC_DIALOG_TITLES, cls=DIALOG_CLASS)
                if plain is not None and self._seen_once(plain, lambda: any(_label_text(r) in NAME_LABELS
                                                                            for r in self._capture_ocr(plain))):
                    dialog = plain
            if dialog is not None or look + 1 == fm.DIALOG_LOOKS:
                break
            self._sleep(0.1)
        if dialog is not None:
            self._mine.add(dialog)
            self._focus_window(dialog)
        elif self._new_windows(hwnd, before, 0):
            self._step(steps, "a window opened that is not the name's dialog: left alone, nothing typed")
            raise _Stop("unknown_window", "点了「群聊名称」以后出现的窗口认不出是什么，没有动它，什么都没改")
        where = dialog or hwnd
        rows = self._capture_ocr(where)
        refused = _refusal(rows, seen) or _risk_line(rows, seen)
        self._step(steps, "a dialog for the name opened" if dialog else "the name's field in the panel", rows)
        if refused:
            self._close_dialog(dialog, hwnd)
            self._step(steps, "WeChat refused the rename")
            raise _Stop("refused", "微信不让改群名（可能只有群主能改）")
        if dry_run:
            self._close_dialog(dialog, hwnd)
            self._step(steps, "a try: closed without typing")
            return _result(True, "tried", "试过了：认出了这个群、打开了「群聊名称」，没有输入，什么都没改",
                           dry_run=True, field="dialog" if dialog else "panel")
        self._still_alone(dialog, hwnd, before, steps)
        self._combo(where, VK_CONTROL, VK_A, exact=True)
        self._sleep(0.05)
        self._paste(where, name, exact=True)
        self._sleep(0.4)
        rows = self._capture_ocr(where)
        key = _name_key(name)
        typed = [r for r in rows if key and _name_key(r.get("t")) == key]          # (the field's whole text: review #2)
        if dialog is None:
            in_box = [r for r in rows if key and key in _name_key(r.get("t")) and float(r.get("y0", 0.0)) >= INPUT_Y0
                      and float(r["x1"]) < float(label["x0"])]
            near = [r for r in typed if r not in in_box and float(r["x0"]) >= float(label["x0"]) - 0.05
                    and float(label["y0"]) - 0.02 <= float(r["y0"]) <= float(label["y1"]) + NAME_REACH + 0.04]
        else:
            in_box, near = [], typed
        self._step(steps, f"typed; read back: {len(near)} where it belongs, {len(in_box)} in the chat's input box", rows)
        if in_box or not near:
            self._combo(where, VK_CONTROL, VK_A, exact=True)
            self._key(where, VK_BACK, exact=True)
            self._close_dialog(dialog, hwnd)
            raise _Stop("typed_elsewhere" if in_box else "not_typed",
                        "群名没输进「群聊名称」（已清掉，什么都没发、没改）" if in_box else "输入以后没读到群名，已取消，什么都没改")
        self._still_alone(dialog, hwnd, before, steps, typed=True, where=where)
        asked_before = self._window_snapshot(hwnd)
        if dialog is not None:
            confirm = [r for r in rows if _label_text(r) in NAME_CONFIRM]
            if confirm:
                self._click_row(dialog, max(confirm, key=lambda r: float(r.get("y0", 0.0))), exact=True)
            else:
                self._key(dialog, VK_RETURN, exact=True)
        else:
            self._key(hwnd, VK_RETURN, exact=True)
        self._step(steps, "confirmed")
        self._sleep(0.8)
        after = self._capture_ocr(where if dialog is not None and self._is_window_visible(dialog) else hwnd)
        after = self._answer_ask(hwnd, dialog, asked_before, after, steps)
        refused = _refusal(after, seen) or _risk_line(after, seen)
        if dialog is not None and self._is_window_visible(dialog):
            self._close_window(dialog)
        self._close_panel(hwnd)
        if refused:
            self._step(steps, "WeChat refused the rename")
            raise _Stop("refused", "微信不让改群名（可能只有群主能改）")
        return _result(True, "typed", "群名输进去并确认了（要等微信数据库里有了才算）")

    def _answer_ask(self, hwnd: int, dialog: Optional[int], before: Optional[set], rows: list, steps: list) -> list:
        """WeChat 4.1's 「修改群聊名称？」 after the name was confirmed (NAME_ASK; real PC 2026-12-06: the name sat in the
        field until the owner clicked 修改).  Looked for in ``rows`` (the window read after the confirmation), else in
        each window of WeChat's that appeared since right before the confirmation (``before``) and is not a chat's: a
        question in a window of its own is not in the main window's picture.  Its 修改 read (``name_ask``): clicked
        where it is read, the window read again; the question still there: cancelled, ``_Stop`` ``ask_stays``.  The
        question read without its 修改: nothing clicked, cancelled (Esc / the window closed), ``_Stop``
        ``ask_unanswered``.  No question: ``rows`` as they were (WeChat renamed on Enter, as before).  Returns the rows
        read last (for the refusal's check)."""
        where = dialog if dialog is not None and self._is_window_visible(dialog) else hwnd
        # (the name's own dialog still open reads 「修改群聊名称」 as its title and 确定 / 取消: never taken for the question)
        ask, yes = name_ask(rows) if where == hwnd else (None, None)
        if ask is None and before is not None:
            for h in self._new_windows(hwnd, before, 0):
                if h == dialog or not self._is_window_visible(h):
                    continue
                try:
                    import win32gui
                    title = str(win32gui.GetWindowText(h) or "").strip()
                except Exception:
                    continue
                if self._is_chat_title(title):
                    continue
                looked = self._capture_ocr(h)
                ask, yes = name_ask(looked)
                if ask is not None:
                    where, rows = h, looked
                    self._mine.add(h)
                    self._step(steps, f"WeChat's question is a window of its own (title {self._title_kind(title)})")
                    break
        if ask is None:
            return rows

        def cancel() -> None:
            if where != hwnd and self._is_window_visible(where):
                self._close_window(where)
            else:
                self._dismiss_quietly(where)
            self._close_panel(hwnd)

        if yes is None:
            self._step(steps, "WeChat asked 「修改群聊名称？」 and its 修改 was not read: nothing clicked", rows)
            cancel()
            raise _Stop("ask_unanswered", "微信问「修改群聊名称？」，没认出「修改」按钮，没点，已取消，群名没改")
        if where != hwnd:
            self._focus_window(where)                   # (a click goes only into the window in front: ``exact``)
        self._click_row(where, yes, exact=True)
        self._step(steps, "WeChat asked 「修改群聊名称？」: 修改 clicked", rows)
        self._sleep(0.8)
        again = self._capture_ocr(where if self._is_window_visible(where) else hwnd)
        if name_ask(again)[0] is not None:
            self._step(steps, "the question still shows after 修改 was clicked", again)
            cancel()
            raise _Stop("ask_stays", "点了「修改」以后微信还在问「修改群聊名称？」，已取消，群名可能没改")
        return again

    def _still_alone(self, dialog: Optional[int], hwnd: int, before: set, steps: list, typed: bool = False,
                     where: Optional[int] = None) -> None:
        """Typing into the panel's own field (no dialog): a window that appeared since the click (``before``) means the
        keys may go elsewhere (review 2026-12-03 #1): what was typed is cleared (``typed``), Esc, _Stop."""
        if dialog is not None or not self._new_windows(hwnd, before, 0):
            return
        if typed and where is not None:
            self._combo(where, VK_CONTROL, VK_A, exact=True)
            self._key(where, VK_BACK, exact=True)
        self._dismiss_quietly(hwnd)
        self._step(steps, "a window opened while typing into the panel: stopped")
        raise _Stop("unknown_window", "输入群名的时候冒出了别的窗口，已停下，什么都没改")

    def _close_dialog(self, dialog: Optional[int], hwnd: int) -> None:
        """Cancel the name's field (Esc) or close its dialog, then the panel (``_close_panel``)."""
        if dialog is not None and self._is_window_visible(dialog):
            self._close_window(dialog)
        else:
            self._dismiss_quietly(hwnd)
        self._close_panel(hwnd)

    def _close_panel(self, hwnd: int) -> None:
        """The group's info panel closed and seen closed: Esc, the window read, and while the panel still shows
        (``_panel_open``: WeChat 4.1 keeps it open after Esc, real PC 2026-12-05) the chat's 「…」 clicked once more
        where it was clicked to open it, the window read again.  What was seen is a step (``self._steps``); never
        raises (it runs right before a chore's own end or _Stop)."""
        steps = getattr(self, "_steps", None)
        say = (lambda text: steps.append(text)) if steps is not None else (lambda text: None)
        self._dismiss_quietly(hwnd)
        button, self._more = getattr(self, "_more", None), None
        try:
            self._sleep(0.3)
            if not _panel_open(self._capture_ocr(hwnd)):
                say("the panel closed")
                return
            if button is None:
                say("the panel is still open after Esc (no 「…」 known to click)")
                return
            say("the panel is still open after Esc: the chat's 「…」 clicked once more")
            self._click_row(hwnd, button, exact=True)
            self._sleep(0.6)
            say("the panel closed" if not _panel_open(self._capture_ocr(hwnd)) else
                "the panel is STILL OPEN after Esc and 「…」: left as it is")
        except (_Abort, _Stop) as e:
            say(f"the panel may still be open ({getattr(e, 'reason', None) or type(e).__name__})")


def wait_for(present: Callable[[], bool], seconds: float, sleep: Callable[[float], None] = time.sleep,
             every: float = 0.5) -> bool:
    """``present()`` asked every ``every`` seconds for ``seconds`` (first right away), never raising: the usual wait
    before a window is touched (PRM_OPEN_PICTURES: a picture just written may still be coming down)."""
    looks = max(1, int(round(seconds / every)) + 1)
    for look in range(looks):
        try:
            if present():
                return True
        except Exception:
            return False
        if look + 1 < looks:
            sleep(every)
    return False
