"""Read-only desktop projections. Never load a proposal engine or a chat archive."""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import sqlite3
import subprocess
import time
from contextlib import closing, contextmanager
from datetime import datetime
from pathlib import Path

from src.agent import heartbeat_io
from .agent_supervisor import FLAGS, Problem, read, repository

MAX_AGE = 86400
PICTURES = {".png": (b"\x89PNG\r\n\x1a\n", "image/png"), ".jpg": (b"\xff\xd8\xff", "image/jpeg"),
            ".jpeg": (b"\xff\xd8\xff", "image/jpeg"), ".webp": (b"RIFF", "image/webp"), ".gif": (b"GIF8", "image/gif")}
STATE = {"proposed": "待确认", "approved": "已批准", "executing": "执行中", "unknown": "待核对",
         "done": "已完成", "failed": "未完成", "expired": "已过期", "cancelled": "已取消", "void": "已作废"}
SENSITIVE = re.compile(r"手机号|收件[：人]|收货|寄往|详细地址|街道|路.{0,12}号|[栋幢].{0,9}室|密码|密钥|"
                       r"password|bearer|token|secret|api[_-]?key|sk-|wxid_|[a-z]:[\\/]|\\\\|/(?:Users|home|tmp|var)/", re.I)


def safe(text):
    s = str(text or "").strip()
    if SENSITIVE.search(s):
        return "敏感信息已隐藏"
    s = re.sub(r"(?<!\d)(?:\+?86[ -]?)?1[3-9](?:[ -]?\d){9}(?!\d)", "（手机已隐藏）", s)
    return re.sub(r"(?i)(?:assets|outbox|inbox|workspace)[\\/]\S+|[A-Za-z0-9_-]{30,}", "（已隐藏）", s)


def array(value):
    try:
        result = json.loads(value)
        return result if isinstance(result, list) else []
    except (ValueError, TypeError, RecursionError):
        return []


@contextmanager
def db(path):
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", timeout=.25, uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only=ON")
        conn.execute("PRAGMA trusted_schema=OFF")
        yield conn


def active(home):
    with db(home / "agent.db") as conn:
        return conn.execute("SELECT count(DISTINCT bundle) FROM items WHERE state='proposed' AND created_at>=?",
                            (time.time() - MAX_AGE,)).fetchone()[0]


def operations(home):
    """P17 summaries recomputed from the same ledgers, no notices or follow-up writes."""
    now = time.time()
    today = datetime.fromtimestamp(now).date()
    start = datetime.fromisoformat(today.isoformat()).timestamp()
    try:
        with db(home / "dossiers.db") as conn:
            rows = conn.execute("""SELECT d.id, d.creator_id, c.name, d.stage, d.live_date, d.issues, d.next_action_at,
                                   d.updated_at, d.signed_at, d.live_at FROM deals d JOIN creators c
                                   ON c.id=d.creator_id WHERE c.merged_into IS NULL
                                   AND (d.stage!='closed' OR d.updated_at>=?) ORDER BY d.live_date,d.id""", (start,)).fetchall()
        plans = [r for r in rows if r["stage"] in ("scheduled", "pre_live_ready") and r["live_date"] >= str(today)]
        shows = [r for r in plans if r["live_date"] == str(today)]
        ready = sum(r["stage"] == "pre_live_ready" for r in shows)
        due = sum(0 < r["next_action_at"] <= now and r not in shows for r in rows)
        changes, signed, played = (sum(start <= (r[k] or 0) <= now for r in rows) for k in ("updated_at", "signed_at", "live_at"))
        risks = [dict(creator_id=r["creator_id"], name=safe(r["name"])[:12], date=r["live_date"], issue=safe(r["issues"] or "待巡检"))
                 for r in plans if r["stage"] != "pre_live_ready"]
        return dict(morning=f"今日待播 {len(shows)} 场，已就绪 {ready} 场，到期跟进 {due} 项",
                    evening=f"今日更新 {changes} 项合作，签收 {signed} 项，已播 {played} 场", risks=risks)
    except sqlite3.Error:
        return None


def cards(s):
    now = time.time()
    home = s.agent_home
    result = dict(waiting=[], recent=[], operations=operations(home), available=False)
    if not (home / "agent.db").is_file():
        return result
    with db(home / "agent.db") as conn:
        rows = conn.execute("""WITH groupset AS (
              SELECT bundle, max(updated_at) at, count(*) total,
              sum(CASE WHEN state='proposed' AND created_at>=? THEN 1 ELSE 0 END) pending
              FROM items GROUP BY bundle)
              SELECT g.*, (SELECT title FROM items i WHERE i.bundle=g.bundle ORDER BY n LIMIT 1) title
              FROM groupset g ORDER BY pending>0 DESC, at DESC""", (now - MAX_AGE,))
        for r in rows:
            if not r["pending"] and len(result["recent"]) >= 30:
                break
            result["waiting" if r["pending"] else "recent"].append({**dict(r), "title": safe(r["title"])})
    result["available"] = True
    return result


def roots(s):
    cfg = read(s.config_file)
    base = Path(s.repo)
    workspace = base / Path((cfg.get("agent") or {}).get("workspace") or s.agent_home / "workspace").expanduser()
    sheets = read(s.home / "assistant.json").get("sheets_dir")
    out = dict(outbox=workspace / "outbox", sheets=base / Path(sheets).expanduser() if sheets else s.home / "assistant/sheets")
    if cfg.get("prm_workspace"):
        out["assets"] = base / Path(cfg["prm_workspace"]).expanduser() / "assets"
    return out


def allowed(raw, dirs):
    if not isinstance(raw, str) or not raw or raw.startswith(("//", "\\\\")) or "\x00" in raw:
        return None
    p = Path(raw.replace("\\", "/"))
    if ".." in p.parts or p.suffix.lower() not in PICTURES:
        return None
    if not p.is_absolute():
        if len(p.parts) < 2 or p.parts[0] not in dirs:
            return None
        p = dirs[p.parts[0]].joinpath(*p.parts[1:])
    try:
        if any(":" in item for item in p.parts[1:]) or not p.is_file() or p.is_symlink():
            return None
        real = p.resolve(strict=True)
        if not any(real.is_relative_to(root.resolve()) and not root.is_symlink() for root in dirs.values()):
            return None
        return real
    except (ValueError, RuntimeError, OSError):
        return None


def detail(s, bundle):
    if not 0 < bundle < 2**63:
        raise LookupError()
    with db(s.agent_home / "agent.db") as conn:
        rows = conn.execute("""SELECT n,kind,title,lines,state,result,images,payload,created_at,updated_at
                               FROM items WHERE bundle=? ORDER BY n""", (bundle,)).fetchall()
    if not rows:
        raise LookupError()
    items, files, attachments = [], [], []
    dirs = roots(s)
    for r in rows:
        state = r["state"]
        if state == "proposed" and r["created_at"] < time.time() - MAX_AGE:
            state = "expired"
        items.append(dict(n=r["n"], title=safe(r["title"]), lines=[safe(x) for x in array(r["lines"])],
                          state=STATE.get(state, "请核对"), waiting=state == "proposed", result=safe(r["result"])))
        payload = json.loads(r["payload"])
        local = {}
        for f in payload.get("files") or []:
            if isinstance(f, dict) and isinstance(f.get("path"), str):
                local[f["path"]] = f.get("sha256")
                attachments.append(dict(item=r["n"], type=Path(f["path"]).suffix.lower()[1:9], size=f.get("size")))
        for name in array(r["images"]):
            if isinstance(name, str):
                local.setdefault(name, None)
        for name, digest in local.items():
            path = allowed(name, dirs)
            if path and not any(path == f[0] for f in files):
                files.append((path, digest, r["n"]))
    return dict(id=bundle, items=items, attachments=attachments,
                images=[dict(idx=i, item=f[2]) for i, f in enumerate(files)]), files


def asset(s, card, idx):
    if not re.fullmatch("[1-9][0-9]{0,17}", card) or not re.fullmatch("[0-9]{1,5}", idx):
        raise LookupError()
    files = detail(s, int(card))[1]
    path, digest, _ = files[int(idx)]
    magic, mime = PICTURES[path.suffix.lower()]
    with path.open("rb") as f:
        if os.fstat(f.fileno()).st_size > 32 * 1024**2 or not os.path.samestat(os.fstat(f.fileno()), path.stat()):
            raise LookupError()
        data = f.read(32 * 1024**2 + 1)
    if (len(data) > 32 * 1024**2 or not data.startswith(magic) or (mime == "image/webp" and data[8:12] != b"WEBP")
            or digest and hashlib.sha256(data).hexdigest() != digest):
        raise LookupError()
    return data, mime


def project(row, keys):
    if not isinstance(row, dict):
        return {}
    return {k: safe(v)[:160] if isinstance(v, str) else v for k in keys.split()
            if isinstance((v := row.get(k)), (str, bool)) or type(v) in (int, float) and abs(v) < 10**15 and math.isfinite(v)}


def traces(status, query):
    out = []
    for raw in (status.get("recent") or [])[:30]:
        row = project(raw, "id at chat_name kind card_id action_label summary elapsed_sec status badge model_calls tool_calls error_steps recovered_steps tokens_in tokens_out")
        row["spans"] = [project(x, "kind label tool offset_ms duration_ms ttft_ms think_ms first_tool_ms tokens_in tokens_out status reason")
                        for x in raw.get("spans", [])]
        if query.get("status", "all") not in ("", "all", row.get("status")):
            continue
        words = [row.get(k) for k in ("chat_name", "action_label", "summary")] + ["#" + str(row.get("card_id"))]
        words.extend(f"{x.get('label')} {x.get('tool')}" for x in row["spans"])
        if query.get("q", "").strip().casefold() in " ".join(map(str, words)).casefold():
            out.append(row)
    return out


def heartbeat(s):
    try:
        return heartbeat_io.read_snapshot(s.agent_home / "live_status.json")
    except (OSError, ValueError, RecursionError):
        return {}


def remember(s, data):
    with s.lock:
        for r in reversed(traces(data, {})):
            marker = (r.get("id"), r.get("at"))
            if marker not in s.seen and isinstance(marker[1], (int, float)) and 0 < marker[1] <= time.time() + 60:
                s.seen.append(marker)
                s.logs.append(time.strftime("%H:%M:%S", time.localtime(marker[1])) +
                              "  " + r.get("chat_name", "微信会话") + " · " + r.get("summary", "处理会话"))


def backup(s):
    directory = Path(os.environ.get("WEBOT_BACKUP_DIR") or s.home.parent / "webot-backups")
    item = read(directory / "last-backup.json")
    try:
        ok = item.get("ok") is True
        stamp = (item if ok else item.get("last_good") or {}).get("at")
        at = datetime.fromisoformat(stamp).timestamp() if stamp else 0
        if item:
            return dict(status="ok" if ok else "warn", label="备份完成" if ok else "最近备份未成功", last_at=at)
    except (ValueError, TypeError, OSError):
        pass
    return dict(status="unknown", label="暂无备份记录", last_at=0)


def opening(s):
    path = s.agent_home / "opening.json"
    try:
        row = json.loads(path.read_text(encoding="utf-8"))
        statuses = {key: value for key, value in row["statuses"].items()
                    if key in ("dy", "jst", "xhs", "site") and value in ("ok", "login_expired", "offline", "unconfigured")}
        checked_at = float(row["checked_at"])
        if not math.isfinite(checked_at):
            return {}
        return dict(statuses=statuses, checked_at=checked_at, synced_at=int(row["synced_at"]),
                    stale=row.get("stale") is not False)
    except (OSError, KeyError, AttributeError, ValueError, TypeError, OverflowError):
        return {}


def live(s):
    data, manager = heartbeat(s), s.status()
    remember(s, data)
    stamp = data.get("heartbeat_at") or 0
    fresh = (manager["state"] in ("running", "external_running") and data.get("state") == "running"
             and isinstance(stamp, (int, float)) and -2 <= time.time() - stamp <= 15)
    child = s.child
    if child and data.get("pid") != child.pid:
        fresh = False
    health = {k: project((data.get("health") or {}).get(k), "status label checked_at synced_at last_at")
              for k in ("jst", "dy", "xhs", "wx_shop", "hat_index", "site")}
    health["backup"] = backup(s)
    totals = project(data.get("today"), "looked cards auto_done errors error_steps recovered_steps requeues model_calls p95_sec tokens_total")
    if data.get("day") != time.strftime("%Y-%m-%d"):
        totals = {}
    try:
        totals["waiting_cards"] = active(s.agent_home)
        with db(s.agent_home / "agent.db") as conn:
            totals["done"] = conn.execute("SELECT count(DISTINCT bundle) FROM items WHERE state='done' AND updated_at>=?",
                                          (datetime.now().replace(hour=0, minute=0, second=0, microsecond=0).timestamp(),)).fetchone()[0]
    except sqlite3.Error:
        pass
    return dict(manager=manager, opening=opening(s), fresh=fresh, heartbeat_at=stamp, today=totals, health=health,
                mode=project(data.get("mode"), "autonomy quiet_active card_style"),
                gateway=project(data.get("gateway"), "ok last_poll_at"), stage=data.get("stage") if fresh else "",
                alerts=[safe(x) for x in data.get("alerts", [])] if fresh else [],
                active_jobs=[project(x, "id chat_name stage stage_label detail step step_total started_at")
                             for x in data.get("active_jobs", [])] if fresh else [],
                queued=[project(x, "chat_name reason wait_left_sec") for x in data.get("queued", [])] if fresh else [])


def upgrade(s):
    with s.lock:
        s.check_link()
        repo = Path(s.repo)
        result = dict(repo=bool(s.repo and repository(repo)), compatible=s.link["ok"], gateway=s.link["reason"],
                      configured=s.config_file.is_file(), changed=read(s.launcher, strict=True) != s.saved,
                      config_changed=s.original_config != s.config_stamp(),
                      overrides=[k for k in ("quiet_hours", "card_style") if k in s.saved],
                      revision="", behind=None, dirty=None)
        if not result["repo"] or not (repo / ".git").exists():
            return result

        def git(*args):
            return subprocess.run(["git", "--no-optional-locks", "-c", "core.fsmonitor=false", *args], cwd=repo,
                                  capture_output=True, text=True, timeout=3, check=True, creationflags=FLAGS).stdout.strip()
        try:
            result["revision"] = git("rev-parse", "--short", "HEAD")
            result["dirty"] = bool(git("status", "--porcelain", "--untracked-files=no"))
            result["behind"] = int(git("rev-list", "--count", "HEAD..origin/main"))
        except (subprocess.SubprocessError, OSError, ValueError):
            pass
        return result
