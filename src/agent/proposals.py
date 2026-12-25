"""Proposals: everything the agent does OUTSIDE this computer goes through here, and through one door.

A ``WRITE`` tool only previews (read-only) and files a proposal with ``Proposals.propose`` (through ``ctx.proposals``, a
``base.ProposeOnly``: the one call, nothing else).  Nothing is carried out when the model calls a tool.  What was proposed
is carried out only by ``Proposals.operator_line``, and only when the OPERATOR's own raw line, read by ``parse_line`` (code,
a whole-line grammar), is an approval: ``执行 5012``, ``执行 5012 的 1、3``.  The entry point calls ``operator_line`` with the
raw line before any model call; the model's text never reaches it, and no tool, no public method, can mark an item approved
or run it.

All proposals of one operator turn of one session are a bundle (the card ``#5012``: numbers start at 5001; at most 12 items,
numbered from 1).

    proposed -> approved -> executing -> done | failed | unknown      (+ cancelled, stale)

``approved`` is the moment of the operator's word (committed), ``executing`` is committed together with the
idempotency key BEFORE the executor is called (and in one transaction with the same-target check, once more, after the
platform's lock is held); an item found ``executing`` at start-up (the process died mid-way) becomes ``unknown`` and is
never run again by itself, but only a process that holds ``execute.lock`` may say so: while another live process holds it,
an ``executing`` item is that process's own.  ``done`` / ``failed`` / ``unknown`` are final: a new try is a new proposal.
``unknown`` (a result nobody can vouch for: the platform may have written) blocks a later approval of the same target
until the operator says ``已处理 N 的 a`` (he looked at the platform by hand; refused for an item still ``executing``).
A proposal older than 24 hours is ``stale``; one older than the kind's preview age is previewed again first (unchanged: it
runs; changed: the new preview is shown).

Three kinds of executors (``kinds.py``), all over code that already carries the guards (nothing is re-implemented here):
``platform`` (src/prm/platforms.py ``preview`` / ``execute``, under the worker's CLI lock, the ledger of the worker),
``order`` and ``doc`` (tools/assistant/assist.py as a subprocess: its duplicate checks, fingerprints, read-back).
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import sqlite3
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from ..huopan import is_huopan, top30_platform
from . import readcache, sample_orders, shared_channel
from .base import ToolError, wrap_untrusted
from .filelock import TryLock
from . import requirements as req
from .kinds import (CREATED_WORDS, DOC_PAGE_LINE, EXECUTE_WAIT_SEC, HOW_TO, NO_MODULE, NOT_SET_UP,  # noqa: F401
                    ORDER_PREVIEW_SEC, PLATFORM_ACTIONS, PREVIEW_WAIT_SEC, STATE_WORDS, WRITE_TIMEOUT_SEC, Busy, DeckKind,
                    DocKind, Kind, Outcome, OrderKind, PlatformKind, Preview, digest_of, plain, preview_now, refusal, safe,
                    platform_detail, state_name, tail)
from .delegation import OwnerApproval
from .daily import DailyApproval
from .inventory import StockKind
from .sendkind import SendKind, catalogue_review
from . import clean_cards as clean, live_status
from .settings import clean_cards, compact_cards, own_phones
from .words import CARD_MARK


_FULL = str.maketrans({"０": "0", "１": "1", "２": "2", "３": "3", "４": "4", "５": "5", "６": "6", "７": "7", "８": "8",
                       "９": "9", "＃": "#", "　": " ", "\u00a0": " "})
_END = re.compile(r"(?:\r\n|\n|\r)\Z")
_SEP = r"(?:[ \t]*[、,，和与及][ \t]*|[ \t]+)"
_ITEM = r"[1-9][0-9]{0,8}"                      # an item's number, or (P8.6) one-digit items written together: 「1234」
_TO = r"[ \t]*(?:[-－–—~～〜]|到|至)[ \t]*"       # (P8.6) 「1-4」「1～4」「1到4」「1至4」: every item from the first to the last
_TOKEN = _ITEM + r"(?:" + _TO + _ITEM + r")?"
_TOKEN_RE = re.compile(r"(" + _ITEM + r")(?:" + _TO + r"(" + _ITEM + r"))?")
_CANCEL_WORDS = {"取消", "不发", "不建", "不做", "跳过", "不用做"}
_CMD = re.compile(
    r"(执行|取消|看|已处理|不发|不建|不做|跳过|不用做)[ \t]*#?[ \t]*([1-9][0-9]{0,5})"
    r"(?:[ \t]*的[ \t]*(" + _TOKEN + r"(?:" + _SEP + _TOKEN + r")*)"
    r"|[ \t]*(?:的[ \t]*)?(全部|所有|都执行))?(?:[ \t]*。)?")
_CMD_ALL_FIRST = re.compile(r"全部[ \t]*执行[ \t]*#?[ \t]*([1-9][0-9]{0,5})(?:[ \t]*。)?")
ITEM_MAX = 999                                  # an item's own number is never longer than three digits
RANGE_MAX = 60                                  # 「1-4」 names at most this many items


class Items(list):
    """The items of an approval line as they read plainly (``[1, 3]``; a list like any other), with ``tokens``: how each one was
    WRITTEN, ``(first, last or None)`` as digit strings.  What 「1234」 or 「2-5」 means depends on the items the card has, so
    ``read_items`` settles it there (``Proposals._pick``); nothing is ever carried out from the plain reading of such a line."""

    tokens: tuple = ()


def compact_digits(digits: str) -> bool:
    """Could ``digits`` be several one-digit items written together (「1234」)?  Two or more, each 1-9, none twice."""
    return len(digits) >= 2 and "0" not in digits and len(set(digits)) == len(digits)


def _items_of(text: str) -> Optional[Items]:
    """The items part of a command line; None when a number in it can be neither an item (at most three digits) nor items
    written together, or a range names an item past ``ITEM_MAX``: such a line is not a command."""
    tokens, flat = [], []
    for first, last in _TOKEN_RE.findall(text):
        if last:
            if len(first) > 3 or len(last) > 3:
                return None
            lo, hi = int(first), int(last)
            flat += list(range(lo, hi + 1)) if lo <= hi and hi - lo < RANGE_MAX else [lo, hi]
        else:
            if len(first) > 3 and not compact_digits(first):
                return None
            flat.append(int(first))
        tokens.append((first, last or None))
    out = Items(dict.fromkeys(flat))
    out.tokens = tuple(tokens)
    return out


def read_items(tokens, have) -> Tuple[List[int], str]:
    """``(the items the operator named, "")`` or ``([], what is wrong)``, for a card whose items are ``have``.

    * 「2-5」: every item from 2 to 5, all of which must be there (the smaller one first);
    * 「1234」: the items 1, 2, 3 and 4, when every digit is 1-9, none comes twice and each of them is an item of this card;
    * a number that is an item of this card AND reads as items written together (「12」 on a card of twelve) is refused, with
      both ways of writing it unmistakably; a number that is neither is refused as before.  Nothing is guessed."""
    out: List[int] = []
    missing: List[int] = []
    for first, last in tokens:
        if last is not None:
            lo, hi = int(first), int(last)
            if lo > hi:
                return [], f"「{first}-{last}」写反了：区间要小的在前（{last}-{first}）"
            if hi - lo >= RANGE_MAX:
                return [], f"「{first}-{last}」太长了：一次最多 {RANGE_MAX} 项"
            missing += [n for n in range(lo, hi + 1) if n not in have]
            out += range(lo, hi + 1)
            continue
        whole, digits = int(first), [int(c) for c in first]
        split = compact_digits(first) and all(d in have for d in digits)
        if whole in have and split:
            apart = "、".join(map(str, digits))
            return [], (f"「{first}」有两种读法（第 {first} 项，或者第 {apart} 项）：要第 {first} 项请写「{first}-{first}」，"
                        f"要第 {apart} 项请写「{apart}」")
        if whole in have:
            out.append(whole)
        elif split:
            out += digits
        elif compact_digits(first) and len(first) > 3:      # (longer than any item's number: it can only have been items written together)
            missing += [d for d in digits if d not in have]
        else:
            missing.append(whole)
    if missing:
        return [], "没有第 " + "、".join(map(str, dict.fromkeys(missing))) + " 项"
    return list(dict.fromkeys(out)), ""


def parse_line(text) -> Optional[Tuple[str, int, Optional[List[int]]]]:
    """``(verb, bundle, items)`` when the WHOLE line is an approval command, else None (the line goes to the model).
    Full-width digits and spaces (and the no-break space) are read as ASCII; one trailing 「。」 (a space before it too) is
    allowed; so is the one line terminator a line is read with; nothing else is: a text with any other line break in it
    (a paste of several lines, a blank line before or after) is a message, not a command."""
    if not isinstance(text, str):
        return None
    line = _END.sub("", text.translate(_FULL), count=1).strip(" \t")       # (ONE line terminator at the very end is not content)
    if "\n" in line or "\r" in line or len(line) > 80:                     # a message of several lines is never a command
        return None
    m = _CMD.fullmatch(line)
    if m is not None:
        verb, number = m.group(1), int(m.group(2))
        items = _items_of(m.group(3)) if m.group(3) else None
        if m.group(3) and items is None:
            return None
    else:
        m = _CMD_ALL_FIRST.fullmatch(line)
        if m is None:
            return None
        verb, number, items = "执行", int(m.group(1)), None
    verb = "取消" if verb in _CANCEL_WORDS else verb
    if (verb == "看" and items is not None) or (verb == "已处理" and (items is None or len(items) != 1 or len(items.tokens[0][0]) > 3
                                                                    or items.tokens[0][1] is not None)):
        return None                                         # (「已处理」 names ONE item by its own number: never a range, never 「12」 as two)
    return verb, number, items


@dataclass
class Handled:
    text: str          # what the operator reads
    note: str          # the same facts for the model (no secrets; the 口令 and her link since 2026-12-16: kinds.MODEL_SEES)
    states: tuple = ()  # the final state of every item an approval carried out (「done」「failed」「unknown」 …)


class Interrupted(KeyboardInterrupt):
    """Ctrl+C in the middle of an approval.  It goes up as a KeyboardInterrupt (nothing may swallow it by accident), with
    what the operator has to be told: ``handled``: the item being carried out is ``unknown`` now, and how to settle it."""

    def __init__(self, handled: "Handled") -> None:
        super().__init__("执行被 Ctrl+C 中断了")
        self.handled = handled



# ── the store ─────────────────────────────────────────────────────────────────────────────────────────────────────

SCHEMA = """
CREATE TABLE IF NOT EXISTS delegated_approvals (item INTEGER PRIMARY KEY, digest TEXT NOT NULL,
  grant_id TEXT NOT NULL, approved_at REAL NOT NULL, schedule INTEGER);
CREATE TABLE IF NOT EXISTS bundles (id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL,
  turn INTEGER NOT NULL, created_at REAL NOT NULL, UNIQUE (session, turn));
CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, bundle INTEGER NOT NULL, n INTEGER NOT NULL,
  kind TEXT NOT NULL, title TEXT NOT NULL, lines TEXT NOT NULL, payload TEXT NOT NULL, run TEXT NOT NULL,
  images TEXT NOT NULL, digest TEXT NOT NULL, targets TEXT NOT NULL, state TEXT NOT NULL, key TEXT NOT NULL DEFAULT '',
  released INTEGER NOT NULL DEFAULT 0, result TEXT NOT NULL DEFAULT '', record TEXT NOT NULL DEFAULT '{}',
  previewed_at REAL NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL, UNIQUE (bundle, n));
"""
JSON_COLUMNS = ("lines", "payload", "run", "images", "targets", "record")
FIRST_BUNDLE = 5001            # bundle numbers start here: never mistaken for an item number (1, 2, 3 …) or for a number of the
                               # old bot's drafts in the same WeChat chat (the tests count from 1 to keep their sentences short)
MAX_ITEMS = 12                 # items in one bundle
MAX_AGE_SEC = 24 * 3600.0      # a proposal older than this can no longer be approved (it is proposed again)
HEADER_WORDS = "放久了我会先重新预览：没变就照做，变了再问你；超过 24 小时作废"
HEADER_SHORT = "24 小时内有效，放久了先重新预览"          # (P12 compact cards: the same two facts)
BUSY_WORDS = "另一个「执行」还在做，等它做完再回。"
REVISED_WHY = "店主更新了发话内容或附件"     # (an older unsent send to the chat his own session just wrote to again)
RECENT_DONE_SEC = 3600.0       # items done this recently are handed to a kind's ``duplicate`` check


@dataclass
class Step:
    n: int
    title: str
    ok: bool
    lines: List[str]
    note: str
    state: str = ""            # the item's state after this step ("" when it did not get as far as the executor)
    target_refused: bool = False


def is_dy_channel(it):
    a = it["payload"].get("action")
    return isinstance(a, dict) and a.get("action") == "dy.channel_goods"


def commission_for(other, it):
    a = other["payload"].get("action")
    return (isinstance(a, dict) and a.get("action") == "dy.designated_commission"
            and all(a.get(k) and str(a[k]) == str(it["payload"]["action"].get(k))
                    for k in ("item_id", "creator_platform_id")))


def execution_order(items):
    """Only move a prerequisite forward. Never add an unselected item or change an approval number."""
    ordered = []
    for it in sorted(items, key=lambda row: row["kind"] != "wechat.name_group"):
        if is_dy_channel(it):
            ordered.extend(o for o in items if commission_for(o, it) and o not in ordered)
        if it not in ordered:
            ordered.append(it)
    return ordered


class Proposals:
    def __init__(self, settings, clock: Callable[[], float] = time.time, kinds: Optional[Dict[str, Kind]] = None):
        self.settings = settings
        self._now = clock
        self.kinds = kinds if kinds is not None else {k.name: k for k in (
            PlatformKind(settings), StockKind(settings), OrderKind(settings), DocKind(settings), SendKind(settings), DeckKind(settings))}
        if kinds is None:
            from .group_naming import GroupName
            self.kinds[GroupName.name] = GroupName(settings, self)
        self._mutex = threading.RLock()
        path = Path(settings.db_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        os.close(os.open(str(path), os.O_RDWR | os.O_CREAT, 0o600))
        try:
            os.chmod(str(path), 0o600)
        except OSError:
            pass
        self._lock_path = Path(settings.agent_home) / "execute.lock"
        # (two processes at a time use this file: a terminal and a watcher; a busy database is waited for, not an error)
        self._db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False, timeout=30.0)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA busy_timeout = 30000")
        self._db.execute("PRAGMA journal_mode = WAL")
        self._db.execute("PRAGMA synchronous = FULL")          # the key and 'executing' must be on disk before the call
        self._db.executescript(SCHEMA + req.SCHEMA + sample_orders.SCHEMA)
        self._relay = None
        self._admin_ref = ""
        self._paused = self._recovery_pending
        self._seed_bundle_numbers()
        self._recover()

    def _recovery_pending(self):
        # A terminal on the same DB must also honour a watcher's recovery hold.
        try:
            path = Path(self.settings.agent_home) / "watch.json"
            data = json.loads(path.read_text("utf-8"))
            return bool(data.get("recovery") or data.get("cursor") is None or not data.get("source_id"))
        except FileNotFoundError:
            return bool(self._q("SELECT 1 FROM input_versions WHERE source='watch'"))
        except (OSError, ValueError, AttributeError):
            return True

    def _seed_bundle_numbers(self) -> None:
        """New bundles are numbered from ``FIRST_BUNDLE`` on (the AUTOINCREMENT counter starts one below it)."""
        start = FIRST_BUNDLE - 1
        if start <= 0:
            return
        with self._mutex:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                row = self._db.execute("SELECT seq FROM sqlite_sequence WHERE name = 'bundles'").fetchone()
                if row is None:
                    self._db.execute("INSERT INTO sqlite_sequence (name, seq) VALUES ('bundles', ?)", (start,))
                elif row[0] < start:
                    self._db.execute("UPDATE sqlite_sequence SET seq = ? WHERE name = 'bundles'", (start,))
                self._db.execute("COMMIT")
            except BaseException:
                self._db.execute("ROLLBACK")
                raise

    def _recover(self) -> None:
        """What an earlier process left half-way: ``executing`` is ``unknown`` (it died inside the executor: nobody can
        say what it wrote), ``approved`` is ``proposed`` again.  Only while holding ``execute.lock``: an item in those
        states is a dead process's only when no live process holds it; otherwise it is being carried out right now by
        another window and is left alone."""
        lock = TryLock(self._lock_path)
        try:
            held = lock.acquire()
        except OSError:                                    # (no file lock on this system: nothing is touched)
            return
        if not held:
            return
        try:
            self._q("UPDATE items SET state = 'unknown', updated_at = ?, result = ? WHERE state = 'executing'",
                    self._now(), "程序在做这一项的时候停了：不知道平台上做了没有，请到平台后台核对")
            self._q("UPDATE items SET state = 'proposed' WHERE state = 'approved'")
            with self._mutex, self._db:
                self._db.execute("BEGIN IMMEDIATE")
                sample_orders.recover(self, self._now() - MAX_AGE_SEC, self._now(), REVISED_WHY)
        finally:
            lock.release()

    # -- the database ---------------------------------------------------------------------------------------------

    def _q(self, sql: str, *args) -> list:
        with self._mutex:
            cur = self._db.execute(sql, args)
            return cur.fetchall() if cur.description else [cur.rowcount]

    @staticmethod
    def _item(row) -> dict:
        d = dict(row)
        for column in JSON_COLUMNS:
            d[column] = json.loads(d[column])
        return d

    def _items(self, bundle: int) -> List[dict]:
        return [self._item(r) for r in self._q("SELECT * FROM items WHERE bundle = ? ORDER BY n", bundle)]

    def _set(self, item_id: int, when: str = "1 = 1", **columns) -> bool:
        columns["updated_at"] = self._now()
        sets = ", ".join(f"{k} = ?" for k in columns)
        values = [json.dumps(v, ensure_ascii=False) if k in JSON_COLUMNS else v for k, v in columns.items()]
        return self._q(f"UPDATE items SET {sets} WHERE id = ? AND {when}", *values, item_id)[0] == 1

    # -- filing a proposal (the WRITE tools) ----------------------------------------------------------------------

    def _guard_single_xhs(self, ctx, kind: str, payload: dict) -> None:
        """One single-product XHS plan per buyer/turn: steer the model to one merged named/samples plan."""
        action = (payload or {}).get("action") or {}
        if kind != "platform" or action.get("action") != "xhs.direct_plan" or not action.get("item_id") or action.get("items_from"):
            return
        _, existing = self._bundle_of(ctx.session, ctx.turn)
        creator = str(action.get("creator_platform_id") or "").strip().lower()
        for item in existing:
            other = (item.get("payload") or {}).get("action") or {}
            if (other.get("action") == "xhs.direct_plan" and bool(other.get("item_id"))
                    and not other.get("items_from") and str(other.get("creator_platform_id") or "").strip().lower() == creator):
                raise ToolError("这位买手已经提议过一次单款口令：不要分建多个口令。改用 items_from = named + styles 合并 1–6 款，"
                                "或 items_from = samples 合并成 1 个口令和 9 折券。")

    def propose(self, ctx, kind: str, title: str, lines: List[str], payload: dict, run: Any = None,
                images=()) -> str:
        if kind not in self.kinds:
            raise ToolError(f"不认识的提议种类：{kind}")
        if Path(ctx.workspace).resolve() != Path(self.settings.workspace).resolve():
            raise ToolError("这次的工作目录不是设置里的那一个：不提议。")
        live_status.stage("proposing")
        self._guard_single_xhs(ctx, kind, payload)
        evidence = dict(getattr(ctx, "input_versions", {}))
        ref = payload.get("ref")
        if kind == "send" and catalogue_review(ctx, payload):
            payload = dict(payload, auto_ok=False)
            title += " · 请人工核对货盘平台"
        if kind == "send" and (getattr(ctx, "new_friend", False) or
                               any(is_huopan(f["path"]) for f in payload.get("files") or [])):
            payload = dict(payload, auto_ok=False, owner_review=True)
        admin = self._admin_ref
        if admin and (admin in evidence or ref == admin):
            evidence.pop(admin, None)
            if "owner" not in evidence:
                with self._mutex:
                    evidence["owner"] = [req.version(self._db, "owner"), None]
        if self._relay and ref and ref != admin and ref not in evidence:
            evidence[ref] = req.capture(self, ref)
        action = payload.get("action") if kind == "platform" else None
        if isinstance(action, dict) and action.get("action") == "dy.channel_goods" and self._relay:
            if not req.prefix_check(self, evidence, action):
                raise ToolError("前缀与聊天要求不符，请重读并原样采用达人指定标题前缀。")
        k = self.kinds[kind]
        ids = k.ids(payload)
        if (isinstance(action, dict) and action.get("action") in ("dy.channel_goods", "dy.designated_commission")
                and getattr(ctx, "focus_name", "") and ctx.focus in evidence):
            payload = dict(payload, source_chat=safe(ctx.focus_name, ids))
        keep = own_phones(self.settings) if kind == "send" else ()     # (P8.6: the shop's own public numbers stay whole on a send's card)
        shown = [safe(x, ids, keep) for x in lines]
        now = self._now()
        with self._mutex:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                if kind == "send" and getattr(ctx, "new_friend", False):
                    from . import friend_followup
                    if friend_followup.catalogue(payload):
                        if ref != ctx.focus or payload.get("chat_kind") != "private":
                            raise ToolError("新好友货盘只能提议给当前私聊。")
                        blocked = ctx.friend_hold or friend_followup.prior(self._db, ref, payload.get("name"))
                        if blocked:
                            raise ToolError(blocked + "，请勿重复发送。")
                        payload = dict(payload, friend_catalogue=True)
                again = k.duplicate(payload, [self._item(r) for r in self._db.execute(
                    "SELECT * FROM items WHERE kind = ? AND released = 0 AND (state IN ('proposed', 'approved', 'executing', 'unknown')"
                    " OR (state = 'done' AND updated_at > ?))", (kind, now - RECENT_DONE_SEC)).fetchall()]
                    if type(k).duplicate is not Kind.duplicate else [], now)
                if again:
                    raise ToolError(again)
                sample = kind == "order" and payload.get("action") == sample_orders.SAMPLE
                if sample:
                    replace = sample_orders.filing(self, ctx, payload, evidence, now - MAX_AGE_SEC)
                    if replace:
                        payload = dict(payload, replaces_samples=[sample_orders.label(r) for r in replace])
                found = self._db.execute("SELECT id FROM bundles WHERE session = ? AND turn = ?",
                                         (ctx.session, int(ctx.turn))).fetchone()
                if kind == "send" and payload.get("files") and top30_platform(payload["files"][0]["path"]):
                    if found and any(it["kind"] == "send" and it["payload"].get("ref") == ref
                                     and any(top30_platform(f["path"]) for f in it["payload"].get("files") or [])
                                     for it in self._items(found[0])):
                        raise ToolError("这一轮已给该聊天提议了一张 TOP30 货盘，不要拆开发多张。")
                bundle = found[0] if found else self._db.execute(
                    "INSERT INTO bundles (session, turn, created_at) VALUES (?, ?, ?)",
                    (ctx.session, int(ctx.turn), now)).lastrowid
                n = self._db.execute("SELECT COALESCE(MAX(n), 0) + 1 FROM items WHERE bundle = ?", (bundle,)).fetchone()[0]
                if n > MAX_ITEMS:
                    raise ToolError(f"这一轮已经列了 {MAX_ITEMS} 项确认卡，不能再多：先让店主处理（执行 / 取消）这些，下一轮再提议。")
                revised = (self._revised_sends(payload.get("ref"), bundle, now)
                           if kind == "send" and getattr(ctx, "by", "") == "operator" and not payload.get("deliver_at") else [])
                if isinstance(action, dict) and action.get("action") in ("dy.channel_goods", "dy.designated_commission"):
                    req.replace_platform(self, bundle, action, evidence, operator=getattr(ctx, "by", "") == "operator")
                inserted = self._db.execute(
                    "INSERT INTO items (bundle, n, kind, title, lines, payload, run, images, digest, targets, state,"
                    " previewed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)",
                    (bundle, n, kind, safe(title, ids), json.dumps(shown, ensure_ascii=False),
                     json.dumps(payload, ensure_ascii=False), json.dumps(run, ensure_ascii=False),
                     json.dumps([str(i) for i in images]), digest_of(payload, run, shown),
                     json.dumps(k.targets(payload, run)), now, now, now))
                self._db.execute("INSERT INTO item_inputs VALUES(?,?)", (inserted.lastrowid, json.dumps(evidence)))
                notice = ""
                if sample:
                    sample_orders.filed(self, ctx, inserted.lastrowid, bundle, n, replace, now)
                elif kind == "send":
                    sample_orders.bind_reply(self, ctx, inserted.lastrowid, payload, revised)
                    notice = sample_orders.note(sample_orders.dependencies(self, self._items(bundle)[-1]))
                self._db.execute("COMMIT")
            except sample_orders.Reused:
                self._db.execute("COMMIT")
                raise
            except BaseException:
                self._db.execute("ROLLBACK")
                raise
        live_status.stage("proposing", card=bundle)
        try:
            ctx.log({"event": "proposal", "bundle": bundle, "n": n, "kind": kind, "title": safe(title, ids)})
        except Exception:                                      # (a log that cannot be written never undoes a filed proposal)
            pass
        shown = safe(title, ids)
        shown = wrap_untrusted(shown) if k.names_others else shown                 # (a chat's name is in it: the model reads it fenced)
        replaced = (f"同一个聊天里还没发的旧话（{len(revised)} 项）已作废：{REVISED_WHY}。" if revised else "")
        return (f"已列入确认卡 #{bundle} 第 {n} 项：{shown}。预览通过，现在什么都没有做。程序按当前授权处理，需要确认时等店主回"
                f"「执行 {bundle}」（只做这一项：「执行 {bundle} 的 {n}」）才会做。你不能替他回，也别说已经做了。"
                f"程序会把待批项发给店主，你回答里不要复述卡里的清单/话术，也不要写「确认卡」或编号/执行字样。{replaced}{notice}")

    def _revised_sends(self, ref: Any, bundle: int, now: float) -> List[Tuple[int, int]]:
        """(Inside ``propose``'s transaction: the connection's own statements, never ``_set``.)  The operator's own session
        proposed new words or files for ``ref``: every send to that chat still waiting on an OLDER card (not one for a later
        time) is ``stale`` with ``REVISED_WHY``, so his revision needs no 「取消」 first (P11).  ``[(bundle, n)]`` voided."""
        voided = []
        rows = self._db.execute("SELECT * FROM items WHERE kind = 'send' AND state = 'proposed' AND bundle != ? ORDER BY bundle, n",
                                (bundle,)).fetchall()
        for row in rows:
            it = self._item(row)
            if not ref or it["payload"].get("ref") != ref or it["payload"].get("deliver_at"):
                continue
            changed = self._db.execute("UPDATE items SET state = 'stale', result = ?, updated_at = ? WHERE id = ? AND state = 'proposed'",
                                       (REVISED_WHY, now, it["id"])).rowcount
            if changed == 1:
                voided.append((it["bundle"], it["n"]))
        return voided

    # -- the card -------------------------------------------------------------------------------------------------

    def card(self, session: str, turn: int) -> str:
        rows = self._q("SELECT id FROM bundles WHERE session = ? AND turn = ?", session, int(turn))
        return self._render(rows[0][0]) if rows and self._items(rows[0][0]) else ""

    def _bundle_of(self, session: str, turn: int) -> Tuple[int, List[dict]]:
        """``(bundle_id, items)`` filed by this session's turn, or ``(0, [])`` when none."""
        rows = self._q("SELECT id FROM bundles WHERE session = ? AND turn = ?", session, int(turn))
        if not rows:
            return 0, []
        items = self._items(rows[0][0])
        return (rows[0][0], items) if items else (0, [])

    def stale_sends(self, ref: str, why: str, before_bundle: Optional[int] = None) -> List[Tuple[int, int, str]]:
        """Every proposed ``send`` item for ``ref`` (optionally only from bundles older than ``before_bundle``) is marked
        ``stale`` with ``why``; a send proposed for a LATER time (``deliver_at``) is left as it is.  Returns ``[(bundle, item number, title)]`` of voided items."""
        voided = []
        for row in self._q("SELECT * FROM items WHERE kind = 'send' AND state = 'proposed' ORDER BY bundle, n"):
            it = self._item(row)
            if (before_bundle is not None and it["bundle"] >= before_bundle) or it["payload"].get("deliver_at"):
                continue                                    # (a send for a later time is not a reply to what was just said)
            if it["payload"].get("ref") == ref and self._set(it["id"], "state = 'proposed'", state="stale", result=why):
                voided.append((it["bundle"], it["n"], it["title"]))
        return voided

    def _auto_expire_send_sec(self) -> float:
        """Pure-send cards expire on their own; 0 disables this earlier cleanup (the general 24-hour limit still applies)."""
        cfg = (getattr(self.settings, "config", None) or {}).get("agent") or {}
        value = cfg.get("auto_expire_send_hours", 4.0) if isinstance(cfg, dict) else 4.0
        return max(0.0, float(value)) * 3600.0 if isinstance(value, (int, float)) and not isinstance(value, bool) else 4.0 * 3600.0

    def _expire_send_bundles(self) -> None:
        """Mark every still-proposed item of an old, PURE-send bundle stale.  A mixed card (for example an order plus its
        message) is never silently expired by this rule.  The newest item's age is the card's age."""
        seconds = self._auto_expire_send_sec()
        if seconds <= 0:
            return
        cutoff = self._now() - seconds
        rows = self._q("SELECT DISTINCT bundle FROM items WHERE state = 'proposed' AND created_at < ?", cutoff)
        for row in rows:
            items = self._items(int(row["bundle"]))
            if not items or any(it["kind"] != "send" for it in items):
                continue
            proposed = [it for it in items if it["state"] == "proposed"]
            if proposed and max(float(it["created_at"]) for it in proposed) < cutoff:
                for it in proposed:
                    self._set(it["id"], "state = 'proposed'", state="stale", result="超时未发自动清理")

    def waiting(self, limit: int = 20) -> List[Tuple[int, int, str]]:
        """``[(bundle, item number, title)]`` of what still waits for the operator's 「执行」 (newest first; an item older than
        the 24-hour limit can no longer be approved and is not listed): the WeChat door tells a fresh look at a chat about
        them, so the same thing is not proposed a second time.  Expired pure-send cards are cleaned first."""
        self._expire_send_bundles()
        rows = self._q("SELECT * FROM items WHERE state = 'proposed' AND created_at >= ? ORDER BY bundle DESC, n LIMIT ?",
                       self._now() - MAX_AGE_SEC, int(limit))
        return [(it["bundle"], it["n"], it["title"]) for it in (self._item(r) for r in rows)]

    def _open_bundles(self, within_sec: float = MAX_AGE_SEC) -> List[Tuple[int, float]]:
        """``[(bundle_id, latest_created_at)]`` of bundles with ``proposed`` items within ``within_sec`` (newest first)."""
        self._expire_send_bundles()
        rows = self._q("SELECT bundle, MAX(created_at) AS at FROM items WHERE state = 'proposed' AND created_at >= ?"
                       " GROUP BY bundle ORDER BY bundle DESC", self._now() - float(within_sec))
        return [(int(r["bundle"]), float(r["at"])) for r in rows]

    def _open_bundle_summaries(self, within_sec: float = MAX_AGE_SEC) -> List[Tuple[int, float, List[str]]]:
        """``[(bundle, latest_created_at, proposed item titles)]`` of open, unexpired cards, newest first."""
        self._expire_send_bundles()
        rows = self._q("SELECT * FROM items WHERE state = 'proposed' AND created_at >= ? ORDER BY bundle DESC, n",
                       self._now() - float(within_sec))
        grouped: Dict[int, Tuple[float, List[str]]] = {}
        for row in rows:
            it = self._item(row)
            at, titles = grouped.setdefault(it["bundle"], (0.0, []))
            grouped[it["bundle"]] = (max(at, float(it["created_at"])), titles + [str(it["title"])])
        return [(bundle, at, titles) for bundle, (at, titles) in grouped.items()]

    def _cancel_bundles(self, bundle_ids, snapshots=None) -> Tuple[int, int]:
        """Cancel every proposed/stale item of the named bundles; ``(bundles changed, items changed)``."""
        bundles, items = 0, 0
        with self._mutex, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            if self._paused():
                return 0, 0
            for bundle in sorted({int(b) for b in bundle_ids}):
                current = self._items(bundle)
                if snapshots is not None and req.stamp(current) != req.stamp(list(snapshots[bundle].values())):
                    self._db.rollback()
                    return 0, 0
                chosen = [i for i in current if i["state"] in ("proposed", "stale")]
                self._q("INSERT INTO approval_log VALUES(?,?,?,?,?)", bundle,
                        json.dumps([dict(n=i["n"], digest=i["digest"]) for i in chosen]), "owner", self._now(), "批量取消")
                for it in chosen:
                    self._set(it["id"], state="cancelled")
                bundles += bool(chosen)
                items += len(chosen)
        return bundles, items

    def _render(self, bundle: int, full: bool = False) -> str:
        """The card.  Its layout is a contract (``loop.fence_card`` reads it): the header, then each item as a line that
        starts in column 0 (``N. title``) with every other line of it indented, then the how-to line.  Every value goes
        through ``plain`` (a newline or control character in it shows as 「⏎」), so no value can start a line of its own
        or look like the card's last line."""
        items = self._items(bundle)
        grouped = clean.decisions(items) if compact_cards(self.settings) and not full else {}
        short = (clean_cards(self.settings) or len(grouped) > 1) and not full
        words = HEADER_SHORT if compact_cards(self.settings) else HEADER_WORDS
        version = f"；版本 {req.stamp(items)}" if self._relay else ""
        out = [f"确认卡 #{bundle}（{len(items)} 项；{words}{version}）"]
        if short:
            subject = clean.subject_of(items)
            out = [clean.header(bundle, items, subject)]
        seen_notes = set()
        for it in items:
            if it["n"] in grouped:
                rows = grouped[it["n"]]
                if not short and rows:
                    rows = [f"{it['n']}. {clean.subject_of(items)} · {rows[0]}", *("   " + line for line in rows[1:])]
                out.extend(rows)
                continue
            if not short:
                out.append(f"{it['n']}. {plain(it['title'])}{STATE_WORDS.get(it['state'], '')}")
            lines = []
            if full and it["kind"] == "platform":
                lines += platform_detail(it["payload"])
            if it["payload"].get("replaces_samples"):
                lines.append(sample_orders.replacement_notice(it))
            if it["kind"] == "send" and it["state"] == "proposed":
                notice = sample_orders.note(sample_orders.dependencies(self, it))
                if notice:
                    lines.append(notice)
            for line in it["lines"]:
                stripped = line.strip()
                if stripped.startswith(("做了会怎样：", "提醒：")):
                    if stripped in seen_notes:
                        continue
                    seen_notes.add(stripped)
                lines.append(line)
            if short:
                out.extend(["", *clean.item_lines(it, lines, subject)])
            else:
                out += [f"   {plain(x)}" for x in lines]
                out += [f"   图：{plain(p)}" for p in it["images"]]
            if it["result"] and it["state"] not in ("proposed", "approved"):
                out.append(f"   结果：{plain(it['result'])}")
            if it["kind"] == "doc" and DOC_PAGE_LINE not in it["lines"]:
                out.append(f"   {DOC_PAGE_LINE}")
        if any(it["state"] == "proposed" for it in items):
            if short:
                out.extend(["", clean.footer(bundle)])
            else:
                out.append(HOW_TO.format(b=bundle))
        return "\n".join(out)

    # -- the operator's word --------------------------------------------------------------------------------------

    def operator_line(self, session: str, text, say: Callable[[str], Any] = print, *, automatic=None) -> Optional[Handled]:
        """None: not an approval command (the text goes to the model).  Else it was handled HERE, by code."""
        cmd = parse_line(text)
        if cmd is None:
            return None
        verb, number, items = cmd
        self._expire_send_bundles()
        said = f"运营回了「{str(text).strip()[:40]}」"
        rows = self._q("SELECT id FROM bundles WHERE id = ?", number)
        if not rows:
            return Handled(f"没有 #{number} 这张确认卡，什么都没动。", f"{said}，没有这张确认卡，什么都没执行。")
        every = self._items(number)
        if verb == "看":
            return Handled(f"{CARD_MARK}\n{self._render(number, full=compact_cards(self.settings))}", f"{said}，看了确认卡，什么都没执行。")        # (the card as code lists it: marked as such)
        if self._paused():
            return Handled("收件状态待核对，暂停操作。", "暂停操作")
        chosen, bad = self._pick(number, every, items, said, compact=verb != "已处理")
        if bad:
            return bad
        scope = []
        for it in chosen:
            evidence = self._q("SELECT evidence FROM item_inputs WHERE item=?", it["id"])
            scope.append(dict(n=it["n"], digest=it["digest"], state=it["state"],
                              inputs=json.loads(evidence[0][0]) if evidence else None,
                              targets=req.fingerprint(it["targets"])))
        self._q("INSERT INTO approval_log VALUES(?,?,?,?,?)", number, json.dumps(scope),
                ("delegated" if type(automatic) is OwnerApproval else "daily" if type(automatic) is DailyApproval else "auto" if automatic else "owner"), self._now(), verb)
        if verb == "取消":
            with self._mutex, self._db:
                self._db.execute("BEGIN IMMEDIATE")
                if req.stamp(self._items(number)) != req.stamp(every):
                    return Handled("范围或版本已变，未取消。", "未取消")
                return self._cancel(number, every, items, said)
        if verb == "已处理":
            return self._release(number, every, items[0], said)
        return self._approve(number, every, items, said, say, automatic)

    def _pick(self, number, every, wanted, said, compact: bool = True):
        """The items of card ``number`` the line named (all of them when it named none), or the refusal.  ``compact``: 「1234」
        and 「2-5」 are read against this card's items (``read_items``); not for 「已处理」, which names one item."""
        have = {it["n"]: it for it in every}
        tokens = getattr(wanted, "tokens", None)
        if wanted and tokens and compact:
            wanted, problem = read_items(tokens, have)
            if problem:
                tell = f"#{number} 上{problem}，什么都没动。" if problem.startswith("没有第") else f"#{number}：{problem}。什么都没动。"
                return None, Handled(tell, f"{said}，{tell}")
        missing = [n for n in wanted or [] if n not in have]
        if missing:
            tell = f"#{number} 上没有第 {'、'.join(map(str, missing))} 项，什么都没动。"
            return None, Handled(tell, f"{said}，{tell}")
        return [have[n] for n in wanted] if wanted else list(every), None

    def _cancel(self, number, every, wanted, said) -> Handled:
        chosen, bad = self._pick(number, every, wanted, said)
        if bad:
            return bad
        done, kept = [], []
        for it in chosen:
            if self._set(it["id"], "state IN ('proposed', 'stale')", state="cancelled"):
                done.append(it["n"])
            else:
                kept.append(f"第 {it['n']} 项已经是「{state_name(it['state'])}」，取消不了")
        tell = (f"取消了 #{number} 的第 {'、'.join(map(str, done))} 项，什么都没做。" if done else "没有取消任何一项。") \
            + "".join(f"\n{x}。" for x in kept)
        return Handled(tell, f"{said}，{tell.replace(chr(10), ' ')}")

    def _release(self, number, every, n, said) -> Handled:
        chosen, bad = self._pick(number, every, [n], said, compact=False)
        if bad:
            return bad
        it = chosen[0]
        if it["state"] == "executing":
            tell = (f"#{number} 第 {n} 项还在做（现在是「正在做」，是这个窗口或另一个窗口的「执行」）：做完了再说；"
                    "不能现在回「已处理」。")
            return Handled(tell, f"{said}，{tell}")
        blocking = it["state"] == "unknown" or (it["state"] == "done" and it["kind"] == "platform")
        if not blocking or it["released"]:
            tell = f"#{number} 第 {n} 项现在是「{state_name(it['state'])}」，没有什么要「已处理」的。"
            return Handled(tell, f"{said}，{tell}")
        self._set(it["id"], released=1)
        tell = (f"记下了：#{number} 第 {n} 项（{it['title']}）你到平台上核对过了，同样的事以后可以再提。"
                "（这只放开这里的拦截；助手自己的记录要另外用它的 settle 命令记。）")
        return Handled(tell, f"{said}，他核对过 #{number} 第 {n} 项，同样的事可以再提议了。")

    def _blocked(self, item: dict, automatic=None) -> str:
        if automatic is not None and item["kind"] == "platform" and item["payload"].get("price_scope"):
            return "本次按店主确认的实际平台核价，请店主核对范围和券后手动审批"
        if is_dy_channel(item):
            for other in self._items(item["bundle"]):
                if commission_for(other, item) and other["state"] != "done":
                    return f"请先完成并核验第 {other['n']} 项佣金，再执行渠道品"
        why = sample_orders.blocked(self, item, MAX_AGE_SEC, daily_reply=type(automatic) is DailyApproval)
        if why:
            return why
        mine = set(item["targets"])
        if not mine:
            return ""
        for o in (self._item(r) for r in self._q(
                "SELECT * FROM items WHERE id != ? AND released = 0 AND state IN ('unknown', 'executing', 'done')", item["id"])):
            prior = set(o["targets"])
            old = o["payload"].get("action")
            if (isinstance(old, dict) and old.get("action") == shared_channel.ACTION and o["run"]["campaign"]):
                channel = ((o["record"] or {}).get("created") or {}).get("channel_id")
                if channel:
                    prior.add(f"platform|dy.campaign_apply|{channel}|{o['run']['campaign']['id']}")
            if not mine & prior or (o["state"] == "done" and o["kind"] != "platform"):
                continue
            ref = f"#{o['bundle']} 第 {o['n']} 项"
            if o["state"] == "done":
                a = item["payload"].get("action")
                if (isinstance(a, dict) and a.get("action") == shared_channel.ACTION
                        and not prior.intersection(shared_channel.targets(a, item["run"], writes_only=True))):
                    continue
                return (f"同一件事已经做过了（{ref}，读回核验过），不做第二次。平台上其实已经没有了、要重做的话，"
                        f"先回「已处理 {o['bundle']} 的 {o['n']}」。")
            if o["state"] == "executing":
                return f"同一件事（{ref}）还在做，等它做完。"
            return (f"同一件事上次（{ref}）的结果不确定，平台上可能已经做了，所以这一项不能直接做。先到平台后台核对："
                    f"确实没有，就回「已处理 {o['bundle']} 的 {o['n']}」再回「执行」；已经有了，就回「取消 {item['bundle']} 的 {item['n']}」。")
        return ""

    def _approve(self, number, every, wanted, said, say, automatic=None) -> Handled:
        chosen, bad = self._pick(number, every, wanted, said)
        if bad:
            return bad
        if wanted:
            off = [it for it in chosen if it["state"] != "proposed"]
            if off:
                tell = "".join(f"第 {it['n']} 项现在是「{state_name(it['state'])}」，不能再执行。" for it in off) + "什么都没动。"
                return Handled(tell, f"{said}，{tell}")
        skipped = [it for it in chosen if it["state"] != "proposed"]
        todo = [it for it in chosen if it["state"] == "proposed"]
        todo = execution_order(todo)
        if not todo:
            tell = f"#{number} 上没有还能执行的项（做过的、取消的、作废的都不再执行）。"
            return Handled(tell, f"{said}，{tell}")
        lock = TryLock(self._lock_path)                   # one 「执行」 at a time, in every process on this agent.db
        try:
            got = lock.acquire()
        except OSError as e:
            tell = f"这台电脑上拿不了「执行」的锁（{type(e).__name__}）：什么都没执行。"
            return Handled(tell, f"{said}，{tell}")
        if not got:
            return Handled(BUSY_WORDS, f"{said}，另一个执行还在做，这次什么都没执行。")
        steps: List[Step] = []
        # carried out, taken by the platform, its read-back not confirmed: this approval's, and the card's earlier ones the
        # operator has not settled yet (「已处理 N 的 a」): what builds on them still waits
        unsure: List[dict] = [o for o in (self._item(r) for r in self._q(
            "SELECT * FROM items WHERE bundle = ? AND state = 'unknown' AND released = 0 ORDER BY n", number))
            if self._unverified_only(o)] if self._tolerant() else []
        waits: List[Tuple[dict, dict]] = []               # (an item not started, the unsure item it builds on)
        current = None
        try:
            for it in todo:
                current = it
                row = self._item(self._q("SELECT * FROM items WHERE id = ?", it["id"])[0])
                if row["digest"] != it["digest"] or row["state"] != it["state"]:
                    steps.append(Step(it["n"], it["title"], False, ["预览或状态已变，请重新确认。"], "预览或状态已变"))
                    break
                behind = self._waits_for(row, unsure) if unsure else None
                if behind is not None:
                    waits.append((row, behind))
                    continue
                row["explicit"] = automatic is None
                row["selected"] = [t["id"] for t in todo]
                step = self._do_item(row, say, automatic)
                steps.append(step)
                if step.ok:
                    continue
                after = self._item(self._q("SELECT * FROM items WHERE id = ?", it["id"])[0])
                if automatic is not None or not self._goes_on_after(after, step):
                    break
                unsure.append(after)
        except KeyboardInterrupt as e:
            raise Interrupted(self._summary(number, said, steps + [self._interrupted(current)], todo, skipped, waits)) from e
        finally:
            lock.release()
        return self._summary(number, said, steps, todo, skipped, waits, unsure, partial=bool(wanted))

    def _goes_on_after(self, item: dict, step: Step) -> bool:
        """After this step the rest of the card is still looked at (``agent.continue_on_unverified_independent``, on by
        default) only when the platform TOOK the write and just its read-back is missing (the record's outcome is
        ACCEPTED_UNVERIFIED): the items that do not build on it are carried out, the others wait (``_waits_for``).  Anything
        else that is not done — a failure, a wall, a login, an error, a preview that changed — stops the card as before."""
        return self._tolerant() and step.state == "unknown" and self._unverified_only(item)

    def _tolerant(self) -> bool:
        return bool(getattr(self.settings, "continue_on_unverified_independent", True))

    @staticmethod
    def _unverified_only(item: dict) -> bool:
        record = item.get("record") if isinstance(item.get("record"), dict) else {}
        return item.get("state") == "unknown" and record.get("outcome") == "ACCEPTED_UNVERIFIED"

    def _waits_for(self, item: dict, unsure: List[dict]) -> Optional[dict]:
        """The unverified item of this approval that ``item`` builds on, or None when it is independent of every one of them
        (its kind's ``independent_of``; a kind this store does not know waits)."""
        kind = self.kinds.get(item["kind"])
        for other in unsure:
            if kind is None or not kind.independent_of(item["payload"], other):
                return other
        return None

    def _interrupted(self, it: dict) -> Step:
        """The item that was being carried out when Ctrl+C came: ``unknown`` when the executor had been called (it may have
        written), else back to ``proposed`` (nothing was done)."""
        row = self._item(self._q("SELECT * FROM items WHERE id = ?", it["id"])[0])
        if row["state"] == "unknown":
            return Step(row["n"], row["title"], False, [
                "结果不确定：你按了 Ctrl+C，做到哪一步不知道，平台上可能已经做了一部分或全部。先到平台后台核对，别再提同样的事；"
                f"核对完了回「已处理 {row['bundle']} 的 {row['n']}」。"], "结果不确定：被运营 Ctrl+C 中断了，不要再提同样的事，等运营核对", "unknown")
        return Step(row["n"], row["title"], False, ["你按了 Ctrl+C，这一项还没有开始做（还是待执行）。"], "被中断了，这一项没有做", row["state"])

    def _summary(self, number: int, said: str, steps: List[Step], todo: List[dict], skipped: List[dict],
                 waits: Sequence[Tuple[dict, dict]] = (), unsure: Sequence[dict] = (), partial=False) -> Handled:
        """What one approval did, for the operator and for the model.  ``waits``: the items not started because they build
        on an unverified one (``_approve``); ``unsure``: those unverified items, listed once more at the end with what to
        do about them."""
        touched = {s.n for s in steps} | {it["n"] for it, _ in waits}
        left = [it["n"] for it in todo if it["n"] not in touched]
        kinds = {it["n"]: self.kinds.get(it["kind"]) for it in todo}
        text, note = [f"执行 #{number}："], [said + "，系统照他的话办了："]
        for s in steps:
            text += [f"{s.n}. {plain(s.title)}：{plain(s.lines[0])}", *[f"   {plain(x)}" for x in s.lines[1:]]]
            kind = kinds.get(s.n)
            title = wrap_untrusted(s.title) if kind is not None and kind.names_others else s.title      # (a chat's name is in it)
            note.append(f"第 {s.n} 项（{title}）{s.note}。")
        if waits:
            held = "；".join(f"第 {it['n']} 项等第 {on['n']} 项" for it, on in waits)
            text.append(f"没有动、在等核对的：{held}（它们要用到那一项的结果，那一项核对清楚以前不做）。")
            note.append(f"第 {'、'.join(str(it['n']) for it, _ in waits)} 项没有执行：它们要等没核验上的那一项先核对。")
        if left:
            text.append(f"后面的第 {'、'.join(map(str, left))} 项没有动（前面一项没做成就停下；要接着做回「执行 {number} 的 …」）。")
            note.append(f"第 {'、'.join(map(str, left))} 项没有执行。")
        if skipped:
            text.append("跳过：" + "；".join(f"第 {it['n']} 项{STATE_WORDS.get(it['state'], '')}" for it in skipped))
        if unsure and (waits or len(steps) > 1):
            text.append("待核对（平台收下了、读回没核验上，其余互不相干的项照常做了）：")
            for it in unsure:
                after = [w["n"] for w, on in waits if on["n"] == it["n"]]
                then = f"，再回「执行 {number} 的 {'、'.join(map(str, after))}」接着做" if after else ""
                text.append(f"  第 {it['n']} 项 {plain(it['title'])}：到平台后台看一眼，有了就回「已处理 {number} 的 {it['n']}」{then}。")
            note.append(f"待核对的是第 {'、'.join(str(it['n']) for it in unsure)} 项：等运营到平台核对，不要再提同样的事。")
        # A changed preview needs to be shown in full before another approval.
        compact_dy = compact_cards(self.settings) and len(steps) > 1 and any(is_dy_channel(it) for it in todo)
        if (clean_cards(self.settings) or compact_dy) and not any("预览变了" in s.lines[0] for s in steps):
            text = [clean.receipt(number, steps, todo, skipped, waits, left, unsure, partial)]
        return Handled("\n".join(text), " ".join(note), tuple(s.state for s in steps))

    def _defer(self, item, schedule, result, trust):
        """Bind the queued reply to this exact preview and close it to manual execution atomically."""
        from .autonomy import owner_only
        if item["kind"] == "send" and item["payload"].get("owner_review"):
            return None
        if (type(trust) not in (OwnerApproval, DailyApproval) and owner_only(item, self.settings)) or req.check(self, item):
            return False
        with self._mutex, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            if (self._paused() or not req.locked(self._db, item) or self._blocked(item, trust)
                    or not trust.authorize(self._db, item, schedule)):
                return False
            changed = self._db.execute("UPDATE items SET state='stale',result=?,updated_at=? "
                                       "WHERE id=? AND state='proposed' AND digest=?",
                                       (result, self._now(), item["id"], item["digest"])).rowcount
            if not changed:
                self._db.rollback()
            return bool(changed)

    def _begin(self, item: dict, key: str, automatic=None) -> Tuple[bool, str]:
        """Right before the executor (the platform's CLI lock held): the check for the same target once more and
        ``executing`` + the key committed, in ONE transaction.  ``(True, "")`` begun; ``(False, why)`` blocked by another
        item since the first look (the item stays as it was); ``(False, "")`` the item's state is not ours any more."""
        with self._mutex:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                why = self._blocked(item, automatic)
                if self._paused() or not req.locked(self._db, item):
                    why = req.UNREAD
                if automatic is not None and item["kind"] == "send" and item["payload"].get("owner_review"):
                    why = "新好友开场白和货盘需要店主确认"
                if automatic is not None and item["kind"] == "order":
                    if item["payload"].get("manual_stock"):
                        why = "库存待核实，请店主确认整单后手动执行"
                    elif item["payload"].get("recognition_only"):
                        why = "认款只确认图色，建单请另行审批"
                    elif item["payload"].get("command") == "create-again":
                        why = "另开补寄单须店主核实原单并明确批准"
                if automatic is not None and type(automatic) not in (OwnerApproval, DailyApproval):
                    from .autonomy import owner_only, WHY
                    if owner_only(item, self.settings):
                        why = WHY["owner_only"]
                if not why and automatic is not None and not automatic(self._db, item):
                    self._db.execute("COMMIT")  # keep any trust demotion, leave the proposal open
                    return False, "自动权限或预览已变，等店主确认"
                changed = 0 if why else self._db.execute(
                    "UPDATE items SET state = 'executing', key = ?, updated_at = ? WHERE id = ? AND state = 'approved' AND digest=? AND key=''",
                    (key, self._now(), item["id"], item["digest"])).rowcount
                if changed:
                    deps = [(r["n"], r["state"], req.fingerprint(r["record"])) for r in self._db.execute(
                        "SELECT n,state,record FROM items WHERE bundle=? AND n<? ORDER BY n", (item["bundle"], item["n"]))]
                    self._db.execute("INSERT INTO claim_inputs VALUES(?,?,?,?)",
                                     (item["id"], item["digest"], json.dumps(item["checked"]), json.dumps(deps)))
                self._db.execute("COMMIT" if changed == 1 else "ROLLBACK")
            except BaseException:
                try:
                    self._db.execute("ROLLBACK")
                except sqlite3.Error:
                    pass
                raise
        return changed == 1, why

    def _related(self, item) -> list:
        mine = set(item["targets"])
        return [o for o in (self._item(r) for r in self._q("SELECT * FROM items WHERE id != ?", item["id"]))
                if mine & set(o["targets"])] if mine else []

    def _do_item(self, item: dict, say, automatic=None) -> Step:
        """One approved item, start to end.  Whatever goes wrong before the executor is called leaves the item as
        it was (``proposed``), or ``stale`` when it can never run; after that nothing is run again."""
        iid, n, title = item["id"], item["n"], item["title"]
        kind = self.kinds.get(item["kind"])
        if kind is None or self._q("UPDATE items SET state='approved',updated_at=? "
                                   "WHERE id=? AND state='proposed' AND digest=? AND key=''",
                                   self._now(), iid, item["digest"])[0] != 1:
            return Step(n, title, False, ["没有执行：这一项的状态变了，或者我不认识它的种类。"], "没有执行：状态变了")
        try:
            with live_status.span("execution", bundle=item["bundle"]) as trace:
                result = self._run_item(kind, item, say, automatic)
                trace["error"] = not result.ok
                return result
        except BaseException:
            self._set(iid, "state = 'approved'", state="proposed")       # (an item already executing is not touched)
            raise

    def _run_item(self, kind: Kind, item: dict, say, automatic=None) -> Step:
        iid, n, title = item["id"], item["n"], item["title"]

        def stop(said, note, state="proposed", **columns) -> Step:
            self._set(iid, "state = 'approved'", state=state, **columns)
            return Step(n, title, False, said, note, state)

        if self._now() - item["created_at"] > MAX_AGE_SEC:
            return stop(["没有执行：放太久了，请让我重新提议。"], "没有执行：放了超过 24 小时，作废了，要让模型重新提议",
                        "stale", result="放太久了（超过 24 小时）")
        why = self._blocked(item, automatic)
        if why:
            return stop([f"没有执行：{why}"], "没有执行：被同一件事上次的结果挡住了")
        with contextlib.ExitStack() as stack:
            try:
                held = kind.enter(stack, EXECUTE_WAIT_SEC, item["payload"])
            except (Busy, ToolError) as e:
                return stop([f"没有执行：{e}"], "没有执行：平台命令锁没拿到或者平台模块不能用")
            if item["kind"] == "platform":
                blocked = kind.guard(item)
                if blocked:
                    return stop([f"没有执行：{blocked}"], "老机器人的台账待核对，未执行")
            bad = kind.verify(item["payload"])
            if not bad and item["kind"] == "send" and item["payload"].get("pipeline"):
                from .pipeline import guard
                bad = guard(self.settings, item["payload"], kind.relay(), self._now())
            if bad:
                return stop([f"没有执行：{bad}，这一项作废了，要重新提议。"], f"没有执行：{wrap_untrusted(bad)}作废了", "stale", result=bad)
            if self._now() - item["previewed_at"] > kind.max_age() or kind.recheck_always:
                say(f"第 {n} 项正在复核库存…" if kind.name == "stock" else f"第 {n} 项的预览放久了，先重新预览一次…")
                try:
                    pv = kind.preview(item["payload"], held)
                except Exception as e:
                    return stop([f"没有执行：重新预览没做成（{type(e).__name__}：{str(e)[:200]}）。要执行请再回一次。"],
                                "没有执行：重新预览没做成")
                if not pv.ok and pv.retry:                  # (the bot is away for a moment: the item waits, it is not void)
                    return stop([f"没有执行：{pv.retry.rstrip('。')}，等一下再回「执行」。"], "没有执行：现在联系不上机器人，这一项还在等，没有作废")
                if not pv.ok:
                    why = "；".join(x.strip() for x in pv.problems)[:300]
                    return stop([f"没有执行：重新预览以后不通过了（{why}），这一项作废了，要重新提议。"],
                                "没有执行：重新预览不通过，作废了", "stale", result=f"重新预览不通过：{why}")
                payload = {**item["payload"], **pv.payload}
                new = digest_of(payload, pv.run, pv.lines)
                if new != item["digest"]:
                    prior = [line for line in item["lines"] if line not in pv.lines]
                    changes = ["原：" + line for line in prior[:5]]
                    return stop(["没有执行：预览变了（下面是新的），要执行请再回一次。", *changes, *pv.lines],
                                "没有执行：预览变了，新的预览已经给运营看了，等他再回「执行」", lines=pv.lines, run=pv.run,
                                payload=payload, digest=new, previewed_at=self._now(),
                                targets=kind.targets(payload, pv.run))
                self._set(iid, "state = 'approved'", payload=payload, previewed_at=self._now())
                item["payload"] = payload
            held_back = kind.guard(item)                  # (what the platform's own ledger says, now that its lock is ours)
            if held_back:
                return stop([f"没有执行：{held_back}"], "没有执行：老机器人的台账里有同样的事结果不确定，要先在它那边处理")
            why = req.check(self, item)
            if why:
                return stop(["没有执行：" + why], why, "proposed" if why == req.UNREAD else "stale", result=why)
            item["related"] = self._related(item)
            key = kind.make_key(item)
            begun, why = self._begin(item, key, automatic)          # committed: the same-target check again, then the key, then the call
            if why:
                return stop([f"没有执行：{why}"], "没有执行：" + why)
            if not begun:
                return Step(n, title, False, ["没有执行：这一项的状态变了。"], "没有执行：状态变了")
            say(f"正在做第 {n} 项：{title} …")
            try:
                out = kind.execute(item, key, say, held)
            except BaseException as e:           # the key is taken, the executor was called: what it did is not known
                self._set(iid, "state = 'executing'", state="unknown",
                          result=f"执行的时候出错（{type(e).__name__}）：不知道平台上做了没有")
                if not isinstance(e, Exception):
                    raise
                return Step(n, title, False, [f"结果不确定：执行的时候出错了（{type(e).__name__}），平台上可能已经做了。"
                                              f"先核对，别再提同样的事；核对完了回「已处理 {item['bundle']} 的 {n}」。"],
                            "结果不确定：执行的时候出错了，不要再提同样的事，等运营核对", "unknown")
            finally:
                readcache.clear()                # an executor was called: what the look-ups read before it is stale now
        if out.state == "done" and req.check(self, item, after_execution=True):
            note = "已提交，正在核实。需求或读取状态有变，请只读核对影响，变更另出预览。"
            self._set(iid, "state = 'executing'", state="unknown", result=note, record=out.record)
            return Step(n, title, False, [note], note, "unknown")
        self._set(iid, "state IN ('executing', 'unknown')", state=out.state, result=out.result, record=out.record)
        if item["kind"] == "wechat.name_group" and out.state != "done":
            for draft in self._items(item["bundle"]):
                if (draft["kind"] == "send" and draft["payload"]["ref"] == item["payload"]["ref"]
                        and not draft["payload"].get("deliver_at") and draft["id"] in item.get("selected", ())):
                    self._set(draft["id"], "state='proposed'", record={"wait_name": True})
        if out.state == "done" and item["kind"] == "send" and not (item.get("payload") or {}).get("deliver_at"):
            ref = str((item.get("payload") or {}).get("ref") or "")
            if ref:
                self.stale_sends(ref, f"已由 #{item['bundle']} 发出更新的回复", before_bundle=item["bundle"])
        return Step(n, title, out.state == "done", out.lines or [out.result], out.note, out.state,
                    target_refused=bool(out.record and out.record.get("target_refused")))
