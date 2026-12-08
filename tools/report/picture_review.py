#!/usr/bin/env python3
"""图片复盘（2026-12-08）：机器人要取的每一张图，第一眼在不在、后来靠哪一步到的、哪些到现在还没到。

  python3 tools/report/picture_review.py <prm.db | webot-backup-*.zip | 放备份的文件夹> [--days N] [--all] [--json]

店主 2026-12-08：「图片这个问题还是挺要命的，因为图片取不到，后面的工作都没法展开」。电脑上量过：微信 4 收到一张图时只写一个
缩略图，整张图要等这条消息在电脑屏幕上露出来才写（转发的聊天记录要点开那份记录）。机器人从 2026-12-08 起把它找的每一张图都
记在 ``prm.db`` 的 ``picture_ledger`` 表里（src/prm/picture_ledger.py：第一眼、后来每一次找和每一次点开窗口、什么时候到的、
文件自己的时间），这里只读地把它数出来（URI ``mode=ro``、``query_only``；备份的 zip 先把 ``data/prm.db`` 解到一个 0700 的
临时文件夹，用完删掉；机器人开着时读它正在用的库也行）。PC 每天的备份传到 Mac 以后在 Mac 上跑；PC 上直接对着
``dist\\data\\prm.db`` 跑也一样。

先是这几天一共几张（图片消息 / 聊天记录里的）、第一眼就在的、后来靠每一步到的、还没到的、从发消息到图到电脑上用了多久（中位、
最长）、窗口的每一步（打开聊天、点开图、点开聊天记录）各试了几次、之后两分钟内图到了几次；然后列出还没到的每一张，和「有人动过才到的」（文件写下的时间离机器人的每一步都远：多半是有人在电脑上翻到了它、点开了
它）：聊天编号的前 8 位、时间、哪种、试过哪几步和为什么。表里没有名字和聊天里的话，这里也没有。``--all`` 每一张都列；
``--json`` 给每一张一条记录（也只有编号的前 8 位）。消息的时间机器人是换成电脑的钟存的（2026-12-08 起）；比机器人第一眼还晚
几分钟的（钟对不上时的老行）从第一眼算。用 Mac 自带的 Python 3.9（``-I``）就能跑。
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import shutil
import sqlite3
import statistics
import sys
import tempfile
import time
import zipfile
from pathlib import Path

DAYS = 3                     # pictures first looked for this many days before the newest thing in the database
PERSON_GAP_SEC = 120         # a file written this long away from every step of the bot's came after a person acted
CLOCK_SLACK_SEC = 300        # a message "written" more than this after the bot first looked: the clocks disagree
CAME_AFTER_SEC = 120         # a window step's file came after it: found by that kind of step within this long
ID_CHARS = 8                 # what is shown of a chat's or a message's id (the text and --json alike)
STEPS_SHOWN = 12             # a picture's attempts listed (the latest)
BACKUP_GLOB = "webot-backup-*.zip"
DB_MEMBER = "data/prm.db"    # the bot's database inside a backup (``bot/data/prm.db``)
NO_TABLE = "这份数据库里还没有图片台账（2026-12-08 以前的机器人没有记）"

# src/prm/picture_ledger.py's steps, outcomes and reasons, in words
STEP_WORDS = {"first": "第一眼", "look": "再看一眼", "named_wait": "按名字再等一下（截图以前）",
              "shown_wait": "截图打开聊天以后", "task_look": "「做事」每分钟按名字再找", "kept_look": "「做事」再找聊天记录里的图",
              "open_picture": "窗口里点开图", "open_record": "窗口里点开聊天记录", "admin_done": "「任务 T 好了」",
              "not_opened": "没点开", "wait": "等了一下（没动窗口）", "fetch_name": "取图排队：按名字再找",
              "fetch_chat": "取图排队：打开聊天",
              "fetch_click": "取图排队：点开图", "fetch_record": "取图排队：点开聊天记录"}
OUT_WORDS = {"found": "到了", "missing": "没有", "thumbnail": "只有缩略图", "skipped": "没做", "opened": "点开了"}
WHY_WORDS = {"absent": "没下载", "unproven": "有像的文件、认不准", "none": "没有这张图", "waited": "等了一下就有了",
             "blocked": "这个线程不能动窗口", "deferred": "这个线程不能动窗口，留给发送线程", "error": "出错",
             "tried_enough": "这张试够了", "gap": "刚点过一次", "hour": "这一小时点够了", "queued": "取图排队在管",
             "opened": "点开过", "chat": "打开聊天就有了", "not_downloaded": "点开了还是没下载", "no_viewer": "没打开查看窗口",
             "not_visible": "聊天里没看到它", "not_newest": "后面还有同名的聊天记录", "wrong_chat": "打开的不是这个聊天",
             "no_thumbnail": "没有缩略图，认不出在哪", "moved": "要点的东西挪了", "unknown_window": "出来认不出的窗口",
             "not_in_front": "微信不在最前面", "no_chores": "这台电脑不能动窗口", "no_name": "聊天没有能搜的名字",
             "not_found": "没找到这条消息", "stopped": "机器人在停", "no_window": "没找到微信窗口",
             "no_ocr": "没有屏幕识别", "unsupported": "这台电脑不能这样动窗口", "ended": "48 小时到了，不再找",
             "chat_gap": "刚打开过一个聊天", "chat_hour": "这一小时打开聊天够了",
             "by_time": "按时间拿到的是别的消息的图", "full": "排队满了，让给更要紧的", "unreadable": "那份聊天记录读不到了",
             "gone": "已经到了"}
NEED_WORDS = {"draft": "草稿", "task": "做事", "premise": "老板私聊（前提）", "boss_dm": "老板私聊交代"}
BOT_STEPS = ("shown_wait", "open_picture", "open_record", "fetch_chat", "fetch_click", "fetch_record")
# The window's steps, each kind told with how often the file came after it (B, fix round 2026-12-08: whether the switch
# earns its keep): showing the chat, clicking the picture, opening a record
WINDOW_KINDS = (("chat", "打开聊天", ("fetch_chat",)), ("click", "点开图", ("open_picture", "fetch_click")),
                ("record", "点开聊天记录", ("open_record", "fetch_record")))


class Unusable(Exception):
    """The source cannot be read (the message is the whole answer)."""


# ── the source ────────────────────────────────────────────────────────────

def newest_backup(folder: Path) -> Path:
    zips = sorted(folder.glob(BACKUP_GLOB), key=lambda p: p.name)
    if not zips:
        raise Unusable(f"{folder} 里没有 {BACKUP_GLOB}")
    return zips[-1]


@contextlib.contextmanager
def opened(source):
    """``(connection, label)`` of a prm.db, a backup zip, or a folder of backups (its newest): read only, a zip's
    database in a private folder that is removed afterwards."""
    path = Path(source).expanduser()
    if path.is_dir():
        path = newest_backup(path)
    if not path.is_file():
        raise Unusable(f"没有这个文件：{path}")
    tmp = None
    try:
        db_file = path
        if zipfile.is_zipfile(path):
            tmp = Path(tempfile.mkdtemp(prefix="picture-review-"))
            os.chmod(tmp, 0o700)
            with zipfile.ZipFile(path) as z:
                names = [n for n in z.namelist() if n.replace("\\", "/").endswith(DB_MEMBER)]
                if not names:
                    raise Unusable(f"{path.name} 里没有 {DB_MEMBER}")
                db_file = tmp / "prm.db"
                with z.open(sorted(names, key=len)[0]) as src, open(db_file, "wb") as dst:
                    shutil.copyfileobj(src, dst)
            os.chmod(db_file, 0o600)
        try:
            db = sqlite3.connect(f"file:{db_file.as_posix()}?mode=ro", uri=True)
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only = ON")
            db.execute("SELECT COUNT(*) FROM sqlite_master").fetchone()
        except sqlite3.Error as e:
            raise Unusable(f"{path.name} 打不开（{type(e).__name__}）") from None
        try:
            yield db, path.name
        finally:
            db.close()
    finally:
        if tmp is not None:
            shutil.rmtree(tmp, ignore_errors=True)


# ── reading ───────────────────────────────────────────────────────────────

def loaded(text, default):
    try:
        value = json.loads(text) if isinstance(text, str) and text else default
    except ValueError:
        return default
    return value if isinstance(value, type(default)) else default


def columns(db, table: str) -> set:
    try:
        return {r[1] for r in db.execute(f"PRAGMA table_info({table})")}
    except sqlite3.Error:
        return set()


def newest_time(db) -> float:
    """When the database was last written, as far as its rows say (a backup's own "now")."""
    newest = 0.0
    for table, column in (("picture_ledger", "updated_at"), ("deal_events", "at"), ("action_packets", "created_at")):
        try:
            got = db.execute(f"SELECT MAX({column}) FROM {table}").fetchone()[0]
        except sqlite3.Error:
            continue
        newest = max(newest, float(got or 0))
    return newest or time.time()


def clock(at, day: bool = True) -> str:
    try:
        return time.strftime("%m-%d %H:%M" if day else "%H:%M", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return "?"


def span(seconds) -> str:
    """A duration in plain words: 「12 秒」, 「3 分 5 秒」, 「2 小时 3 分」, 「1 天 2 小时」."""
    s = int(round(max(0.0, float(seconds))))
    if s < 60:
        return f"{s} 秒"
    if s < 3600:
        return f"{s // 60} 分" + (f" {s % 60} 秒" if s % 60 else "")
    if s < 86400:
        return f"{s // 3600} 小时" + (f" {s % 3600 // 60} 分" if s % 3600 // 60 else "")
    return f"{s // 86400} 天" + (f" {s % 86400 // 3600} 小时" if s % 86400 // 3600 else "")


def start_of(row: dict) -> float:
    """When the picture came, on this PC's clock: the message's time (the bot keeps it so since 2026-12-08), unless it
    says after the bot first looked (the clocks disagreed: an older row, a clock that was off): then the first look."""
    written, first = float(row.get("written_at") or 0), float(row.get("first_at") or 0)
    if not written or (first and written > first + CLOCK_SLACK_SEC):
        return first
    return written


def bot_times(row: dict) -> list:
    """When a step of the bot's put the picture on WeChat's screen (or the message came: WeChat writes the full file of
    a chat open on the screen at once): the message's time, each window step made (not one refused or skipped)."""
    times = [start_of(row)] if start_of(row) else []
    for a in row["attempts"]:
        if a.get("step") in BOT_STEPS and a.get("out") != "skipped" and a.get("why") != "waited":
            times += [float(a.get("at") or 0)] + ([float(a["last"])] if a.get("last") else [])
    return [t for t in times if t]


def record(row) -> dict:
    """One picture of the ledger and what became of it (``state``: first / later / missing)."""
    out = {k: row[k] for k in ("id", "place", "kind", "written_at", "first_at", "found_at", "found_step", "file_mtime",
                               "file_ctime")}
    out["attempts"] = [a for a in loaded(row["attempts"], []) if isinstance(a, dict)]
    out["need"] = [n for n in str(row["need"] or "").split(",") if n]
    out["chat"] = str(row["chat_id"] or "")[:ID_CHARS]          # (never the whole id: the text and --json alike)
    out["message"] = str(row["message_id"] or "")[:ID_CHARS]
    if row["found_at"] is None:
        out["state"] = "missing"
        out["thumb"] = any(a.get("out") == "thumbnail" for a in out["attempts"])
    else:
        out["state"] = "first" if row["found_step"] == "first" else "later"
    start = start_of(out)
    came = float(row["file_mtime"] or row["found_at"] or 0) if row["found_at"] is not None else 0.0
    out["delay"] = max(0.0, came - start) if came and start else None
    mtime = float(row["file_mtime"]) if row["file_mtime"] else None
    out["person"] = bool(out["state"] == "later" and mtime is not None
                         and all(abs(mtime - t) > PERSON_GAP_SEC for t in bot_times(out)))
    return out


def window_try(kind: str, a: dict) -> bool:
    """Is this attempt one window step made (not refused, not the look right after it)?  A record's opening is written
    「opened」 on each of its pictures; a click with the chores' answer as its reason; a chat shown, its look after."""
    if kind == "record":
        return a.get("out") == "opened"
    if kind == "click":
        return a.get("out") in ("found", "missing") and bool(a.get("why"))
    return a.get("out") in ("found", "missing")


def review(db, days: float = DAYS) -> dict:
    asof = newest_time(db)
    has = bool({"attempts", "found_at", "file_mtime"} <= columns(db, "picture_ledger"))
    pictures = []
    if has:
        pictures = [record(r) for r in db.execute("SELECT * FROM picture_ledger WHERE first_at >= ? ORDER BY first_at,"
                                                  " id", (asof - days * 86400,))]
    later = [p for p in pictures if p["state"] == "later"]
    window = {kind: {"tried": 0, "came": 0} for kind, _, _ in WINDOW_KINDS}
    for p in pictures:
        for kind, _, steps in WINDOW_KINDS:
            for a in p["attempts"]:
                if a.get("step") not in steps or not window_try(kind, a):
                    continue
                window[kind]["tried"] += 1
                at = float(a.get("at") or 0)
                if (p["found_at"] is not None and p["found_step"] in steps
                        and at - 1 <= float(p["found_at"]) <= at + CAME_AFTER_SEC):
                    window[kind]["came"] += 1
    delays = sorted(p["delay"] for p in pictures if p["delay"] is not None)
    by_step: dict = {}
    for p in later:
        by_step[p["found_step"]] = by_step.get(p["found_step"], 0) + 1
    needs: dict = {}
    for p in pictures:
        for n in p["need"]:
            needs[n] = needs.get(n, 0) + 1
    return {"asof": asof, "days": days, "has_table": has, "pictures": pictures,
            "counts": {"all": len(pictures), "message": sum(1 for p in pictures if p["kind"] == "message"),
                       "record": sum(1 for p in pictures if p["kind"] == "record"),
                       "first": sum(1 for p in pictures if p["state"] == "first"), "later": len(later),
                       "missing": sum(1 for p in pictures if p["state"] == "missing"),
                       "thumb": sum(1 for p in pictures if p.get("thumb")),
                       "person": sum(1 for p in pictures if p["person"])},
            "by_step": by_step, "need": needs, "window": window,
            "delay": {"median": statistics.median(delays), "max": delays[-1], "n": len(delays)} if delays else None}


# ── saying it ─────────────────────────────────────────────────────────────

def step_said(a: dict) -> str:
    said = STEP_WORDS.get(a.get("step"), str(a.get("step") or "?")) + " " + OUT_WORDS.get(a.get("out"),
                                                                                         str(a.get("out") or ""))
    why = str(a.get("why") or "")
    if why:
        said += f"（{WHY_WORDS.get(why, why)}）"
    n = int(a.get("n") or 1)
    if n > 1:
        said += f" ×{n}（到 {clock(a.get('last'), day=False)}）"
    return f"{clock(a.get('at'), day=False)} {said}"


def said(p: dict) -> list:
    what = f"聊天记录里第 {p['place']} 条的图" if p["kind"] == "record" else "图片消息"
    head = f"  · {clock(p['written_at'] or p['first_at'])} · 聊天 {p['chat']} · {what}"
    if p["need"]:
        head += " · 要它的：" + "、".join(NEED_WORDS.get(n, n) for n in p["need"])
    out = [head]
    if p["state"] != "missing":
        came = f"    到了：{clock(p['found_at'])}，靠「{STEP_WORDS.get(p['found_step'], p['found_step'])}」找到"
        if p["file_mtime"]:
            came += f"；文件 {clock(p['file_mtime'])} 写下的"
        if p["delay"] is not None:
            came += f"（发消息后 {span(p['delay'])}）"
        out.append(came)
    tries = p["attempts"]
    shown = tries[-STEPS_SHOWN:]
    out.append("    试过：" + ("（还有更早的 %d 步）→ " % (len(tries) - len(shown)) if len(tries) > len(shown) else "")
               + " → ".join(step_said(a) for a in shown))
    return out


def report(result: dict, label: str, everything: bool = False) -> list:
    if not result["has_table"]:
        return [f"图片复盘（{label}）：{NO_TABLE}"]
    pictures, c = result["pictures"], result["counts"]
    if not pictures:
        return [f"图片复盘（{label}）：到 {clock(result['asof'])} 为止的 {result['days']:g} 天里机器人没有要取的图"]
    out = [f"图片复盘（{label}）：{clock(pictures[0]['first_at'])} 到 {clock(result['asof'])}（{result['days']:g} 天）",
           f"  机器人要取的图 {c['all']} 张：图片消息 {c['message']} 张，聊天记录里的 {c['record']} 张",
           f"  第一眼就在 {c['first']} 张；后来才到 {c['later']} 张；还没到 {c['missing']} 张"
           + (f"（其中只有缩略图的 {c['thumb']} 张）" if c["thumb"] else "")]
    if result["by_step"]:
        out.append("  后来才到的靠：" + " · ".join(f"{STEP_WORDS.get(s, s)} {n}" for s, n in
                                                sorted(result["by_step"].items(), key=lambda kv: (-kv[1], kv[0])))
                   + (f"（其中有人动过才到的 {c['person']} 张）" if c["person"] else ""))
    if result["delay"]:
        d = result["delay"]
        out.append(f"  从发消息到图到电脑上：中位 {span(d['median'])}，最长 {span(d['max'])}（{d['n']} 张算得出）")
    if result["need"]:
        out.append("  要它的：" + " · ".join(f"{NEED_WORDS.get(n, n)} {k}" for n, k in result["need"].items()))
    tried = [(word, result["window"][kind]) for kind, word, _ in WINDOW_KINDS if result["window"][kind]["tried"]]
    out.append("  窗口的每一步：" + ("；".join(f"{word} 试了 {w['tried']} 次，之后 {CAME_AFTER_SEC // 60} 分钟内图到了 "
                                            f"{w['came']} 次（{w['came'] * 100 // w['tried']}%）" for word, w in tried)
                                  if tried else "这几天没动过窗口"))
    if everything:
        out.append(f"全部 {len(pictures)} 张：")
        for p in pictures:
            out += said(p)
        return out
    missing = [p for p in pictures if p["state"] == "missing"]
    person = [p for p in pictures if p["person"]]
    out.append(f"还没到的 {len(missing)} 张：" if missing else "没有还没到的。")
    for p in missing:
        out += said(p)
    if person:
        out.append(f"有人动过才到的 {len(person)} 张（文件写下的时间离机器人的每一步都超过 {PERSON_GAP_SEC // 60} 分钟）：")
        for p in person:
            out += said(p)
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="图片复盘：机器人要取的图第一眼在不在、靠哪一步到的、哪些还没到（只读）")
    ap.add_argument("source", help="prm.db、备份的 zip，或者放备份的文件夹（取最新的一个）")
    ap.add_argument("--days", type=float, default=DAYS, help=f"看最近几天（默认 {DAYS}）")
    ap.add_argument("--all", action="store_true", help="每一张都列出来")
    ap.add_argument("--json", action="store_true", help="每一张一条记录（JSON）")
    args = ap.parse_args(argv)
    if not 0 < args.days <= 90:
        print("--days 要在 0 到 90 之间", file=sys.stderr)
        return 2
    try:
        with opened(args.source) as (db, label):
            result = review(db, args.days)
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=1))
            else:
                print("\n".join(report(result, label, args.all)))
    except Unusable as e:
        print(str(e), file=sys.stderr)
        return 2
    except sqlite3.Error as e:
        print(f"数据库读不了（{type(e).__name__}）", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
