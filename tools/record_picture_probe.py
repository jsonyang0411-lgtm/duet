#!/usr/bin/env python3
"""How does WeChat 4 store the pictures of a forwarded 聊天记录?  One run on the production PC settles the rule.

src/wechat/record_pictures.py hands over a record's picture only when a file is PROVEN to be it (its name carries the
item's md5 or dataid, its picture's md5 is the item's, or the record's 「Rec」 folder is proven and lined up: see its
docstring).  On 2026-11-26 three pictures of a record were on the PC (``<month>/Rec/<16 hex>/Img/0`` … ``2`` and
``0_t`` … ``2_t``) and none could be proven: their sizes are not the record's.  This probe looks at the newest
forwarded records with pictures across the account's chats and prints, per record, SHAPES only: what kind of chat,
how old, how many pictures, and per picture how it was found, or the facts the next rule needs (the files of the
「Rec」 folders written after the record, their numbered pairs and sizes against the record's items, what the files
decode to, whether a folder's name is derived from the record's own ids).  At the end one line per hypothesis
(「file N is the N-th picture」, 「N_t = thumbsize + a constant」, 「decoded md5 = fullmd5」, 「the folder's name is
derived by a rule」): holds for X of Y.

Run it on the Windows PC from the project folder (WeChat logged in; the bot may keep running: the database is only
read, as tools/friend_probe.py reads it; no picture key is searched for in WeChat's memory, nothing is written to the
bot's data folder), after opening on the PC at least one forwarded record and its pictures:

    python -X utf8 tools\\record_picture_probe.py                     # the 8 newest records with pictures
    python -X utf8 tools\\record_picture_probe.py --records 12 --chat-kind group
    python -X utf8 tools\\record_picture_probe.py --bot-dir D:\\webot\\dist    # where webot.exe, .env and data\\ are

It finds the bot's folder as tools/backup does it: ``dist\\`` beside the project when ``dist\\webot.exe`` is there,
else the project folder (``--bot-dir`` wins); it reads that folder's ``.env`` (WECHAT_DATA_DIR …) and
``data\\wechat_image_keys.json`` (the picture keys the bot found).  Send the whole output back: it holds no name, id,
word or path, only shapes (``m0/Rec/h16/Img``: the month of the record, 「Rec」, a 16-hex-character folder; ``#0``,
``#0_t``: files named by a number), sizes, seconds and counts.

Exit code 0 when it ran (also when no record with pictures was found), 2 when the bot's data cannot be read (no
WeChat database, no account folder, the database cannot be opened).
"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
import time
from pathlib import Path
from typing import Callable, Optional

ROOT = Path(__file__).resolve().parent.parent
KINDS = ("private", "group", "all")
CHATS_DEFAULT = 40                   # the newest chats whose lines are looked at …
LINES_DEFAULT = 200                  # … this many lines of each (the bot's PEEK_LAST_MAX at most)
RECORDS_DEFAULT = 8
OVERHEADS = (0, 31)                  # record_pictures.THUMB_OVERHEADS (a test keeps them in step)


def bot_dir_of(root: Path = ROOT, given: str = "") -> Path:
    """The bot's folder (its .env and data\\): ``given``, else ``dist`` beside the project when webot.exe is there,
    else the project folder."""
    if given:
        return Path(given).expanduser()
    dist = root / "dist"
    return dist if (dist / "webot.exe").is_file() else root


class Stop(Exception):
    """The bot's data cannot be read: what is printed (exit code 2)."""


def open_backend(bot_dir: Path):
    """The bot's WCDB backend over WeChat's database, read-only (as tools/friend_probe.py opens it), its picture keys
    never searched for nor saved, its decoded pictures kept in a folder of its own: ``(backend, keys file exists)``.
    Windows only; Stop when the bot's settings or WeChat's database cannot be read."""
    if not bot_dir.is_dir():
        raise Stop("FAIL the bot's folder is not there (--bot-dir)")
    env = bot_dir / ".env"
    if env.is_file():
        os.environ["WEBOT_ENV_FILE"] = str(env)
    os.chdir(bot_dir)                                  # data\ is relative to the bot's folder, as for the bot
    sys.path.insert(0, str(ROOT))
    try:
        from src.config import load_config
        from src.wechat import image_key, media
        from src.wechat.wcdb_backend import WcdbBackend
        from src.wechat.wcdb_client import WcdbNativeClient
        config = load_config()
    except Exception as e:                                # noqa: BLE001 - the reason is the answer
        raise Stop(f"FAIL the bot's code or its .env cannot be loaded ({type(e).__name__}): run it from the project "
                   "folder on the bot's PC") from None

    class ReadOnlyKeys(image_key.ImageKeys):
        def _save(self, data: dict) -> None:           # (the bot's key file is read, never written)
            return None

    image_key._keys = ReadOnlyKeys(scan=lambda block: None)
    media.CACHE_DIR = Path(tempfile.mkdtemp(prefix="record-probe-"))
    try:
        backend = WcdbBackend(bot_display_name=config.bot_display_name, groups=["*"], poll_sec=0, config=config)
        client = WcdbNativeClient()
        client.init()
        client.open()
    except Exception as e:                                # noqa: BLE001 - the reason is the answer
        raise Stop(f"FAIL WeChat's database cannot be opened ({type(e).__name__}): WeChat logged in on this PC? "
                   "WECHAT_DATA_DIR in the bot's .env right?") from None
    backend._client = client
    return backend, image_key.KEYS_FILE.is_file()


# ── what is looked at ───────────────────────────────────────────────────────────────────────────────────────────

def pictures_of(record: dict) -> list:
    """The ``pic`` of every picture entry of a record read whole (chat_lines' ``record``), a record inside it too."""
    out = []
    for entry in record.get("entries") or []:
        if not isinstance(entry, dict):
            continue
        if entry.get("pic"):
            out.append(str(entry["pic"]))
        if isinstance(entry.get("record"), dict):
            out += pictures_of(entry["record"])
    return out


def collect(backend, kind: str, chats_max: int, lines_max: int, records_max: int) -> Optional[list]:
    """The newest ``records_max`` forwarded records with pictures in the newest ``chats_max`` chats of ``kind``:
    ``[{"chat", "kind", "at", "id", "pics"}]``, newest first; None when the chats cannot be listed."""
    chats = backend.recent_chats(limit=0)
    if chats is None:
        return None
    found = []
    for chat in [c for c in chats if kind == "all" or c.get("kind") == kind][:chats_max]:
        read = backend.chat_lines(chat["chat"], lines_max)
        for line in (read or {}).get("lines") or []:
            if line.get("kind") == "record" and isinstance(line.get("record"), dict):
                pics = pictures_of(line["record"])
                if pics:
                    found.append({"chat": chat["chat"], "kind": chat.get("kind") or "private",
                                  "at": float(line.get("at") or 0), "id": str(line.get("id") or ""), "pics": pics})
    found.sort(key=lambda r: -r["at"])
    return found[:records_max]


def look(backend, record: dict) -> list:
    """Each picture of ``record`` looked for afresh: ``[{"pic", "found", "report", "diag"}]``."""
    out = []
    for pic in record["pics"]:
        report: dict = {}
        try:
            path, diag = backend.record_picture(record["chat"], record["id"], pic, report=report)
        except Exception as e:                            # noqa: BLE001 - only reported
            out.append({"pic": pic, "found": False, "report": {}, "diag": None, "error": type(e).__name__})
            continue
        out.append({"pic": pic, "found": bool(path), "report": report, "diag": diag if isinstance(diag, dict) else None})
    return out


# ── what is said ───────────────────────────────────────────────────────────────────────────────────────────────

def age(seconds: float) -> str:
    seconds = max(0, int(seconds))
    if seconds < 3600:
        return f"{seconds // 60} min"
    if seconds < 86400:
        return f"{seconds // 3600} h {seconds % 3600 // 60} min"
    return f"{seconds // 86400} d {seconds % 86400 // 3600} h"


def signed(value) -> str:
    return "-" if value is None else f"{value:+d}"


def place_of(facts: dict) -> str:
    rec = facts.get("record") or {}
    if not rec:
        return "its place in the record unknown"
    return (f"picture {rec.get('index', '?')} of {rec.get('pictures', '?')} (0-based), item {rec.get('position', '?')}"
            f" of {rec.get('items', '?')}")


def folder_rows(folder: dict, indent: str) -> list:
    """A 「Rec」 folder's facts (record_pictures ``_rec_facts``) as lines."""
    names = ", ".join(f"{k} x{v}" for k, v in (folder.get("names") or {}).items())
    dt = folder.get("dt") or [None, None]
    lined = "/".join(folder.get("lined_up") or []) or "no"
    derived = ", ".join(folder.get("derived") or []) or "none"
    rows = [f"{indent}folder {folder.get('in')}: {folder.get('files')} file(s) ({names}), written {signed(dt[0])}.."
            f"{signed(dt[1])} s from the record; {folder.get('pairs_n', 0)} numbered; lined up: {lined}; "
            f"name derived by: {derived}"]
    for row in folder.get("pairs") or []:
        ratio = row.get("ratio")
        rows.append(f"{indent}  #{row.get('n')}: {row.get('size') or '-'} B"
                    f"{f' (x{ratio} its datasize)' if ratio else ''} / #{row.get('n')}_t: {row.get('t') or '-'} B "
                    f"(thumbsize {signed(row.get('t_off'))}"
                    f"{', by items ' + signed(row.get('t_off_item')) if 't_off_item' in row else ''}); "
                    f"md5: {row.get('md5') or 'not decoded'}")
    return rows


def best_folder(diag: Optional[dict]) -> Optional[dict]:
    """Of a picture not proven, the 「Rec」 folder most likely its own: lined up with it, else written soonest."""
    rows = (diag or {}).get("rec") or []
    lined = [r for r in rows if r.get("lined_up")]
    return (lined or rows or [None])[0]


def picture_rows(result: dict) -> list:
    """One picture's lines."""
    head = f"  pic {result['pic']}"
    if result.get("error"):
        return [f"{head}: the bot's lookup failed ({result['error']})"]
    if result["found"]:
        rep = result["report"]
        rows = [f"{head}: FOUND by {rep.get('how')}: {rep.get('in')} {rep.get('name')}{rep.get('ext') or ''} "
                f"{rep.get('size')} B, written {signed(rep.get('dt'))} s from the record; its number: "
                f"{'-' if rep.get('n') is None else rep.get('n')}; {place_of(rep)}"]
        if rep.get("folder"):
            rows += folder_rows(rep["folder"], "      ")
            rows.append(f"      derivation rules tried: {rep.get('rules')}")
        return rows
    diag = result["diag"]
    if diag is None:
        return [f"{head}: the bot says the record has no such picture"]
    if diag.get("found"):
        state = "FOUND BUT UNREADABLE (" + ", ".join(str(f.get("problem")) for f in diag["found"]) + ")"
    elif diag.get("unproven"):
        state = "NOT PROVEN (files that may be it: " + ", ".join(diag.get("stored") or []) + ")"
    else:
        state = "NOT THERE (nothing written after the record that could be it)"
    item = diag.get("item") or {}
    fallback = diag.get("fallback") or {}
    rows = [f"{head}: {state}; {place_of(diag)}",
            f"      item: datasize {item.get('datasize')}, thumbsize {item.get('thumbsize')}, ids "
            f"{', '.join(item.get('tokens') or []) or 'none'}; {diag.get('scanned')} file(s) looked at, "
            f"{diag.get('decoded')} decoded near its size, {fallback.get('decoded', 0)} in the fallback"
            f"{' (its share ran out)' if fallback.get('cap_hit') else ''}; layout: "
            f"{(diag.get('layout') or {}).get('folders', 0)} numbered folder(s), "
            f"{(diag.get('layout') or {}).get('lined_up', 0)} lined up, "
            f"{(diag.get('layout') or {}).get('thumbs', 0)} whole by its thumbnails"]
    for folder in diag.get("rec") or []:
        rows += folder_rows(folder, "      ")
    for f in fallback.get("files") or []:
        head256 = f.get("head256")
        rows.append(f"      decoded: {f.get('in')} {f.get('name')}{f.get('ext') or ''} {f.get('size')} B -> "
                    f"{f.get('got')}; {f.get('fmt', '?')} {f.get('bytes', '?')} B"
                    f"{' ' + f['px'] if f.get('px') else ''}, its length is {f.get('is') or 'neither size'}, "
                    f"md5 {f.get('md5', '?')}, first 256 bytes' md5 "
                    f"{'-' if head256 is None else 'the item' + chr(39) + 's' if head256 else 'other'}"
                    + (f"; item fields that are its length or md5: {', '.join(f['fields'])}" if f.get("fields") else ""))
    derive = diag.get("derive") or {}
    matched = derive.get("matched") or []
    rows.append("      derivation: " + ("; ".join(f"{m.get('rule')} names {m.get('in')}" for m in matched)
                                       if matched else f"none of {derive.get('rules', 0)} rules"))
    return rows


def tallies(results: list) -> dict:
    """The counts of the summary, over every picture looked at."""
    t = {"pictures": 0, "found": {}, "unproven": 0, "unreadable": 0, "absent": 0, "h1_pic": [0, 0], "h1_item": [0, 0],
         "h2": [0, 0], "h2_off": {}, "h3": [0, 0], "h4": [0, 0], "rules": {}, "rules_tried": 0}
    for result in results:
        t["pictures"] += 1
        rep, diag = result.get("report") or {}, result.get("diag") or {}
        if result.get("found"):
            how = str(rep.get("how") or "?").split(" (")[0]
            how = "md5 (another size)" if "another size" in str(rep.get("how")) else how
            t["found"][how] = t["found"].get(how, 0) + 1
            folder = rep.get("folder")
            rec = rep.get("record") or {}
            if rep.get("n") is not None and folder:
                t["h1_pic"][1] += 1
                t["h1_item"][1] += 1
                t["h1_pic"][0] += rep["n"] == rec.get("index")
                t["h1_item"][0] += rep["n"] == rec.get("position")
            t["rules_tried"] = max(t["rules_tried"], int(rep.get("rules") or 0))
        else:
            if diag.get("found"):
                t["unreadable"] += 1
            elif diag.get("unproven"):
                t["unproven"] += 1
            else:
                t["absent"] += 1
            folder = best_folder(diag)
            rec = diag.get("record") or {}
            t["rules_tried"] = max(t["rules_tried"], int((diag.get("derive") or {}).get("rules") or 0))
        if not folder:
            continue
        row = next((r for r in folder.get("pairs") or [] if r.get("n") == rec.get("index")), None)
        if row is not None and row.get("t_off") is not None:
            t["h2"][1] += 1
            t["h2"][0] += row["t_off"] in OVERHEADS
            t["h2_off"][row["t_off"]] = t["h2_off"].get(row["t_off"], 0) + 1
        if row is not None and row.get("md5"):
            t["h3"][1] += 1
            t["h3"][0] += row["md5"] == "item"
        t["h4"][1] += 1
        t["h4"][0] += bool(folder.get("derived"))
        for rule in folder.get("derived") or []:
            t["rules"][rule] = t["rules"].get(rule, 0) + 1
    return t


def summary(records: int, t: dict) -> list:
    found = sum(t["found"].values())
    hows = ", ".join(f"{k} {v}" for k, v in sorted(t["found"].items())) or "-"
    offsets = ", ".join(f"{k:+d} x{v}" for k, v in sorted(t["h2_off"].items())) or "-"
    rules = "; ".join(f"{rule}: {n} of {t['h4'][1]}" for rule, n in sorted(t["rules"].items(), key=lambda kv: -kv[1]))
    return [
        f"summary: {records} record(s), {t['pictures']} picture(s): found {found} ({hows}); not proven {t['unproven']}"
        f" (files that may be it are there); found but unreadable {t['unreadable']}; not there {t['absent']}",
        f'hypothesis "file N is the N-th picture" (found files named by a number in a Rec folder): holds for '
        f"{t['h1_pic'][0]} of {t['h1_pic'][1]} counted by pictures, {t['h1_item'][0]} of {t['h1_item'][1]} by items",
        f'hypothesis "N_t = thumbsize + a constant" (the pair at the picture\'s own N in its folder): holds for '
        f"{t['h2'][0]} of {t['h2'][1]} (bytes beyond thumbsize: {offsets})",
        f'hypothesis "decoded md5 = fullmd5" (the file at the picture\'s own N, decoded): holds for {t["h3"][0]} of '
        f"{t['h3'][1]}",
        f'hypothesis "the folder\'s name is derived by a rule" (pictures with a found or likely folder): '
        + (rules if rules else f"none of {t['rules_tried']} rules: 0 of {t['h4'][1]}"),
    ]


def run(backend, kind: str = "all", records_max: int = RECORDS_DEFAULT, chats_max: int = CHATS_DEFAULT,
        lines_max: int = LINES_DEFAULT, say: Callable[[str], None] = print, now: Optional[float] = None) -> int:
    """The probe over ``backend`` (the bot's WcdbBackend; the tests give one over a made-up database): its blocks and
    summary said line by line; 0, or 2 when the chats cannot be listed."""
    now = time.time() if now is None else now
    records = collect(backend, kind, chats_max, lines_max, records_max)
    if records is None:
        say("FAIL the bot cannot read WeChat's database now (the chats cannot be listed)")
        return 2
    say(f"record_picture_probe: the {records_max} newest forwarded record(s) with pictures in the newest {chats_max} "
        f"chat(s) ({kind}): {len(records)} found")
    every = []
    for n, record in enumerate(records, 1):
        results = look(backend, record)
        every += results
        say(f"[{n}] {'group' if record['kind'] == 'group' else 'private'} chat, {age(now - record['at'])} old, "
            f"{len(record['pics'])} picture(s)")
        for result in results:
            for row in picture_rows(result):
                say(row)
    say("")
    for row in summary(len(records), tallies(every)):
        say(row)
    return 0


def main(argv=None, backend=None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if (getattr(stream, "encoding", "") or "").lower().replace("-", "") != "utf8":
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except (AttributeError, ValueError):
                pass
    parser = argparse.ArgumentParser(description="How WeChat 4 stores a forwarded 聊天记录's pictures (shapes only)")
    parser.add_argument("--records", type=int, default=RECORDS_DEFAULT, help="how many records (default 8)")
    parser.add_argument("--chat-kind", choices=KINDS, default="all", help="private, group or all (default)")
    parser.add_argument("--chats", type=int, default=CHATS_DEFAULT, help="the newest chats looked in (default 40)")
    parser.add_argument("--lines", type=int, default=LINES_DEFAULT, help="lines read of each chat (1-200)")
    parser.add_argument("--bot-dir", default="", help="the folder of webot.exe, its .env and data\\")
    args = parser.parse_args(argv)
    if not (1 <= args.records <= 100 and 1 <= args.chats <= 500 and 1 <= args.lines <= 200):
        parser.error("--records 1-100, --chats 1-500, --lines 1-200")
    if backend is None:
        bot_dir = bot_dir_of(ROOT, args.bot_dir)
        print(f"bot folder: {'dist (beside webot.exe)' if bot_dir.name.lower() == 'dist' else 'as given' if args.bot_dir else 'the project folder'}")
        try:
            backend, keys = open_backend(bot_dir)
        except Stop as stop:
            print(stop)
            return 2
        except Exception as e:                            # noqa: BLE001 - the reason is the answer
            print(f"FAIL WeChat's database cannot be opened ({type(e).__name__})")
            return 2
        print(f"picture keys file of the bot: {'there' if keys else 'NOT THERE (V2 files cannot be decoded)'}")
    return run(backend, args.chat_kind, args.records, args.chats, args.lines)


if __name__ == "__main__":
    sys.exit(main())
