"""读聊天 on the Mac: read a chat of the business WeChat account (the Windows bot's) from a Claude Code session.

The boss forwards things to the business account (a 聊天记录 with a sample order in it, pictures).  Instead of
forwarding them on and pasting screenshots, ask the bot: it reads WeChat's database on Windows and answers over the
relay (GET /relay/chats, /relay/chat, /relay/chat/image; src/relay/peek.py), read-only.  The Windows switch is
CLAUDE_RELAY_READ_CHATS (off by default: ``*`` = every chat, or chat names, comma-separated).

    python3 tools/claude_relay/peek.py chats [词 …] [--limit 20]
    python3 tools/claude_relay/peek.py read <名字或 ref> [--last 30] [--before <时间戳>] [--no-images] [--diag]

``chats``: one line per chat, ``ref  群聊/私聊  HH:MM  名字`` (the one active last first; a time of another day is its
MM-DD).  ``read``: the chat's latest lines, oldest first (``11-16 13:30 老板测试: 话``; a forwarded 聊天记录 as an
indented block, one entry a line, a record inside it indented again), and each picture saved to
``~/.claude-relay/peek/<YYYYmmdd-HHMMSS>/NN.<ext>`` (folder 0700, files 0600; its path printed after its line;
folders older than KEEP_DAYS are deleted at the start).  A picture inside a forwarded 聊天记录 too (its entry's
``pic``: /relay/chat/image with ``item``), its path under its entry; the ones Windows does not have yet are counted
in one line per record that says what to do (open the record in the PC WeChat, click the pictures, read again), the
ones it has files of but cannot prove (2026-11-26: WeChat stored them at another size) in another line (no use
opening them again: have them sent as picture messages);
``--diag`` prints what the bot saw of them (shapes only, for whoever designs how they are found).  An older bot
gives no ``pic``: nothing is fetched, nothing said.  ``--no-images`` fetches no picture at all.  A name is compared
as WeChat's search would (no spaces, no case); two chats of the name are listed with their refs to choose from.
Plain text for a Claude session to read.

Exit codes: 0 done; 2 usage, or this Mac's relay settings are missing; 3 the bot answered no (no such chat, not
allowed, the switch off or an older bot, two chats of the name, its database cannot be read now, too many reads, a
wrong token: the reason is printed); 4 the bot cannot be reached.

Standard library only; macOS /usr/bin/python3 (3.9) is enough.  Settings as tools/claude_relay/worker.py reads them:
``~/.claude-relay/config.json`` (``relay_url``, ``token`` or ``token_file``), RELAY_URL / RELAY_TOKEN in the
environment win.
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import shutil
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HOME_DIR = Path(os.environ.get("CLAUDE_RELAY_HOME", Path.home() / ".claude-relay"))
PEEK_DIR = "peek"                    # under HOME_DIR: a folder of pictures per read
KEEP_DAYS = 7
FEATURE = "chat_peek:1"              # what the bot announces in GET /relay/health ``features`` while the switch is on
REF = re.compile(r"^[0-9a-f]{12}$")
PIC = re.compile(r"^[1-9][0-9]{0,2}(?:\.[1-9][0-9]{0,2}){0,2}$")   # a picture's place in a 聊天记录 (``pic``)
FOLDER = re.compile(r"^(\d{8}-\d{6})(-\d+)?$")
TIMEOUT_SEC = 30
PICTURE_TIMEOUT_SEC = 60
BUSY_TRIES = 2                       # a 429 (60 reads a minute) is waited out this often, at most BUSY_WAIT_SEC each
BUSY_WAIT_SEC = 30
INDENT = "    "
TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp",
         "image/bmp": ".bmp"}
MAGIC = ((b"\xff\xd8\xff", ".jpg"), (b"\x89PNG", ".png"), (b"GIF8", ".gif"), (b"BM", ".bmp"))
KINDS = {"group": "群聊", "private": "私聊"}
OFF_SAID = ("Windows 上的机器人没打开「读聊天」（或者还是旧版）：在 Windows 的 .env 里加一行 "
            "CLAUDE_RELAY_READ_CHATS=*（只许读某几个聊天就写它们的名字，逗号隔开），重启机器人")
TOKEN_SAID = ("Windows 上的机器人不认这个 token：~/.claude-relay/config.json（或 token_file）里的 token "
              "要和 Windows 的 CLAUDE_RELAY_TOKEN 一样")
ABSENT_SAID = ("（这份聊天记录里有 {n} 张图片还不在 Windows 上（多半是还没下载）：在电脑微信里打开这份聊天记录、"
               "点开{these}，再用这个命令读一次）")
NESTED_ABSENT_SAID = ("（里面这份聊天记录有 {n} 张图片还不在 Windows 上（多半是还没下载）：在电脑微信里打开外面那份、"
                      "再打开这份，点开{these}，再用这个命令读一次）")
# 2026-11-26: the bot has files that may be them, none proven (its 404 says ``unproven``): opening them again is no use
UNPROVEN_SAID = ("（这份聊天记录里有 {n} 张图片在 Windows 上有文件，可是认不准是不是{these}（微信存的大小和记录里写的不一样）："
                 "不用再去点开；现在就要用的话，请把{these}单独当图片消息发过来，再用这个命令读一次）")
NESTED_UNPROVEN_SAID = ("（里面这份聊天记录有 {n} 张图片在 Windows 上有文件，可是认不准是不是{these}（微信存的大小和记录里写的"
                        "不一样）：不用再去点开；现在就要用的话，请把{these}单独当图片消息发过来，再用这个命令读一次）")
NOT_PROVEN = object()                # ``record_picture``'s line for such a picture: counted, not printed


class Stop(Exception):
    """Ends the run: ``code`` is the exit code, ``said`` what is printed (to stderr)."""

    def __init__(self, code: int, said: str):
        super().__init__(said)
        self.code = code
        self.said = said


def load_settings(path: Path) -> tuple:
    """``(relay_url, token)`` as worker.py's ``load_settings`` reads them (config.json, its ``token_file``, RELAY_URL /
    RELAY_TOKEN winning).  A copy, not an import: importing worker.py loads src/prm/platforms.py, handcards.py,
    draft_context.py and sample_site.py by their paths (and logs when one is missing), nothing this tool needs."""
    settings = {}
    try:
        if path.exists():
            settings = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise Stop(2, f"读不了 {path}：{e}")
    if not isinstance(settings, dict):
        raise Stop(2, f"{path} 不是一个 JSON 对象")
    url, token = str(settings.get("relay_url") or ""), str(settings.get("token") or "")
    if settings.get("token_file") and not os.environ.get("RELAY_TOKEN"):
        token_path = Path(os.path.expanduser(str(settings["token_file"])))
        try:
            token = token_path.read_text(encoding="utf-8").strip()
        except OSError as e:
            raise Stop(2, f"读不了 token_file {token_path}：{e}")
    url = os.environ.get("RELAY_URL") or url
    token = os.environ.get("RELAY_TOKEN") or token
    if not url or not token:
        raise Stop(2, f"要有 relay_url 和 token（写在 {path}，或者环境变量 RELAY_URL / RELAY_TOKEN），"
                      "和 worker.py 用的一样")
    return url.rstrip("/"), token


class Bot:
    """GET requests to the bot's relay, with its token.  Proxies are ignored (as the worker's: a proxy on this Mac
    must not carry the LAN or Tailscale traffic)."""

    def __init__(self, url: str, token: str):
        self.url = url
        self.token = token
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def _get(self, path: str, timeout: float):
        """``(status, headers, bytes)``; Stop(4) when the bot cannot be reached."""
        req = urllib.request.Request(self.url + path)
        req.add_header("Authorization", f"Bearer {self.token}")
        try:
            with self.opener.open(req, timeout=timeout) as resp:
                return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as e:
            try:
                data = e.read()
            except (OSError, http.client.HTTPException):
                data = b""
            return e.code, dict(e.headers or {}), data
        except (urllib.error.URLError, socket.timeout, OSError, http.client.HTTPException) as e:
            reason = getattr(e, "reason", e)
            raise Stop(4, f"连不上 Windows 上的机器人（{self.url}）：{reason}。看一下 Windows 上的机器人开着没有、"
                          "relay_url 对不对（python3 tools/claude_relay/worker.py --check）")

    def get(self, path: str, timeout: float = TIMEOUT_SEC):
        """``(status, headers, bytes)`` of a read, a 429 waited out BUSY_TRIES times."""
        for tried in range(BUSY_TRIES + 1):
            status, headers, data = self._get(path, timeout)
            if status != 429 or tried == BUSY_TRIES:
                return status, headers, data
            try:
                wait = float(json.loads(data.decode("utf-8")).get("retry_after") or 5)
            except (ValueError, UnicodeDecodeError, AttributeError):
                wait = 5.0
            time.sleep(min(BUSY_WAIT_SEC, max(1.0, wait)))
        return status, headers, data

    def check(self) -> None:
        """The bot is there, takes the token and has the switch on (FEATURE in its health); else Stop."""
        status, _, data = self._get("/relay/health", TIMEOUT_SEC)
        if status == 401:
            raise Stop(3, TOKEN_SAID)
        if status != 200:
            raise Stop(3, f"Windows 上的机器人回了 {status}，不像是中转：relay_url 对不对？")
        try:
            features = json.loads(data.decode("utf-8")).get("features") or []
        except (ValueError, UnicodeDecodeError, AttributeError):
            features = []
        if FEATURE not in features:
            raise Stop(3, OFF_SAID)

    def json(self, path: str) -> dict:
        """A read's JSON answer; Stop(3) with the bot's reason for any answer but 200."""
        status, _, data = self.get(path)
        try:
            body = json.loads(data.decode("utf-8")) if data else {}
        except (ValueError, UnicodeDecodeError):
            body = {}
        body = body if isinstance(body, dict) else {}
        if status == 200:
            return body
        raise Stop(3, refusal(status, body))


def refusal(status: int, body: dict) -> str:
    """What the bot's no means, in Chinese: its own ``why``; the switch off (an unknown path's bare 404); the token."""
    if status == 401:
        return TOKEN_SAID
    why = str(body.get("why") or "")
    if status == 404 and not why:
        return OFF_SAID
    if status == 409 and body.get("candidates"):
        rows = [f"{c.get('ref', '')}  {KINDS.get(c.get('kind'), '私聊')}  {c.get('name') or '（没有名字）'}"
                for c in body["candidates"] if isinstance(c, dict)]
        return (why or "这个名字的聊天不止一个") + "：\n" + "\n".join(rows) + "\n用 ref 再读一次：read <ref>"
    return why or f"Windows 上的机器人回了 {status}（{body.get('error') or '没说为什么'}）"


def when(at, now: float | None = None, day: bool = False) -> str:
    """A time as a line shows it: ``MM-DD HH:MM`` (``day``), else ``HH:MM`` today and ``MM-DD`` another day."""
    try:
        at = float(at)
    except (TypeError, ValueError):
        return "--:--"
    if day:
        return time.strftime("%m-%d %H:%M", time.localtime(at))
    today = time.strftime("%Y%m%d", time.localtime(time.time() if now is None else now))
    return time.strftime("%H:%M" if time.strftime("%Y%m%d", time.localtime(at)) == today else "%m-%d",
                         time.localtime(at))


def who_of(line: dict) -> str:
    who = str(line.get("who") or "")
    if who == "me":
        return "我"
    return who or ("（微信）" if line.get("kind") == "system" else "（没有名字）")


def said(head: str, text: str, indent: str) -> list:
    """``head`` + the words, a continuation line of them indented under it."""
    rows = str(text or "").split("\n")
    return [indent + head + rows[0]] + [indent + INDENT + row for row in rows[1:]]


def record_rows(record: dict, indent: str, fetch=None, nested: bool = False):
    """A forwarded 聊天记录's entries, one a line (``at who: text``), a record inside one indented again, yielded as
    they come (a picture's fetch can take a while).  ``fetch``: a picture entry's ``pic`` is fetched (``fetch(pic)``:
    the line printed under it, or None when Windows does not have it yet, or NOT_PROVEN when Windows has files that
    may be it and none proven: each counted, one line of each at the record's end says how many and what to do)."""
    absent = unproven = 0
    entries = [e for e in record.get("entries") or [] if isinstance(e, dict)]
    for e in entries:
        at = str(e.get("at") or "")
        head = f"{at} {e.get('who') or '（没有名字）'}: " if at else f"{e.get('who') or '（没有名字）'}: "
        yield from said(head, str(e.get("text") or ""), indent)
        pic = str(e.get("pic") or "")
        if fetch is not None and PIC.match(pic):
            got = fetch(pic)
            if got is None:
                absent += 1
            elif got is NOT_PROVEN:
                unproven += 1
            else:
                yield indent + INDENT + got
        if isinstance(e.get("record"), dict):
            yield from record_rows(e["record"], indent + INDENT, fetch, nested=True)
    try:
        count = int(record.get("count") or 0)
    except (TypeError, ValueError):
        count = 0
    if record.get("partial"):
        yield indent + "（只读到前几条：微信没给全）"
    elif count > len(entries):
        yield indent + f"（共 {count} 条，这里只有前 {len(entries)} 条）"
    if absent:
        yield indent + (NESTED_ABSENT_SAID if nested else ABSENT_SAID).format(
            n=absent, these="这张图片" if absent == 1 else "这几张图片")
    if unproven:
        yield indent + (NESTED_UNPROVEN_SAID if nested else UNPROVEN_SAID).format(
            n=unproven, these="这张图片" if unproven == 1 else "这几张图片")


def prune(root: Path, now: float | None = None) -> None:
    """Delete the picture folders older than KEEP_DAYS (by the time in their name, else their own)."""
    now = time.time() if now is None else now
    try:
        children = list(root.iterdir()) if root.is_dir() else []
    except OSError:
        return
    for child in children:
        match = FOLDER.match(child.name)
        if not match or not child.is_dir() or child.is_symlink():
            continue
        try:
            made = time.mktime(time.strptime(match.group(1), "%Y%m%d-%H%M%S"))
        except (ValueError, OverflowError):
            made = child.stat().st_mtime
        if now - made > KEEP_DAYS * 86400:
            shutil.rmtree(child, ignore_errors=True)


class Pictures:
    """This read's folder of pictures, made at the first one (0700), each file 0600."""

    def __init__(self, root: Path):
        self.root = root
        self.folder: Path | None = None
        self.count = 0

    def save(self, data: bytes, content_type: str) -> Path:
        if self.folder is None:
            self.root.mkdir(parents=True, exist_ok=True)
            os.chmod(self.root, 0o700)
            stamp, n = time.strftime("%Y%m%d-%H%M%S"), 1
            folder = self.root / stamp
            while folder.exists():
                n += 1
                folder = self.root / f"{stamp}-{n}"
            folder.mkdir(mode=0o700)
            os.chmod(folder, 0o700)
            self.folder = folder
        self.count += 1
        ext = TYPES.get(content_type.split(";")[0].strip().lower(), "")
        ext = ext or next((e for magic, e in MAGIC if data.startswith(magic)), ".bin")
        path = self.folder / f"{self.count:02d}{ext}"
        fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.chmod(path, 0o600)
        return path


def cmd_chats(bot: Bot, args) -> int:
    words = " ".join(args.words).strip()
    query = urllib.parse.urlencode({"q": words, "limit": args.limit})
    chats = [c for c in bot.json(f"/relay/chats?{query}").get("chats") or [] if isinstance(c, dict)]
    for c in chats:
        print(f"{c.get('ref', '')}  {KINDS.get(c.get('kind'), '私聊')}  {when(c.get('last_at'))}  "
              f"{c.get('name') or '（没有名字）'}")
    if not chats:
        print("（没有对得上的聊天）" if words else "（这个号的聊天列表里没有能读的聊天）")
    return 0


def cmd_read(bot: Bot, args, script: str) -> int:
    target = " ".join(args.target.split())
    params = {"ref": target} if REF.match(target) else {"name": target}
    params["last"] = args.last
    if args.before is not None:
        params["before"] = args.before
    data = bot.json("/relay/chat?" + urllib.parse.urlencode(params))
    chat = data.get("chat") if isinstance(data.get("chat"), dict) else {}
    lines = [ln for ln in data.get("lines") or [] if isinstance(ln, dict)]
    span = f"{when(args.before, day=True)} 以前的" if args.before is not None else "最近"
    print(f"聊天：{chat.get('name') or '（没有名字）'}（{KINDS.get(chat.get('kind'), '私聊')}，ref {chat.get('ref', '')}）"
          f"，{span} {len(lines)} 条，旧的在前")
    pictures = Pictures(HOME_DIR / PEEK_DIR)
    diags = []                       # (the record message's time, pic, diag) of its pictures not got (--diag)
    for line in lines:
        for row in said(f"{when(line.get('at'), day=True)} {who_of(line)}: ", str(line.get("text") or ""), ""):
            print(row)
        if line.get("quote"):
            print(f"{INDENT}（引用：{line['quote']}）")
        if isinstance(line.get("record"), dict):
            fetch = None if args.no_images else fetcher(bot, pictures, chat.get("ref", ""), line, diags, args.diag)
            for row in record_rows(line["record"], INDENT, fetch):
                print(row)
        if line.get("has_image") and not args.no_images:
            print(INDENT + picture(bot, pictures, chat.get("ref", ""), str(line.get("id") or "")))
    if not lines:
        print("（这一段没有消息）")
    if data.get("more") and lines:
        print(f"（更早的还有：python3 {script} read {chat.get('ref', '')} --before {lines[0].get('at')}）")
    if args.diag and not args.no_images:
        print("（--diag：聊天记录里没拿到的图片，Windows 上的机器人看到的样子：只有形状，没有文件名和名字）")
        for at, pic, diag in diags:
            told = json.dumps(diag, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            print(f"{when(at, day=True)} 的聊天记录 · 图片 {pic}：{told}")
        if not diags:
            print("（没有没拿到的图片）")
    return 0


def picture(bot: Bot, pictures: Pictures, ref: str, message_id: str) -> str:
    """Fetch one picture and save it: the line printed after its message."""
    query = urllib.parse.urlencode({"ref": ref, "id": message_id})
    status, headers, data = bot.get(f"/relay/chat/image?{query}", timeout=PICTURE_TIMEOUT_SEC)
    if status != 200 or not data:
        try:
            body = json.loads(data.decode("utf-8")) if data else {}
        except (ValueError, UnicodeDecodeError):
            body = {}
        return "图片没拿到：" + refusal(status, body if isinstance(body, dict) else {})
    if hasattr(pictures, "save_message"):
        return pictures.save_message(message_id, data, str(headers.get("Content-Type") or ""),
                                     str(headers.get("X-Relay-Picture") or ""))
    return f"图片：{pictures.save(data, str(headers.get('Content-Type') or ''))}"


def fetcher(bot: Bot, pictures: Pictures, ref: str, line: dict, diags: list, survey: bool = False):
    """``record_rows``' ``fetch`` for the 聊天记录 of ``line``: each of its pictures fetched (``record_picture``), the
    ``diag`` of one not got kept in ``diags`` (with the line's time and the picture's ``pic``) for ``--diag``
    (``survey``: the fuller diag is asked for, ``diag=1``)."""
    def fetch(pic: str):
        row, diag = record_picture(bot, pictures, ref, str(line.get("id") or ""), pic, survey)
        if diag is not None:
            diags.append((line.get("at"), pic, diag))
        return row
    return fetch


def record_picture(bot: Bot, pictures: Pictures, ref: str, message_id: str, pic: str, survey: bool = False) -> tuple:
    """Fetch one picture inside the forwarded 聊天记录 ``message_id`` (its ``pic``) and save it: ``(the line printed
    under its entry, diag)``; the line None when Windows does not have that picture yet (``absent``), NOT_PROVEN when it
    has files that may be it and none proven (``unproven``), ``diag`` what the bot says it saw (None when it says
    nothing).  The bot not answering in time is told on that line and ends only
    the fetching of record pictures (the read goes on): one slow answer (WeChat's picture key looked for on Windows)
    must not throw the whole read away."""
    if getattr(bot, "pictures_down", ""):
        return "图片没拿到：前面一张已经等不到机器人回答，这次不再取聊天记录里的图片", None
    query = urllib.parse.urlencode({"ref": ref, "id": message_id, "item": pic, **({"diag": "1"} if survey else {})})
    try:
        status, headers, data = bot.get(f"/relay/chat/image?{query}", timeout=PICTURE_TIMEOUT_SEC)
    except Stop as e:
        if e.code != 4:
            raise
        bot.pictures_down = e.said
        return "图片没拿到：" + e.said, None
    if status == 200 and data:
        if hasattr(pictures, "save_message"):
            return pictures.save_message(f"record:{message_id}:{pic}", data, str(headers.get("Content-Type") or ""),
                                         str(headers.get("X-Relay-Picture") or "")), None
        return f"图片：{pictures.save(data, str(headers.get('Content-Type') or ''))}", None
    try:
        body = json.loads(data.decode("utf-8")) if data else {}
    except (ValueError, UnicodeDecodeError):
        body = {}
    body = body if isinstance(body, dict) else {}
    diag = body.get("diag") if isinstance(body.get("diag"), dict) else None
    if status == 404 and body.get("absent") is True:
        return None, diag
    if status == 404 and body.get("unproven") is True:
        return NOT_PROVEN, diag
    return "图片没拿到：" + refusal(status, body), diag


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="peek.py", description="读 Windows 上那个微信号的聊天（只读）")
    p.add_argument("--config", default=str(HOME_DIR / "config.json"), help="worker 的 config.json")
    sub = p.add_subparsers(dest="command")
    chats = sub.add_parser("chats", help="列出聊天：ref  群聊/私聊  时间  名字")
    chats.add_argument("words", nargs="*", help="只列名字里有这些字的")
    chats.add_argument("--limit", type=int, default=20)
    read = sub.add_parser("read", help="读一个聊天最近的消息（旧的在前），图片存到 ~/.claude-relay/peek/")
    read.add_argument("target", help="聊天的名字（和微信里显示的一样）或者 chats 列出的 ref")
    read.add_argument("--last", type=int, default=30, help="读几条（1–200）")
    read.add_argument("--before", type=float, default=None, help="只读这个时间戳以前的（翻更早的）")
    read.add_argument("--no-images", action="store_true", help="不下载图片（聊天记录里的也不）")
    read.add_argument("--diag", action="store_true",
                      help="最后印出聊天记录里没拿到的图片、机器人那边看到的样子（只有形状，给开发看）")
    return p


def main(argv=None) -> int:
    if (getattr(sys.stdout, "encoding", "") or "").lower().replace("-", "") != "utf8":
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    p = parser()
    args = p.parse_args(argv)
    if args.command not in ("chats", "read"):
        p.print_usage(sys.stderr)
        return 2
    if args.command == "chats" and not 1 <= args.limit <= 100:
        p.error("--limit 要在 1 到 100 之间")
    if args.command == "read" and (not 1 <= args.last <= 200 or not args.target.strip()):
        p.error("--last 要在 1 到 200 之间，还要写聊天的名字或 ref")
    try:
        prune(HOME_DIR / PEEK_DIR)
        bot = Bot(*load_settings(Path(os.path.expanduser(args.config))))
        bot.check()
        if args.command == "chats":
            return cmd_chats(bot, args)
        return cmd_read(bot, args, "tools/claude_relay/peek.py")
    except Stop as stop:
        print(stop.said, file=sys.stderr)
        return stop.code


if __name__ == "__main__":
    sys.exit(main())
