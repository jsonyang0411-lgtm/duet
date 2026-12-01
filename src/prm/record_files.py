"""聊天记录里的图也交给起草 (PRM_RECORD_PICTURES, 2026-11-23): the pictures inside a forwarded 聊天记录 go to the Mac with the
draft job that answers the record, as context, never as her attachments.

Why (details invented): a boss forwarded his chat with a creator's side into a group; which hat she meant was only in a
screenshot of her order inside the record.  Her own pictures reach the drafting model (the worker downloads a job's
files, the model reads them) and the Mac's hat index matches them; a record's pictures were never a job's files, so
neither saw them (PRM_PICTURE_TEXT read their words, nothing more), and the draft asked her for the screenshot again.

- ``places``: the pictures of a record that are looked at: the first RECORD_PICTURES picture items, as PRM_PICTURE_TEXT's
  notes take them (``picture_text.record_places``).
- ``name_for``: a picture's file name in the job, 「聊天记录图-<place>-<tag>.jpg」 (``tag``: of the record's chat and
  message, so two records' pictures in one job never share a name; her own pictures are 「图片-N」).
- ``picture``: one found picture as the PRM keeps it ``{"name", "path", "size", "place", "who", "by", "at"}`` (``who``:
  who wrote that item of the record, WHO; ``by``: who forwarded the record, BY; ``at``: the record's time,
  「MM-DD HH:MM」).  ``attach``: the files and the ``meta.record_pictures`` entries of some of them (without path and
  size), as many as a job has room for (JOB_FILES, her own files first); ``joined``: two lists, each name once.
- ``merged``: a job's meta once a message with such facts joins it (the relay's ``append_pending``): its record
  pictures added by name, and WORDS_KEY's counts (认出图片里的字: how many characters the bot read off each picture of
  hers, ``{file name: count}`` by ``characters``, only for one it read anything off: the worker's
  ``prm_provider.picture_hold`` "unseen").

The worker (tools/claude_relay/worker.py) keeps KEY's and WORDS_KEY's names, WHO's and BY's words and JOB_FILES in step
(a test checks): it lists the pictures in one line of the prompt, never with her attachments, matches them against the
hat index with her pictures (one the boss or we wrote never counts as her photo for a sample order), and never holds a
draft of the other model for them.
"""

from __future__ import annotations

import hashlib
import time
from pathlib import Path
from typing import Optional

from . import picture_text

KEY = "record_pictures"            # meta: the job's files that are a record's pictures (the worker's RECORD_PICTURES_KEY)
WORDS_KEY = "picture_words"        # meta: the characters read off each picture of hers (PRM_PICTURE_TEXT)
PREFIX = "聊天记录图-"
JOB_FILES = 9                      # a job's files at most, hers first (the relay's MAX_OUTFILES: what a draft carries)
SUFFIXES = (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif")
# who wrote an item of the record (BossGroups.record_writers' roles), the words the worker shows
HER, SIDE, BOSS, US, ELSE = "她", "她那边", "老板", "我们", "别人"
WHO = {"her": HER, "side": SIDE, "boss": BOSS, "us": US}
HERS = (HER, SIDE)                 # the items whose pictures count as her photos for a sample order (the worker's)
# who forwarded the record the job answers
BY_HER, BY_SIDE, BY_BOSS, BY_PRIVATE = "她", "她那边", "老板", "老板私聊"
# ... 老板私聊交代的事 (PRM_BOSS_DM, src/prm/boss_dm.py BY_RECORD / BY_OWN): what he handed over with an ask in his private
# chat (a record's pictures, his own): the worker counts them for a sample order's photo check (he vouches for them)
BY_DM, BY_DM_OWN = "老板私聊交代", "老板私聊交代图"
ENTRY_KEYS = ("name", "place", "who", "by", "at")


def characters(words: str) -> int:
    """How many characters of words PRM_PICTURE_TEXT read off a picture (its one line, ``picture_text.one_line``): the
    spaces and the separators between the recognizer's lines (``picture_text.JOIN``) not counted (WORDS_KEY)."""
    return sum(1 for ch in str(words or "").replace(picture_text.JOIN, " ") if not ch.isspace())


def places(items) -> list:
    """The places of a record's pictures that are looked at (``picture_text.record_places``)."""
    return picture_text.record_places(items)


def tag(chat: str, message_id: str) -> str:
    """Six hex characters of the record's chat and message: its pictures' names are its own."""
    return hashlib.sha1(f"{chat}\n{message_id}".encode("utf-8")).hexdigest()[:6]


def name_for(chat: str, message_id: str, place: str, path) -> str:
    """The file name of the picture at ``place`` of a record in the job: 「聊天记录图-<place>-<tag><its suffix>」 (a suffix
    that is no picture's: .jpg)."""
    suffix = Path(str(path or "")).suffix.lower()
    return f"{PREFIX}{place}-{tag(chat, message_id)}{suffix if suffix in SUFFIXES else '.jpg'}"


def clock_text(at) -> str:
    try:
        return time.strftime("%m-%d %H:%M", time.localtime(float(at))) if at else ""
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def picture(name: str, path: str, size: int, place: str, who: str, by: str, at) -> dict:
    return {"name": name, "path": str(path), "size": int(size), "place": str(place), "who": who, "by": by,
            "at": clock_text(at)}


def entry(pic: dict) -> dict:
    """What ``meta.record_pictures`` says of one picture (no path, no size)."""
    return {k: str(pic.get(k) or "") for k in ENTRY_KEYS}


def joined(first, then) -> list:
    """``first`` and then ``then``, each name once."""
    out, seen = [], set()
    for pic in [*(first or []), *(then or [])]:
        if isinstance(pic, dict) and pic.get("name") and pic["name"] not in seen:
            seen.add(pic["name"])
            out.append(pic)
    return out


def attach(pictures, room: int) -> tuple:
    """``(files, entries)`` of at most ``room`` of ``pictures`` (``picture``'s; a copy no longer on this PC left out):
    ``files`` as the relay takes them, ``(name, path, size)``, ``entries`` for ``meta.record_pictures``."""
    files, entries = [], []
    for pic in pictures or []:
        if len(files) >= max(0, int(room)):
            break
        if not isinstance(pic, dict) or not pic.get("name") or not Path(str(pic.get("path") or "")).is_file():
            continue
        files.append((str(pic["name"]), str(pic["path"]), int(pic.get("size") or 0)))
        entries.append(entry(pic))
    return files, entries


def merged(old: Optional[dict], new: dict) -> dict:
    """``old`` (a job's meta) with ``new``'s file facts added: its record pictures (KEY; a name there already: once)
    and the characters read off her pictures (WORDS_KEY; a name again: the newer count)."""
    out = dict(old or {})
    pictures = [p for p in new.get(KEY) or [] if isinstance(p, dict)]
    if pictures:
        have = {str(p.get("name")) for p in out.get(KEY) or [] if isinstance(p, dict)}
        out[KEY] = [*(out.get(KEY) or []), *(p for p in pictures if str(p.get("name")) not in have)]
    words = new.get(WORDS_KEY)
    if isinstance(words, dict) and words:
        out[WORDS_KEY] = {**(out.get(WORDS_KEY) if isinstance(out.get(WORDS_KEY), dict) else {}), **words}
    return out
