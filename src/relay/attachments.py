"""Pictures and files sent with a relay task: found on this PC, copied for the Mac.

An allowed person's private picture or file is held for ``HOLD_SEC``; the next
task takes everything held (``ClaudeRelay._queue``).  ``resolve`` finds it on
disk: a picture through src/wechat/media.py (WeChat's ``.dat`` decoded; a
screenshot of the chat when it cannot be found), a file in WeChat's download
folder (``msg/file/<YYYY-MM>/`` in WeChat 4, ``FileStorage/File/<YYYY-MM>/`` in 3;
a second file of the same name is ``name(1).ext``).  WeChat downloads a file only
when it is small enough or someone opens it, so a file may not be there yet.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Optional

logger = logging.getLogger(__name__)

HOLD_SEC = 600                       # a held picture or file waits this long for a task
MAX_FILE_BYTES = 2 * 1024 ** 3       # larger ones are not sent to the Mac (WeChat itself
                                     # downloads files up to 1 GB without a click)
MAX_PICTURE_BYTES = 50 * 1024 * 1024
KINDS = {"image": "图片", "file": "文件"}

# Look again by name (2026-12-05; two pictures on the PC, 2026-12-04, each the first of a burst, called 「没到这台电脑上」).
# WeChat 4.1 writes a picture's thumbnail (<name>_t.dat) first and its plain file (<name>.dat, the one taken) when the
# picture is fetched: case 1, the plain file landed in the very second the bot looked and found only the thumbnail; case
# 2, the plain files of a burst came the moment the chat came on screen for the bot's screenshot (WeChat fetches what the
# chat pane shows; the first picture, above the part shown, stayed a thumbnail until a person scrolled to it).  So a
# picture message handled as it comes (it carries ``_capture_media_screenshot``: never one read late, never one of ours)
# whose message names its file (``media_names``) and whose plain file is not there at the first look:
# - is looked for again by that name only (media ``find_named_image_path``: never another picture by its time) every
#   NAMED_WAIT_EVERY for NAMED_WAIT_SEC before it is called missing (the window opening of PRM_OPEN_PICTURES then skips
#   its own first wait: ``present.waited``);
# - after the chat-screenshot fallback (the chat is on screen now) once at once and again every NAMED_WAIT_EVERY for
#   SHOWN_WAIT_SEC: the real picture goes instead of the screenshot, which is deleted (it is the whole chat pane, never
#   her picture: the task stage counts it as a picture not on this PC, the drafting model would see other people's
#   lines on it);
# - a chat whose wait after its screenshot found nothing within SHOWN_QUIET_SEC (shown and still not fetched: above the
#   part of the chat shown, or WeChat not fetching) gets no wait before its next picture's screenshot and one look after
#   it: a burst never waits NAMED_WAIT_SEC twice per picture.
# Where this runs: the thread that hands the message on (the backend's callback pool for a private chat, the WCDB poll
# thread for a watched group's line, the relay's queueing of a cc task), outside every lock (the window lock is let go
# when the screenshot returns).  What it adds: nothing when the picture is there at the first look; at most NAMED_WAIT_SEC
# (3 looks) before and SHOWN_WAIT_SEC (7 looks) after the screenshot for a named picture still missing, about 4.5 s once a
# minute per chat in a burst that stays missing, each look a walk of that chat's attach folder for the month.
# (review 2026-12-05: before the screenshot only the race is waited out — on the PC the plain file was written in the
# same second as its thumbnail, a second after it at most — so that the chat comes on screen soon: in case 2 every
# second let another picture of the burst push the first one further above the part of the chat shown)
NAMED_WAIT_SEC = 1.5                 # before the screenshot (the race)
SHOWN_WAIT_SEC = 3.0                 # after it (the chat on screen: WeChat fetching what it shows)
NAMED_WAIT_EVERY = 0.5
SHOWN_QUIET_SEC = 60.0
_sleep = time.sleep                  # (seams for tests)
_monotonic = time.monotonic
_SHOWN_MISSED: dict = {}             # chat id -> when (``_monotonic``) a wait after its screenshot found nothing
_MISSED_LOCK = threading.Lock()


@dataclass
class Held:
    kind: str           # "image" or "file"
    msg: dict
    at: float
    # 图片台账 (src/prm/picture_ledger.py ``PictureNote``, 2026-12-08): PRM's, told what each look of ``resolve`` found
    # (``looked`` / ``named`` / ``opened`` / ``shown``); None for anybody else's picture: nothing told
    ledger: Optional[object] = None


def attachment_kind(msg: dict) -> str:
    """"image", "file" or "" (not something to forward)."""
    try:
        msg_type = int(msg.get("msg_type", 1) or 1)
    except (TypeError, ValueError):
        return ""
    if msg_type == 3:
        return "image"
    if msg_type == 49 and str(msg.get("file_name") or "").strip():
        return "file"
    return ""


def picture_lookup(config, max_bytes: int = MAX_PICTURE_BYTES, thumbnail: bool = False) -> SimpleNamespace:
    """The settings src/wechat/media.py ``find_recent_image_path`` finds a message's picture with: WECHAT_DATA_DIR,
    IMAGE_VISION_LOOKBACK_SEC, at most ``max_bytes``, a thumbnail only with ``thumbnail`` (读聊天 takes one: it has no
    screenshot to fall back on, WcdbBackend.chat_image)."""
    return SimpleNamespace(
        wechat_data_dir=str(getattr(config, "wechat_data_dir", "") or ""),
        image_vision_max_bytes=int(max_bytes),
        image_vision_lookback_sec=int(getattr(config, "image_vision_lookback_sec", 900) or 900),
        image_allow_thumbnail=bool(thumbnail),
    )


def resolve(config, held: Held, number: int) -> tuple[str, str, str]:
    """``(path, name, problem)``: the file on this PC and the name the Mac gets, or why not."""
    if "edge_files" in held.msg:
        # Mac 端（WECHAT_BACKEND=edge）：Windows 已经取好、下载到这台 Mac 上了，不在本机找
        edge_files = [str(f) for f in held.msg.get("edge_files") or [] if str(f)]
        if not edge_files:
            return "", "", f"{KINDS[held.kind]}Windows 没取到，没带上"
        path = Path(edge_files[0])
        if not path.is_file():
            return "", "", f"{KINDS[held.kind]}从 Windows 下载后找不到了，没带上"
        name = (f"图片-{number}{path.suffix.lower() or '.jpg'}" if held.kind == "image"
                else str(held.msg.get("file_name") or path.name))
        return str(path), name, ""
    if held.kind == "image":
        from ..wechat.media import find_recent_image_path
        note = held.ledger                            # (图片台账: PRM's; each look below told what it found)
        # (no thumbnail: one is worse than the chat window's own picture, the fallback below)
        path = find_recent_image_path(picture_lookup(config), [held.msg])
        _tell(note, "looked", path)
        if path:
            logger.info("Relay picture %d: the picture file of the message (%s)", number, Path(path).name)
            return path, f"图片-{number}{Path(path).suffix.lower() or '.jpg'}", ""
        capture = held.msg.get("_capture_media_screenshot")
        # (look again by name, 2026-12-05: a named picture handled as it comes; see NAMED_WAIT_SEC)
        live = callable(capture) and bool(held.msg.get("media_names"))
        if live:
            path = _wait_named(config, held.msg)
            _tell(note, "named", path)
            if path:
                logger.info("Relay picture %d: the picture file of the message came after the first look (%s)", number,
                            Path(path).name)
                return path, f"图片-{number}{Path(path).suffix.lower() or '.jpg'}", ""
        opener = held.msg.get("_open_picture")
        if callable(opener):
            # 窗口里点开没下载的图 (PRM_OPEN_PICTURES, src/prm/open_pictures.py): PRM put this on a picture of a chat it
            # drafts for; it waits the usual moment, opens the picture in the WeChat window and says whether its file
            # came: then it is looked for once more (no thumbnail, as above).  Absent (off): as before.
            from ..wechat.media import quietly
            lookup = picture_lookup(config)

            def present() -> bool:                    # (asked once a second while the window waits: quietly)
                with quietly():
                    return bool(find_recent_image_path(lookup, [held.msg]))
            if live:                                  # (waited for above: the opening skips its own first wait)
                present.waited = True                 # type: ignore[attr-defined]
            try:
                if opener(present):
                    path = find_recent_image_path(lookup, [held.msg])
            except Exception:
                logger.warning("Relay picture %d: opening it in the WeChat window failed", number, exc_info=True)
                path = ""
            if path:
                _tell(note, "opened", path)
                logger.info("Relay picture %d: the picture file of the message, after it was opened in the window (%s)",
                            number, Path(path).name)
                return path, f"图片-{number}{Path(path).suffix.lower() or '.jpg'}", ""
        logger.warning("Relay picture %d: no picture file found for the message (chat %s, base %s); "
                       "see the 'Picture' lines above for why", number, held.msg.get("chat_id", "?"),
                       held.msg.get("media_base_dir") or getattr(config, "wechat_data_dir", "") or "(none)")
        if callable(capture):
            try:
                path = str(capture() or "")
            except Exception:
                path = ""
            if path:
                came = _wait_named(config, held.msg, shown=True) if live else ""
                if live:
                    _tell(note, "shown", came)
                if came:                              # (the chat on screen brought it: the screenshot is not needed)
                    try:
                        Path(path).unlink(missing_ok=True)
                    except OSError:
                        pass
                    logger.info("Relay picture %d: the picture file of the message came once the chat was on screen "
                                "for its screenshot (%s); the picture goes, not the screenshot", number, Path(came).name)
                    return came, f"图片-{number}{Path(came).suffix.lower() or '.jpg'}", ""
                # (a picture above the part of the chat the window shows stays a thumbnail, 2026-12-04 case 2: a step
                # that scrolls the chat pane up to it would go here.  Not built: mouse input from the bot's process has
                # not taken effect on the PC and a keyboard way is unproven.  PRM's 「做事」 looks again by name by
                # itself while its task waits: src/prm/tasks.py ``_look_again``)
                logger.warning("Relay picture %d: a screenshot of the chat window goes to the Mac instead", number)
                return path, f"聊天截图-{number}.jpg", ""
        return "", "", "一张图片在电脑上没找到（可能还没下载完），没带上"
    name = str(held.msg.get("file_name") or "").strip()
    try:
        size = int(held.msg.get("file_size") or 0)
    except (TypeError, ValueError):
        size = 0
    if size > MAX_FILE_BYTES:
        return "", "", f"文件「{name}」超过 {MAX_FILE_BYTES // 1024 ** 3} GB，没带上"
    found = locate_received_file(_data_dirs(config, held.msg), name, size,
                                 float(held.msg.get("timestamp", 0) or 0))
    if found is None:
        return "", "", f"文件「{name}」在电脑上没找到（要先在电脑微信里点一下它，下载完再发任务），没带上"
    return str(found), name, ""


def _tell(note, what: str, path) -> None:
    """图片台账: ``note.<what>(path)`` (``Held.ledger``: PRM's ``PictureNote``) when there is one; never raises."""
    if note is None:
        return
    try:
        getattr(note, what)(str(path or ""))
    except Exception:
        logger.debug("Relay picture: the ledger could not be told", exc_info=True)


def _named_look(config, msg: dict) -> str:
    """One look for the full picture the message names, by that name only (quietly: a miss is a DEBUG line)."""
    from ..wechat.media import find_named_image_path, quietly
    try:
        with quietly():
            return find_named_image_path(picture_lookup(config), msg)
    except Exception:
        logger.warning("Relay picture: looking again by name failed", exc_info=True)
        return ""


def _wait_named(config, msg: dict, shown: bool = False) -> str:
    """Look again by name (NAMED_WAIT_SEC's comment): before the screenshot (``shown`` False) a look every
    NAMED_WAIT_EVERY for NAMED_WAIT_SEC; after it (``shown``, the chat on screen) one at once, then the same.  A chat
    whose wait after its screenshot found nothing within SHOWN_QUIET_SEC: no wait before, one look after.  The picture
    found, or ""."""
    chat = str(msg.get("chat_id") or "")
    now = _monotonic()
    with _MISSED_LOCK:
        quiet = now - _SHOWN_MISSED.get(chat, -SHOWN_QUIET_SEC - 1.0) < SHOWN_QUIET_SEC
    if quiet:
        return _named_look(config, msg) if shown else ""
    if shown:
        path = _named_look(config, msg)
        if path:
            return path
    for _ in range(max(1, int(round((SHOWN_WAIT_SEC if shown else NAMED_WAIT_SEC) / NAMED_WAIT_EVERY)))):
        _sleep(NAMED_WAIT_EVERY)
        path = _named_look(config, msg)
        if path:
            return path
    if shown:
        with _MISSED_LOCK:
            _SHOWN_MISSED[chat] = _monotonic()
            for key in [k for k, at in _SHOWN_MISSED.items() if _monotonic() - at >= SHOWN_QUIET_SEC]:
                _SHOWN_MISSED.pop(key, None)
    return ""


def _data_dirs(config, msg: dict) -> list[Path]:
    """Folders holding WeChat accounts (``wxid_*``): the configured one, then the usual places."""
    dirs = [str(msg.get("media_base_dir") or ""), str(getattr(config, "wechat_data_dir", "") or "")]
    home = Path.home()
    dirs += [str(home / "Documents" / "xwechat_files"), str(home / "Documents" / "WeChat Files")]
    seen, out = set(), []
    for d in dirs:
        if d and d.lower() not in seen:
            seen.add(d.lower())
            out.append(Path(d))
    return out


def _accounts(base: Path) -> list[Path]:
    """``base`` itself (it may be an account folder) and every folder in it."""
    try:
        return [base] + [child for child in base.iterdir() if child.is_dir()] if base.is_dir() else []
    except OSError:
        return [base]


def received_file_candidates(data_dirs: list[Path], name: str, size: int = 0,
                             timestamp: float = 0) -> list[Path]:
    """Every downloaded copy of a file someone sent that ``locate_received_file`` would take (named ``name`` or
    ``stem(N).ext`` in the month folders around the message's time, of the size the message says when it says one),
    the newest first, each file once (the same folder reached through two of ``data_dirs`` is one)."""
    if not name or Path(name).name != name:
        return []
    stem, suffix = Path(name).stem, Path(name).suffix
    numbered = re.compile(re.escape(stem) + r"\(\d+\)" + re.escape(suffix) + "$")
    when = timestamp or time.time()
    # The message's month; a few days back too (sent on the 31st, asked about on the 1st).
    months = {time.strftime("%Y-%m", time.localtime(t)) for t in (when, when - 3 * 86400, time.time())}
    found: list[tuple[float, Path]] = []
    seen: set[str] = set()
    for base in data_dirs:
        for account in _accounts(base):
            for sub in (("msg", "file"), ("FileStorage", "File")):
                for month in months:
                    folder = account.joinpath(*sub, month)
                    try:
                        entries = list(folder.iterdir()) if folder.is_dir() else []
                    except OSError:
                        continue
                    for path in entries:
                        if path.name != name and not numbered.match(path.name):
                            continue
                        try:
                            stat = path.stat()
                        except OSError:
                            continue
                        if not path.is_file() or (size and stat.st_size != size):
                            continue                     # still downloading, or another file
                        try:
                            key = os.path.normcase(os.path.realpath(path))
                        except OSError:
                            key = str(path).lower()
                        if key not in seen:
                            seen.add(key)
                            found.append((stat.st_mtime, path))
    found.sort(key=lambda item: item[0], reverse=True)   # (stable: of equal times the one met first stays first)
    return [path for _, path in found]


def locate_received_file(data_dirs: list[Path], name: str, size: int = 0,
                         timestamp: float = 0) -> Path | None:
    """The downloaded copy of a file someone sent, the newest of that name (and size, when known)."""
    found = received_file_candidates(data_dirs, name, size, timestamp)
    return found[0] if found else None


# 读聊天's file route (GET /relay/chat/file): a file is handed over only when it is PROVEN to be the message's.
FILE_HASH_MAX = 64 * 1024 * 1024         # a candidate larger than this is not read through for its md5 (the route refuses > 20 MB)
_MD5 = re.compile(r"^[0-9a-f]{32}$")


def file_md5(path: Path) -> str:
    """The md5 of a file's bytes, read in pieces ("" when it cannot be read)."""
    digest = hashlib.md5()
    try:
        with open(path, "rb") as f:
            for piece in iter(lambda: f.read(1024 * 1024), b""):
                digest.update(piece)
    except OSError:
        return ""
    return digest.hexdigest()


def prove_received_file(config, msg: dict, md5: str = "") -> tuple[str, Optional[Path]]:
    """``(state, path)`` for the file the message ``msg`` (a standardized file message: ``file_name``, ``file_size``,
    ``timestamp``, ``media_base_dir``) names, looked for as ``resolve`` looks for a file it forwards
    (``received_file_candidates``: the name, ``name(1).ext``, the month folders, the size the message gives).  A file is
    handed over only when it is PROVEN to be that message's file, and a name is no proof (another account's file, or one of
    the owner's own, may carry the same name):

    - ``("found", path)`` only (a) when the message's XML carries its ``md5`` and a candidate's bytes hash to it (copies of
      equal bytes are one file: the newest), or (b) when there is no md5 but the XML carries the size, exactly ONE candidate
      exists and its size is that size;
    - ``("absent", None)``: no candidate: WeChat has not downloaded it to this PC;
    - ``("unproven", None)`` otherwise: no md5 and no size, or no md5 and several candidates, or an md5 that no candidate
      has (a candidate too big or unreadable to be hashed counts as not having it).  Never "the only file of that name",
      never "the newest file of that name".  Read-only."""
    name = str(msg.get("file_name") or "").strip()
    try:
        size = int(msg.get("file_size") or 0)
    except (TypeError, ValueError):
        size = 0
    md5 = md5.strip().lower()
    candidates = received_file_candidates(_data_dirs(config, msg), name, size, float(msg.get("timestamp", 0) or 0))
    if not candidates:
        return "absent", None
    if not _MD5.match(md5):
        if size > 0 and len(candidates) == 1:
            try:
                if candidates[0].stat().st_size == size:
                    return "found", candidates[0]
            except OSError:
                pass
        return "unproven", None
    for path in candidates:                                  # (the newest first)
        try:
            big = path.stat().st_size > FILE_HASH_MAX
        except OSError:
            continue
        if not big and file_md5(path) == md5:
            return "found", path
    return "unproven", None                                  # (an md5 nobody has, or candidates too big / unreadable to be told)
