"""One strictly read-only look at a proven WeChat conversation. No keyboard, mouse or clipboard."""
from __future__ import annotations

import io
import re
import time

from . import chat_chores as chores
from .ocr.win_ocr import WindowsOcrEngine, print_window, rows_from_lines
from .quiet_send import IdleGate, Win32Desktop


def _key(text):
    return "".join(text.split()).casefold()


def target_matches(backend, chat, name):
    """Require a current, unique database target, including rivals outside the relay allowlist."""
    chats = backend.recent_chats(limit=0)
    if not chats or not any(row["chat"] == chat and row["name"] == name for row in chats):
        return None
    others = [r for r in chats if r["chat"] != chat]
    group = chat.endswith("@chatroom")
    if name:
        bare_name, count = chores.split_count(name)
        if backend._namesake(chat, name) or any(
                _key(r["name"]) == _key(name) or
                (count is not None and r["kind"] == "group" and _key(r["name"]) == _key(bare_name))
                for r in others):
            return None

        def matches(title):
            bare, count = chores.split_count(title)
            return (title == name or (group and count is not None and bare == name)) and not any(
                _key(r["name"]) == _key(title) for r in others)
        return matches

    # A nameless group must already be open. Require both the member count and a unique complete title.
    if not group:
        return None
    unnamed = [r["chat"] for r in chats if not r["name"] and r["kind"] == "group"]
    groups = {}
    for other in unnamed:
        people = backend.group_members(other)
        if not people or any(not p.get("name") for p in people):
            return None
        groups[other] = [p["name"] for p in people]

    def matches(title):
        bare, count = chores.split_count(title)
        if not count or re.search(r"…|\.\.\.", bare) or any(
                _key(r["name"]) in (_key(bare), _key(title)) for r in others if r["name"]):
            return False
        return [key for key, members in groups.items()
                if len(members) == count and chores.auto_name_fits(bare, members)] == [chat]
    return matches


def _frame(hwnd):
    """PrintWindow isolates this HWND. Only the header band enters the local OCR worker."""
    engine = WindowsOcrEngine()
    if not engine.prepare():
        return None, []
    image = print_window(hwnd)
    width, height = image.size
    header = image.crop((0, 0, width, int(height * 0.12)))
    return image, rows_from_lines(engine._recognize(header), image)


def _selected_frame(hwnd, name, still_safe):
    """Only an accessible session list item, never search/Enter, Invoke, or a click. Some Qt builds expose none."""
    try:
        import uiautomation as uia
        with uia.UIAutomationInitializerInThread():
            root = uia.ControlFromHandle(hwnd)
            targets = [item for item, _ in uia.WalkControl(root, maxDepth=7)
                       if item.ControlTypeName == "ListItemControl" and item.Name == name
                       and item.GetParentControl().Name in ("会话", "会话列表", "聊天列表")]
            if len(targets) != 1:
                return None
            target = targets[0]
            patterns = [item.GetSelectionItemPattern() for item in target.GetParentControl().GetChildren()
                        if item.ControlTypeName == "ListItemControl"]
            previous = [p for p in patterns if p and p.IsSelected]
            selection = target.GetSelectionItemPattern()
            if len(previous) != 1 or not selection or selection.IsSelected or not still_safe():
                return None
            try:
                selection.Select()
                time.sleep(0.4)
                if still_safe() and selection.IsSelected:
                    return _frame(hwnd)
            finally:
                if still_safe() and selection.IsSelected:
                    previous[0].Select()
    except Exception:
        return None


def _crop(image, rows, separate):
    """Use the title's left edge and the input separator in this very frame. No whole-window fallback."""
    _, header = chores.header_title(rows)
    if not header or bool(chores.list_edge(rows)) == separate:
        return None
    width, height = image.size
    left = int(header[0]["x0"] * width)
    if (not separate and left < width * 0.20) or left > width * 0.65:
        return None
    top = int(max(chores.HEADER_Y1, max(r["y1"] for r in header) + chores.PANE_TOP_GAP) * height)
    right = int(chores.PANE_RIGHT * width)
    bottom = chores._input_top(image, left, right, top)
    if not bottom or bottom <= top or bottom > height * 0.90:
        return None
    with io.BytesIO() as output:
        image.crop((left, top, right, bottom)).convert("RGB").save(output, "JPEG", quality=90)
        return output.getvalue()


def capture(backend, chat, name):
    window = backend.window_controller
    matches = target_matches(backend, chat, name)
    if not matches or not backend._running:
        return None
    desktop = window._desktop or Win32Desktop()
    quiet = backend._screenshot_quiet
    gate = IdleGate(desktop, quiet.idle_sec or 3, quiet.idle_max_wait_sec)
    if desktop.last_input_tick() is None or not gate.wait(alive=window.alive, abandon_busy=True):
        return None
    if not backend.window_lock.acquire(blocking=False):
        return None
    try:
        tick = desktop.last_input_tick()
        if tick is None or gate.idle_seconds() < (quiet.idle_sec or 3) or not backend._running:
            return None
        previous = desktop.foreground_window()
        separate = window.find_chat_window(name) if name else None
        hwnd = separate or window.find_hwnd(force=True, wake=False)
        if not previous or not hwnd or not window._validate_hwnd(hwnd) or desktop.last_input_tick() != tick:
            return None
        snapshot = window._capture_window_state(hwnd)

        def safe():
            return (backend._running and desktop.last_input_tick() == tick and
                    desktop.foreground_window() == hwnd and window._validate_hwnd(hwnd))

        try:
            if snapshot.was_iconic or not snapshot.was_visible:
                import win32con
                import win32gui
                win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
            if previous != hwnd:
                desktop.bring_forward(hwnd)
            if not safe():
                return None
            image, rows = _frame(hwnd)
            title, _ = chores.header_title(rows)
            if not matches(title):
                if separate or not name or not chores.list_edge(rows) or not safe():
                    return None
                switched = _selected_frame(hwnd, name, safe)
                if not switched:
                    return None
                image, rows = switched
                title, _ = chores.header_title(rows)
            if not safe() or not matches(title):
                return None
            # A rename or newly ambiguous name during idle wait / activation invalidates the capture.
            current = target_matches(backend, chat, name)
            if not current or not current(title) or not safe():
                return None
            return _crop(image, rows, bool(separate))
        finally:
            # Never minimize or refocus over somebody who has taken the keyboard or mouse.
            if desktop.last_input_tick() == tick:
                try:
                    window._restore_window_state(snapshot, hwnd)
                finally:
                    if (previous != hwnd and desktop.foreground_window() == hwnd and desktop.is_window(previous)
                            and desktop.last_input_tick() == tick):
                        desktop.bring_forward(previous)
    finally:
        backend.window_lock.release()
