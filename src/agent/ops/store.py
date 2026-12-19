"""What the console reads of ``agent.db`` (P14), and the two tables of its own there.

The proposals' tables (``bundles``, ``items``) are ``proposals.py``'s: this module only reads them (the cards still waiting,
what was settled lately, one card's items before and after a command).  Nothing here changes an item: every approval and
cancel is a whole-line command through ``Proposals.operator_line`` (``door.py``).

Its own tables:

* ``feedback_events``: one row per item the operator settled, from the console or from WeChat: ``approved`` (with the state
  it ended in: done / failed / unknown …), ``rejected`` (with his tag and his one sentence), ``modified`` (what he changed:
  the words before and after, or his instruction, and the item that replaced it).  P15 learns from it, P16 counts it per
  ``unit`` (``send``, ``order:jst.sample_order``, ``platform:dy.channel_goods`` …).  Phone numbers are masked before a word is
  written; texts are cut at ``TEXT_MAX``.
* ``card_files``: the pictures that went with a card (comparison sheets, review pictures), so the console shows them even
  when WeChat got only a line.

Standard library only.
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from .. import sample_orders
from ..phones import mask_phones

MAX_AGE_SEC = 24 * 3600.0          # (proposals.MAX_AGE_SEC: a proposal older than this can no longer be approved)
SOON_SEC = 3600.0                  # a card this close to its 24 hours comes first
SCHEMA = """
CREATE TABLE IF NOT EXISTS feedback_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL, source TEXT NOT NULL,
  verdict TEXT NOT NULL, bundle INTEGER NOT NULL, n INTEGER NOT NULL, item_id INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL,
  unit TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL DEFAULT '', tag TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '', before TEXT NOT NULL DEFAULT '', after TEXT NOT NULL DEFAULT '',
  replaced_by TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS feedback_events_at ON feedback_events (at);
CREATE TABLE IF NOT EXISTS card_files (bundle INTEGER PRIMARY KEY, files TEXT NOT NULL, at REAL NOT NULL);
"""
SOURCES = ("console", "wechat")
VERDICTS = ("approved", "modified", "rejected")
TAGS = ("口径不对", "认错款", "已手动处理", "其他")        # the quick tags of 「驳回并记原因」
TITLE_MAX = 200
REASON_MAX = 200
TEXT_MAX = 2000
CARD_FILES_KEPT = 200
FILES_PER_CARD = 18
PICTURE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp"}
PICTURE_MAX_BYTES = 20 * 1024 * 1024
ITEM_COLUMNS = ("id", "bundle", "n", "kind", "title", "lines", "payload", "images", "digest", "state", "result",
                "created_at", "updated_at")
JSON_COLUMNS = ("lines", "payload", "images")


def unit_of(kind: str, payload: Any) -> str:
    """The trust unit an item belongs to (P16 counts per unit): the kind, and for an order or a platform action which one."""
    payload = payload if isinstance(payload, dict) else {}
    if kind == "order":
        return f"order:{payload.get('action') or '?'}"
    if kind == "platform":
        action = payload.get("action") if isinstance(payload.get("action"), dict) else {}
        return f"platform:{action.get('action') or '?'}"
    if kind == "send":
        return "send:scheduled" if payload.get("deliver_at") else "send"
    return str(kind or "?")


def _clip(text: Any, most: int) -> str:
    return mask_phones(str(text if text is not None else "")).strip()[:most]


def _item(row: sqlite3.Row) -> Dict[str, Any]:
    out = {k: row[k] for k in ITEM_COLUMNS}
    for column in JSON_COLUMNS:
        try:
            out[column] = json.loads(out[column])
        except (TypeError, ValueError):
            out[column] = [] if column != "payload" else {}
    return out


class OpsStore:
    """One connection to ``agent.db`` (WAL, a busy database waited for), shared by the console's threads under a lock."""

    def __init__(self, settings: Any, clock: Callable[[], float] = time.time) -> None:
        self.settings = settings
        self._now = clock
        self._lock = threading.RLock()
        path = Path(settings.db_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        os.close(os.open(str(path), os.O_RDWR | os.O_CREAT, 0o600))
        try:
            os.chmod(str(path), 0o600)
        except OSError:
            pass
        self._db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False, timeout=30.0)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA busy_timeout = 30000")
        self._db.execute("PRAGMA journal_mode = WAL")
        self._db.executescript(SCHEMA)

    def close(self) -> None:
        with self._lock:
            self._db.close()

    def _rows(self, sql: str, *args) -> list:
        """The rows of a read; [] while the proposals' tables are not there yet (no proposal was ever filed)."""
        with self._lock:
            try:
                return self._db.execute(sql, args).fetchall()
            except sqlite3.OperationalError as e:
                if "no such table" in str(e):
                    return []
                raise

    # ── the proposals' tables, read only ────────────────────────────────────────────────────────────────────────────

    def bundle(self, bundle: int) -> List[Dict[str, Any]]:
        cols = ", ".join(ITEM_COLUMNS)
        items = [_item(r) for r in self._rows(f"SELECT {cols} FROM items WHERE bundle = ? ORDER BY n", int(bundle))]
        for item in items:
            if item["payload"].get("replaces_samples"):
                item["lines"].insert(0, sample_orders.replacement_notice(item))
            if item["kind"] == "send" and item["state"] == "proposed":
                rows = self._rows("SELECT i.bundle,i.n,i.state FROM sample_replies s JOIN items i ON i.id=s.ordering "
                                  "WHERE s.reply=? ORDER BY i.id", item["id"])
                notice = sample_orders.note(rows)
                if notice:
                    item["lines"].insert(0, notice)
        return items

    def item(self, item_id: int) -> Optional[Dict[str, Any]]:
        cols = ", ".join(ITEM_COLUMNS)
        rows = self._rows(f"SELECT {cols} FROM items WHERE id = ?", int(item_id))
        return _item(rows[0]) if rows else None

    def bundle_of_session(self, session: str, turn: int = 1) -> int:
        """The card a session's turn filed (0: none)."""
        rows = self._rows("SELECT id FROM bundles WHERE session = ? AND turn = ?", str(session), int(turn))
        return int(rows[0]["id"]) if rows else 0

    def snapshot(self, bundle: int) -> Dict[int, Dict[str, Any]]:
        """``{item number: item}`` of one card, as it is now (``record_changes`` compares two of these)."""
        return {it["n"]: it for it in self.bundle(bundle)}

    def open_cards(self) -> List[Dict[str, Any]]:
        """The cards with an item still waiting for 「执行」 (younger than 24 hours), the most pressing first: one about to
        expire, then one with a reply a creator is waiting for, then the oldest.  Each: ``{bundle, items, waiting,
        created_at, expires_at, urgent, session}`` (``items``: every item of the card, whatever its state; ``session``: whose
        turn filed it)."""
        now = self._now()
        rows = self._rows("SELECT i.bundle AS bundle, b.session AS session FROM items i JOIN bundles b ON b.id = i.bundle"
                          " WHERE i.state = 'proposed' AND i.created_at >= ? GROUP BY i.bundle", now - MAX_AGE_SEC)
        cards = []
        for row in rows:
            items = self.bundle(row["bundle"])
            waiting = [it for it in items if it["state"] == "proposed" and it["created_at"] >= now - MAX_AGE_SEC]
            if not waiting:
                continue
            first = min(float(it["created_at"]) for it in waiting)
            urgent = any(it["kind"] == "send" and not (it["payload"] or {}).get("deliver_at") for it in waiting)
            cards.append({"bundle": int(row["bundle"]), "session": str(row["session"]), "items": items, "waiting": len(waiting),
                          "created_at": first, "expires_at": first + MAX_AGE_SEC, "urgent": urgent})
        cards.sort(key=lambda c: (0 if c["expires_at"] - now < SOON_SEC else 1, 0 if c["urgent"] else 1, c["created_at"]))
        return cards

    def recent(self, hours: float, limit: int = 30) -> List[Dict[str, Any]]:
        """Items settled in the last ``hours`` (done, failed, cancelled, stale …), newest first: from either channel."""
        cols = ", ".join(ITEM_COLUMNS)
        rows = self._rows(f"SELECT {cols} FROM items WHERE state != 'proposed' AND updated_at >= ? ORDER BY updated_at DESC"
                          " LIMIT ?", self._now() - float(hours) * 3600.0, int(limit))
        return [_item(r) for r in rows]

    def version(self) -> str:
        """A short fingerprint of what the page shows from the database: it changes whenever an item or a feedback row does."""
        items = self._rows("SELECT COUNT(*), COALESCE(MAX(updated_at), 0) FROM items")
        events = self._rows("SELECT COUNT(*) FROM feedback_events")
        files = self._rows("SELECT COUNT(*), COALESCE(MAX(at), 0) FROM card_files")
        raw = json.dumps([list(items[0]) if items else [], list(events[0]) if events else [], list(files[0]) if files else []])
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]

    # ── feedback_events ─────────────────────────────────────────────────────────────────────────────────────────────

    def record(self, source: str, verdict: str, item: Dict[str, Any], state: str = "", tag: str = "", reason: str = "",
               before: str = "", after: str = "", replaced_by: str = "") -> int:
        """One settled item.  ``source``: console / wechat; ``verdict``: approved / modified / rejected; ``tag``: one of
        ``TAGS`` (anything else is kept as 「其他」 with the words in ``reason``)."""
        if source not in SOURCES or verdict not in VERDICTS:
            raise ValueError(f"source {source!r} / verdict {verdict!r}")
        if tag and tag not in TAGS:
            reason, tag = (f"{tag}：{reason}" if reason else tag), "其他"
        with self._lock:
            return self._db.execute(
                "INSERT INTO feedback_events (at, source, verdict, bundle, n, item_id, kind, unit, title, state, tag, reason,"
                " before, after, replaced_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (self._now(), source, verdict, int(item["bundle"]), int(item["n"]), int(item.get("id") or 0),
                 str(item.get("kind") or ""), unit_of(item.get("kind"), item.get("payload")), _clip(item.get("title"), TITLE_MAX),
                 str(state or item.get("state") or ""), tag, _clip(reason, REASON_MAX), _clip(before, TEXT_MAX),
                 _clip(after, TEXT_MAX), _clip(replaced_by, 40))).lastrowid

    def record_changes(self, before: Dict[int, Dict[str, Any]], after: Dict[int, Dict[str, Any]], source: str,
                       tag: str = "", reason: str = "", cancelled_as: str = "rejected") -> List[int]:
        """Every item that was waiting in ``before`` and is not any more in ``after`` (one card's two ``snapshot``s around
        a command): cancelled = ``cancelled_as`` (``rejected``, or ``modified`` when the cancel was part of a change), anything
        else = ``approved`` with the state it ended in.  An item still waiting (a preview that changed) is not a verdict."""
        ids = []
        for n, old in sorted(before.items()):
            new = after.get(n)
            if old.get("state") != "proposed" or new is None or new.get("state") == "proposed":
                continue
            if new["state"] == "cancelled":
                ids.append(self.record(source, cancelled_as, new, "cancelled", tag, reason))
            else:
                ids.append(self.record(source, "approved", new, new["state"]))
        return ids

    def add_reason(self, bundle: int, ns: Optional[List[int]], tag: str, reason: str, since: float) -> List[int]:
        """A reason given after the fact (「取消 5012 口径不对」 after a bare 「取消 5012」): the rows of card ``bundle`` (its items
        ``ns``, or all) rejected without a reason since ``since`` get this one.  The ids of the rows it went to."""
        if tag and tag not in TAGS:
            reason, tag = (f"{tag}：{reason}" if reason else tag), "其他"
        rows = self._rows("SELECT id, n FROM feedback_events WHERE bundle = ? AND verdict = 'rejected' AND tag = '' AND reason = ''"
                          " AND at >= ? ORDER BY id", int(bundle), float(since))
        ids = [int(r["id"]) for r in rows if ns is None or int(r["n"]) in ns]
        with self._lock:
            for row_id in ids:
                self._db.execute("UPDATE feedback_events SET tag = ?, reason = ? WHERE id = ?", (tag, _clip(reason, REASON_MAX), row_id))
        return ids

    def reflection_batch(self, after: int) -> list:
        """New P14 signals, oldest first. Do not copy the feedback text to the reflection queue."""
        return self._rows("SELECT id, at, verdict, tag, reason FROM feedback_events "
                          "WHERE id>? AND verdict IN ('rejected','modified') ORDER BY id LIMIT 100", after)

    def reflection_event(self, event: int) -> dict:
        rows = self._rows("SELECT * FROM feedback_events WHERE id = ?", event)
        return dict(rows[0]) if rows else {}

    def feedback(self, limit: int = 50) -> List[Dict[str, Any]]:
        """The newest feedback rows, newest first."""
        return [dict(r) for r in self._rows("SELECT * FROM feedback_events ORDER BY id DESC LIMIT ?", int(limit))]

    # ── card_files ──────────────────────────────────────────────────────────────────────────────────────────────────

    def set_card_files(self, bundle: int, files: List[str]) -> None:
        """The pictures that went with card ``bundle`` (its newest list wins); the newest ``CARD_FILES_KEPT`` cards are kept."""
        files = [str(f) for f in dict.fromkeys(files or ())][:FILES_PER_CARD]
        if not bundle or not files:
            return
        with self._lock:
            self._db.execute("INSERT OR REPLACE INTO card_files (bundle, files, at) VALUES (?, ?, ?)",
                             (int(bundle), json.dumps(files, ensure_ascii=False), self._now()))
            self._db.execute("DELETE FROM card_files WHERE bundle NOT IN (SELECT bundle FROM card_files ORDER BY at DESC LIMIT ?)",
                             (CARD_FILES_KEPT,))

    def card_files(self, bundle: int) -> List[str]:
        rows = self._rows("SELECT files FROM card_files WHERE bundle = ?", int(bundle))
        try:
            return [str(f) for f in json.loads(rows[0]["files"])] if rows else []
        except (TypeError, ValueError):
            return []


def picture(settings: Any, raw: Any) -> Optional[Path]:
    """The file a card's picture names, when the console may show it: an existing picture (png / jpg / gif / webp, at most
    20 MB) inside the work folder, the comparison-sheet folder (default or ``assistant.json``'s) or the shop's assets.  None
    for anything else: no path from a request ever reaches here (the console looks pictures up by item and index)."""
    from ..base import ToolError
    from ..sendkind import assets_of, sheets_of
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        work = Path(settings.workspace).resolve()
        roots = [work, (Path(settings.home) / "assistant").resolve(), sheets_of(settings).resolve()]
        assets = assets_of(settings)
        if assets is not None:
            roots.append(Path(assets).resolve())
        cand = Path(raw)
        real = (cand if cand.is_absolute() else work / raw).resolve()
        if real.suffix.lower() not in PICTURE_TYPES or not real.is_file():
            return None
        if not any(root == real or root in real.parents for root in roots):
            return None
        if real.stat().st_size > PICTURE_MAX_BYTES:
            return None
        return real
    except (OSError, RuntimeError, ValueError, ToolError):
        return None
