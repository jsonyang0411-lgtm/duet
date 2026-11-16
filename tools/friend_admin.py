"""CLI tool to test and control WeChat friend operations on Windows.

Usage:
    # Immediately check and accept pending friend requests
    python tools/friend_admin.py --accept

    # Search and send friend request to a wxid or phone number
    python tools/friend_admin.py --add 13800000000 --message "你好，请通过一下"

    # ... with a remark (备注) typed into WeChat 4.0's application window when OCR finds its field
    python tools/friend_admin.py --add 13800000000 --message "你好" --remark "抖音-测试"

    # Inspect current WeChat window and OCR preview
    python tools/friend_admin.py --status

    # Try 「发起群聊」 without making a group (「先试一下」 from the source, no EXE build needed): opens the picker,
    # searches and ticks each contact, reads them back, closes WITHOUT 完成.  Stop the bot first: both use the window.
    python tools/friend_admin.py --group-try "老板的备注" "达人的聊天名"
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

# Add project root to sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.wechat.friend_manager import FriendManager
from src.wechat.window_controller import WeChatWindowController

try:
    from src.wechat.ocr.win_ocr import WindowsOcrEngine
except ImportError:
    WindowsOcrEngine = None


def main() -> None:
    parser = argparse.ArgumentParser(description="WeChat Friend Management CLI")
    parser.add_argument("--accept", action="store_true", help="Accept all pending friend requests")
    parser.add_argument("--add", metavar="TARGET", help="Search and add a friend by phone number or wxid")
    parser.add_argument("--message", default="", help="Greeting message / reason for adding friend")
    parser.add_argument("--remark", default="", help="Remark (备注) for the new friend (WeChat 4.0 only, found by OCR)")
    parser.add_argument("--status", action="store_true", help="Check WeChat window and OCR state")
    parser.add_argument("--group-try", nargs="+", metavar="NAME",
                        help="Dry run of 「发起群聊」 with these contacts (their names in this account): no group is made")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

    print(f"DPI awareness of this process: {_dpi_like_the_bot()}")       # before anything looks at a window
    win_ctrl = WeChatWindowController()
    ocr_engine = WindowsOcrEngine(window=win_ctrl) if WindowsOcrEngine else None
    mgr = FriendManager(window_controller=win_ctrl, ocr_engine=ocr_engine)

    if args.status:
        hwnd = win_ctrl.find_hwnd()
        print(f"WeChat main window HWND: {hwnd}")
        if hwnd:
            fg_info = win_ctrl.get_foreground_info()
            print(f"Foreground info: {fg_info}")
            if ocr_engine:
                try:
                    rows = ocr_engine.capture()
                except Exception as e:
                    print(f"OCR failed: {e}")
                    sys.exit(1)
                print(f"Captured {len(rows)} OCR text elements:")
                for r in rows[:15]:
                    print(f"  [{r.get('x0'):.3f}, {r.get('y0'):.3f}] {r.get('t')}")
                if len(rows) > 15:
                    print(f"  ... and {len(rows) - 15} more")
            else:
                print("No OCR engine: the Windows OCR is not available here")
        return

    if args.accept:
        print("Checking 'New Friends' list and accepting pending requests...")
        accepted = mgr.accept_friend_requests()
        if accepted:
            print(f"Successfully accepted {len(accepted)} friend request(s):")
            for item in accepted:
                print(f"  - Accepted at {item.get('timestamp')}")
        else:
            print("Nothing accepted (no pending requests, or the window / OCR failed: see the log above).")
        return

    if args.add:
        target = args.add.strip()
        msg = args.message.strip()
        remark = args.remark.strip()
        print(f"Sending friend request to: {target} (message: {msg!r}" + (f", remark: {remark!r}" if remark else "") + ")...")
        res = mgr.add_friend(target, message=msg, remark=remark) if remark else mgr.add_friend(target, message=msg)
        print(f"Result: {res.get('message')}")
        if remark:
            print("Remark: " + ("typed into the 备注 field" if res.get("remark_set") else
                                "NOT typed (no 备注 field seen: send the 'Friend management' log lines above)"))
        if not res.get("ok"):
            sys.exit(1)
        return

    if args.group_try:
        names = [n.strip() for n in args.group_try if n.strip()]
        # every step's rows in the output (their shapes only, never a name): one run shows how the real window reads
        logging.getLogger("src.wechat.friend_manager").setLevel(logging.DEBUG)
        print(f"Trying 「发起群聊」 with {len(names)} contact(s); 完成 is never clicked, no group is made...")
        res = mgr.create_group(names, dry_run=True)
        print("Result: " + _without_names(res, names))
        if not res.get("ok"):
            sys.exit(1)
        return

    parser.print_help()


def _dpi_like_the_bot() -> str:
    """This process made per-monitor DPI aware before anything looks at a window, as the packaged bot is from its
    first line (desktop.py), and what it is now ("per-monitor aware" expected), for the first line printed.

    Real PC 2026-11-14, a 200 % screen: run from the source without this, the tool measured WeChat's (+) menu as
    164x164 where the bot measures 328x328, and its click on 「发起群聊」 fell beside the item (the menu closed, no
    window opened) while the same code in the bot opened the picker.  A tool that is to say what the bot would do must
    see the screen as the bot does."""
    if sys.platform != "win32":
        return "not Windows"
    import ctypes
    from src.wechat.friend_manager import _ensure_dpi_aware
    _ensure_dpi_aware()
    try:
        value = ctypes.c_int(-1)
        ctypes.windll.shcore.GetProcessDpiAwareness(None, ctypes.byref(value))
        return {0: "unaware", 1: "system aware", 2: "per-monitor aware"}.get(value.value, f"unknown ({value.value})")
    except Exception as e:
        return f"unknown ({e})"


def _without_names(res: dict, names: list) -> str:
    """The result of a 「发起群聊」 try as one line to send back: ok, reason, whether 完成 was read, and the message
    with each name given on the command line replaced by 「成员N」 (the log lines above never hold a name either)."""
    message = str(res.get("message") or "")
    for n, name in sorted(enumerate(names, 1), key=lambda item: -len(item[1])):
        message = message.replace(name, f"成员{n}")
    parts = [f"ok={bool(res.get('ok'))}"]
    if res.get("reason"):
        parts.append(f"reason={res['reason']}")
    if "done_read" in res:
        parts.append(f"完成 read={bool(res['done_read'])}" + (f" (by its {res['done_by']})" if res.get("done_by") else ""))
    return ", ".join(parts) + f" | {message}"


if __name__ == "__main__":
    main()
