"""The relay's job queue (``CLAUDE_RELAY=on``), one SQLite file.

A job is one request from WeChat for Claude Code on the Mac.  Its life:
``pending`` (queued) -> ``running`` (a worker took it) -> ``done`` / ``failed``
(the worker sent the result) or ``cancelled``.  A running job whose worker
stops sending heartbeats becomes ``lost``; a result that arrives later still
finishes it.  ``delivered`` says whether WeChat has been told about the last
state change, so a failed send is retried and a restart loses nothing.
While a job runs, every heartbeat brings what Claude is doing (``progress``);
``progress_sent_at`` / ``progress_sent`` say when WeChat last heard about it.
``relay_files`` are the pictures and files sent with a job (copies the bot
keeps; the worker downloads them).  ``relay_asks`` are Claude's requests for an
approval: ``pending`` until the person answers in WeChat (``allow`` / ``deny``),
the time runs out (``expired``) or the job ends (``cancelled``).
``relay_followups`` are what the person sends while their job runs: the worker
reads them past a cursor (``input_upto``) and hands them to the running Claude;
``input_closed`` means the job takes no more (later messages are new jobs).

A job has a ``kind``: ``admin`` (the allowed people's ``cc`` tasks, the default)
or ``prm`` (a registered creator's messages for a draft, src/prm; nothing goes
back to WeChat on its own).  A worker only gets the kinds it says it can do
(``claim_next``), so an older worker never runs a creator's text as a task.
``meta`` is what the worker needs besides the text (JSON; for ``prm`` the
creator's party id).  ``ready_at`` holds a job back a little: a creator's
messages that come in quick succession are added to it (``append_pending``)
instead of becoming jobs of their own.  ``held_until`` holds one back for
longer whatever ``ready_at`` says (src/prm's 大脑, PRM_PLAN=on: a creator's
draft job waits for her burst's plan; ``hold`` / ``release``).
``relay_outfiles`` are the files a ``prm`` job's worker sends back (pictures
from the material folder).

The router thread adds jobs, the HTTP threads hand them out and take the
results, the delivery thread marks them sent: one connection, one lock.  A
write that fails is rolled back before its error goes on (``_tx``): a commit the
database refused (busy, the disk full) never stays open for the next write's
commit to make real, so a job its caller was told could not be queued is never
handed to the Mac after all.
"""

from __future__ import annotations

import json
import logging
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, Optional

logger = logging.getLogger(__name__)

FINAL_STATES = ("done", "failed", "cancelled", "lost")
ADMIN = "admin"             # an allowed person's cc task
PRM = "prm"                 # a registered creator's messages, for a draft (src/prm)
LIVE_FAST = "live_fast"     # 直播投放快轨：worker 直接调 qc_engine，不过模型（src/live_ops）
LIVE_AI = "live_ai"         # 直播投放慢轨：AI 参谋（Claude 在 qc_hook 沙箱里，只读和出单）
LIVE_KINDS = (LIVE_FAST, LIVE_AI)
KINDS = (ADMIN, PRM, *LIVE_KINDS)
OUTFILE_KINDS = (PRM, *LIVE_KINDS)   # whose running jobs may send files back (a live job: its PNG report)
SESSION_KINDS = (ADMIN, LIVE_AI)     # whose jobs carry a Claude session on


def session_key(kind: str, chat_id: str) -> str:
    """Where a chat's Claude session is kept in relay_sessions: a cc task's under the chat id (as ever), the 投放参谋's
    under its own key, so neither ever resumes the other's."""
    return chat_id if kind == ADMIN else f"{kind}:{chat_id}"


def _meta_of(text) -> dict:
    """A job's ``meta`` column as a dict ({} when it is none or no JSON object)."""
    try:
        value = json.loads(text or "{}")
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


_SCHEMA = """
CREATE TABLE IF NOT EXISTS relay_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    text TEXT NOT NULL,
    project TEXT NOT NULL DEFAULT '',
    session_id TEXT,
    status TEXT NOT NULL,
    created_at REAL NOT NULL,
    claimed_at REAL,
    heartbeat_at REAL,
    finished_at REAL,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    result_text TEXT NOT NULL DEFAULT '',
    result_json TEXT NOT NULL DEFAULT '{}',
    delivered INTEGER NOT NULL DEFAULT 1,
    progress TEXT NOT NULL DEFAULT '{}',
    progress_sent_at REAL,
    progress_sent TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS relay_jobs_status ON relay_jobs(status, id);
CREATE TABLE IF NOT EXISTS relay_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS relay_files_job ON relay_files(job_id, id);
CREATE TABLE IF NOT EXISTS relay_followups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS relay_followups_job ON relay_followups(job_id, id);
CREATE TABLE IF NOT EXISTS relay_asks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    chat_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    detail TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at REAL NOT NULL,
    expires_at REAL NOT NULL,
    answered_at REAL,
    sent INTEGER NOT NULL DEFAULT 0,
    noted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS relay_asks_chat ON relay_asks(chat_id, status, id);
CREATE TABLE IF NOT EXISTS relay_sessions (
    chat_id TEXT PRIMARY KEY,
    session_id TEXT,
    updated_at REAL NOT NULL,
    project TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS relay_outfiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS relay_outfiles_job ON relay_outfiles(job_id, id);
-- what a prm job's worker sends back for the operators only (PRM_DRAFT_CONTEXT's photo sheet, 2026-11-09): stored next
-- to its outfiles, recorded apart (never one of a draft's attachments, not counted with them); an older relay has no
-- endpoint for them (404), so an older bot never gets one to send on
CREATE TABLE IF NOT EXISTS relay_operator_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS relay_operator_files_job ON relay_operator_files(job_id, id);
"""


# Columns added after the first release: (table, column, type).
_ADDED_COLUMNS = (
    ("relay_sessions", "project", "TEXT NOT NULL DEFAULT ''"),
    ("relay_jobs", "progress", "TEXT NOT NULL DEFAULT '{}'"),
    ("relay_jobs", "progress_sent_at", "REAL"),
    ("relay_jobs", "progress_sent", "TEXT NOT NULL DEFAULT ''"),
    ("relay_jobs", "input_closed", "INTEGER NOT NULL DEFAULT 0"),
    ("relay_jobs", "input_upto", "INTEGER NOT NULL DEFAULT 0"),
    ("relay_jobs", "kind", "TEXT NOT NULL DEFAULT 'admin'"),
    ("relay_jobs", "meta", "TEXT NOT NULL DEFAULT '{}'"),
    ("relay_jobs", "ready_at", "REAL"),
    # src/prm's 大脑 (PRM_PLAN=on, 2026-12-02): a draft job held for its burst's plan (``hold`` / ``release``); NULL:
    # not held.  ``append_pending`` never touches it (her later line re-times ``ready_at``, never the hold)
    ("relay_jobs", "held_until", "REAL"),
)


class RelayStore:
    def __init__(self, path: str | Path = "data/claude_relay.db"):
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        # What is replaced or deleted is overwritten with zeros, not left in free pages: a 抖音百应 inbox answer holds the
        # creators' words and contact numbers in full until the bot replaces it with its summary (replace_result).
        self._conn.execute("PRAGMA secure_delete = ON")
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(_SCHEMA)
            for table, column, kind in _ADDED_COLUMNS:  # a database from before these columns
                columns = {r["name"] for r in self._conn.execute(f"PRAGMA table_info({table})")}
                if column not in columns:
                    self._conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    @contextmanager
    def _tx(self):
        """The lock, and a rollback when what is done under it fails before its error goes on: a write cut off (its
        commit refused: the database busy, the disk full) leaves no open transaction behind that the next write's
        commit would make real (a job its caller was told could not be queued, handed to the Mac all the same)."""
        with self._lock:
            try:
                yield
            except BaseException:
                try:
                    self._conn.rollback()
                except Exception:
                    logger.exception("CLAUDE_RELAY: a write that failed could not be rolled back")
                raise

    # ── from WeChat ───────────────────────────────────────────────────────

    def add(self, chat_id: str, sender_id: str, text: str, project: str = "",
            now: Optional[float] = None, files: tuple = (), *, kind: str = ADMIN,
            meta: Optional[dict] = None, ready_at: Optional[float] = None,
            input_closed: bool = False) -> int:
        """Queue a job; ``files`` (``(name, path, size)``) go with it in the same transaction,
        so a worker never takes the job without them.  ``ready_at``: not handed out before.
        ``input_closed``: no later message joins it (a job the worker does without the model)."""
        if kind not in KINDS:
            raise ValueError(f"unknown job kind {kind!r}")
        with self._tx():
            cur = self._conn.execute(
                "INSERT INTO relay_jobs (chat_id, sender_id, text, project, status, created_at, kind, meta,"
                " ready_at, input_closed) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)",
                (chat_id, sender_id, text, project, time.time() if now is None else now, kind,
                 json.dumps(meta or {}, ensure_ascii=False), ready_at, int(bool(input_closed))),
            )
            job_id = int(cur.lastrowid)
            self._conn.executemany(
                "INSERT INTO relay_files (job_id, name, path, size) VALUES (?, ?, ?, ?)",
                [(job_id, name, path, int(size)) for name, path, size in files],
            )
            self._conn.commit()
            return job_id

    def append_pending(self, chat_id: str, kind: str, text: str, files: tuple = (),
                       ready_at: Optional[float] = None,
                       meta: Optional[Callable[[dict], dict]] = None) -> Optional[int]:
        """Add ``text`` (and ``files``) to this chat's newest job of ``kind`` that no worker
        has taken yet, and hold it until ``ready_at``; None when there is no such job.
        ``meta``: the job's meta becomes ``meta(its meta)`` in the same step (src/prm's
        PRM_GROUP_SETTLE_SEC: what a later line of hers would have told a job of its own).

        One step under the lock: the job is either still queued and gets the text, or a
        worker took it first and the caller makes a follow-up or a new job instead.
        """
        with self._tx():
            row = self._conn.execute(
                "SELECT id, text, meta FROM relay_jobs WHERE chat_id = ? AND kind = ? AND status = 'pending'"
                " AND input_closed = 0 ORDER BY id DESC LIMIT 1", (chat_id, kind),
            ).fetchone()
            if row is None:
                return None
            joined = f"{row['text']}\n{text}" if row["text"] and text else (row["text"] or text)
            if meta is None:
                self._conn.execute("UPDATE relay_jobs SET text = ?, ready_at = ? WHERE id = ?",
                                   (joined, ready_at, row["id"]))
            else:
                self._conn.execute("UPDATE relay_jobs SET text = ?, ready_at = ?, meta = ? WHERE id = ?",
                                   (joined, ready_at, json.dumps(meta(_meta_of(row["meta"])), ensure_ascii=False),
                                    row["id"]))
            self._conn.executemany(
                "INSERT INTO relay_files (job_id, name, path, size) VALUES (?, ?, ?, ?)",
                [(row["id"], name, path, int(size)) for name, path, size in files],
            )
            self._conn.commit()
            return int(row["id"])

    def edit_pending_meta(self, job_id: int, edit: Callable[[dict], Optional[dict]], files: tuple = ()) -> bool:
        """The meta of a job no worker has taken yet becomes ``edit(its meta)`` (None: left as it is), in one step
        under the lock (src/prm's PRM_GROUP_SETTLE_SEC: a group's lines said while her job waits for a quiet moment).
        ``files`` (``(name, path, size)``; src/prm's PRM_RECORD_PICTURES: a record's pictures for a queued 开场白) go
        with the job in the same step, only when its meta changed.  True when it changed; False when a worker took the
        job first (or it is gone)."""
        with self._tx():
            row = self._conn.execute("SELECT meta FROM relay_jobs WHERE id = ? AND status = 'pending'",
                                     (int(job_id),)).fetchone()
            if row is None:
                return False
            new = edit(_meta_of(row["meta"]))
            if new is None:
                return False
            self._conn.execute("UPDATE relay_jobs SET meta = ? WHERE id = ? AND status = 'pending'",
                               (json.dumps(new, ensure_ascii=False), int(job_id)))
            if files:
                self._conn.executemany(
                    "INSERT INTO relay_files (job_id, name, path, size) VALUES (?, ?, ?, ?)",
                    [(int(job_id), name, path, int(size)) for name, path, size in files],
                )
            self._conn.commit()
            return True

    def _pending_with(self, chat_id: str, kind: str, part: str):
        """(under the lock) The newest job of ``kind`` in this chat no worker has taken yet whose text has ``part``."""
        rows = self._conn.execute(
            "SELECT id, text, ready_at FROM relay_jobs WHERE chat_id = ? AND kind = ? AND status = 'pending'"
            " ORDER BY id DESC", (chat_id, kind),
        ).fetchall()
        return next((row for row in rows if part and part in (row["text"] or "")), None)

    def hold_pending(self, chat_id: str, kind: str, part: str, until: float) -> Optional[int]:
        """This chat's newest job of ``kind`` no worker has taken yet whose text has ``part`` is handed out no sooner than
        ``until`` (its ``ready_at`` only ever later here); its id, None when there is no such job (a worker took it).
        src/prm's 卡片上的运单号: a courier card's job waits while the card's picture is not on this PC yet."""
        with self._tx():
            row = self._pending_with(chat_id, kind, part)
            if row is None:
                return None
            if row["ready_at"] is None or float(row["ready_at"]) < float(until):
                self._conn.execute("UPDATE relay_jobs SET ready_at = ? WHERE id = ? AND status = 'pending'",
                                   (float(until), row["id"]))
                self._conn.commit()
            return int(row["id"])

    def edit_pending_text(self, chat_id: str, kind: str, old: str, new: str,
                          ready_at: Optional[float] = None) -> Optional[int]:
        """In this chat's newest job of ``kind`` no worker has taken yet whose text has ``old``, the first ``old``
        becomes ``new``, and it is handed out from ``ready_at`` on (when given); its id, None when there is no such job
        (a worker took it first).  One step under the lock.  src/prm's 卡片上的运单号: the card's line once its picture
        came and its waybill was read off it."""
        with self._tx():
            row = self._pending_with(chat_id, kind, old)
            if row is None:
                return None
            text = (row["text"] or "").replace(old, new, 1)
            if ready_at is None:
                self._conn.execute("UPDATE relay_jobs SET text = ? WHERE id = ? AND status = 'pending'",
                                   (text, row["id"]))
            else:
                self._conn.execute("UPDATE relay_jobs SET text = ?, ready_at = ? WHERE id = ? AND status = 'pending'",
                                   (text, float(ready_at), row["id"]))
            self._conn.commit()
            return int(row["id"])

    def rewrite_pending(self, chat_id: str, kind: str, part: str,
                        rewrite: Callable[[str], str]) -> Optional[tuple]:
        """In this chat's newest job of ``kind`` no worker has taken yet whose text has ``part``, the text becomes
        ``rewrite(its text)``; ``(its id, the new text)``, None when there is no such job (a worker took it first).  One
        step under the lock.  src/prm's 撤回 (src/prm/recall_drop.py): the line she took back goes out of the job."""
        with self._tx():
            row = self._pending_with(chat_id, kind, part)
            if row is None:
                return None
            text = str(rewrite(row["text"] or ""))
            self._conn.execute("UPDATE relay_jobs SET text = ? WHERE id = ? AND status = 'pending'", (text, row["id"]))
            self._conn.commit()
            return int(row["id"]), text

    def hold(self, job_id: int, until: float) -> bool:
        """src/prm's 大脑 (PRM_PLAN=on, 2026-12-02): a job no worker has taken yet is not handed out before ``until``,
        whatever its ``ready_at`` says (a later line joining it re-times ``ready_at`` only), until ``release``; the hold
        only ever later here.  ``until`` is the last resort: the bot releases it sooner.  True when held; False when a
        worker took it first (or it is gone)."""
        with self._tx():
            cur = self._conn.execute(
                "UPDATE relay_jobs SET held_until = MAX(COALESCE(held_until, 0), ?) WHERE id = ? AND status = 'pending'",
                (float(until), int(job_id)))
            self._conn.commit()
            return cur.rowcount == 1

    def release(self, job_id: int, edit: Optional[Callable[[dict], Optional[dict]]] = None) -> bool:
        """A held job (``hold``) may be handed out again; its meta becomes ``edit(its meta)`` in the same step (None:
        left as it is).  True when it was still queued; False when a worker took it first (or it is gone)."""
        with self._tx():
            row = self._conn.execute("SELECT meta FROM relay_jobs WHERE id = ? AND status = 'pending'",
                                     (int(job_id),)).fetchone()
            if row is None:
                return False
            new = edit(_meta_of(row["meta"])) if edit is not None else None
            if new is None:
                self._conn.execute("UPDATE relay_jobs SET held_until = NULL WHERE id = ?", (int(job_id),))
            else:
                self._conn.execute("UPDATE relay_jobs SET held_until = NULL, meta = ? WHERE id = ?",
                                   (json.dumps(new, ensure_ascii=False), int(job_id)))
            self._conn.commit()
            return True

    def held(self) -> list[int]:
        """The queued jobs held now (``hold``), oldest first."""
        with self._tx():
            rows = self._conn.execute("SELECT id FROM relay_jobs WHERE held_until IS NOT NULL AND status = 'pending'"
                                      " ORDER BY id").fetchall()
        return [int(r["id"]) for r in rows]

    def get(self, job_id: int) -> Optional[dict]:
        with self._tx():
            row = self._conn.execute("SELECT * FROM relay_jobs WHERE id = ?", (job_id,)).fetchone()
        return dict(row) if row else None

    def job_with_key(self, key: str) -> Optional[dict]:
        """The newest job whose ``meta.key`` is ``key`` (an approved platform execution's approval key, src/prm), or
        None.  On this connection, so a job written but not committed yet is found too (the next commit would make it
        real)."""
        key = str(key or "")
        if not key:
            return None
        with self._tx():
            rows = self._conn.execute("SELECT * FROM relay_jobs WHERE instr(meta, ?) > 0 ORDER BY id DESC",
                                      (key,)).fetchall()
        for row in rows:
            try:
                meta = json.loads(row["meta"] or "{}")
            except ValueError:
                continue
            if isinstance(meta, dict) and str(meta.get("key") or "") == key:
                return dict(row)
        return None

    def recent(self, chat_id: str, limit: int = 5) -> list[dict]:
        with self._tx():
            rows = self._conn.execute(
                "SELECT * FROM relay_jobs WHERE chat_id = ? ORDER BY id DESC LIMIT ?",
                (chat_id, limit),
            ).fetchall()
        return [dict(r) for r in rows]

    def list_jobs(self, limit: int = 30) -> list[dict]:
        """The newest jobs of every chat (the console's task list)."""
        with self._tx():
            rows = self._conn.execute(
                "SELECT * FROM relay_jobs ORDER BY id DESC LIMIT ?", (int(limit),)
            ).fetchall()
        return [dict(r) for r in rows]

    def counts(self) -> dict:
        """How many jobs are in each state."""
        with self._tx():
            rows = self._conn.execute(
                "SELECT status, COUNT(*) AS n FROM relay_jobs GROUP BY status"
            ).fetchall()
        return {r["status"]: int(r["n"]) for r in rows}

    def pending_before(self, job_id: int) -> int:
        """Jobs that will run before this one (queued earlier or running now)."""
        with self._tx():
            row = self._conn.execute(
                "SELECT COUNT(*) FROM relay_jobs WHERE id < ? AND status IN ('pending', 'running')",
                (job_id,),
            ).fetchone()
        return int(row[0])

    def latest_open(self, chat_id: str, drafts_only: bool = False, system: Optional[bool] = None) -> Optional[dict]:
        """The chat's newest queued or running job; ``drafts_only``: not one the worker does
        without the model (a ``meta.op`` job: a clean-up, a platform preview or execution);
        ``system``: True only the PRM's own next steps (``meta.system_note``), False none of them."""
        lane = "" if system is None else (" AND meta LIKE '%\"system_note\":%'" if system
                                          else " AND meta NOT LIKE '%\"system_note\":%'")
        with self._tx():
            row = self._conn.execute(
                "SELECT * FROM relay_jobs WHERE chat_id = ? AND status IN ('pending', 'running')"
                + (" AND meta NOT LIKE '%\"op\":%'" if drafts_only else "") + lane + " ORDER BY id DESC LIMIT 1",
                (chat_id,),
            ).fetchone()
        return dict(row) if row else None

    def cancel(self, job_id: int, now: Optional[float] = None) -> str:
        """Cancel a job: returns what happened ("cancelled", "requested", or its final state).

        A queued job is cancelled at once; a running one is asked to stop and
        the worker sees it in its next heartbeat.
        """
        now = time.time() if now is None else now
        with self._tx():
            row = self._conn.execute("SELECT status FROM relay_jobs WHERE id = ?", (job_id,)).fetchone()
            if row is None:
                return "missing"
            status = row["status"]
            if status == "pending":
                self._conn.execute(
                    "UPDATE relay_jobs SET status = 'cancelled', finished_at = ?, delivered = 1"
                    " WHERE id = ?", (now, job_id),
                )
                self._conn.commit()
                return "cancelled"
            if status == "running":
                self._conn.execute("UPDATE relay_jobs SET cancel_requested = 1 WHERE id = ?", (job_id,))
                self._conn.commit()
                return "requested"
            return status

    def cancel_if_pending(self, job_id: int, now: Optional[float] = None) -> bool:
        """Cancel a job only while no worker has taken it (True: cancelled).  A running job is
        left alone, without a cancel request: a platform write on the Mac is never interrupted."""
        now = time.time() if now is None else now
        with self._tx():
            cur = self._conn.execute(
                "UPDATE relay_jobs SET status = 'cancelled', finished_at = ?, delivered = 1"
                " WHERE id = ? AND status = 'pending'", (now, job_id),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def files(self, job_id: int) -> list[dict]:
        with self._tx():
            rows = self._conn.execute(
                "SELECT * FROM relay_files WHERE job_id = ? ORDER BY id", (job_id,)
            ).fetchall()
        return [dict(r) for r in rows]

    def file(self, job_id: int, file_id: int) -> Optional[dict]:
        with self._tx():
            row = self._conn.execute(
                "SELECT * FROM relay_files WHERE job_id = ? AND id = ?", (job_id, file_id)
            ).fetchone()
        return dict(row) if row else None

    # ── files a prm job's worker sends back ───────────────────────────────

    def add_outfile(self, job_id: int, name: str, path: str, size: int, sha256: str,
                    limit: int) -> Optional[int]:
        """Record a file the worker sent for a running ``prm`` job (None: not such a job,
        or it has ``limit`` files already)."""
        with self._tx():
            row = self._conn.execute("SELECT kind, status FROM relay_jobs WHERE id = ?", (job_id,)).fetchone()
            if row is None or row["kind"] not in OUTFILE_KINDS or row["status"] not in ("running", "lost"):
                return None
            count = self._conn.execute("SELECT COUNT(*) FROM relay_outfiles WHERE job_id = ?",
                                       (job_id,)).fetchone()[0]
            if count >= limit:
                return None
            cur = self._conn.execute(
                "INSERT INTO relay_outfiles (job_id, name, path, size, sha256) VALUES (?, ?, ?, ?, ?)",
                (job_id, name, path, int(size), sha256),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def outfiles(self, job_id: int) -> list[dict]:
        with self._tx():
            rows = self._conn.execute(
                "SELECT * FROM relay_outfiles WHERE job_id = ? ORDER BY id", (job_id,)
            ).fetchall()
        return [dict(r) for r in rows]

    def add_operator_file(self, job_id: int, name: str, path: str, size: int, sha256: str,
                          limit: int) -> Optional[int]:
        """Record a file the worker sent for the operators only (a running ``prm`` job's; None: not such a job, or it
        has ``limit`` of them already).  Not one of the job's outfiles: never a draft's attachment."""
        with self._tx():
            row = self._conn.execute("SELECT kind, status FROM relay_jobs WHERE id = ?", (job_id,)).fetchone()
            if row is None or row["kind"] != PRM or row["status"] not in ("running", "lost"):
                return None
            count = self._conn.execute("SELECT COUNT(*) FROM relay_operator_files WHERE job_id = ?",
                                       (job_id,)).fetchone()[0]
            if count >= limit:
                return None
            cur = self._conn.execute(
                "INSERT INTO relay_operator_files (job_id, name, path, size, sha256) VALUES (?, ?, ?, ?, ?)",
                (job_id, name, path, int(size), sha256),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def operator_files(self, job_id: Optional[int] = None) -> list[dict]:
        """The files a job's worker sent for the operators only, oldest first; every job's with ``job_id`` None (the
        30-day sweep of src/prm/draft_context.py goes by them)."""
        with self._tx():
            if job_id is None:
                rows = self._conn.execute("SELECT * FROM relay_operator_files ORDER BY id").fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM relay_operator_files WHERE job_id = ? ORDER BY id", (job_id,)
                ).fetchall()
        return [dict(r) for r in rows]

    def forget_operator_files(self, ids) -> int:
        """The rows of operator-only files that are gone (the sweep deleted them): no longer listed."""
        ids = [int(i) for i in ids or []]
        if not ids:
            return 0
        with self._tx():
            cur = self._conn.execute(f"DELETE FROM relay_operator_files WHERE id IN ({', '.join('?' * len(ids))})", ids)
            self._conn.commit()
            return cur.rowcount

    def rewrite_chat(self, chat_id: str, kind: str, rewrite) -> int:
        """Rewrite what the jobs of ``kind`` in this chat hold (their text, results, meta, follow-ups):
        the PRM clean-up of a creator's details (8.2; a platform job's meta carries its action).
        Returns how many rows changed."""
        changed = 0
        with self._tx():
            jobs = self._conn.execute(
                "SELECT id, text, result_text, result_json, meta FROM relay_jobs WHERE chat_id = ? AND kind = ?",
                (chat_id, kind),
            ).fetchall()
            for job in jobs:
                old = (job["text"] or "", job["result_text"] or "", job["result_json"] or "{}", job["meta"] or "{}")
                new = tuple(rewrite(value) for value in old)
                if new != old:
                    self._conn.execute("UPDATE relay_jobs SET text = ?, result_text = ?, result_json = ?, meta = ?"
                                       " WHERE id = ?", (*new, job["id"]))
                    changed += 1
                for row in self._conn.execute("SELECT id, text FROM relay_followups WHERE job_id = ?",
                                              (job["id"],)).fetchall():
                    text = rewrite(row["text"] or "")
                    if text != row["text"]:
                        self._conn.execute("UPDATE relay_followups SET text = ? WHERE id = ?", (text, row["id"]))
                        changed += 1
            self._conn.commit()
        return changed

    # ── follow-ups: what the person sends while their job runs ─────────────

    def add_followup(self, chat_id: str, text: str, now: float,
                     kind: str = ADMIN) -> Optional[tuple[int, int]]:
        """``(job_id, followup_id)`` when this chat has a running job of ``kind`` that still takes input."""
        with self._tx():
            row = self._conn.execute(
                "SELECT id FROM relay_jobs WHERE chat_id = ? AND kind = ? AND status = 'running'"
                " AND input_closed = 0 AND cancel_requested = 0 ORDER BY id DESC LIMIT 1", (chat_id, kind),
            ).fetchone()
            if row is None:
                return None
            cur = self._conn.execute(
                "INSERT INTO relay_followups (job_id, text, created_at) VALUES (?, ?, ?)",
                (row["id"], text, now),
            )
            self._conn.commit()
            return int(row["id"]), int(cur.lastrowid)

    def followups(self, job_id: int, after: int) -> Optional[list[dict]]:
        """Follow-ups past ``after`` (the worker has handed on everything up to it); None: no job."""
        with self._tx():
            if self._conn.execute("SELECT 1 FROM relay_jobs WHERE id = ?", (job_id,)).fetchone() is None:
                return None
            self._conn.execute("UPDATE relay_jobs SET input_upto = MAX(input_upto, ?) WHERE id = ?",
                               (int(after), job_id))
            rows = self._conn.execute(
                "SELECT id, text FROM relay_followups WHERE job_id = ? AND id > ? ORDER BY id",
                (job_id, int(after)),
            ).fetchall()
            self._conn.commit()
        return [dict(r) for r in rows]

    def close_input(self, job_id: int, upto: int) -> Optional[list[dict]]:
        """A turn ended and the worker has handed on everything up to ``upto``: the follow-ups
        past it, or (none left, or the job is being cancelled) ``[]`` and the job takes no
        more.  One step under the lock, so a message is either returned here or a new job."""
        with self._tx():
            job = self._conn.execute("SELECT cancel_requested FROM relay_jobs WHERE id = ?", (job_id,)).fetchone()
            if job is None:
                return None
            self._conn.execute("UPDATE relay_jobs SET input_upto = MAX(input_upto, ?) WHERE id = ?",
                               (int(upto), job_id))
            rows = [] if job["cancel_requested"] else self._conn.execute(
                "SELECT id, text FROM relay_followups WHERE job_id = ? AND id > ? ORDER BY id",
                (job_id, int(upto)),
            ).fetchall()
            if not rows:
                self._conn.execute("UPDATE relay_jobs SET input_closed = 1 WHERE id = ?", (job_id,))
            self._conn.commit()
        return [dict(r) for r in rows]

    def add_result_note(self, job_id: int, **fields) -> None:
        """Merge ``fields`` into the job's ``result_json`` (what the result message mentions)."""
        with self._tx():
            row = self._conn.execute("SELECT result_json FROM relay_jobs WHERE id = ?", (job_id,)).fetchone()
            if row is None:
                return
            try:
                data = json.loads(row["result_json"] or "{}")
            except ValueError:
                data = {}
            data.update(fields)
            self._conn.execute("UPDATE relay_jobs SET result_json = ? WHERE id = ?",
                               (json.dumps(data, ensure_ascii=False), job_id))
            self._conn.commit()

    def replace_result(self, job_id: int, text: str) -> bool:
        """Put ``text`` in place of a finished job's result (the PRM's 百应 inbox job: once its answer is handled,
        only a summary stays, not the creators' words as they wrote them).  True when the job is there."""
        with self._tx():
            cur = self._conn.execute("UPDATE relay_jobs SET result_text = ? WHERE id = ?", (str(text), job_id))
            self._conn.commit()
            return cur.rowcount == 1

    def replace_meta(self, job_id: int, meta: dict) -> bool:
        """Put ``meta`` in place of an ended job's (the PRM's 「做事」 jobs: once the answer is handled, the lines of a
        creator the bot sent the worker are not kept here, only a summary; ``replace_result`` for the answer).  A job
        still queued or running keeps its own (its worker needs it).  True when one was written."""
        with self._tx():
            cur = self._conn.execute("UPDATE relay_jobs SET meta = ? WHERE id = ? AND status NOT IN ('pending', 'running')",
                                     (json.dumps(meta if isinstance(meta, dict) else {}, ensure_ascii=False), job_id))
            self._conn.commit()
            return cur.rowcount == 1

    def take_leftovers(self, job_id: int) -> list[dict]:
        """Follow-ups the worker never handed on (the job ended first); they count as taken."""
        with self._tx():
            row = self._conn.execute("SELECT input_upto FROM relay_jobs WHERE id = ?", (job_id,)).fetchone()
            if row is None:
                return []
            rows = self._conn.execute(
                "SELECT id, text FROM relay_followups WHERE job_id = ? AND id > ? ORDER BY id",
                (job_id, row["input_upto"]),
            ).fetchall()
            self._conn.execute("UPDATE relay_jobs SET input_closed = 1, input_upto = MAX(input_upto, ?)"
                               " WHERE id = ?", (rows[-1]["id"] if rows else 0, job_id))
            self._conn.commit()
        return [dict(r) for r in rows]

    # ── approvals ─────────────────────────────────────────────────────────

    def add_ask(self, job_id: int, tool: str, detail: str, now: float, expires_at: float) -> Optional[int]:
        """A request of a running job (None: no such job, or it is not running)."""
        with self._tx():
            row = self._conn.execute("SELECT chat_id, status FROM relay_jobs WHERE id = ?", (job_id,)).fetchone()
            if row is None or row["status"] not in ("running", "lost"):
                return None
            cur = self._conn.execute(
                "INSERT INTO relay_asks (job_id, chat_id, tool, detail, created_at, expires_at)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (job_id, row["chat_id"], tool, detail, now, expires_at),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def get_ask(self, ask_id: int) -> Optional[dict]:
        with self._tx():
            row = self._conn.execute("SELECT * FROM relay_asks WHERE id = ?", (ask_id,)).fetchone()
        return dict(row) if row else None

    def pending_ask(self, chat_id: str, job_id: Optional[int] = None) -> Optional[dict]:
        """The newest request of this chat that waits for an answer (of job ``job_id`` when given)."""
        sql = "SELECT * FROM relay_asks WHERE chat_id = ? AND status = 'pending'"
        args: tuple = (chat_id,)
        if job_id is not None:
            sql += " AND job_id = ?"
            args += (job_id,)
        with self._tx():
            row = self._conn.execute(sql + " ORDER BY id DESC LIMIT 1", args).fetchone()
        return dict(row) if row else None

    def settle_ask(self, ask_id: int, status: str, now: float) -> bool:
        """Answer / expire / cancel a pending request; False when it was settled already."""
        with self._tx():
            cur = self._conn.execute(
                "UPDATE relay_asks SET status = ?, answered_at = ? WHERE id = ? AND status = 'pending'",
                (status, now, ask_id),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def unsent_asks(self) -> list[dict]:
        with self._tx():
            rows = self._conn.execute(
                "SELECT * FROM relay_asks WHERE status = 'pending' AND sent = 0 ORDER BY id"
            ).fetchall()
        return [dict(r) for r in rows]

    def mark_ask_sent(self, ask_id: int) -> None:
        with self._tx():
            self._conn.execute("UPDATE relay_asks SET sent = 1 WHERE id = ?", (ask_id,))
            self._conn.commit()

    def expire_asks(self, now: float) -> int:
        """Pending requests whose time is up become ``expired``; returns how many."""
        with self._tx():
            cur = self._conn.execute(
                "UPDATE relay_asks SET status = 'expired', answered_at = ? WHERE status = 'pending' AND expires_at < ?",
                (now, now),
            )
            self._conn.commit()
            return cur.rowcount

    def expired_unnoted(self) -> list[dict]:
        """Expired requests WeChat was asked about but not yet told that they ran out."""
        with self._tx():
            rows = self._conn.execute(
                "SELECT * FROM relay_asks WHERE status = 'expired' AND sent = 1 AND noted = 0 ORDER BY id"
            ).fetchall()
        return [dict(r) for r in rows]

    def mark_ask_noted(self, ask_id: int) -> None:
        with self._tx():
            self._conn.execute("UPDATE relay_asks SET noted = 1 WHERE id = ?", (ask_id,))
            self._conn.commit()

    def cancel_asks(self, job_id: int, now: float) -> int:
        """The job ended or was cancelled: its open requests are ``cancelled``."""
        with self._tx():
            cur = self._conn.execute(
                "UPDATE relay_asks SET status = 'cancelled', answered_at = ? WHERE job_id = ? AND status = 'pending'",
                (now, job_id),
            )
            self._conn.commit()
            return cur.rowcount

    def current_project(self, chat_id: str) -> str:
        """The project later tasks of this chat run in ("" = the Mac's default)."""
        with self._tx():
            row = self._conn.execute(
                "SELECT project FROM relay_sessions WHERE chat_id = ?", (chat_id,)
            ).fetchone()
        return str(row["project"]) if row else ""

    def set_project(self, chat_id: str, project: str, now: Optional[float] = None) -> None:
        """Switch the chat to ``project``; the next task starts a new Claude session there."""
        with self._tx():
            self._conn.execute(
                "INSERT INTO relay_sessions (chat_id, session_id, updated_at, project) VALUES (?, NULL, ?, ?)"
                " ON CONFLICT(chat_id) DO UPDATE SET session_id = NULL, updated_at = excluded.updated_at,"
                " project = excluded.project",
                (chat_id, time.time() if now is None else now, project),
            )
            self._conn.commit()

    def reset_session(self, chat_id: str, now: Optional[float] = None) -> None:
        with self._tx():
            self._conn.execute(
                "INSERT INTO relay_sessions (chat_id, session_id, updated_at) VALUES (?, NULL, ?)"
                " ON CONFLICT(chat_id) DO UPDATE SET session_id = NULL, updated_at = excluded.updated_at",
                (chat_id, time.time() if now is None else now),
            )
            self._conn.commit()

    # ── from the worker ───────────────────────────────────────────────────

    def claim_next(self, now: Optional[float] = None, kinds: tuple = (ADMIN,)) -> Optional[dict]:
        """Hand the oldest queued job of one of ``kinds`` that is ready to a worker.

        The Claude session is looked up now, not when the job was queued: the
        worker runs one job at a time, so a follow-up queued behind another job
        of the same chat continues the session that job just left.  Only ``admin``
        jobs have sessions; a ``prm`` job always starts afresh.
        """
        now = time.time() if now is None else now
        kinds = tuple(k for k in kinds if k in KINDS)
        if not kinds:
            return None
        with self._tx():
            row = self._conn.execute(
                "SELECT * FROM relay_jobs WHERE status = 'pending' AND kind IN"
                f" ({', '.join('?' * len(kinds))}) AND (ready_at IS NULL OR ready_at <= ?)"
                " AND (held_until IS NULL OR held_until <= ?)"
                " ORDER BY id LIMIT 1", (*kinds, now, now),
            ).fetchone()
            if row is None:
                return None
            session = self._conn.execute(
                "SELECT session_id FROM relay_sessions WHERE chat_id = ?",
                (session_key(row["kind"], row["chat_id"]),)
            ).fetchone() if row["kind"] in SESSION_KINDS else None
            session_id = session["session_id"] if session else None
            self._conn.execute(
                "UPDATE relay_jobs SET status = 'running', claimed_at = ?, heartbeat_at = ?,"
                " session_id = ? WHERE id = ?",
                (now, now, session_id, row["id"]),
            )
            self._conn.commit()
            job = dict(row)
        job.update(status="running", claimed_at=now, heartbeat_at=now, session_id=session_id)
        return job

    def has_pending(self) -> bool:
        with self._tx():
            return self._conn.execute(
                "SELECT 1 FROM relay_jobs WHERE status = 'pending' LIMIT 1"
            ).fetchone() is not None

    def heartbeat(self, job_id: int, now: Optional[float] = None,
                  progress: Optional[dict] = None) -> Optional[dict]:
        """Note that the worker is alive; returns ``{"cancel": bool}``, or None for an unknown job.

        A job marked lost while the worker was unreachable is running again: its 失联 notice is
        not owed any more (``delivered``; it used to stay owed, and the next round "delivered" the
        running job as "#N running").
        ``progress`` (``{"steps", "doing", "plan"}``) replaces the last one when given.
        """
        now = time.time() if now is None else now
        with self._tx():
            row = self._conn.execute(
                "SELECT status, cancel_requested FROM relay_jobs WHERE id = ?", (job_id,)
            ).fetchone()
            if row is None:
                return None
            if row["status"] == "lost":
                self._conn.execute(
                    "UPDATE relay_jobs SET status = 'running', heartbeat_at = ?, delivered = 1 WHERE id = ?",
                    (now, job_id),
                )
            elif row["status"] == "running":
                self._conn.execute(
                    "UPDATE relay_jobs SET status = 'running', heartbeat_at = ? WHERE id = ?",
                    (now, job_id),
                )
                if progress:
                    self._conn.execute(
                        "UPDATE relay_jobs SET progress = ? WHERE id = ?",
                        (json.dumps(progress, ensure_ascii=False), job_id),
                    )
            self._conn.commit()                        # (both: a lost job back to running is kept too)
            return {"cancel": bool(row["cancel_requested"]) or row["status"] == "cancelled"}

    def finish(self, job_id: int, *, ok: bool, text: str, session_id: str = "",
               payload: Optional[dict] = None, now: Optional[float] = None) -> Optional[bool]:
        """Take a worker's result.  True = taken, False = already finished, None = unknown job.

        Sending the same result twice is harmless (the second is not taken).
        """
        now = time.time() if now is None else now
        with self._tx():
            row = self._conn.execute(
                "SELECT chat_id, status, cancel_requested, kind FROM relay_jobs WHERE id = ?", (job_id,)
            ).fetchone()
            if row is None:
                return None
            if row["status"] not in ("running", "lost"):
                return False
            if row["cancel_requested"]:
                status = "cancelled"
            else:
                status = "done" if ok else "failed"
            self._conn.execute(
                "UPDATE relay_jobs SET status = ?, finished_at = ?, result_text = ?, result_json = ?,"
                " delivered = 0 WHERE id = ?",
                (status, now, text, json.dumps(payload or {}, ensure_ascii=False), job_id),
            )
            if session_id and row["kind"] in SESSION_KINDS:   # a prm job never carries on a session
                self._conn.execute(
                    "INSERT INTO relay_sessions (chat_id, session_id, updated_at) VALUES (?, ?, ?)"
                    " ON CONFLICT(chat_id) DO UPDATE SET session_id = excluded.session_id,"
                    " updated_at = excluded.updated_at",
                    (session_key(row["kind"], row["chat_id"]), session_id, now),
                )
            self._conn.commit()
            return True

    # ── housekeeping ──────────────────────────────────────────────────────

    def mark_lost(self, older_than: float) -> list[int]:
        """Running jobs whose last heartbeat is before ``older_than`` become lost."""
        with self._tx():
            rows = self._conn.execute(
                "SELECT id FROM relay_jobs WHERE status = 'running' AND heartbeat_at < ?",
                (older_than,),
            ).fetchall()
            ids = [int(r["id"]) for r in rows]
            if ids:
                self._conn.executemany(
                    "UPDATE relay_jobs SET status = 'lost', delivered = 0 WHERE id = ?",
                    [(i,) for i in ids],
                )
                self._conn.commit()
        return ids

    def running(self) -> list[dict]:
        with self._tx():
            rows = self._conn.execute(
                "SELECT * FROM relay_jobs WHERE status = 'running' ORDER BY id"
            ).fetchall()
        return [dict(r) for r in rows]

    def note_progress_sent(self, job_id: int, line: str, now: Optional[float] = None) -> None:
        """WeChat was told that the job started (``line`` empty) or how far it is."""
        with self._tx():
            self._conn.execute(
                "UPDATE relay_jobs SET progress_sent_at = ?, progress_sent = ? WHERE id = ?",
                (time.time() if now is None else now, line, job_id),
            )
            self._conn.commit()

    def undelivered(self) -> list[dict]:
        """Jobs whose last state change WeChat (or their kind's handler) has not had: only final
        states (a running job is never a result to send)."""
        with self._tx():
            rows = self._conn.execute(
                "SELECT * FROM relay_jobs WHERE delivered = 0 AND status IN"
                f" ({', '.join('?' * len(FINAL_STATES))}) ORDER BY id", FINAL_STATES,
            ).fetchall()
        return [dict(r) for r in rows]

    def mark_delivered(self, job_id: int, status: str) -> None:
        """Only if the job is still in ``status`` (a later change needs its own message)."""
        with self._tx():
            self._conn.execute(
                "UPDATE relay_jobs SET delivered = 1 WHERE id = ? AND status = ?", (job_id, status),
            )
            self._conn.commit()
