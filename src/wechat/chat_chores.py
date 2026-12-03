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
     allowed) compared with every block of the conversation pane (``find_picture``: a block of the pane's colour-change
     of about the thumbnail's shape whose picture is the thumbnail's, clearly better than any other); no thumbnail, no
     such block, two alike: nothing clicked.  The block clicked once; the window that opens (a new window of WeChat's,
     not titled like a chat, big enough: the viewer of the picture just proven) waited for, the file waited for, the
     viewer closed (none opened: Esc, nothing more).

2. Naming a group (PRM_GROUP_AUTO_NAME, src/prm/group_auto_name.py).  The shop owner, 2026-12-03: 「这个取名能不能自动
   取名？不然每拉一个新群，我都要手动改一个名字」.  A group nobody named cannot be found by WeChat's search (the send path
   refuses it: GROUP_NO_NAME), so it is opened from the session list: ``name_group``:

   - Ctrl+1 (the chats); the session list read (OCR); the ONE row whose text is the name WeChat makes for a group with no
     name — its members' names joined by 「、」 (``auto_name_fits``: every name in it one of THIS group's members, at
     least two, a last one cut off by 「…」 a beginning of one) — and that no other group with no name could show too
     (``others``: their members); none or more: nothing clicked;
   - the row clicked; the chat's title read back: that name with the group's member count 「(N)」, else Esc;
   - the chat's 「…」 (its info) clicked: the row OCR reads as 「…」 on the title's line, else the place WeChat 4 has it
     (MORE_FROM_RIGHT of the window's right edge, on the title's line: no text to read, as the (+) of 「发起群聊」); the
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

Windows only; WeChat 4 only (the main window's class).  Names are never logged.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Callable, Iterable, Optional

from . import friend_manager as fm
from .friend_manager import (DIALOG_CLASS, GENERIC_DIALOG_TITLES, VK_A, VK_BACK, VK_CONTROL, VK_ESCAPE, FriendManager,
                             _Abort, _centre, _clean_text, _is_search_placeholder, _label_text, _name_key,
                             _picker_shapes, _risk_line, _shape)

logger = logging.getLogger(__name__)

VK_RETURN = 0x0D
SEARCH_KEY = 0x46                  # Ctrl+F: WeChat's search box
CHAT_TAB = 0x31                   # Ctrl+1: WeChat 4's chats, with the session list
HEADER_Y1 = 0.10                   # the chat's title bar: rows that start above this (of the window's height)
TITLE_JOIN_GAP = 0.05              # two blocks of the title bar closer than this are one title (reader._title_parts)
LIST_X1_MAX = 0.45                 # the session list ends left of this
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
MORE_FROM_RIGHT = 40               # WeChat 4's 「…」 of a chat: this many pixels (at 100 %) left of the window's right
NAME_LABELS = ("群聊名称",)
NAME_DIALOG_TITLES = ("修改群聊名称", "群聊名称", "修改群名称", "编辑群聊名称", "修改群名")
NAME_CONFIRM = ("确定", "保存", "完成")
NAME_REACH = 0.08                  # 群聊名称's value: a row at most this far below the label (of the window's height)
# What WeChat says when this account may not rename the group (only the owner / admins may: 群管理 → 仅群主或管理员可修改
# 群名称).  Guessed from WeChat's wording, none read on this account yet: read in a text that was not there before the
# click, any of them stops the chore (``refused``: the admin's line about a group with no name stays as it is).
NAME_REFUSED = ("仅群主", "只有群主", "群主或管理员", "群主、管理员", "群主和管理员", "没有权限", "无权修改", "不能修改",
                "无法修改", "不支持修改")
PANEL_MEMBERS_MIN = 2              # the panel shows at least this many of the group's members' names (fewer members: all)
NAME_MAX_CHARS = 30
# find_picture: the conversation pane's blocks against the message's own thumbnail
MATCH_SIZE = 24                    # both compared at this many pixels a side, grey
MATCH_MAX = 22.0                   # mean difference (0-255) a block may have from the thumbnail at most
MATCH_MARGIN = 6.0                 # the best block is clearly better than the next: by this much
ASPECT_SLACK = 0.20                # a block's width / height within this of the thumbnail's
BLOCK_MIN_PX = 24                  # a block at least this wide and high (an icon, a letter is no picture)
BACKGROUND_TOLERANCE = 12          # a pixel this close to the pane's colour is background
SCAN_STEP = 2                      # the pane is looked at every this many pixels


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


def split_count(title: str) -> tuple[str, Optional[int]]:
    """A chat title and the member count after it (「…(3)」), None when it has none."""
    m = _COUNT.match(str(title or "").strip())
    return (m.group(1).strip(), int(m.group(2))) if m else (str(title or "").strip(), None)


def names_chat(title: str, name: str) -> bool:
    """Is a title read off the screen the chat ``name`` (a member count after it allowed; letters, digits and CJK only:
    an emoji or a space OCR does not read does not matter)?"""
    text, _ = split_count(title)
    return bool(_name_key(name)) and _name_key(text) == _name_key(name)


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


def _pane_box(rows: list[dict], width: int, height: int) -> Optional[tuple]:
    """The conversation pane in pixels: right of the session list (the title's left edge, a little less), below the
    title bar, above the input box.  None when the title is not read."""
    _, title_rows = header_title(rows)
    if not title_rows:
        return None
    left = max(0.0, float(title_rows[0]["x0"]) - 0.02)
    return int(left * width), int(HEADER_Y1 * height), width, int(INPUT_Y0 * height)


def _background(pane) -> tuple:
    """The pane's own colour: the commonest one."""
    small = pane.convert("RGB").resize((max(1, pane.width // 8), max(1, pane.height // 8)))
    colours = small.getcolors(small.width * small.height) or [(1, (255, 255, 255))]
    return max(colours)[1]


def _blocks(pane, background: tuple) -> list[tuple]:
    """The blocks of the pane that are not its colour: rectangles ``(x0, y0, x1, y1)`` (pane pixels) of rows of the
    pane that differ from it, split where a column of it is all background (a picture beside its avatar)."""
    from PIL import Image, ImageChops

    rgb = pane.convert("RGB")
    diff = ImageChops.difference(rgb, Image.new("RGB", rgb.size, background)).convert("L")
    mask = diff.point(lambda v: 255 if v > BACKGROUND_TOLERANCE else 0)
    width, height = mask.size
    bands, start = [], None
    for y in range(0, height, SCAN_STEP):
        busy = mask.crop((0, y, width, min(height, y + SCAN_STEP))).getbbox() is not None
        if busy and start is None:
            start = y
        elif not busy and start is not None:
            bands.append((start, y))
            start = None
    if start is not None:
        bands.append((start, height))
    out = []
    for top, bottom in bands:
        band = mask.crop((0, top, width, bottom))
        x, run = 0, None
        while x < width:
            busy = band.crop((x, 0, min(width, x + SCAN_STEP), bottom - top)).getbbox() is not None
            if busy and run is None:
                run = x
            elif not busy and run is not None:
                box = band.crop((run, 0, x, bottom - top)).getbbox()
                if box:
                    out.append((run + box[0], top + box[1], run + box[2], top + box[3]))
                run = None
            x += SCAN_STEP
        if run is not None:
            box = band.crop((run, 0, width, bottom - top)).getbbox()
            if box:
                out.append((run + box[0], top + box[1], run + box[2], top + box[3]))
    return out


def _difference(a, b) -> float:
    from PIL import ImageChops, ImageStat

    one = a.convert("L").resize((MATCH_SIZE, MATCH_SIZE))
    two = b.convert("L").resize((MATCH_SIZE, MATCH_SIZE))
    return float(ImageStat.Stat(ImageChops.difference(one, two)).mean[0])


def find_picture(image, rows: list[dict], thumb) -> tuple[Optional[dict], str]:
    """Where the conversation shows the picture ``thumb`` (a PIL image: the message's own thumbnail): ``(row, why)``,
    ``row`` a box in fractions of the window (as an OCR row: what ``_click_row`` clicks) or None and ``why`` for the
    log (counts and numbers only).  Every block of the pane (``_blocks``) of the thumbnail's shape (ASPECT_SLACK) and
    BLOCK_MIN_PX at least is compared with it (``_difference``); the best one counts when it is within MATCH_MAX and
    MATCH_MARGIN better than the next."""
    if image is None or thumb is None:
        return None, "no picture of the window" if image is None else "no thumbnail"
    try:
        width, height = image.size
        box = _pane_box(rows, width, height)
        if box is None:
            return None, "the chat's title was not read"
        pane = image.crop(box)
        background = _background(pane)
        tw, th = thumb.size
        aspect = tw / max(1, th)
        scored = []
        for x0, y0, x1, y1 in _blocks(pane, background):
            w, h = x1 - x0, y1 - y0
            if w < BLOCK_MIN_PX or h < BLOCK_MIN_PX or abs(w / max(1, h) - aspect) > ASPECT_SLACK * aspect:
                continue
            scored.append((_difference(pane.crop((x0, y0, x1, y1)), thumb), (x0, y0, x1, y1)))
    except Exception as e:                                  # (a picture of another shape: no guess is made)
        return None, f"the window's picture could not be looked at ({type(e).__name__})"
    scored.sort(key=lambda s: s[0])
    seen = ", ".join(f"{s:.1f}" for s, _ in scored[:4]) or "none of its shape"
    if not scored or scored[0][0] > MATCH_MAX:
        return None, f"no block of the conversation is the picture (differences: {seen})"
    if len(scored) > 1 and scored[1][0] - scored[0][0] < MATCH_MARGIN:
        return None, f"two blocks of the conversation look like the picture (differences: {seen})"
    x0, y0, x1, y1 = scored[0][1]
    left, top = box[0], box[1]
    return ({"t": "", "x0": (left + x0) / width, "x1": (left + x1) / width, "y0": (top + y0) / height,
             "y1": (top + y1) / height}, f"found (difference {scored[0][0]:.1f}; others: {seen})")


def _refusal(rows: list[dict], seen=frozenset()) -> str:
    """WeChat refusing the rename (NAME_REFUSED) in a row that was not there before (``seen``: cleaned texts)."""
    for r in rows or []:
        text = _clean_text(r.get("t", ""))
        if text and text not in seen and any(marker in text for marker in NAME_REFUSED):
            return " ".join(str(r.get("t", "")).split())[:60]
    return ""


def _shapes(rows: list[dict], names: Iterable[str] = ()) -> str:
    """Every row for the log, names hidden (``_picker_shapes``)."""
    return _picker_shapes(rows, names)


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

    def _chore(self, what: str, run: Callable[[int, list], dict]) -> dict:
        steps: list = []
        if self._ocr is None:
            return _result(False, "no_ocr", "需要屏幕识别（OCR），当前不可用", steps=steps)
        if not _windows():
            return _result(False, "unsupported", "只在 Windows 的微信上做", steps=steps)
        try:
            with self._ui_session() as hwnd:
                if hwnd is None:
                    return _result(False, "no_window", "未找到微信主窗口或无法切到前台", steps=steps)
                if not self._is_wechat4(hwnd):
                    return _result(False, "unsupported", "这台电脑的微信不是 4.0 的界面", steps=steps)
                quiet = self._quiet_begin()
                if quiet is False:
                    return _result(False, "stopped", "机器人在停，什么都没做", steps=steps)
                try:
                    out = run(hwnd, steps)
                except _Stop as stop:
                    logger.info("Window chores: %s stopped at %s (steps: %s)", what, stop.reason, ", ".join(steps))
                    return _result(False, stop.reason, stop.message, steps=steps)
                except _Abort as e:
                    logger.warning("Window chores: %s stopped: %s (steps: %s)", what, e, ", ".join(steps))
                    return _result(False, "aborted", f"微信窗口状态异常，已中止：{e}", steps=steps)
                finally:
                    self._quiet_end(quiet)
                logger.info("Window chores: %s: %s (steps: %s)", what, out.get("reason"), ", ".join(steps))
                return {**out, "steps": steps}
        except Exception:
            logger.exception("Window chores: %s failed (steps: %s)", what, ", ".join(steps))
            return _result(False, "error", "出错了，已中止（详见日志）", steps=steps)

    def _quiet_begin(self):
        """SEND_QUIET on (the window controller's ``_quiet``): what a send does around its typing, done around a chore
        too (``_begin_quiet``: the user's clipboard saved, the chat's name and the group's name pasted out of the
        clipboard's history; ``_end_quiet`` after it: the clipboard written back once WeChat used it, the focus given
        back).  The session; None when SEND_QUIET is off (the clipboard left as the friend manager leaves it); False when
        the bot stopped while waiting for the user's pause (nothing is done)."""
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

    def _open_chat(self, hwnd: int, name: str, steps: list) -> int:
        """The chat ``name`` opened by WeChat's search the way the send path opens one (``navigate_to_chat``: the
        contacts tab, Ctrl+F, the name pasted into the search box, Enter on the first result), here through the guarded
        keys (only while WeChat's main window is in front, and quiet: the send path logs the name) and its title read
        back (the session list's search box read too: the title is what is right of it); Esc and _Stop when it is not
        that chat, or nothing is read."""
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
        if not list_edge(rows) or not names_chat(title, name):
            self._step(steps, f"the chat opened, its title read as {_shape(title) or 'nothing'}"
                              f"{'' if list_edge(rows) else ' (the session list not read)'}: not the chat", rows)
            self._dismiss_quietly(hwnd)
            raise _Stop("wrong_chat", "搜出来打开的不是这个聊天（标题对不上），什么都没点")
        self._step(steps, "the chat opened by the search and its title read back", rows)
        return hwnd

    def _new_window(self, hwnd: int, before: Optional[set], recognise: Callable[[int, str], bool],
                    steps: list, what: str) -> Optional[int]:
        """The window a click opened: a window of WeChat's that was not there before (``before``), looked for
        WINDOW_LOOKS times; the first one ``recognise(h, title)`` takes.  New windows it does not take (titled like a
        chat: never) are closed and _Stop; none at all: None."""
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
                if not self._is_chat_title(str(win32gui.GetWindowText(h) or "").strip()):
                    self._close_window(h)
            self._step(steps, f"{len(fresh)} window(s) opened that are not {what}: closed ({'; '.join(described)})")
            raise _Stop("unknown_window", f"点了以后出现的窗口认不出是{'查看器' if 'viewer' in what else what}，已关掉")
        return None

    def _big_enough(self, h: int) -> bool:
        import win32gui
        try:
            l, t, r, b = win32gui.GetWindowRect(h)
        except Exception:
            return False
        return r - l >= WINDOW_MIN_PX and b - t >= WINDOW_MIN_PX

    # ── 1. opening a picture ───────────────────────────────────────────────────────────────────────────────────

    def open_record(self, name: str, title: str, present: Callable[[], bool], *, newest: bool = True,
                    wait: float = FILE_WAIT_SEC) -> dict:
        """The forwarded 聊天记录 titled ``title`` of the chat ``name`` opened in its viewer, so WeChat downloads its
        pictures, until ``present()`` says the file wanted is there (``wait`` seconds at most), then the viewer closed.
        ``newest``: the record is the chat's newest of that title (the lowest card of that title is it); not: nothing is
        clicked.  ``ok`` True when ``present()`` said so."""
        name, title = " ".join(str(name or "").split()), " ".join(str(title or "").split())
        if not name or not title:
            return _result(False, "invalid", "没有聊天名或聊天记录的标题", steps=[])
        return self._chore("open a record", lambda hwnd, steps: self._open_record(hwnd, name, title, present, newest,
                                                                                  wait, steps))

    def _open_record(self, hwnd, name, title, present, newest, wait, steps) -> dict:
        hwnd = self._open_chat(hwnd, name, steps)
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
        self._click_row(hwnd, card, exact=True)
        self._step(steps, "the newest card of the record clicked")
        title_key = _name_key(title)

        def is_viewer(h: int, shown: str) -> bool:
            if RECORD_WORD in shown or (title_key and _name_key(shown) == title_key):
                return True
            if shown in GENERIC_DIALOG_TITLES and self._big_enough(h):
                return any(_name_key(r.get("t")) == title_key for r in self._capture_ocr(h))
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
                     wait: float = FILE_WAIT_SEC) -> dict:
        """The picture message of the chat ``name`` whose thumbnail is the file ``thumb()`` gives opened in its viewer,
        so WeChat downloads it, until ``present()`` says so (``wait`` seconds at most), then the viewer closed.  The
        chat opened alone may be enough (``present`` asked first).  ``ok`` True when ``present()`` said so."""
        name = " ".join(str(name or "").split())
        if not name:
            return _result(False, "invalid", "没有聊天名", steps=[])
        return self._chore("open a picture", lambda hwnd, steps: self._open_picture(hwnd, name, present, thumb, wait,
                                                                                    steps))

    def _open_picture(self, hwnd, name, present, thumb, wait, steps) -> dict:
        hwnd = self._open_chat(hwnd, name, steps)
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
        box, why = find_picture(getattr(self._ocr, "last_image", None), rows, picture)
        self._step(steps, f"the picture in the conversation: {why}", rows)
        if box is None:
            self._dismiss_quietly(hwnd)
            raise _Stop("not_visible", "聊天里没认准这张图在哪儿，什么都没点")
        before = self._window_snapshot(hwnd)
        if before is None:
            self._dismiss_quietly(hwnd)
            raise _Stop("no_windows", "列不出微信的窗口，什么都没点")
        self._click_row(hwnd, box, exact=True)
        self._step(steps, "the picture clicked")
        viewer = self._new_window(hwnd, before, lambda h, shown: self._big_enough(h), steps, "the picture's viewer")
        if viewer is None:
            self._dismiss_quietly(hwnd)
            got = self._wait(present, 1.0)
            self._step(steps, "no viewer opened; Esc")
            return _result(got, "no_viewer" if not got else "chat", "点了图，没打开查看图片的窗口" if not got
                           else "打开聊天以后图就有了")
        try:
            got = self._wait(present, wait)
            self._step(steps, f"the file {'came' if got else 'did not come'} while the viewer was open")
        finally:
            self._close_window(viewer)
            self._step(steps, "the viewer closed")
        return _result(got, "opened" if got else "not_downloaded",
                       "点开过这张图，下载下来了" if got else "点开过这张图，还是没下载下来")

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
        listed = [r for r in rows if float(r.get("x1", 1.0)) <= min(LIST_X1_MAX, edge + 0.02)
                  and float(r.get("y0", 0.0)) > 0.06 and not _is_search_placeholder(r.get("t", ""))]
        fits = [r for r in listed if auto_name_fits(r.get("t", ""), members)]
        alike = [r for r in fits if any(auto_name_fits(r.get("t", ""), group) for group in others)]
        self._step(steps, f"session list read: {len(listed)} row(s), {len(fits)} fit the group, {len(alike)} fit "
                          "another group with no name too", rows)
        if alike or len(fits) > 1:
            raise _Stop("ambiguous", "聊天列表里不止一个没名字的群像它，分不清，什么都没点")
        if not fits:
            raise _Stop("not_listed", "聊天列表里（第一屏）没找到这个没名字的群，什么都没点")
        self._click_row(hwnd, fits[0], exact=True)
        self._sleep(0.4)
        rows = self._capture_ocr(hwnd)
        title, title_rows = header_title(rows)
        text, shown = split_count(title)
        if shown != count or not auto_name_fits(text, members):
            self._step(steps, f"the chat opened, its title read as {_shape(title) or 'nothing'} ({shown} member(s), "
                              f"{count} expected): not the group", rows)
            self._dismiss_quietly(hwnd)
            raise _Stop("wrong_chat", "点开的聊天标题对不上这个群（名字或人数），什么都没改")
        self._step(steps, f"the group opened: its title fits, {count} members")
        seen = {_clean_text(r.get("t", "")) for r in rows}
        self._open_panel(hwnd, rows, title_rows, steps)
        target, label, rows = self._read_panel(hwnd, members, steps)
        return self._rename(hwnd, target, label, rows, name, seen, dry_run, steps)

    def _open_panel(self, hwnd: int, rows: list, title_rows: list, steps: list) -> None:
        """The chat's 「…」 clicked: the row OCR reads as it on the title's line right of the title, else WeChat 4's place
        for it (MORE_FROM_RIGHT pixels from the window's right edge, on the title's line)."""
        line = title_rows[0]
        cy = _centre(line)[1]
        more = [r for r in rows if _clean_text(r.get("t", "")) in MORE_TEXTS and abs(_centre(r)[1] - cy) < 0.03
                and float(r["x0"]) > float(title_rows[-1]["x1"])]
        if more:
            self._click_row(hwnd, max(more, key=lambda r: float(r["x0"])), exact=True)
            self._step(steps, "the chat's 「…」 clicked where it was read")
        else:
            left, top, right, bottom = self._rect_of(hwnd)
            x = right - int(MORE_FROM_RIGHT * fm._get_window_scale(hwnd))
            y = top + int(cy * max(1, bottom - top))
            self._click_at(hwnd, x, y)
            self._step(steps, "the chat's 「…」 clicked by its place (not read)")
        self._sleep(0.6)

    def _read_panel(self, hwnd: int, members: list, steps: list) -> tuple:
        """The info panel: ``(the row of 群聊名称's value to click, the label, rows)``; it must read 「群聊名称」 and at
        least PANEL_MEMBERS_MIN of the members' names (all of them when fewer) right of the conversation; else Esc and
        _Stop."""
        rows = self._capture_ocr(hwnd)
        labels = [r for r in rows if _label_text(r) in NAME_LABELS]
        label = max(labels, key=lambda r: float(r.get("x0", 0.0))) if labels else None
        keys = {_name_key(m) for m in members}
        read = set()
        if label is not None:
            for r in rows:
                if float(r.get("x0", 0.0)) >= float(label["x0"]) - 0.05 and _name_key(r.get("t")) in keys:
                    read.add(_name_key(r.get("t")))
        need = min(PANEL_MEMBERS_MIN, len(keys))
        self._step(steps, f"the panel: 群聊名称 {'read' if label is not None else 'NOT read'}, {len(read)} of the "
                          f"group's members' names read in it ({need} needed)", rows)
        if label is None or len(read) < need:
            self._dismiss_quietly(hwnd)
            raise _Stop("no_panel", "没认出这个群的「聊天信息」（没读到「群聊名称」或群成员），已关掉，什么都没改")
        below = [r for r in rows if r is not label and 0 <= float(r["y0"]) - float(label["y1"]) <= NAME_REACH
                 and float(r["x0"]) < float(label["x1"]) + 0.15 and float(r["x1"]) > float(label["x0"]) - 0.02]
        beside = [r for r in rows if r is not label and abs(_centre(r)[1] - _centre(label)[1]) < 0.015
                  and float(r["x0"]) > float(label["x1"])]
        value = min(below, key=lambda r: float(r["y0"])) if below else (min(beside, key=lambda r: float(r["x0"]))
                                                                          if beside else None)
        return value or label, label, rows

    def _rename(self, hwnd, target, label, rows, name, seen, dry_run, steps) -> dict:
        seen = seen | {_clean_text(r.get("t", "")) for r in rows}
        before = self._window_snapshot(hwnd)
        self._click_row(hwnd, target, exact=True)
        self._step(steps, "群聊名称 clicked" + (" (its value)" if target is not label else ""))
        self._sleep(0.5)
        dialog = None
        if before is not None:
            dialog = self._find_new_dialog(hwnd, before, NAME_DIALOG_TITLES)
            if dialog is None:
                plain = self._find_new_dialog(hwnd, before, GENERIC_DIALOG_TITLES, cls=DIALOG_CLASS)
                if plain is not None and any(_label_text(r) in NAME_LABELS for r in self._capture_ocr(plain)):
                    dialog = plain
        where = dialog or hwnd
        if dialog is not None:
            self._focus_window(dialog)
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
        self._combo(where, VK_CONTROL, VK_A, exact=True)
        self._sleep(0.05)
        self._paste(where, name, exact=True)
        self._sleep(0.4)
        rows = self._capture_ocr(where)
        key = _name_key(name)
        typed = [r for r in rows if key and key in _name_key(r.get("t"))]
        if dialog is None:
            in_box = [r for r in typed if float(r.get("y0", 0.0)) >= INPUT_Y0 and float(r["x1"]) < float(label["x0"])]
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
        refused = _refusal(after, seen) or _risk_line(after, seen)
        if dialog is not None and self._is_window_visible(dialog):
            self._close_window(dialog)
        self._dismiss_quietly(hwnd)
        if refused:
            self._step(steps, "WeChat refused the rename")
            raise _Stop("refused", "微信不让改群名（可能只有群主能改）")
        self._step(steps, "the panel closed")
        return _result(True, "typed", "群名输进去并确认了（要等微信数据库里有了才算）")

    def _close_dialog(self, dialog: Optional[int], hwnd: int) -> None:
        """Cancel the name's field (Esc) or close its dialog, then the panel (Esc)."""
        if dialog is not None and self._is_window_visible(dialog):
            self._close_window(dialog)
        else:
            self._dismiss_quietly(hwnd)
        self._dismiss_quietly(hwnd)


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
