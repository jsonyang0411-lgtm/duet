"""One dossier per creator, kept by the agent itself (``<home>/agent/dossiers.db``, SQLite, mode 0600).

The old system keys everything on one WeChat contact.  Real life is one creator <-> several chats, groups and go-betweens
(her agency's operator handles three creators), so the dossier is keyed on the CREATOR and every fact says where it was
said.  The rules below are enforced HERE, in code, whoever writes (a tool, the one-time import, a later operator command):

1. No fact without a ``source`` (where it was said) and a ``who`` (她 / 她那边的人 / 老板 / 我们 / 店主; 旧系统 for the import).
2. An account (抖音号, UID, 小红书号, 视频号带货 ID, 快手号) that is already on ANOTHER creator is refused, with a sentence naming
   her and where it came from: never moved, never duplicated.  A ``rejected`` fact is not "on" anyone.
3. Two different accounts of one kind on one creator are both kept; the read says 「有两个，用之前要问清」 and lists the
   better one (confirmed > checked > heard) first.
4. ``rejected`` is sticky: it is left only by a write that is ``confirmed`` with ``who = 店主``.
5. No mainland mobile number, no 18-digit ID number (the bot's ``pii.py`` patterns, loaded by path), no street address
   (``retention.scrub`` finds it) in any fact, alias, note or history text.  A 〈手机N〉 placeholder is fine.  Her delivery
   details are NOT stored: ``receiver_at`` holds province + city and ``source`` / ``said_at`` say which chat and which day;
   the agent re-reads that chat when it needs the details.
6. Platform accounts are stored in full (tools need them); every READ shows a UID by its last 4 characters only.

Standard library only, Python 3.9.  Chats are known by ``ref`` and name only, never by wxid.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
import sys
import time
import types
import unicodedata
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

from . import settings as agent_settings
from .creator_fields import ACCOUNTS, LABELS, OPEN_KINDS, RANK, VERIFIED, fact_detail as _detail

FREE = ("receiver_at", "promise", "todo", "prefers", "note")
STATES = ("heard", "checked", "confirmed", "rejected")
STATE_WORDS = {"heard": "聊天里说过、还没核", "checked": "查到过", "confirmed": "店主确认过", "rejected": "店主说不是她的"}
WHO = ("她", "她那边的人", "老板", "我们", "店主")
IMPORT_WHO = "旧系统"                       # only the one-time import writes this (the tools offer the five above)
WHO_WORDS = {"她": "她说的", "她那边的人": "她那边的人说的", "老板": "老板说的", "我们": "我们记的", "店主": "店主说的", "旧系统": "旧系统记的"}
HISTORY_KINDS = ("sample_order", "return", "link", "koulin", "commission", "live", "other")
CHAT_KINDS = {"private": "私聊", "group": "群"}
DEFAULT_ROLE = {"private": "她本人的私聊", "group": "她的群"}
READ_LINES = 80
TWO = "有两个，用之前要问清"
SHIP_NOTE_MAX = 300                          # (P11: the words the operator wants sent with her next waybill)
SHIP_NOTE_DAYS = 14.0

_PRM = "webot_agent_prm"
_NO = re.compile(r"^[A-Za-z0-9_.\-]{4,40}$")
_UID = re.compile(r"^[0-9]{6,25}$")
_WXID = re.compile(r"^wx[0-9a-f]{16}$", re.I)
_REF = re.compile(r"^[0-9a-f]{8,64}$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_LEAD = re.compile(r"^(抖音|小红书|红书|视频号|快手|微信)[\-_—:：·\s]+")
_DROP = re.compile(r"[\s_\-—·•・'\"“”‘’()（）【】\[\]<>《》|/\\,，.。:：;；!！?？~～@#*]+")
_SCHEMA = """
CREATE TABLE IF NOT EXISTS creators (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, nkey TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '', merged_into INTEGER, created_at REAL NOT NULL, updated_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS aliases (creator_id INTEGER NOT NULL, alias TEXT NOT NULL, nkey TEXT NOT NULL,
    PRIMARY KEY (creator_id, nkey));
CREATE INDEX IF NOT EXISTS aliases_key ON aliases(nkey);
CREATE TABLE IF NOT EXISTS facts (id INTEGER PRIMARY KEY AUTOINCREMENT, creator_id INTEGER NOT NULL, kind TEXT NOT NULL,
    value TEXT NOT NULL, vkey TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'heard', source TEXT NOT NULL, who TEXT NOT NULL,
    said_at REAL NOT NULL, noted_at REAL NOT NULL, done_at REAL, detail TEXT NOT NULL DEFAULT '{}',
    UNIQUE (creator_id, kind, vkey));
CREATE INDEX IF NOT EXISTS facts_key ON facts(vkey);
CREATE TABLE IF NOT EXISTS links (creator_id INTEGER NOT NULL, ref TEXT NOT NULL, name TEXT NOT NULL, nkey TEXT NOT NULL,
    kind TEXT NOT NULL, role TEXT NOT NULL, since REAL NOT NULL, PRIMARY KEY (creator_id, ref));
CREATE INDEX IF NOT EXISTS links_ref ON links(ref);
CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, creator_id INTEGER NOT NULL, at REAL NOT NULL,
    kind TEXT NOT NULL, text TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', source TEXT NOT NULL,
    UNIQUE (creator_id, kind, ref, text));
CREATE TABLE IF NOT EXISTS imported (key TEXT PRIMARY KEY, creator_id INTEGER NOT NULL, at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS creator_cooperation (creator_id INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ship_notes (creator_id INTEGER PRIMARY KEY, text TEXT NOT NULL, created_at REAL NOT NULL,
    expires_at REAL NOT NULL, used_at REAL);
"""


class DossierError(Exception):
    """A write was refused (or a creator not found); ``str()`` is a plain sentence the model and the operator may read."""


_GENERATION = [0]


def touched() -> None:
    """A dossier changed in this process (a link made or cut, a merge): whoever caches what the dossiers say reads again."""
    _GENERATION[0] += 1


def generation() -> int:
    """A number that grows with every ``touched()``: a cache made at another number is stale."""
    return _GENERATION[0]


def linked_refs(path) -> set:
    """Every chat ref (lower case) that the dossier of a live creator links, read from the file at ``path`` the READ-ONLY way: the
    file is never created, written or locked for writing (the WeChat door asks this before it looks at a chat).  A file that is not
    there, or has no tables yet, links nothing: the empty set.  Any other trouble (a file that is not a database, a lock that stays
    over the timeout) is raised as it is (``sqlite3.Error`` / ``OSError``): the caller decides what "cannot tell" means."""
    path = Path(path)
    if not path.is_file():
        return set()
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=30)
    db.execute("PRAGMA busy_timeout = 30000")
    try:
        rows = db.execute("SELECT DISTINCT l.ref FROM links l JOIN creators c ON c.id = l.creator_id AND c.merged_into IS NULL").fetchall()
    except sqlite3.OperationalError as e:
        if "no such table" in str(e):
            return set()
        raise
    finally:
        db.close()
    return {str(r[0]).strip().lower() for r in rows}


def linked_creator_ids(path, ref) -> list:
    """Live creator IDs linked to this chat, in stable order; READ-only and never creates a missing database."""
    path = Path(path)
    if not path.is_file():
        return []
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=30)
    db.execute("PRAGMA busy_timeout = 30000")
    try:
        rows = db.execute("SELECT DISTINCT l.creator_id FROM links l JOIN creators c ON c.id = l.creator_id "
                          "AND c.merged_into IS NULL WHERE l.ref = ? ORDER BY l.creator_id",
                          (str(ref or "").strip().lower(),)).fetchall()
    except sqlite3.OperationalError as e:
        if "no such table" in str(e):
            return []
        raise
    finally:
        db.close()
    return [int(r[0]) for r in rows]


def is_linked(path, ref) -> bool:
    """Does a live creator's dossier link the chat ``ref``?  (``linked_refs``: read-only; raises when the file cannot be read.)"""
    return str(ref or "").strip().lower() in linked_refs(path)


def chat_belongs_to_account(path, ref, account) -> bool:
    """Does the chat ``ref`` link a live creator of the dossiers who has the platform account ``account`` (a live, not rejected fact
    of any account kind; a ``…1234`` ending only is matched by the last characters)?  Read-only like ``linked_refs``; raises when
    the file cannot be read: the caller decides what "cannot tell" means.  An empty account or ref is no."""
    ref, raw = str(ref or "").strip().lower(), str(account or "").strip()
    tail = akey(raw[1:]) if raw.startswith("…") else ""
    shown_as = akey(raw)
    if not ref or not (tail or shown_as):
        return False
    path = Path(path)
    if not path.is_file():
        return False
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=30)
    db.execute("PRAGMA busy_timeout = 30000")
    try:
        rows = db.execute("SELECT f.vkey FROM facts f JOIN links l ON l.creator_id = f.creator_id AND l.ref = ? "
                          "JOIN creators c ON c.id = f.creator_id AND c.merged_into IS NULL "
                          "WHERE f.state != 'rejected' AND f.kind IN (%s)" % ",".join("?" * len(ACCOUNTS)), (ref, *ACCOUNTS)).fetchall()
    except sqlite3.OperationalError as e:
        if "no such table" in str(e):
            return False
        raise
    finally:
        db.close()
    return any((str(r[0]).endswith(tail) if tail else str(r[0]) == shown_as) for r in rows)


def _the_creator(db, account, nickname: str = "") -> Optional[int]:
    """THE one live creator ``chats_of_account`` / ``creator_of_account`` point at (None: nobody, or several)."""
    raw, name = str(account or "").strip(), norm(nickname)
    tail = akey(raw[1:]) if raw.startswith("…") else ""
    shown_as = "" if raw.startswith("…") else akey(raw)
    ids: set = set()
    if tail or shown_as:
        rows = db.execute("SELECT f.creator_id, f.vkey FROM facts f JOIN creators c ON c.id = f.creator_id AND c.merged_into IS NULL "
                          "WHERE f.state != 'rejected' AND f.kind IN (%s)" % ",".join("?" * len(ACCOUNTS)), ACCOUNTS).fetchall()
        ids = {int(r[0]) for r in rows if (str(r[1]).endswith(tail) if tail else str(r[1]) == shown_as)}
    if not ids and name:
        ids = {int(r[0]) for r in db.execute("SELECT id FROM creators WHERE merged_into IS NULL AND nkey = ?", (name,)).fetchall()}
        ids |= {int(r[0]) for r in db.execute("SELECT a.creator_id FROM aliases a JOIN creators c ON c.id = a.creator_id "
                                              "AND c.merged_into IS NULL WHERE a.nkey = ?", (name,)).fetchall()}
    return ids.pop() if len(ids) == 1 else None


def creator_of_account(path, account, nickname: str = "") -> Optional[int]:
    """The id of the creator ``chats_of_account`` would read the chats of (None: nobody, several, or no file).  Read-only."""
    raw, name = str(account or "").strip(), norm(nickname)
    path = Path(path)
    if not path.is_file() or not (raw.lstrip("…") or name):
        return None
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=30)
    db.execute("PRAGMA busy_timeout = 30000")
    try:
        return _the_creator(db, account, nickname)
    except sqlite3.OperationalError as e:
        if "no such table" in str(e):
            return None
        raise
    finally:
        db.close()


def chats_of_account(path, account, nickname: str = "") -> Optional[list]:
    """The chats linked to THE one live creator who has the platform account ``account`` (a live, not rejected fact of any
    account kind; a ``…1234`` ending only is matched by the last characters) or, when no account points at anybody, whose
    name or alias is exactly ``nickname``: ``[{"ref", "name", "kind", "role"}]``, groups first ([] when she has no chat
    linked).  None when no creator, or more than one, is pointed at (nobody is guessed).  Read-only like ``linked_refs``
    (the file is never created or written); raises when it cannot be read."""
    raw, name = str(account or "").strip(), norm(nickname)
    tail = akey(raw[1:]) if raw.startswith("…") else ""
    shown_as = "" if raw.startswith("…") else akey(raw)
    path = Path(path)
    if not path.is_file() or not (tail or shown_as or name):
        return None
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=30)
    db.execute("PRAGMA busy_timeout = 30000")
    try:
        cid = _the_creator(db, account, nickname)
        if cid is None:
            return None
        links = db.execute("SELECT ref, name, kind, role FROM links WHERE creator_id = ? ORDER BY since", (cid,)).fetchall()
    except sqlite3.OperationalError as e:
        if "no such table" in str(e):
            return None
        raise
    finally:
        db.close()
    out = [{"ref": str(r[0]), "name": str(r[1] or ""), "kind": "group" if r[2] == "group" else "private", "role": str(r[3] or "")}
           for r in links]
    return sorted(out, key=lambda c: c["kind"] != "group")


# ── the bot's patterns, loaded by path (never the bot's ``src.prm`` package) ─────────────────────────────────────────

def prm(name: str):
    """A module of src/prm by its path, in a package of its own (retention.py imports ``.pii``), as assist.py does."""
    if _PRM not in sys.modules:
        package = types.ModuleType(_PRM)
        package.__path__ = [str(agent_settings.ROOT / "src" / "prm")]
        sys.modules[_PRM] = package
    return agent_settings.load_module(f"{_PRM}.{name}", agent_settings.ROOT / "src" / "prm" / f"{name}.py")


def has_numbers(text: str) -> bool:
    """A mainland mobile number or an 18-digit ID number in ``text`` (a 〈手机N〉 placeholder or a masked 138****5678 is none)."""
    return prm("pii").mask_numbers(text) != str(text)


def has_street(text: str) -> bool:
    """A street address in ``text``: what the bot's own clean-up (``retention.scrub``) would cut."""
    return prm("retention").scrub(text, []) != str(text)


def norm(text: Any) -> str:
    """A name as compared: case, spaces, full-width and punctuation ignored, a leading 「抖音-」 / 「小红书-」 dropped."""
    text = _LEAD.sub("", unicodedata.normalize("NFKC", str(text or "")).casefold().strip())
    return _DROP.sub("", text)


def akey(text: Any) -> str:
    """An account or a free text as compared: full-width and case ignored, spaces collapsed (an account has none)."""
    return " ".join(unicodedata.normalize("NFKC", str(text or "")).casefold().split())


def shown(kind: str, value: str) -> str:
    """A fact as every read shows it: a UID by its last 4 characters only."""
    return "…" + value[-4:] if kind == "dy_uid" else value


def day(at: Optional[float]) -> str:
    try:
        return time.strftime("%Y-%m-%d", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def _line(value: Any, what: str, limit: int) -> str:
    text = " ".join(_CONTROL.sub(" ", str(value if value is not None else "")).split())
    if not text:
        raise DossierError(f"「{what}」不能是空的。")
    if len(text) > limit:
        raise DossierError(f"「{what}」太长了（最多 {limit} 个字）。")
    return text


def safe(value: Any, what: str, limit: int, street: bool = False) -> str:
    """One line of text that may be kept: no phone / ID number (rule 5); with ``street``, no street address either."""
    text = _line(value, what, limit)
    if has_numbers(text):
        raise DossierError(f"「{what}」里有手机号或身份证号，不记。聊天读出来的是〈手机N〉占位符，照写；要真号码回那个聊天里读。")
    if street and has_street(text):
        raise DossierError(f"「{what}」里像有详细地址，不记：地址只记到省和市，细节要用的时候回那个聊天里读。")
    return text


MERGE = re.compile(r"合并档案\s*#?([1-9]\d{0,8})\s*(?:到|至|→)\s*#?([1-9]\d{0,8})")


def merge_command(settings, command):
    """Only called on a fresh, standalone command in the owner inbox. Source first."""
    drop, keep = map(int, command.groups())
    store = Dossiers(settings.agent_home / "dossiers.db")
    try:
        store.db.execute("BEGIN IMMEDIATE")
        if any(store.get(cid)["id"] != cid for cid in (keep, drop)):
            return "编号已被合并，请重新查档案。"
        links = {r[0] for r in store.db.execute("SELECT ref FROM links WHERE creator_id IN (?,?)", (keep, drop))}
        accounts = {(r["kind"], r["vkey"]) for cid in (keep, drop) for r in store.accounts(cid)}
        message = store.merge(keep, drop)
        if (store.get(drop)["id"] != keep or not all(store.has_link(keep, ref) for ref in links)
                or not accounts.issubset({(r["kind"], r["vkey"]) for r in store.accounts(keep)})):
            return "合并读回不完整，请核对档案，勿重复合并。"
        return store.hide(message)
    except DossierError as exc:
        return store.hide(str(exc))
    finally:
        store.close()


class Dossiers:
    """The store.  Every public write is one transaction; a refusal raises ``DossierError`` and changes nothing."""

    _mutex = threading.RLock()                       # shared across instances: one SQLite transaction sequence per process

    def __init__(self, path, clock=time.time):
        self.path, self.clock = Path(path), clock
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if not self.path.exists():
            os.close(os.open(str(self.path), os.O_WRONLY | os.O_CREAT, 0o600))
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass
        self.db = sqlite3.connect(str(self.path), timeout=30, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA busy_timeout = 30000")
        self.db.execute("PRAGMA journal_mode = WAL")
        self.db.executescript(_SCHEMA)
        self.db.commit()

    def close(self) -> None:
        self.db.close()

    def _all(self, sql: str, *args) -> list:
        with self._mutex:
            return [dict(r) for r in self.db.execute(sql, args).fetchall()]

    def _one(self, sql: str, *args) -> Optional[dict]:
        with self._mutex:
            row = self.db.execute(sql, args).fetchone()
        return dict(row) if row else None

    # ── creators ──────────────────────────────────────────────────────────────────────────────────────────────────

    def count(self) -> int:
        with self._mutex:
            return self.db.execute("SELECT COUNT(*) FROM creators WHERE merged_into IS NULL").fetchone()[0]

    def get(self, cid) -> dict:
        """The creator ``cid`` (a merged one: the one it went into); DossierError when there is none."""
        row = self._one("SELECT * FROM creators WHERE id = ?", cid if isinstance(cid, int) else -1)
        for _ in range(8):
            if row is None or row["merged_into"] is None:
                break
            row = self._one("SELECT * FROM creators WHERE id = ?", row["merged_into"])
        if row is None:
            raise DossierError(f"没有编号 #{cid} 的达人档案。")
        return row

    def create(self, name: str, aliases: Iterable[str] = (), note: str = "", allow_same_name: bool = False) -> int:
        name = safe(name, "名字", 40)
        if not norm(name):
            raise DossierError("名字里要有字。")
        if not allow_same_name:
            same = self.find(name, limit=3)
            same = [h for h in same if h["score"] >= 70]
            if same:
                raise DossierError(f"已经有「{same[0]['name']}」（#{same[0]['id']}）了（{same[0]['why']}）：用她的档案；"
                                   "真是同名的另一位，先问店主。")
        note = safe(note, "备注", 600, True) if str(note or "").strip() else ""
        now = self.clock()
        with self._mutex, self.db:
            cid = self.db.execute("INSERT INTO creators (name, nkey, note, created_at, updated_at) VALUES (?,?,?,?,?)",
                                  (name, norm(name), note, now, now)).lastrowid
        for alias in aliases:
            try:
                self.add_alias(cid, alias)
            except DossierError:
                pass
        return cid

    def imported(self, key: str) -> Optional[int]:
        row = self._one("SELECT creator_id FROM imported WHERE key = ?", key)
        return int(row["creator_id"]) if row else None

    def mark_imported(self, key: str, cid: int) -> None:
        with self._mutex, self.db:
            self.db.execute("INSERT OR IGNORE INTO imported (key, creator_id, at) VALUES (?,?,?)", (key, cid, self.clock()))

    # ── finding ───────────────────────────────────────────────────────────────────────────────────────────────────

    def find(self, text: str, limit: int = 8) -> List[dict]:
        """Creators ``text`` points at, best first: ``[{"id", "name", "score", "why"}]``.  Scores: #编号 100, an account 90,
        a chat ref 85, her name 80, an alias 70 (these are "she"); a chat's name 50 and names that only contain the text
        35-40 (these are "maybe": never enough to write to)."""
        q = " ".join(str(text or "").split())
        hits: Dict[int, tuple] = {}

        def hit(cid, score, why):
            if cid not in hits or score > hits[cid][0]:
                hits[cid] = (score, why)

        live = "JOIN creators c ON c.id = {t}.creator_id AND c.merged_into IS NULL"
        m = re.fullmatch(r"#(\d{1,9})", q)
        if m:
            row = self._one("SELECT id FROM creators WHERE id = ? AND merged_into IS NULL", int(m.group(1)))
            if row:
                hit(row["id"], 100, "编号")
        if q:
            marks = ",".join("?" * len(ACCOUNTS))
            for r in self._all(f"SELECT f.creator_id, f.kind FROM facts f {live.format(t='f')} WHERE f.vkey = ? AND "
                               f"f.kind IN ({marks}) AND f.state != 'rejected'", akey(q), *ACCOUNTS):
                hit(r["creator_id"], 90, f"{LABELS[r['kind']]}对上了")
            for r in self._all(f"SELECT l.creator_id, l.name, l.role FROM links l {live.format(t='l')} WHERE l.ref = ?", q.lower()):
                hit(r["creator_id"], 85, f"这个聊天（{r['name']}）连着她：{r['role']}")
        nk = norm(q)
        if nk:
            like = "(nkey = ? OR (length(?) >= 2 AND instr(nkey, ?) > 0) OR (length(nkey) >= 2 AND instr(?, nkey) > 0))"
            args = (nk, nk, nk, nk)
            for r in self._all(f"SELECT id, nkey FROM creators WHERE merged_into IS NULL AND {like}", *args):
                hit(r["id"], 80 if r["nkey"] == nk else 40, "名字一样" if r["nkey"] == nk else "名字里有这几个字")
            for r in self._all(f"SELECT a.creator_id, a.alias, a.nkey FROM aliases a {live.format(t='a')} WHERE {like.replace('nkey', 'a.nkey')}", *args):
                hit(r["creator_id"], 70 if r["nkey"] == nk else 35, f"别名「{r['alias']}」" + ("一样" if r["nkey"] == nk else "里有这几个字"))
            for r in self._all(f"SELECT l.creator_id, l.name, l.nkey FROM links l {live.format(t='l')} WHERE {like.replace('nkey', 'l.nkey')}", *args):
                hit(r["creator_id"], 50 if r["nkey"] == nk else 30, f"聊天「{r['name']}」" + ("的名字一样" if r["nkey"] == nk else "的名字里有这几个字"))
        out = []
        for cid, (score, why) in sorted(hits.items(), key=lambda kv: (-kv[1][0], kv[0]))[:limit]:
            out.append({"id": cid, "name": self.get(cid)["name"], "score": score, "why": why})
        return out

    def resolve(self, text: str, strict: bool = True) -> int:
        """The one creator ``text`` is.  ``strict`` (what a write needs): only a sure pointer counts (#编号, her account, a
        chat ref, her name or alias); a name that is merely similar is listed in the refusal, never taken."""
        hits = self.find(text)
        sure = [h for h in hits if h["score"] >= (70 if strict else 30)]
        if not sure:
            near = "；".join(f"#{h['id']} {h['name']}（{h['why']}）" for h in hits[:4])
            raise DossierError(f"没有对上「{str(text)[:40]}」的达人档案。" + (f"像的有：{near}。要用的话写 #编号。" if near else "先 dossier_search 找一找，没有再新建。"))
        top = [h for h in sure if h["score"] == sure[0]["score"]]
        if len(top) > 1:
            raise DossierError(f"「{str(text)[:40]}」对得上好几位：" + "；".join(f"#{h['id']} {h['name']}" for h in top[:6])
                               + "。用 #编号 指定是哪一位（共用一个聊天的，不要凭聊天认人）。")
        return sure[0]["id"]

    # ── facts ─────────────────────────────────────────────────────────────────────────────────────────────────────

    def facts(self, cid: int, kinds: Optional[Iterable[str]] = None, live: bool = True) -> List[dict]:
        """A creator's fact rows (best first); ``live``: no rejected ones.  Full account values: for tools, never for the model."""
        rows = self._all("SELECT * FROM facts WHERE creator_id = ? ORDER BY id", self.get(cid)["id"])
        rows = [r for r in rows if (not kinds or r["kind"] in kinds) and (not live or r["state"] != "rejected")]
        return sorted(rows, key=lambda r: -RANK[r["state"]])

    def accounts(self, cid: int) -> List[dict]:
        return self.facts(cid, ACCOUNTS)

    def _when(self, at: Any) -> float:
        try:
            return self.clock() if at in (None, "") else float(at)
        except (TypeError, ValueError):
            raise DossierError("时间要写成日期（2026-12-09）或者秒数。") from None

    def _check_value(self, kind: str, value: str) -> str:
        if kind in ACCOUNTS:
            value = _line(value, "号", 60).replace(" ", "")
            if kind == "dy_uid" and not _UID.match(value):
                raise DossierError("UID 要写完整（6 到 25 位数字）；末尾带 … 的是读出来显示用的，不是完整的 UID。")
            if kind == "wx_id" and not _WXID.match(value):
                raise DossierError("视频号带货 ID 是 wx 加 16 位小写字母数字。")
            if kind in ("dy_no", "xhs_no", "ks_no"):
                if not _NO.match(value) or re.match(r"^(YP|\d{16,})", value, re.I):
                    raise DossierError(f"「{value[:30]}」不像{LABELS[kind]}（4 到 40 个字母数字 _ . -；"
                                       "16 位以上的纯数字是 UID，YP 开头的是寄样单号）。")
            if has_numbers(value):
                raise DossierError("这个号像手机号，不记成平台号。")
            return value
        return safe(value, LABELS[kind], 300, True)

    def _holder(self, kind: str, vkey: str, cid: int) -> Optional[dict]:
        """Another creator whose non-rejected fact this is (rule 2), with the fact."""
        return self._one("SELECT f.*, c.name AS owner FROM facts f JOIN creators c ON c.id = f.creator_id AND c.merged_into IS NULL "
                         "WHERE f.kind = ? AND f.vkey = ? AND f.creator_id != ? AND f.state != 'rejected' LIMIT 1", kind, vkey, cid)

    def _refuse_taken(self, kind: str, value: str, mine: dict, other: dict) -> None:
        raise DossierError(f"{LABELS[kind]} {shown(kind, value)} 已经记在「{other['owner']}」（#{other['creator_id']}）名下了"
                           f"（{other['source']}，{WHO_WORDS.get(other['who'], other['who'])}，{day(other['said_at'])}），"
                           f"不能再记到「{mine['name']}」身上。要是她们其实是一个人，请店主说，由店主合并；"
                           "要是记错了，请店主说「不是她的号」。")

    def add_fact(self, cid, kind: str, value: str, *, source: str, who: str, state: str = "heard",
                 said_at: Optional[float] = None, detail: Optional[dict] = None) -> str:
        """Write one fact (rules 1, 2, 4, 5).  The same fact again only ever raises its state; a rejected one is left only by
        a ``confirmed`` write of 店主."""
        me = self.get(cid)
        if kind not in ACCOUNTS + FREE:
            raise DossierError(f"不认识的种类「{kind}」。能写：{'、'.join(ACCOUNTS + FREE)}")
        if state not in STATES:
            raise DossierError(f"状态只能是：{'、'.join(STATES)}")
        if who not in WHO + (IMPORT_WHO,):
            raise DossierError(f"没写是谁说的（who）：只能是 {'、'.join(WHO)}。没有来源和说话的人，不记。")
        source = safe(source, "来源（source）", 80)
        value = self._check_value(kind, value)
        key = akey(value)
        said_at = self._when(said_at)
        old = self._one("SELECT * FROM facts WHERE creator_id = ? AND kind = ? AND vkey = ?", me["id"], kind, key)
        if kind in ACCOUNTS and state != "rejected":
            other = self._holder(kind, key, me["id"])
            if other:
                self._refuse_taken(kind, value, me, other)
        with self._mutex, self.db:
            if old is None:
                self.db.execute("INSERT INTO facts (creator_id, kind, value, vkey, state, source, who, said_at, noted_at, detail) "
                                "VALUES (?,?,?,?,?,?,?,?,?,?)", (me["id"], kind, value, key, state, source, who, said_at, self.clock(),
                                                                 json.dumps(detail or {}, ensure_ascii=False, sort_keys=True)))
                return f"记下了：{LABELS[kind]} {shown(kind, value)}（{STATE_WORDS[state]}；{source}；{WHO_WORDS[who]}）。"
        return self._raise_state(old, state, source=source, who=who, said_at=said_at)

    def _raise_state(self, old: dict, state: str, *, source: str, who: str, said_at: float) -> str:
        """The same fact written again: kept as it is, or its state raised (a rejected one only by 店主's ``confirmed``)."""
        kind, here = old["kind"], f"{LABELS[old['kind']]} {shown(old['kind'], old['value'])}"
        if old["state"] == "rejected" and state != "rejected":
            if not (state == "confirmed" and who == "店主"):
                raise DossierError(f"{here} 之前被说成「不是她的」（{old['source']}，{day(old['said_at'])}），不能再记回来。"
                                   "只有店主亲口确认（state=confirmed，who=店主）才能改。")
            if kind in ACCOUNTS:
                other = self._holder(kind, old["vkey"], old["creator_id"])
                if other:
                    self._refuse_taken(kind, old["value"], self.get(old["creator_id"]), other)
        elif RANK[state] <= RANK[old["state"]]:
            return f"{here} 已经记着了（{STATE_WORDS[old['state']]}），没改。"
        with self._mutex, self.db:
            self.db.execute("UPDATE facts SET state = ?, source = ?, who = ?, said_at = ?, noted_at = ? WHERE id = ?",
                            (state, source, who, said_at, self.clock(), old["id"]))
        return f"{here} 改成「{STATE_WORDS[state]}」（{source}；{WHO_WORDS[who]}）。"

    def set_state(self, cid, kind: str, value: str, state: str, *, source: str, who: str) -> str:
        """Raise an account's state, or mark it ``rejected`` (rules 2 and 4 apply).  A UID may be named by its last 4."""
        me = self.get(cid)
        if kind not in ACCOUNTS or state not in STATES:
            raise DossierError(f"set_state 只改平台号的状态（{'、'.join(ACCOUNTS)}），状态是 {'、'.join(STATES)}。")
        if who not in WHO + (IMPORT_WHO,):
            raise DossierError(f"没写是谁说的（who）：只能是 {'、'.join(WHO)}。")
        source = safe(source, "来源（source）", 80)
        text, key = _line(value, "号", 60).replace(" ", ""), None
        if kind == "dy_uid" and (text.startswith("…") or len(text) <= 5):
            found = [r for r in self.facts(me["id"], ("dy_uid",), live=False) if r["value"].endswith(text.lstrip("…"))]
            key = found[0]["vkey"] if len(found) == 1 else None
        old = self._one("SELECT * FROM facts WHERE creator_id = ? AND kind = ? AND vkey = ?", me["id"], kind, key or akey(text))
        if old is None:
            raise DossierError(f"「{me['name']}」的档案里没有{LABELS[kind]} {shown(kind, text)}。先用 add_fact 记下它。")
        if state == "rejected" and old["state"] != "rejected":
            with self._mutex, self.db:
                self.db.execute("UPDATE facts SET state = 'rejected', source = ?, who = ?, said_at = ?, noted_at = ? WHERE id = ?",
                                (source, who, self.clock(), self.clock(), old["id"]))
            return f"{LABELS[kind]} {shown(kind, old['value'])} 记成「不是她的」（{source}；{WHO_WORDS[who]}），以后不会再记回来。"
        if state != "rejected" and RANK[state] < RANK[old["state"]] and old["state"] != "rejected":
            raise DossierError("状态只能往上升（没核 → 查到过 → 店主确认），不能往下降；说错了就标成「不是她的」。")
        return self._raise_state(old, state, source=source, who=who, said_at=self.clock())

    def done_todo(self, cid, ident: Any) -> str:
        """Mark one open promise / todo done: ``ident`` is its number from the read (#34) or a piece of its text."""
        me, text = self.get(cid), str(ident).strip().lstrip("#")
        rows = self._all("SELECT * FROM facts WHERE creator_id = ? AND kind IN ('promise','todo') AND done_at IS NULL", me["id"])
        found = [r for r in rows if str(r["id"]) == text] or [r for r in rows if text and akey(text) in r["vkey"]]
        if len(found) != 1:
            raise DossierError(f"「{text[:30]}」没对上{'好几条' if found else '哪一条'}没办完的承诺或待办。用读档案里的编号（#34）。")
        with self._mutex, self.db:
            self.db.execute("UPDATE facts SET done_at = ? WHERE id = ?", (self.clock(), found[0]["id"]))
        return f"办完了：{LABELS[found[0]['kind']]}「{found[0]['value'][:40]}」。"

    # ── names, chats, history, note ───────────────────────────────────────────────────────────────────────────────

    def add_alias(self, cid, alias: str) -> str:
        me = self.get(cid)
        alias = safe(alias, "别名", 40)
        if not norm(alias) or norm(alias) == me["nkey"]:
            return f"「{alias}」就是她的名字（或者没有字），没加。"
        with self._mutex, self.db:
            new = self.db.execute("INSERT OR IGNORE INTO aliases (creator_id, alias, nkey) VALUES (?,?,?)", (me["id"], alias, norm(alias))).rowcount
        return f"别名加上了：{alias}。" if new else f"别名「{alias}」已经有了。"

    def link_chat(self, cid, ref: str, name: str, kind: str = "private", role: str = "") -> str:
        """Tie a chat (its ``ref`` and name from chat_list; never a wxid) to a creator.  One chat may be several creators'."""
        me, ref = self.get(cid), str(ref or "").strip().lower()
        if not _REF.match(ref):
            raise DossierError("聊天要写 chat_list 给的 ref（十几个字符的十六进制），不要写微信号 / 群 ID。")
        if kind not in CHAT_KINDS:
            raise DossierError("聊天的 kind 只能是 private（私聊）或 group（群）。")
        name, role = safe(name, "聊天名字", 60), safe(role or DEFAULT_ROLE[kind], "这个聊天是她的什么", 30)
        with self._mutex, self.db:
            self.db.execute("INSERT INTO links (creator_id, ref, name, nkey, kind, role, since) VALUES (?,?,?,?,?,?,?) "
                            "ON CONFLICT (creator_id, ref) DO UPDATE SET name = excluded.name, nkey = excluded.nkey, "
                            "kind = excluded.kind, role = excluded.role", (me["id"], ref, name, norm(name), kind, role, self.clock()))
        touched()
        others = [r["name"] for r in self._all("SELECT c.name FROM links l JOIN creators c ON c.id = l.creator_id AND c.merged_into IS NULL "
                                                "WHERE l.ref = ? AND l.creator_id != ?", ref, me["id"])]
        more = f" 这个聊天也连着：{'、'.join(others)}——几位共用，认人要看每一句话。" if others else ""
        return f"连上了：{CHAT_KINDS[kind]}「{name}」（{role}）。" + more

    def has_link(self, cid, ref: str) -> bool:
        return self._one("SELECT 1 AS x FROM links WHERE creator_id = ? AND ref = ?", self.get(cid)["id"], str(ref).lower()) is not None

    def unlink_chat(self, cid, ref: str) -> str:
        me = self.get(cid)
        with self._mutex, self.db:
            n = self.db.execute("DELETE FROM links WHERE creator_id = ? AND ref = ?", (me["id"], str(ref or "").strip().lower())).rowcount
        touched()
        if not n:
            raise DossierError("她的档案里没有连着这个聊天。")
        return "断开了这个聊天。"

    def add_history(self, cid, kind: str, text: str, *, source: str, ref: str = "", at: Optional[float] = None) -> str:
        me = self.get(cid)
        if kind not in HISTORY_KINDS:
            raise DossierError(f"记录的种类只能是：{'、'.join(HISTORY_KINDS)}")
        text, source, ref = safe(text, "记录", 200, True), safe(source, "来源（source）", 80), (safe(ref, "编号", 40) if ref else "")
        with self._mutex, self.db:
            new = self.db.execute("INSERT OR IGNORE INTO history (creator_id, at, kind, text, ref, source) VALUES (?,?,?,?,?,?)",
                                  (me["id"], self._when(at), kind, text, ref, source)).rowcount
        return "记下了。" if new else "这一条已经记过了。"

    def set_note(self, cid, text: str) -> str:
        me = self.get(cid)
        text = safe(text, "备注", 600, True) if str(text or "").strip() else ""
        with self._mutex, self.db:
            self.db.execute("UPDATE creators SET note = ?, updated_at = ? WHERE id = ?", (text, self.clock(), me["id"]))
        return "备注改好了。" if text else "备注清空了。"

    # ── P11: her main UID, and the words to send with her next waybill ──────────────────────────────────────────────

    def verify_uid(self, cid, value: str, how: str) -> str:
        """Mark one of her 抖音 UIDs as THE one (``how``: ``jst_exact`` 聚水潭 found exactly one valid account by it, the fact
        already ``checked`` or ``confirmed``; ``operator_confirmed`` the operator said so: raised to ``confirmed`` by 店主).
        Any other UID of hers loses the mark.  With a main UID, two UIDs (an old 百应 one, say) are no question any more."""
        me = self.get(cid)
        if how not in VERIFIED:
            raise DossierError("how 只能是 jst_exact（聚水潭按这个 UID 精确命中唯一有效账号）或 operator_confirmed（店主说就是这个）。")
        text = _line(value, "UID", 60).replace(" ", "")
        rows = self.facts(me["id"], ("dy_uid",), live=False)
        if text.startswith("…") or len(text) <= 5:
            found = [r for r in rows if r["value"].endswith(text.lstrip("…"))] if len(text.lstrip("…")) >= 4 else []
        else:
            found = [r for r in rows if r["vkey"] == akey(text)]
        if len(found) != 1:
            raise DossierError(f"「{me['name']}」的档案里{'有好几个对上' if found else '没有'}这个抖音 UID：先用 add_fact 记下完整的 UID。")
        fact = found[0]
        if fact["state"] == "rejected":
            raise DossierError(f"抖音 UID {shown('dy_uid', fact['value'])} 店主说过不是她的：不能记成主 UID。")
        if how == "jst_exact" and fact["state"] not in ("checked", "confirmed"):
            raise DossierError("聚水潭精确命中的才算：先用 set_state 把这个 UID 记成 checked（source 写聚水潭），再标主 UID。")
        now = self.clock()
        with self._mutex, self.db:
            for r in rows:
                detail = _detail(r)
                if r["id"] != fact["id"] and "verified" in detail:
                    detail.pop("verified", None)
                    detail.pop("verified_at", None)
                    self.db.execute("UPDATE facts SET detail = ? WHERE id = ?", (json.dumps(detail, ensure_ascii=False, sort_keys=True), r["id"]))
            detail = {**_detail(fact), "verified": how, "verified_at": now}
            self.db.execute("UPDATE facts SET detail = ? WHERE id = ?", (json.dumps(detail, ensure_ascii=False, sort_keys=True), fact["id"]))
            if how == "operator_confirmed" and fact["state"] != "confirmed":
                self.db.execute("UPDATE facts SET state = 'confirmed', source = ?, who = '店主', said_at = ?, noted_at = ? WHERE id = ?",
                                ("店主说是她的主 UID", now, now, fact["id"]))
        return (f"抖音 UID {shown('dy_uid', fact['value'])} 记成她的主 UID（{VERIFIED[how]}）：她有几个 UID 时以它为准，"
                "不用再问店主。")

    def main_uid(self, cid) -> Optional[dict]:
        """Her main 抖音 UID (``verify_uid``), None when none is marked (or the marked one was rejected since)."""
        return next((r for r in self.facts(cid, ("dy_uid",)) if _detail(r).get("verified") in VERIFIED), None)

    def set_ship_note(self, cid, text: str, days: float = SHIP_NOTE_DAYS) -> str:
        """The words to send with her NEXT real waybill (one note a creator: a new one replaces the one waiting), kept
        ``days``; the door adds them to that parcel's notice once (``use_ship_note``).  No phone number, no street address."""
        me = self.get(cid)
        text = safe(text, "随单附言", SHIP_NOTE_MAX, True)
        now = self.clock()
        until = now + max(1.0, float(days)) * 86400.0
        with self._mutex, self.db:
            self.db.execute("INSERT OR REPLACE INTO ship_notes (creator_id, text, created_at, expires_at, used_at) VALUES (?,?,?,?,NULL)",
                            (me["id"], text, now, until))
        return f"随单附言记下了：她下一次真的发货时，跟运单号一起发「{text}」（{day(until)} 前有效，只附一次）。"

    def drop_ship_note(self, cid) -> str:
        me = self.get(cid)
        with self._mutex, self.db:
            gone = self.db.execute("DELETE FROM ship_notes WHERE creator_id = ? AND used_at IS NULL", (me["id"],)).rowcount
        return "随单附言撤掉了。" if gone else "她没有在等着的随单附言。"

    def ship_note(self, cid, now: Optional[float] = None) -> Optional[dict]:
        """The note waiting for her next waybill: not used, not past ``expires_at`` (None else)."""
        row = self._one("SELECT * FROM ship_notes WHERE creator_id = ?", self.get(cid)["id"])
        now = self.clock() if now is None else now
        return row if row is not None and row["used_at"] is None and now < float(row["expires_at"]) else None

    def use_ship_note(self, cid, created_at: float) -> bool:
        """The note went with a notice: used, once.  Only the note that was added (its ``created_at``): a newer one the
        operator wrote meanwhile keeps waiting."""
        with self._mutex, self.db:
            return self.db.execute("UPDATE ship_notes SET used_at = ? WHERE creator_id = ? AND created_at = ? AND used_at IS NULL",
                                   (self.clock(), self.get(cid)["id"], float(created_at))).rowcount == 1

    def apply(self, cid, ops: List[dict]) -> List[tuple]:
        """Run small operations in order, each its own transaction: ``[(ok, sentence)]``.  A refused one does not stop the rest."""
        out = []
        for op in ops:
            try:
                out.append((True, self._run(cid, op if isinstance(op, dict) else {})))
            except DossierError as e:
                out.append((False, str(e)))
        return out

    def _run(self, cid, op: dict) -> str:
        name, g = op.get("op"), op.get
        if name == "add_fact":
            return self.add_fact(cid, g("kind"), g("value"), source=g("source"), who=g("who"), state=g("state") or "heard", said_at=g("said_at"))
        if name == "set_state":
            return self.set_state(cid, g("kind"), g("value"), g("state"), source=g("source"), who=g("who"))
        if name == "add_alias":
            return self.add_alias(cid, g("alias"))
        if name == "link_chat":
            return self.link_chat(cid, g("ref"), g("name"), g("kind") or "private", g("role") or "")
        if name == "unlink_chat":
            return self.unlink_chat(cid, g("ref"))
        if name == "add_history":
            return self.add_history(cid, g("kind") or "other", g("text"), source=g("source"), ref=g("ref") or "", at=g("at"))
        if name == "set_note":
            return self.set_note(cid, g("text"))
        if name == "done_todo":
            return self.done_todo(cid, g("id") if g("id") not in (None, "") else g("value"))
        if name == "verify_uid":
            return self.verify_uid(cid, g("value"), g("how"))
        raise DossierError(f"不认识的操作「{name}」。能用：add_fact、set_state、add_alias、link_chat、unlink_chat、add_history、set_note、"
                           "done_todo、verify_uid")

    # ── merging (the operator's word only: a function for a later command, never a tool) ────────────────────────────

    def merge(self, keep, drop, *, source: str = "店主说的") -> str:
        """Fold creator ``drop`` into ``keep`` (they are one person).  Refused when an account is live on one and rejected
        on the other: a merge may never quietly bring back or bury a number."""
        a, b = self.get(keep), self.get(drop)
        if a["id"] == b["id"]:
            raise DossierError("这是同一份档案，不用合并。")
        mine = {(r["kind"], r["vkey"]): r for r in self.facts(a["id"], live=False)}
        for r in self.facts(b["id"], live=False):
            k = mine.get((r["kind"], r["vkey"]))
            if k and r["kind"] in ACCOUNTS and (k["state"] == "rejected") != (r["state"] == "rejected"):
                raise DossierError(f"不能合并：{LABELS[r['kind']]} {shown(r['kind'], r['value'])} 在「{a['name']}」和「{b['name']}」"
                                   "那边一边认、一边说「不是她的」，先请店主说清是哪个。")
        with self._mutex, self.db:
            from . import cooperation
            if not self.db.in_transaction:
                self.db.execute("BEGIN IMMEDIATE")
            cooperation.merge(self.db, a["id"], b["id"])
            for r in self.facts(b["id"], live=False):
                k = mine.get((r["kind"], r["vkey"]))
                if k is None:
                    self.db.execute("UPDATE facts SET creator_id = ? WHERE id = ?", (a["id"], r["id"]))
                    continue
                if k["state"] != "rejected" and RANK[r["state"]] > RANK[k["state"]]:
                    self.db.execute("UPDATE facts SET state = ?, source = ?, who = ?, said_at = ? WHERE id = ?",
                                    (r["state"], r["source"], r["who"], r["said_at"], k["id"]))
                self.db.execute("DELETE FROM facts WHERE id = ?", (r["id"],))
            for r in self._all("SELECT * FROM aliases WHERE creator_id = ?", b["id"]):
                self.db.execute("INSERT OR IGNORE INTO aliases VALUES (?,?,?)", (a["id"], r["alias"], r["nkey"]))
            if b["nkey"] != a["nkey"]:
                self.db.execute("INSERT OR IGNORE INTO aliases VALUES (?,?,?)", (a["id"], b["name"], b["nkey"]))
            self.db.execute("DELETE FROM aliases WHERE creator_id = ?", (b["id"],))
            for r in self._all("SELECT * FROM links WHERE creator_id = ?", b["id"]):
                self.db.execute("INSERT OR IGNORE INTO links VALUES (?,?,?,?,?,?,?)", (a["id"], r["ref"], r["name"], r["nkey"], r["kind"], r["role"], r["since"]))
            self.db.execute("DELETE FROM links WHERE creator_id = ?", (b["id"],))
            self.db.execute("UPDATE OR IGNORE history SET creator_id = ? WHERE creator_id = ?", (a["id"], b["id"]))
            self.db.execute("DELETE FROM history WHERE creator_id = ?", (b["id"],))
            if self.db.execute("SELECT 1 FROM sqlite_master WHERE name='deal_labels'").fetchone():
                # Carry forward the stricter review policy. Never grant VIP merely because profiles merged.
                self.db.execute("UPDATE deals SET creator_id=?,updated_at=? WHERE creator_id=?", (a["id"], self.clock(), b["id"]))
                self.db.execute("INSERT INTO deal_labels(creator,risk) SELECT ?,risk FROM deal_labels WHERE creator=? "
                                "ON CONFLICT(creator) DO UPDATE SET risk=max(risk,excluded.risk)", (a["id"], b["id"]))
                self.db.execute("DELETE FROM deal_labels WHERE creator=?", (b["id"],))
            self.db.execute("UPDATE imported SET creator_id = ? WHERE creator_id = ?", (a["id"], b["id"]))
            self.db.execute("INSERT OR IGNORE INTO ship_notes SELECT ?, text, created_at, expires_at, used_at FROM ship_notes "
                            "WHERE creator_id = ?", (a["id"], b["id"]))
            self.db.execute("DELETE FROM ship_notes WHERE creator_id = ?", (b["id"],))
            note = a["note"] if not b["note"] or b["note"] in a["note"] else (a["note"] + " ／ " + b["note"]).strip(" ／")[:600]
            self.db.execute("UPDATE creators SET note = ?, updated_at = ? WHERE id = ?", (note, self.clock(), a["id"]))
            self.db.execute("UPDATE creators SET merged_into = ?, updated_at = ? WHERE id = ?", (a["id"], self.clock(), b["id"]))
            self.db.execute("INSERT OR IGNORE INTO history (creator_id, at, kind, text, ref, source) VALUES (?,?,?,?,?,?)",
                            (a["id"], self.clock(), "other", f"合并了档案「{b['name']}」", "", source))
        touched()
        return f"合并好了：「{b['name']}」的号、聊天、记录都在「{a['name']}」（#{a['id']}）名下了。"

    def hide(self, text: str) -> str:
        """``text`` with every UID the dossiers keep shown by its last 4 characters (a UID pasted into a source or a note
        too): what assist.py's ``hide`` does for the numbers it was told about."""
        for row in self._all("SELECT DISTINCT value FROM facts WHERE kind = 'dy_uid'"):
            text = text.replace(row["value"], shown("dy_uid", row["value"]))
        return text

    # ── reading ───────────────────────────────────────────────────────────────────────────────────────────────────

    def read(self, cid) -> str:
        """The dossier as compact Markdown (about 80 lines at most): names, accounts (state, source, day), chats and roles, what
        is still open, the newest ten history lines, the conflicts.  A UID only by its last 4 characters."""
        me = self.get(cid)
        facts = self._all("SELECT * FROM facts WHERE creator_id = ? ORDER BY id", me["id"])
        names = [r["alias"] for r in self._all("SELECT alias FROM aliases WHERE creator_id = ? ORDER BY rowid", me["id"])]
        lines = [f"# {me['name']}（#{me['id']}）"]
        from . import cooperation
        with self._mutex:
            state = cooperation.current(self.db, me["id"])
        if state:
            lines.append(cooperation.describe(state))
        if names:
            lines.append("别名：" + "、".join(names[:8]) + (f"……还有 {len(names) - 8} 个" if len(names) > 8 else ""))
        if me["note"]:
            lines.append("备注：" + me["note"])
        warns = [f"⚠ {f['value']}" for f in facts if f["kind"] == "note" and '"conflict"' in f["detail"]]

        def fact_line(f, extra=""):
            return (f"- {LABELS[f['kind']]} {shown(f['kind'], f['value'])} · {STATE_WORDS[f['state']]} · {f['source']} · "
                    f"{WHO_WORDS.get(f['who'], f['who'])} · {day(f['said_at'])}{extra}")
        lines.append("## 平台号")
        shownn = 0
        for kind in ACCOUNTS:
            rows = sorted([f for f in facts if f["kind"] == kind and f["state"] != "rejected"], key=lambda f: -RANK[f["state"]])
            main = next((f for f in rows if _detail(f).get("verified") in VERIFIED), None) if kind == "dy_uid" else None
            if main is not None:                                     # (P11: the main UID first; the others are old ones, no question)
                rows = [main] + [f for f in rows if f is not main]
            for n, f in enumerate(rows):
                if main is not None:
                    extra = (f"（主 UID：{VERIFIED[_detail(f)['verified']]}，有几个时用它）" if f is main
                             else "（旧号：以主 UID 为准，不用再问）")
                else:
                    extra = "（现在认这个）" if n == 0 and len(rows) > 1 and RANK[f["state"]] > RANK[rows[1]["state"]] else ""
                lines.append(fact_line(f, extra))
                shownn += 1
            if len(rows) > 1 and main is None:
                warns.append(f"⚠ {LABELS[kind]}{TWO}")
        lines += [f"- （店主说不是她的）{LABELS[f['kind']]} {shown(f['kind'], f['value'])}" for f in facts if f["kind"] in ACCOUNTS and f["state"] == "rejected"]
        if not shownn:
            lines.append("- （还没有记过平台号）")
        links = self._all("SELECT * FROM links WHERE creator_id = ? ORDER BY since", me["id"])
        lines.append("## 聊天")
        for r in links[:8]:
            others = [x["name"] for x in self._all("SELECT c.name FROM links l JOIN creators c ON c.id = l.creator_id AND c.merged_into IS NULL "
                                                   "WHERE l.ref = ? AND l.creator_id != ?", r["ref"], me["id"])]
            lines.append(f"- {CHAT_KINDS[r['kind']]}「{r['name']}」ref {r['ref']} · {r['role']} · 自 {day(r['since'])}"
                         + (f" · 也连着 {'、'.join(others)}（共用的聊天，认人看每句话）" if others else ""))
        lines += [f"- ……还有 {len(links) - 8} 个聊天"] if len(links) > 8 else ([] if links else ["- （还没连上聊天）"])
        open_ = [f for f in facts if f["kind"] in OPEN_KINDS and f["done_at"] is None]
        if open_:
            lines.append("## 没办完的承诺和待办")
            lines += [f"- [#{f['id']} {LABELS[f['kind']]}] {f['value']} · {f['source']} · {WHO_WORDS.get(f['who'], f['who'])} · {day(f['said_at'])}" for f in open_[:12]]
        note = self.ship_note(me["id"])
        if note is not None:
            lines.append("## 随单附言（她下一次真的发货时跟运单号一起发，只附一次）")
            lines.append(f"- {note['text']} · {day(note['created_at'])} 记 · {day(note['expires_at'])} 前有效")
        other = [f for f in facts if f["kind"] in ("receiver_at", "prefers", "note") and '"conflict"' not in f["detail"]]
        if other:
            lines.append("## 其他")
            lines += [f"- {LABELS[f['kind']]}：{f['value']} · {f['source']} · {day(f['said_at'])}"
                      + ("（地址不记，要用回那个聊天里读）" if f["kind"] == "receiver_at" else "") for f in other[-10:]]
        history = self._all("SELECT * FROM history WHERE creator_id = ? ORDER BY at DESC, id DESC LIMIT 10", me["id"])
        if history:
            lines.append("## 最近的记录")
            lines += [f"- {day(h['at'])} {h['text']}" + (f"（{h['ref']}）" if h["ref"] and h["ref"] not in h["text"] else "") for h in history]
        if warns:
            lines += ["## 要注意", *warns[:6]]
        if len(lines) > READ_LINES:
            lines = lines[:READ_LINES - 1] + [f"……（还有 {len(lines) - READ_LINES + 1} 行没列）"]
        return self.hide("\n".join(lines))
