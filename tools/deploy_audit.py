"""Read-only local cutover evidence. Only summary counts are for forwarding.

Never import production config or open a store (their initializers write and migrate).
Compare logical content across SQLite backup, not page numbers, WAL or journal mode.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import sqlite3
import stat
import time
from collections import Counter
from contextlib import closing, contextmanager
from functools import wraps
from pathlib import Path

_DB = ("agent.db", "dossiers.db", "memory.db", "relay.db", "agent_events.db", "agent_send.db")
_REQUIRED = ("items", "creators", "memories", "relay_jobs", "agent_events", "agent_sends")
_COLUMNS = {
    "items": "id bundle n kind payload digest state key released record updated_at",
    "scheduled_sends": "id source state files deliver_at updated_at",
    "agent_events": "id ref kind who at created",
    "agent_sends": "send_id digest ref status done total",
    "relay_jobs": "id status kind delivered delivery_refused",
    "trust_levels": "unit phase reset_at",
    "photo_only": "version chat_ref",
}
# Columns read by wcdb_backend._confirmed_request, friend_followup and assistant.
_PRM = {
    "parties": ("id active", "wxid name", ""),
    "friend_adds": ("id party_id link_on_accept", "wxid source aweme_id nickname state reason candidate",
                    "requested_at linked_at"),
    "friend_add_attempts": ("id add_id", "kind reason", "at finished_at"),
    "creator_links": ("party_id", "platform account uid uid_source source", "created_at"),
}


class _Blocked(ValueError):
    pass


def _require(condition, message):
    if not condition:
        raise _Blocked(message)


def _safe(fn):
    @wraps(fn)
    def call(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except _Blocked:
            raise
        except Exception:
            # SQLite, JSON and filesystem exceptions can contain private values or paths.
            raise ValueError("部署核账失败，请在本机检查配置、路径、库结构和记录格式") from None
    return call


def _hash(value):
    return hashlib.sha256(repr(value).encode("utf-8")).hexdigest()


def _file(path, *, empty=False):
    info = path.lstat()
    _require(stat.S_ISREG(info.st_mode) and (empty or info.st_size) and not (
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT), "需要既有非空普通文件")
    return path.resolve(strict=True)


def _paths(home, relay_db):
    paths = [_file(home / "agent" / name) for name in _DB[:3]]
    paths += [_file(relay_db), *(_file(relay_db.with_name(name)) for name in _DB[4:])]
    _require(len({(p.stat().st_dev, p.stat().st_ino) for p in paths}) == 6, "六库必须彼此独立")
    return paths


@contextmanager
def _open(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("BEGIN")
        yield db


def _table(db, table):
    _require(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone(),
             "缺少必需数据表或表类型错误")
    if table in _COLUMNS:
        names = {r[1] for r in db.execute(f"PRAGMA table_info({table})")}
        _require(set(_COLUMNS[table].split()) <= names, "核账数据表缺少必要字段")


def _logical(db):
    _require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "六库完整性校验失败")
    h = hashlib.sha256()

    def add(row):
        h.update(repr(row).encode("utf-8") + b"\n")

    for pragma in ("application_id", "user_version"):
        add(db.execute("PRAGMA " + pragma).fetchone())
    for schema in db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name"):
        add(schema)
        if schema[0] != "table":
            continue
        name = '"' + schema[1].replace('"', '""') + '"'
        columns = db.execute("PRAGMA table_info(" + name + ")").fetchall()
        # A WITHOUT ROWID table is ordered by its primary key. Guard against rowid shadowing.
        hidden = next((key for key in ("rowid", "_rowid_", "oid")
                       if all(c[1].lower() != key for c in columns)), None)
        _require(hidden is not None, "无法确认数据库行标识")
        try:
            rows = db.execute(f"SELECT {hidden},* FROM {name} ORDER BY {hidden}")
        except sqlite3.OperationalError:
            pk = [str(c[0] + 1) for c in sorted(columns, key=lambda c: c[5]) if c[5]]
            _require(pk and re.search(r"\bWITHOUT\s+ROWID\b", schema[3], re.I), "无法确认数据库行顺序")
            rows = db.execute(f"SELECT * FROM {name} ORDER BY " + ",".join(pk))
        for row in rows:
            add(row)
    return h.hexdigest()


@_safe
def frozen(home: Path, relay_db: Path) -> dict:
    fingerprints = {}
    for name, path, table in zip(_DB, _paths(home, relay_db), _REQUIRED):
        with _open(path) as db:
            _table(db, table)
            fingerprints[name] = _logical(db)
    return fingerprints


def _json_object(raw):
    def unique(pairs):
        _require(len(pairs) == len(dict(pairs)), "配置或状态 JSON 存在重复字段")
        return dict(pairs)
    data = json.loads(raw, object_pairs_hook=unique)
    _require(isinstance(data, dict), "配置或状态格式错误")
    return data


def _json(path):
    return _json_object(_file(path).read_text("utf-8-sig"))


def _gateway_values(path):
    if path.suffix.lower() == ".json":
        pairs = _json(path).items()
    else:
        # Match the gateway's dotenv quoting rules without loading values into os.environ.
        from dotenv.parser import parse_stream
        with _file(path, empty=True).open(encoding="utf-8-sig") as stream:
            pairs = []
            for binding in parse_stream(stream):
                _require(not binding.error, "无法确认网关环境文件")
                pairs.append((binding.key, binding.value))
    values = {}
    for key, value in pairs:
        name = (key or "").upper()
        if name in ("PRM_DB", "CLAUDE_RELAY_DB"):
            _require(name not in values and isinstance(value, str) and "${" not in value,
                     "数据库配置存在重复、插值或歧义")
            values[name] = value.strip()
    return values


def _check_sources(config, root, local_env):
    """Mirror src/config.py's frozen app search. Unbound overrides cannot become trusted by discovery."""
    def env_path(key):
        raw = os.getenv(key, "").strip()
        if raw:
            path = Path(raw).expanduser()
            _require(path.is_absolute(), "环境配置路径须为绝对路径")
            return path

    def check(given, choices):
        actual = next((p for p in choices if p is not None and p.exists()), None)
        if actual:
            _require(given and _file(actual, empty=True) == _file(given, empty=True),
                     "配置清单遗漏或冲突，请核实实际环境文件")

    check(config, [env_path("WEBOT_ENV_FILE"), root / ".env" if root else None])
    local = [env_path("WEBOT_LOCAL_ENV_FILE")]
    for key in ("APPDATA", "LOCALAPPDATA"):
        directory = env_path(key)
        if directory:
            local.append(directory / "webot/.env.local")
    local.extend([Path.home() / ".webot/.env.local", root / ".env.local" if root else None])
    check(local_env, local)


def _business(paths, config, assistant, gateway_root, local_env):
    if config.suffix.lower() != ".json":
        _check_sources(config, gateway_root, local_env)
    base = _gateway_values(config)
    local = _gateway_values(local_env) if local_env is not None else {}

    def resolve(key, default):
        value = local.get(key) or base.get(key) or default
        _require(local.get(key) or key not in os.environ or os.environ[key].strip() == value,
                 "网关数据库路径存在环境覆盖冲突")
        path = Path(value)
        if not path.is_absolute():
            _require(gateway_root and gateway_root.is_absolute() and not path.anchor,
                     "相对数据库路径缺少已核实网关工作目录")
            path = gateway_root / path
        return _file(path)

    prm = resolve("PRM_DB", "data/prm.db")
    if config.suffix.lower() != ".json" or "CLAUDE_RELAY_DB" in base or local.get("CLAUDE_RELAY_DB"):
        _require(resolve("CLAUDE_RELAY_DB", "data/claude_relay.db") == paths[3], "网关中转主库路径冲突")
    bot = Path(_json(assistant)["bot_db"].strip()).expanduser()
    # Two hard links to one inode may have *different* WAL sidecars. Require the same canonical path.
    _require(bot.is_absolute() and _file(bot) == prm and not any(prm.samefile(p) for p in paths),
             "prm_db 和 bot_db 必须指向六库外的同一既有库")
    with _open(prm) as db:
        for name, fields in _PRM.items():
            _table(db, name)
            columns = db.execute(f"PRAGMA table_info({name})").fetchall()
            types = {row[1]: row[2].upper() for row in columns}
            key = [row[1] for row in sorted(columns, key=lambda row: row[5]) if row[5]]
            expected = ["party_id", "platform", "account"] if name == "creator_links" else ["id"]
            _require(key == expected and all(types.get(field) == kind
                     for kind, group in zip(("INTEGER", "TEXT", "REAL"), fields) for field in group.split()),
                     "关联业务库缺列、列类型或主键异常")
    info = prm.stat()
    return _hash((str(prm), info.st_dev, info.st_ino))


def _rows(db, table):
    _table(db, table)
    rows = db.execute(f'SELECT rowid AS _number,* FROM "{table}" ORDER BY rowid')
    rows.row_factory = sqlite3.Row
    return rows


def _states(db, table, field, allowed, summary, name):
    counts = Counter()
    for row in _rows(db, table):
        state = row[field]
        _require(state in allowed, table + " 存在在途任务或未识别状态")
        counts[state] += 1
        yield row
    summary[name] = dict(counts)


def _agent(db, records, summary, until):
    _require(not db.execute("SELECT 1 FROM inbox LIMIT 1").fetchone(), "助手有未处理的输入")
    items = records["items"] = {}
    used = set()
    states = ("proposed", "done", "failed", "unknown", "stale", "cancelled")
    for row in _states(db, "items", "state", states, summary, "items"):
        state, key = row["state"], row["key"]
        _require(row["digest"] and row["released"] in (0, 1), "提议记录异常")
        if key and state in ("done", "unknown"):
            _require(key not in used, "提议存在重复执行标识")
            used.add(key)
        _require(state != "proposed" or (not key and not row["released"]), "旧待批存在执行或解锁痕迹")
        items[str(row["id"])] = [state, _hash(tuple(row)), _hash(row["digest"])]
    schedules = records["schedules"] = {}
    for row in _states(db, "scheduled_sends", "state", ("pending", "sent", "cancelled", "failed"), summary, "schedules"):
        if row["state"] == "pending":
            _require(row["source"] == "operator_schedule" and math.isfinite(row["deliver_at"])
                     and row["deliver_at"] > until, "存在临近或自动待发预约")
        schedules[str(row["id"])] = _hash(tuple(row))
    records["trust"] = {_hash(row["unit"]): _hash(tuple(row))
                        for row in _states(db, "trust_levels", "phase", ("pending", "manual"), summary, "trust")}
    records["versions"] = {_hash(r["source"]): [int(r["version"]), _hash(r["marker"])] for r in _rows(db, "input_versions")}
    records["item_inputs"] = {str(r["item"]): [_hash(tuple(r)), sorted(map(_hash, json.loads(r["evidence"])))]
                              for r in _rows(db, "item_inputs")}
    records["sample_replies"] = {str(r["_number"]): [str(int(r["reply"])), str(int(r["ordering"]))]
                                 for r in _rows(db, "sample_replies")}
    for name in ("approval_log", "delegated_approvals", "delegated_schedules", "claim_inputs", "trust_attempts",
                 "trust_samples", "owner_scope", "wording_only", "photo_only"):
        records[name] = {str(r["_number"]): _hash(tuple(r)) for r in _rows(db, name)}


_EMPTY_INBOX = frozenset("conversations messages drafts recorded unmatched failed skipped invited contacts "
                         "others_contacts typed_contacts".split())
_POLL_INPUT = {
    # 17c8e57: PrmService.sweep_buyin, PageAlerts.sweep_login and _platform_heartbeat.
    "buyin_inbox": ("prm:buyin-inbox", "读抖音百应私信（精选联盟）", "读百应私信"),
    "login_check": ("prm:login-check", "看一眼抖店和千帆还登录着没有", "看抖店、千帆还登录着没有"),
}


def _prm_poll(row, now):
    """Recognize a pristine scheduled input or its completed, reduced empty result. Never a raw answer."""
    if row["kind"] != "prm" or row["status"] not in ("done", "pending"):
        return None
    try:
        meta = _json_object(row["meta"])
        op = meta.get("op")
        if op not in _POLL_INPUT:
            return None
        chat, text, doing = _POLL_INPUT[op]
        created = row["created_at"]
        # relay.submit(settle_sec=0) sets ready_at to created_at. The initial delivered=1
        # is a schema default, not a receipt. No PRM job carries a project or session.
        if not (row["id"] > 0 and row["chat_id"] == row["sender_id"] == chat and row["text"] == text
                and 0 < created <= now and row["ready_at"] == created and row["held_until"] is None
                and row["input_closed"] == 1 and row["input_upto"] == row["cancel_requested"] == 0
                and row["project"] == "" and row["session_id"] is None and row["delivered"] == 1
                and row["delivery_refused"] == 0 and row["progress_sent_at"] is None and row["progress_sent"] == ""):
            return None
        if op == "login_check":
            if meta != {"op": op}:
                return None
        else:
            # platforms.im_cursor accepts bounded opaque JSON, including null.
            if (set(meta) != {"op", "limit", "cursor"} or type(meta["limit"]) is not int or meta["limit"] != 50
                    or meta["cursor"] == ""):
                return None
            cursor = json.dumps(meta["cursor"], ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            if len(cursor) > 4000 or re.search(r"[\x00-\x1f\x7f\ud800-\udfff]", cursor):
                return None
        if row["status"] == "pending":
            if (row["claimed_at"] is row["heartbeat_at"] is row["finished_at"] is None and row["progress"] == "{}"
                    and row["result_text"] == "" and row["result_json"] == "{}"):
                return op
            return None
        if not created <= row["claimed_at"] <= row["heartbeat_at"] <= row["finished_at"] <= now:
            return None
        progress = _json_object(row["progress"])
        if progress and (progress != dict(steps=0, doing=doing, plan="") or type(progress["steps"]) is not int):
            return None
        answer = _json_object(row["result_text"])
        detail = _json_object(row["result_json"])
        seconds = detail.get("duration_s")
        if (set(detail) != {"duration_s"} or type(seconds) not in (int, float)
                or not math.isfinite(seconds) or seconds < 0):
            return None
        if op == "login_check":
            return op if answer == {"op": op, "platforms": {"dy": "ok", "xhs": "ok"}} else None
        counts = answer.get("summary")
        if (set(answer) == {"op", "stopped", "summary"} and answer["op"] == op
                and answer["stopped"] is None and isinstance(counts, dict) and counts.keys() == _EMPTY_INBOX
                and all(type(n) is int and n == 0 for n in counts.values())):
            return op
    except (IndexError, TypeError, ValueError, OverflowError, RecursionError):
        # Unknown or historical formats retain the default block on new jobs.
        return None


def _jobs(db, records, summary, waiting_since):
    _require(not db.execute("SELECT 1 FROM relay_asks WHERE status='pending' LIMIT 1").fetchone(),
             "中转库有待答复任务")
    now = time.time()
    states = ("done", "failed", "cancelled", "lost")
    if waiting_since is not None:
        _require(type(waiting_since) in (int, float) and 0 < waiting_since <= now, "PRM 暂停时间异常")
        states += ("pending",)
    linked = set()
    for table in ("relay_files", "relay_outfiles", "relay_operator_files", "relay_followups", "relay_asks"):
        _table(db, table)
        linked.update(r[0] for r in db.execute(f"SELECT job_id FROM {table}"))
    jobs = records["relay_jobs"] = {}
    polls, ops, waiting = {}, {}, {}
    delivery = summary["delivery_refused"] = dict(refused=0, backlog=0, delivered=0)
    by_kind = summary["delivery_by_kind"] = {kind: delivery.copy() for kind in ("prm", "admin")}
    for row in _states(db, "relay_jobs", "status", states, summary, "relay_jobs"):
        key = str(row["id"])
        op = None if row["id"] in linked else _prm_poll(row, now)
        if row["status"] == "pending":
            _require(op and row["created_at"] > waiting_since and op not in waiting.values(),
                     "中转库有未核实的待领任务")
            waiting[key] = op
            continue
        kind, delivered, refused = row["kind"], row["delivered"], row["delivery_refused"]
        _require(kind in ("prm", "admin") and delivered in (0, 1) and refused in (0, 1)
                 and (not refused or (kind == "admin" and not delivered)), "中转库投递分类冲突")
        bucket = "delivered" if delivered else ("refused" if refused else "backlog")
        delivery[bucket] += 1
        by_kind[kind][bucket] += 1
        jobs[key] = [bucket, _hash(tuple(row))]
        if op:
            polls[key], ops[key] = jobs[key][1], op
    _require(not delivery["backlog"], "中转库有待重投任务")
    if waiting_since is not None:
        summary["waiting_prm"] = summary["relay_jobs"].pop("pending", 0)
    return polls, ops, waiting


def _sends(db, records, summary):
    sends = records["sends"] = {}
    states = ("sent", "failed", "partial", "expired", "indeterminate")
    for row in _states(db, "agent_sends", "status", states, summary, "sends"):
        done, total = row["done"], row["total"]
        _require(row["send_id"] and row["digest"] and type(done) is type(total) is int and 0 <= done <= total and
                 (row["status"] != "sent" or done == total > 0), "发送回执不完整")
        ident = hashlib.sha256(row["send_id"].encode()).hexdigest()
        sends[ident] = [row["status"], _hash(row["digest"]), _hash(row["ref"]), done, total, _hash(tuple(row))]
    # Per-message receipts are logged *before* an attempt. Additional rows for the same
    # completed send cannot be explained by a matching count in agent_sends.
    receipts = records["receipts"] = {}
    for r in _rows(db, "agent_sent_messages"):
        key = hashlib.sha256(r["send_id"].encode()).hexdigest()
        _require(key in sends and math.isfinite(r["at"]), "发送明细无对应发送记录或时间异常")
        receipts[str(r["id"])] = [key, r["at"], _hash(tuple(r))]


def _events(db, home, records):
    watch = _json(home / "agent/watch.json")
    cursor, source = watch["cursor"], watch["source_id"]
    _require(re.fullmatch("[0-9a-f]{32}", source)
             and db.execute("SELECT id,uid FROM agent_source").fetchall() == [(1, source)], "网关事件来源不一致")
    _require(not (watch["recovery"] or watch["unchecked"] or watch["outbox"] or watch["ships_pending"]
                  or watch["pending"] or watch.get("recent")), "助手有待核实输入、待发或恢复任务")
    mode = watch["autonomy"].get("mode") or _json(home / "config.json").get("agent", {}).get("autonomy", {}).get("mode")
    _require(mode == "manual" and all(watch["auto"].get(key, False) is False for key in ("private", "group", "ack")),
             "助手授权非人工或自动开关未关闭")
    sequence = db.execute("SELECT seq FROM sqlite_sequence WHERE name='agent_events'").fetchone()
    last = sequence[0] if sequence else 0
    events = records["events"] = {}
    unread = 0
    for row in _rows(db, "agent_events"):
        ident = row["id"]
        _require(0 < ident <= last and math.isfinite(row["created"]), "事件序号或时间异常")
        unread += ident > cursor
        _require(row["who"] in ("other", "agent", "me", "system"), "事件来源类型异常")
        events[str(ident)] = [_hash(row["ref"]), row["created"], _hash(tuple(row)), row["who"]]
    _require(type(cursor) is int and 0 <= cursor <= last and unread == last - cursor, "游标越界或未读事件不完整")
    admin = watch["admin"]["ref"]
    _require(isinstance(admin, str) and admin, "缺少店主身份")
    return dict(source=hashlib.sha256(source.encode()).hexdigest(), cursor=cursor, last=last, admin=_hash(admin),
                watch=_hash((mode, watch["auto"], watch.get("gaps"), watch.get("lost"))))


def _ledger(home):
    root = home / "platform/ledger"
    _require(root.is_dir() and not root.is_symlink(), "缺少本机执行账目录")
    records = {}
    for path in root.rglob("*"):
        _require(not path.is_symlink(), "执行账目录含链接")
        if not path.is_dir():
            records[_hash(path.relative_to(root).as_posix())] = hashlib.sha256(path.read_bytes()).hexdigest()
    return records


def _dossiers(db, records):
    for table in ("creators", "facts", "links", "history"):
        items = records[table] = {}
        for row in _rows(db, table):
            creator = row["id"] if table == "creators" else row["creator_id"]
            ref = row["ref"] if "ref" in row.keys() else None
            items[str(row["_number"])] = [_hash(tuple(row)), _hash(creator), _hash(ref) if ref else None]


@_safe
def audit(home: Path, relay_db: Path, config: Path, assistant: Path, *,
          gateway_root: Path | None = None, local_env: Path | None = None, window: int = 600,
          waiting_since: float | None = None) -> dict:
    """Short, separate read transactions. Repeat at each boundary, especially after stopping writers."""
    _require(type(window) is int and window > 0, "必须提供正的预约保护时长")
    paths = _paths(home, relay_db)
    business = _business(paths, config, assistant, gateway_root, local_env)
    summary, records = {}, {}
    with _open(paths[0]) as db:
        _agent(db, records, summary, time.time() + window)
    with _open(paths[1]) as db:
        _dossiers(db, records)
    with _open(paths[2]) as db:
        records["memories"] = {str(r["id"]): [_hash(tuple(r)), _hash(r["chat_ref"])] for r in _rows(db, "memories")}
    with _open(paths[3]) as db:
        polls, ops, waiting = _jobs(db, records, summary, waiting_since)
    with _open(paths[4]) as db:
        result = _events(db, home, records)
    with _open(paths[5]) as db:
        _sends(db, records, summary)
    records["ledger"] = _ledger(home)
    summary["events"] = dict(cursor=result["cursor"], last=result["last"], unread=result["last"] - result["cursor"])
    summary["business_tables"] = list(_PRM)
    summary["counts"] = {name: len(rows) for name, rows in records.items()}
    return dict(result, business=business, summary=summary, records=records, prm_polls=polls,
                prm_poll_ops=ops, waiting_prm=waiting)


def _new_events(before, after):
    # Consumed events may age out at the gateway's seven-day retention boundary.
    old, new = before["records"]["events"], after["records"]["events"]
    expired = 0
    for ident, event in old.items():
        if ident not in new and int(ident) <= before["cursor"] and event[1] < time.time() - 7 * 86400:
            expired += 1
        else:
            _require(new.get(ident) == event, "历史事件丢失或变更")
    added = new.keys() - old.keys()
    _require(len(added) == after["last"] - before["last"] and all(int(i) > before["last"] for i in added),
             "新增事件序号不连续")
    refs = {row[0] for ident, row in new.items()
            if before["cursor"] < int(ident) <= after["cursor"] and row[3] != "agent"}
    if after["admin"] in refs:
        refs.add(_hash("owner"))
    return refs, len(added), expired


def _new_sends(old, new, refs, reviewed):
    added = new.keys() - old.keys()
    seen = {row[1] for row in old.values()}
    for ident in added:
        state, digest, ref, done, total, _ = new[ident]
        _require(digest not in seen, "疑似重复发送，停止并核对原回执")
        _require(state == "sent" and done == total > 0 and ref in refs, "新增发送来源或送达结果不明")
        seen.add(digest)
    _require(added == set(reviewed), "新增发送必须逐项与本机人工复核清单一致")
    return len(added)


def _check_receipts(old, new):
    # agent_send.NOTE_KEEP_SEC expires message text at 30 minutes.
    previous, current = old["receipts"], new["receipts"]
    for ident, row in previous.items():
        _require(row == current.get(ident) or (ident not in current and row[1] <= time.time() - 1800),
                 "发送明细发生漂移")
    counts = Counter(current[key][0] for key in current.keys() - previous.keys())
    _require(all(key not in old["sends"] and n <= new["sends"][key][3] for key, n in counts.items()),
             "旧发送出现新明细或发送次数异常")


@_safe
def compare(before: dict, after: dict, *, reviewed_sends=(), allow_prm_polls=False) -> dict:
    """A reviewed send is the SHA-256 of its send_id, never a count or a global waiver."""
    _require(all(before[k] == after[k] for k in ("source", "admin", "business", "watch")),
             "事件来源、业务库、授权或恢复状态有变")
    _require(before["cursor"] <= after["cursor"] and before["last"] <= after["last"], "网关事件或游标倒退")
    old, new = before["records"], after["records"]
    _require(old.keys() == new.keys(), "核账范围不一致")
    waiting, pending = before.get("waiting_prm", {}), after.get("waiting_prm", {})
    if waiting or pending:
        last = max(map(int, old["relay_jobs"]), default=0)
        finished = after.get("prm_poll_ops", {})
        _require(allow_prm_polls is True and all(int(i) > last for i in pending)
                 and all(pending.get(i, finished.get(i)) == op for i, op in waiting.items()),
                 "待领 PRM 轮询缺少原任务或来源异常")
    if allow_prm_polls is True:
        _require(before.get("prm_poll_ops", {}).items() <= after.get("prm_poll_ops", {}).items(),
                 "原 PRM 轮询新增附件或关联记录")
    refs, events, expired = _new_events(before, after)
    _check_receipts(old, new)
    creators = {row[1] for row in new["links"].values() if row[2] in refs}
    natural = {}
    for name, rows in old.items():
        if name in ("events", "versions", "receipts"):
            continue
        _require(all(new[name].get(k) == v for k, v in rows.items()),
                 "旧记录消失或漂移，请复核待批、历史未知、授权及回执")
        added = new[name].keys() - rows.keys()
        if not added or name == "sends":
            continue
        if name == "relay_jobs" and allow_prm_polls is True:
            polls = after.get("prm_polls", {})
            last = max(map(int, rows), default=0)
            _require(all(int(i) > last and i in polls and new[name][i] == ["delivered", polls[i]] for i in added),
                     "新增中转任务未能核实为空轮询")
        elif name == "items":
            for ident in added:
                state = new[name][ident][0]
                _require(state == "proposed", "新增执行、异常或非待批记录，需人工核清")
                _require(ident not in old["item_inputs"] and refs.intersection(new["item_inputs"][ident][1]),
                         "新增提议与新事件无法对应")
        elif name == "item_inputs":
            _require(added == new["items"].keys() - old["items"].keys(), "新增需求证据与提议不匹配")
        elif name in ("owner_scope", "wording_only", "photo_only"):
            _require(_hash("owner") in refs, "无新店主事件却有审批范围变更")
        elif name in ("creators", "facts", "links", "history"):
            for ident in added:
                _, creator, ref = new[name][ident]
                _require(ref in refs if ref else creator in creators, "新增档案无对应聊天事件")
        elif name == "memories":
            _require(all(new[name][i][1] in refs for i in added), "新增记忆无对应聊天事件")
        elif name == "sample_replies":
            proposed = new["items"].keys() - old["items"].keys()
            _require(all(new[name][i][0] in proposed and new[name][i][1] in new["items"] for i in added),
                     "新增寄样关联无对应提议")
        else:
            raise _Blocked("存在新增执行账、审批、授权、中转或定时任务")
        natural[name] = len(added)
    previous, current = old["versions"], new["versions"]
    _require(previous.keys() <= current.keys(), "原输入版本消失")
    changed = {key for key, value in current.items() if value != previous.get(key)}
    _require(changed <= refs and all(current[k][0] > previous.get(k, [0])[0] for k in changed),
             "输入版本变更无对应事件或发生回退")
    reviewed = _new_sends(old["sends"], new["sends"], refs, reviewed_sends)
    historical = Counter(value[0] for value in old["items"].values())
    return dict(new_events=events, expired_events=expired, cursor_delta=after["cursor"] - before["cursor"],
                new_records=natural, changed_inputs=len(changed), reviewed_sends=reviewed,
                old_proposed=historical["proposed"], old_unknown=historical["unknown"], old_failed=historical["failed"])
