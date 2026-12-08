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
    # Every picture it read is kept in data/group-try/<time>/ on this PC (they show names: never sent anywhere).
    python tools/friend_admin.py --group-try "老板的备注" "达人的聊天名"

    # 窗口里点开没下载的图 (PRM_OPEN_PICTURES), a try: opens the chat (its name typed into WeChat's search, its title read
    # back), finds the newest forwarded 聊天记录 (or picture) of it on the screen, opens its viewer, waits a moment and
    # closes it.  Nothing is typed into the chat, nothing sent.  <chat>: a chat id (wxid_… / …@chatroom) or the chat's
    # exact name.  Stop the bot first.  The pictures of each step: data/open-try/<time>/ on this PC (they show the chat).
    python tools/friend_admin.py --open-try "达人的聊天名"
    python tools/friend_admin.py --open-try "达人的聊天名" --what picture

    # 新群自动起名 (PRM_GROUP_AUTO_NAME), a try: opens the group with no name from the session list, its 「聊天信息」,
    # clicks 「群聊名称」 and closes WITHOUT typing.  「list」: the groups with no name, numbered (no names printed), the one
    # active last first, with about where each is in the session list (pick one likely on its first screen).
    # The pictures of each step: data/name-try/<time>/ on this PC.
    python tools/friend_admin.py --name-try list
    python tools/friend_admin.py --name-try 1
"""

from __future__ import annotations

import argparse
import logging
import shutil
import sys
import time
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
    parser.add_argument("--open-try", metavar="CHAT",
                        help="Try PRM_OPEN_PICTURES: open the chat's newest 聊天记录 (or picture) in its viewer and close it")
    parser.add_argument("--what", choices=("record", "picture"), default="record",
                        help="--open-try: a forwarded 聊天记录 (the default) or a picture message")
    parser.add_argument("--name-try", metavar="GROUP",
                        help="Try PRM_GROUP_AUTO_NAME up to the 群聊名称 field, nothing typed: 「list」, a number of it, or "
                             "a group id")
    parser.add_argument("--bot-dir", default="", help="--open-try / --name-try: the bot's folder (its .env, data\\)")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

    print(f"DPI awareness of this process: {_dpi_like_the_bot()}")       # before anything looks at a window
    if args.open_try or args.name_try:
        sys.exit(_chore_try(args))
    win_ctrl = WeChatWindowController()
    ocr_engine = WindowsOcrEngine(window=win_ctrl) if WindowsOcrEngine else None
    kept = None
    if args.group_try and ocr_engine is not None:      # a try keeps every picture it read on this PC, to look at
        kept = _KeepPictures(ocr_engine, _pictures_folder())
    mgr = FriendManager(window_controller=win_ctrl, ocr_engine=kept if kept is not None else ocr_engine)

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
        if kept is not None and kept.count:
            print(f"Pictures of each step ({kept.count} read; they show contacts' names, keep them on this PC): "
                  f"{kept.folder}")
        print("Result: " + _without_names(res, names))
        if not res.get("ok"):
            sys.exit(1)
        return

    parser.print_help()


PICTURES_KEPT = 5                 # --group-try keeps the pictures of this many runs (data/group-try/<time>/)
TRY_WAIT_SEC = 12.0               # --open-try: the viewer stays open this long at most (closed once the file is there)
TRY_GROUP_NAME = "试一下起名"     # --name-try: the name checked (never typed)
FIRST_SCREEN_ROWS = 8             # --name-try list: the session list's first screen shows about this many chats
SCROLL_REACH = 2                  # … and the try's scrolls reach about this many screens more (chat_chores, a guess)


STATUS_URL = "http://127.0.0.1:7327/api/status"   # the bot's console (src/web/server.py)


def _bot_running(url: str = STATUS_URL) -> bool:
    """Is the bot running on this PC (its console answers /api/status and says ``running``)?  A try drives the same
    window and reads the same database: never while it runs (review 2026-12-03 #11).  Not answering: not running."""
    import json
    import urllib.request
    try:
        with urllib.request.urlopen(url, timeout=2) as answer:
            return bool(json.loads(answer.read().decode("utf-8") or "{}").get("running"))
    except Exception:
        return False


def _chore_try(args, backend=None, engine=None, out=print, running=None) -> int:
    """--open-try / --name-try (src/wechat/chat_chores.py through the backend's ``open_record_pictures`` /
    ``open_chat_picture`` / ``name_group``): the bot's backend over WeChat's database (tools/record_picture_probe.py
    ``open_backend``, read-only), window chores made like the bot's (this tool's OCR engine keeping each picture it read in
    data/open-try|name-try/<time>/, the last PICTURES_KEPT runs), the friend manager's log at DEBUG (each step's rows,
    shapes only).  Prints the steps and the result, never a name; exit code 0 when it went through, 1 when it stopped,
    2 when the bot's data cannot be read or the bot is running (``_bot_running``: refused before anything)."""
    from src.wechat.chat_chores import ChatChores

    if (running or _bot_running)():
        out("FAIL the bot is running on this PC: stop it first (both drive the same WeChat window)")
        return 2
    if backend is None:
        sys.path.insert(0, str(PROJECT_ROOT / "tools"))
        from record_picture_probe import Stop, bot_dir_of, open_backend
        try:
            backend, _ = open_backend(bot_dir_of(PROJECT_ROOT, args.bot_dir))
        except Stop as stop:
            out(str(stop))
            return 2
    for name in ("src.wechat.friend_manager", "src.wechat.chat_chores"):
        logging.getLogger(name).setLevel(logging.DEBUG)
    kind = "open-try" if args.open_try else "name-try"
    if engine is None:
        engine = WindowsOcrEngine(window=backend.window_controller) if WindowsOcrEngine else None
    kept = _KeepPictures(engine, _pictures_folder(PROJECT_ROOT / "data" / kind)) if engine is not None else None
    manager = FriendManager(window_controller=backend.window_controller, ocr_engine=kept,
                            ui_lock=backend.window_lock, chat_names=backend.chat_names)
    backend.set_window_chores(ChatChores.from_manager(manager))
    if args.open_try:
        res = _open_try(backend, args.open_try.strip(), args.what, out)
    else:
        res = _name_try(backend, args.name_try.strip(), out)
    if res is None:
        return 1
    for n, step in enumerate(res.get("steps") or [], 1):
        out(f"  step {n}: {step}")
    if kept is not None and kept.count:
        out(f"Pictures of each step ({kept.count} read; they show the chat: keep them on this PC): {kept.folder}")
    out(f"Result: ok={bool(res.get('ok'))}, reason={res.get('reason') or '?'} | {res.get('message') or ''}")
    return 0 if res.get("ok") else 1


def _open_try(backend, chat: str, what: str, out) -> dict | None:
    """--open-try: the chat (an id, or its exact name in the session list), its newest 聊天记录 / picture."""
    if not (chat.endswith("@chatroom") or chat.startswith("wxid_")):
        found = [c for c in backend.recent_chats(limit=0, query=chat) or []
                 if "".join(str(c.get("name") or "").split()).casefold() == "".join(chat.split()).casefold()]
        if len(found) != 1:
            out(f"FAIL {len(found)} chat(s) of the session list have this name exactly: give its id")
            return None
        chat = found[0]["chat"]
    read = backend.chat_lines(chat, 60) or {}
    lines = [ln for ln in read.get("lines") or [] if ln.get("kind") == ("record" if what == "record" else "image")]
    if not lines:
        out(f"FAIL no {'forwarded 聊天记录' if what == 'record' else 'picture'} among the chat's latest 60 lines")
        return None
    target = lines[-1]
    message_id = str(target.get("id") or "")
    asks = what == "picture" and callable(getattr(backend, "picture_present", None))
    if asks and backend.picture_present(chat, message_id):
        out("NOTE the picture's own file is on this PC already: the try opens nothing then")
    out(f"Trying to open the newest {'聊天记录' if what == 'record' else 'picture'} of the "
        f"{'group' if chat.endswith('@chatroom') else 'private chat'} "
        f"({time.strftime('%m-%d %H:%M', time.localtime(target.get('at') or 0))}); "
        + (f"the viewer is closed once the picture's file is on this PC, after {TRY_WAIT_SEC:.0f} s at most"
           if asks else f"it is closed after {TRY_WAIT_SEC:.0f} s (whether the files came is not looked at)")
        + ", nothing is typed into the chat...")
    opener = backend.open_record_pictures if what == "record" else backend.open_chat_picture
    present = (lambda: backend.picture_present(chat, message_id)) if asks else (lambda: False)
    return opener(chat, message_id, present, wait=TRY_WAIT_SEC)


def _name_try(backend, which: str, out) -> dict | None:
    """--name-try: ``list`` prints the groups with no name, the one active last first (numbered, the id's last 8
    characters, how many are in it, when it was active last, about where it is in the session list and whether it is
    likely on its first screen: real PC 2026-12-04, the newest group with no name was further down); a number picks one
    of that list, else ``which`` is a group id."""
    groups = [g for g in backend.recent_groups(limit=0) or [] if not g.get("name")]
    groups.sort(key=lambda g: -(g.get("last_at") or 0))
    if which == "list":
        try:
            chats = backend.recent_chats(limit=0) or []
        except Exception:
            chats = []
        place = {c.get("chat"): n for n, c in enumerate(chats, 1)}
        out(f"{len(groups)} group(s) with no name, the one active last first (the place: about, among the chats active "
            f"later; pinned chats come on top of it):")
        for n, group in enumerate(groups, 1):
            at = group.get("last_at")
            where = place.get(group["chat"])
            if where is None:
                reach = "its place in the session list not known"
            elif where <= FIRST_SCREEN_ROWS:
                reach = f"about row {where} of the session list: likely on its first screen"
            elif where <= FIRST_SCREEN_ROWS * (1 + SCROLL_REACH):
                reach = f"about row {where} of the session list: not on its first screen, the try scrolls down for it"
            else:
                reach = f"about row {where} of the session list: further down than the try scrolls"
            out(f"  {n}. …{_tail(group['chat'])} ({group.get('size') or '?'} members, last active "
                f"{time.strftime('%m-%d %H:%M', time.localtime(at)) if at else '?'}; {reach})")
        return {"ok": True, "reason": "listed", "message": "run --name-try N with one of these numbers (best: one "
                                                           "likely on the first screen)"}
    if which.isdigit():
        if not 1 <= int(which) <= len(groups):
            out("FAIL no such number: run --name-try list")
            return None
        chat = groups[int(which) - 1]["chat"]
    else:
        chat = which
    out(f"Trying to name group …{_tail(chat)} up to the 群聊名称 field; nothing is typed, nothing changed...")
    return backend.name_group(chat, TRY_GROUP_NAME, dry_run=True)


def _tail(chat: str) -> str:
    """A group's id for the output: the last 8 characters of its number (not of 「@chatroom」, the same for all)."""
    return str(chat or "").split("@")[0][-8:]


def _pictures_folder(root: Path | None = None, now: float | None = None) -> Path:
    """The folder of this run's pictures (``data/group-try/<YYYYmmdd-HHMMSS>``, not made yet); the folders of older
    runs beyond the newest PICTURES_KEPT - 1 are deleted (the pictures show contacts' names)."""
    root = root if root is not None else PROJECT_ROOT / "data" / "group-try"
    try:
        old = sorted(d for d in root.iterdir() if d.is_dir())
    except OSError:
        old = []
    for folder in old[:max(0, len(old) - (PICTURES_KEPT - 1))]:
        shutil.rmtree(folder, ignore_errors=True)
    return root / time.strftime("%Y%m%d-%H%M%S", time.localtime(now))


class _KeepPictures:
    """The OCR engine of a 「发起群聊」 try with every picture it read kept in ``folder``: ``NN.png`` as captured,
    ``NN-dark.png`` as it was read again with the green drawn dark (``again``).  Four real-PC rounds were read from
    the rows' shapes alone; the pictures say what the window really showed.  They show contacts' names: they stay on
    this PC (data/ is not in the repository), nothing here prints a name, and a picture that cannot be kept only says
    so."""

    def __init__(self, engine, folder: Path):
        self._engine = engine
        self.folder = folder
        self.count = 0

    def __getattr__(self, name):                       # last_image, supported(), prepare()
        return getattr(self._engine, name)

    def capture(self, hwnd=None):
        rows = self._engine.capture(hwnd=hwnd) if hwnd is not None else self._engine.capture()
        self.count += 1
        self._keep(getattr(self._engine, "last_image", None), f"{self.count:02d}.png")
        return rows

    def again(self, change):
        def changed(image):
            out = change(image)
            self._keep(out, f"{self.count:02d}-dark.png")
            return out
        return self._engine.again(changed)

    def _keep(self, image, name: str) -> None:
        if image is None:
            return
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            image.save(self.folder / name)
        except Exception as e:
            print(f"(the picture {name} was not kept: {type(e).__name__})")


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
