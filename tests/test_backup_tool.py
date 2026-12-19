"""每天的备份（tools/backup/backup.py，2026-11-20）: one dated zip of what the production PC cannot make again, read
back, the newest kept, optionally copied and sent; the admin told only when it went wrong.

Temporary folders and temporary SQLite databases only (prm.db is made by the real PrmStore); every name, wxid and
number is made up.  The Windows paths (msvcrt's lock, no console window, tailscale.exe's place) are only modelled.
"""

import importlib.util
import io
import json
import os
import re
import shutil
import socket
import sqlite3
import stat
import subprocess
import sys
import threading
import time
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from portable_fs import make_link

from src.prm.store import PrmStore

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "tools" / "backup" / "backup.py"
BJT = timezone(timedelta(hours=8))
AT = datetime(2026, 11, 20, 4, 30, 0, tzinfo=BJT)
SECRET = "tok-" + "s" * 28                 # in the bot's .env: never printed
RELAY_SECRET = "relay-" + "r" * 26          # in the worker's config.json
KB_TEXT = "合作政策：佣金最多 25%，直播价 9 折"
CREATOR = "测试达人"


def load_tool():
    spec = importlib.util.spec_from_file_location("backup_tool", TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


tool = load_tool()


class Teller:
    def __init__(self, answer=(True, "")):
        self.texts, self.answer = [], answer

    def __call__(self, text):
        self.texts.append(text)
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


class Runner:
    def __init__(self, answer=(0, "")):
        self.calls, self.answer = [], answer

    def __call__(self, argv, timeout):
        self.calls.append((list(argv), timeout))
        return self.answer


def write(path: Path, text="", data=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    if data is not None:
        path.write_bytes(data)
    else:
        path.write_text(text, encoding="utf-8")
    return path


class World:
    """A production PC in a temporary folder: the bot's dist\\ (data\\prm.db, messages.db, .env), the business folder,
    ~/.claude-relay with everything the worker and the invite tool keep there, and the backup's settings."""

    def __init__(self, base: Path):
        self.base = base
        self.bot = base / "dist"
        self.data = self.bot / "data"
        self.relay = base / "relay-home"
        self.ws = base / "prm_workspace"
        self.dest = base / "backups"
        self.data.mkdir(parents=True)
        store = PrmStore(self.data / "prm.db")
        for i in range(3):
            store.add_party(f"wxid_test_{i}", f"{CREATOR}{i}")
        self.db_id = store.db_identity()["id"]
        store.close()
        conn = sqlite3.connect(str(self.data / "messages.db"))
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("CREATE TABLE a (n INTEGER)")
        conn.execute("CREATE TABLE b (n INTEGER)")
        conn.commit()
        conn.close()
        write(self.data / "bot.log", "a log line")
        write(self.data / "private_chat_names.json", json.dumps({"wxid_test_0": f"{CREATOR}0"}, ensure_ascii=False))
        write(self.data / "media_cache" / "x.bin", data=b"m" * 50)
        write(self.data / "notes.db", "")                   # (a .db that is no SQLite database)
        write(self.bot / ".env", f"CLAUDE_RELAY_TOKEN={SECRET}\nPRM_COPILOT=on\n")
        write(self.bot / "webot.exe", data=b"MZ")
        write(self.ws / "kb" / "合作政策.md", KB_TEXT)
        write(self.ws / "kb" / "货盘" / "款式表.md", "01 款")
        write(self.ws / "deals" / "1.md", f"# {CREATOR}0\n")
        write(self.ws / "deals" / "2.md", f"# {CREATOR}1\n")
        write(self.ws / "inbox" / "job-9" / "图片.jpg", data=b"\xff\xd8" + b"j" * 300)
        write(self.ws / "assets" / "brief.pdf", data=b"%PDF" + b"p" * 40)
        write(self.ws / "assets" / "products" / "dy-1.jpg", data=b"\xff\xd8" + b"q" * 1000)
        write(self.ws / "assets" / "products" / "dy-2.jpg", data=b"\xff\xd8" + b"q" * 500)
        write(self.ws / ".prm_db", self.db_id + "\n")
        write(self.ws / "笔记.txt", "随手记")
        write(self.relay / "config.json", json.dumps({"relay_url": "http://127.0.0.1:9", "token": RELAY_SECRET,
                                                      "prm_workspace": str(self.ws)}))
        write(self.relay / "handcards.json", "{}")
        write(self.relay / "token", RELAY_SECRET)
        write(self.relay / "deepseek.key", "sk-" + "d" * 30)
        write(self.relay / "worker-prm.log", "log")
        write(self.relay / "worker-prm.lock", "")
        write(self.relay / "logs" / "prm" / "job-1.log", "log")
        write(self.relay / "outbox-prm" / "1.json", "{}")
        write(self.relay / "peek" / "20261120-040000" / "01.jpg", data=b"\xff\xd8")
        inv = self.relay / "platform" / "creator-invites"
        write(inv / "invites.jsonl", '{"aweme": "test_aweme_1"}\n')
        write(inv / "plans" / "plan-20261120.json", "{}")
        write(inv / "plans" / "plan-20261120.csv", "a,b\r\n")
        write(inv / "day" / "report-20261120.md", "# 日报")
        write(inv / "portraits" / "portraits.json", "{}")
        for folder in ("work-20261120", "run-1", "picks-2", "follow-work", "brand-work"):
            write(inv / folder / "x.json", "{}")
        write(inv / "follow.log", "log")
        write(inv / "invites.lock", "")
        write(self.relay / "platform" / "ledger" / "actions.jsonl", "{}\n")
        write(self.relay / "platform" / "kb-backup" / "kb-20261119" / "合作政策.md", "旧版")
        write(self.relay / "platform" / "draft-context" / "photos.json", "{}")
        write(self.relay / "platform" / "sample-site" / "codes.json", "{}")
        write(self.relay / "platform" / "hat-index" / "entries.json", "{}")
        write(self.relay / "platform" / "hat-index" / "images" / "a.jpg", data=b"\xff\xd8" + b"h" * 2000)
        write(self.relay / "platform" / "win-pack" / "pack.zip", data=b"PK")
        write(self.relay / "platform" / "cli.lock", "")
        self.settings = {"bot_dir": str(self.bot), "relay_home": str(self.relay), "dest": str(self.dest), "keep": 3}

    def config(self, **over) -> str:
        path = self.base / "backup.json"
        values = dict(self.settings)
        values.update(over)
        values = {k: v for k, v in values.items() if v is not None}
        path.write_text(json.dumps(values, ensure_ascii=False), encoding="utf-8")
        return str(path)

    def run(self, *, teller=None, runner=None, finder=None, at=AT, command="run", **over):
        self.teller = teller if teller is not None else Teller()
        self.teller_paths = []
        out, err = io.StringIO(), io.StringIO()

        def teller_for(path):
            self.teller_paths.append(path)
            return self.teller

        kwargs = {}
        if runner is not None:
            kwargs["runner"] = runner
        if finder is not None:
            kwargs["finder"] = finder
        code = tool.main([command, "--config", self.config(**over)], teller_for=teller_for, now=lambda: at, out=out,
                         err=err, **kwargs)
        self.out, self.err = out.getvalue(), err.getvalue()
        return code

    def zips(self, folder=None):
        folder = Path(folder or self.dest)
        return sorted(n for n in os.listdir(folder) if n.endswith(".zip")) if folder.is_dir() else []

    def zip_path(self, n=-1):
        return self.dest / self.zips()[n]

    def status(self):
        return json.loads((self.dest / "last-backup.json").read_text(encoding="utf-8"))


@pytest.fixture
def world(tmp_path):
    return World(tmp_path)


def names_of(path):
    with zipfile.ZipFile(path) as zf:
        return sorted(zf.namelist())


def manifest_of(path):
    with zipfile.ZipFile(path) as zf:
        return json.loads(zf.read("MANIFEST.json").decode("utf-8"))


EXPECTED = sorted([
    "MANIFEST.json",
    "backup/config.json",
    "bot/.env",
    "bot/data/messages.db",
    "bot/data/private_chat_names.json",
    "bot/data/prm.db",
    "relay/config.json",
    "relay/handcards.json",
    "relay/platform/creator-invites/day/report-20261120.md",
    "relay/platform/creator-invites/invites.jsonl",
    "relay/platform/creator-invites/plans/plan-20261120.csv",
    "relay/platform/creator-invites/plans/plan-20261120.json",
    "relay/platform/creator-invites/portraits/portraits.json",
    "relay/platform/draft-context/photos.json",
    "relay/platform/kb-backup/kb-20261119/合作政策.md",
    "relay/platform/ledger/actions.jsonl",
    "relay/platform/sample-site/codes.json",
    "workspace/.prm_db",
    "workspace/assets/brief.pdf",
    "workspace/deals/1.md",
    "workspace/deals/2.md",
    "workspace/inbox/job-9/图片.jpg",
    "workspace/kb/合作政策.md",
    "workspace/kb/货盘/款式表.md",
])


# ── what goes in ────────────────────────────────────────────────────────────

def test_tool_commit_in_an_export_and_a_checkout(tmp_path):
    # Exercise both layouts even when the suite itself came from git archive.
    assert tool.tool_commit(tmp_path) == ""
    git = tmp_path / ".git"
    sha = "0123456789abcdef" * 2 + "01234567"
    write(git / "HEAD", "ref: refs/heads/main\n")
    write(git / "refs/heads/main", sha + "\n")
    assert tool.tool_commit(tmp_path) == sha[:12]
    write(git / "HEAD", sha + "\n")
    assert tool.tool_commit(tmp_path) == sha[:12]


def test_a_backup_holds_every_part_with_chinese_names_and_its_manifest_counts(world):
    assert world.run() == 0
    assert world.zips() == ["webot-backup-20261120-043000.zip"]
    path = world.zip_path()
    assert names_of(path) == EXPECTED
    with zipfile.ZipFile(path) as zf:
        assert zf.testzip() is None
        info = zf.getinfo("workspace/kb/合作政策.md")
        assert info.flag_bits & 0x800                      # the name is marked UTF-8
        assert zf.read("workspace/kb/合作政策.md").decode("utf-8") == KB_TEXT
        assert zf.read("workspace/.prm_db") == (world.ws / ".prm_db").read_bytes()
        assert zf.getinfo("workspace/inbox/job-9/图片.jpg").compress_type == zipfile.ZIP_STORED
    m = manifest_of(path)
    assert m["complete"] is True and m["problems"] == [] and m["zip"] == "webot-backup-20261120-043000.zip"
    assert m["created"] == "2026-11-20T04:30:00+08:00"
    assert m["host"] == socket.gethostname()
    if (ROOT / ".git").exists():  # checkout or linked worktree
        assert re.fullmatch(r"[0-9a-f]{12}", m["commit"])
    else:  # an exported source tree has no local HEAD
        assert m["commit"] == ""
    assert m["sources"] == {"bot_dir": str(world.bot), "workspace": str(world.ws), "relay_home": str(world.relay),
                            "config": str(world.base / "backup.json")}
    parts = {p["id"]: p for p in m["parts"]}
    assert parts["workspace/deals"]["files"] == 2
    assert parts["workspace/deals"]["bytes"] == sum(f.stat().st_size for f in (world.ws / "deals").iterdir())
    assert parts["workspace/kb"]["files"] == 2 and parts["workspace/inbox"]["files"] == 1
    assert parts["relay/platform/creator-invites"]["files"] == 5
    assert parts["bot/data"]["entries"] == ["bot/data/messages.db", "bot/data/prm.db"]
    assert parts["bot/data-json"]["entries"] == ["bot/data/private_chat_names.json"]
    assert all(p["present"] for p in m["parts"])
    assert m["totals"]["files"] == len(EXPECTED) - 1
    assert m["totals"]["bytes"] == sum(p["bytes"] for p in m["parts"])
    dbs = {d["name"]: d for d in m["databases"]}
    assert dbs["prm.db"]["integrity"] == "ok" and dbs["messages.db"]["integrity"] == "ok"
    assert dbs["prm.db"]["prm"] == {"deals": 3, "max_deal": 3, "parties": 3, "active_parties": 3, "max_party": 3,
                                    "db_id": world.db_id}
    assert "prm" not in dbs["messages.db"]
    assert m["prm_db_marker"] == "match"
    status = world.status()
    assert status["ok"] is True and status["complete"] is True and status["problems"] == []
    assert status["zip"] == "webot-backup-20261120-043000.zip" and status["bytes"] == path.stat().st_size
    assert status["sha256"] == tool.sha256_of(str(path))
    assert status["last_good"] == {"at": "2026-11-20T04:30:00+08:00", "zip": "webot-backup-20261120-043000.zip"}
    assert world.teller.texts == []                        # success tells nothing
    assert "校验通过" in world.out and "合作单 3 张（最大 3 号），达人 3 位（在用 3 位）" in world.out
    assert ".prm_db：和 prm.db 对得上" in world.out


def test_what_is_left_out_stays_out_and_the_manifest_says_why(world):
    assert world.run() == 0
    names = names_of(world.zip_path())
    for gone in ("products", "hat-index", "win-pack", "work-", "run-1", "picks-", "follow-work", "brand-work",
                 "follow.log", ".lock", "logs/", "outbox", "peek", "token", "deepseek", "bot.log", "media_cache",
                 "notes.db", "webot.exe", "笔记"):
        assert not [n for n in names if gone in n], gone
    left = {row["what"]: row for row in manifest_of(world.zip_path())["left_out"]}
    assert left["workspace/assets/products/"]["why"].startswith("商品图")
    assert (left["workspace/assets/products/"]["files"], left["workspace/assets/products/"]["bytes"]) == (2, 1504)
    assert left["relay/platform/hat-index/"]["why"].startswith("帽子图库") and left["relay/platform/hat-index/"]["files"] == 2
    assert left["relay/platform/win-pack/"]["why"].startswith("装机用的包")
    assert left["relay/platform/creator-invites/work-* run-* picks-* follow-work brand-work/"]["files"] == 5
    assert left["relay/platform/creator-invites/*.log"]["files"] == 1
    assert left["relay/platform/creator-invites/*.lock"]["files"] == 1
    assert left["relay/logs/"]["why"] == "日志" and left["relay/outbox-prm/"]["why"].startswith("worker 交给机器人")
    assert left["relay/peek/"]["why"].startswith("读聊天") and left["relay/token"]["why"].startswith("中转口令")
    assert left["relay/deepseek.key"]["why"].startswith("DeepSeek 密钥")
    assert left["relay/worker-prm.log"]["why"] == "日志" and left["relay/worker-prm.lock"]["why"] == "锁文件"
    assert left["relay/platform/cli.lock"]["why"] == "锁文件"
    assert left["bot/data/bot.log"]["why"] == "日志" and left["bot/data/media_cache/"]["why"] == "缓存"
    assert left["bot/data/notes.db"]["why"] == "不是 SQLite 数据库，不在备份清单里"
    assert left["workspace/笔记.txt"]["why"] == "不在备份清单里"
    assert "relay/backup.json" not in left                 # (the settings live outside relay_home here)


def test_a_link_inside_a_part_is_not_followed(world):
    outside = write(world.base / "elsewhere" / "secret.md", "外面的")
    make_link(world.ws / "kb" / "linked", outside.parent)
    make_link(world.ws / "deals" / "3.md", outside)
    assert world.run() == 0
    names = names_of(world.zip_path())
    assert not [n for n in names if "linked" in n or n.endswith("/3.md")]
    left = manifest_of(world.zip_path())["left_out"]
    assert any(row["why"].startswith("链接") for row in left)


def test_the_output_has_counts_and_sizes_only(world):
    write(world.ws / "deals" / "1.md", f"# {CREATOR}0 wxid_test_0 13800000001\n")
    assert world.run() == 0
    said = world.out + world.err + (world.dest / "last-backup.json").read_text(encoding="utf-8")
    for never in (SECRET, RELAY_SECRET, KB_TEXT, CREATOR, "wxid_test", "13800000001", "test_aweme"):
        assert never not in said, never
    manifest = json.dumps(manifest_of(world.zip_path()), ensure_ascii=False)
    for never in (SECRET, RELAY_SECRET, KB_TEXT, CREATOR, "wxid_test"):
        assert never not in manifest, never


@pytest.mark.skipif(os.name == "nt", reason="POSIX modes")
def test_the_zip_and_the_status_are_private(world):
    assert world.run() == 0
    assert stat.S_IMODE(world.zip_path().stat().st_mode) == 0o600
    assert stat.S_IMODE((world.dest / "last-backup.json").stat().st_mode) == 0o600
    assert stat.S_IMODE(world.dest.stat().st_mode) == 0o700


# ── the databases ───────────────────────────────────────────────────────────

def test_a_database_written_while_the_backup_runs_is_copied_consistent(world, monkeypatch):
    stop, errors, added = threading.Event(), [], {"parties": 0, "rows": 0}
    real_snapshot = tool.snapshot_db

    def snapshot_while_written(src, dst, **kw):            # (each snapshot starts while both writers are busy)
        seen, deadline = dict(added), time.time() + 5
        while (added["parties"] <= seen["parties"] or added["rows"] <= seen["rows"]) and time.time() < deadline:
            time.sleep(0.002)
        return real_snapshot(src, dst, **kw)

    monkeypatch.setattr(tool, "snapshot_db", snapshot_while_written)

    def prm_writer():
        store = PrmStore(world.data / "prm.db")          # (the bot's own code: rollback journal, 5 s busy timeout)
        try:
            i = 100
            while not stop.is_set():
                store.add_party(f"wxid_load_{i}", f"负载{i}")
                added["parties"] += 1
                i += 1
                time.sleep(0.001)
        except Exception as e:                             # pragma: no cover - the test fails on it
            errors.append(e)
        finally:
            store.close()

    def wal_writer():
        conn = sqlite3.connect(str(world.data / "messages.db"), timeout=5)
        try:
            n = 0
            while not stop.is_set():
                with conn:                                 # (one transaction: a row in a and one in b)
                    conn.execute("INSERT INTO a VALUES (?)", (n,))
                    conn.execute("INSERT INTO b VALUES (?)", (n,))
                n += 1
                added["rows"] = n
                time.sleep(0.0005)
        except Exception as e:                             # pragma: no cover
            errors.append(e)
        finally:
            conn.close()

    threads = [threading.Thread(target=prm_writer), threading.Thread(target=wal_writer)]
    for t in threads:
        t.start()
    deadline = time.time() + 10
    while (added["parties"] < 20 or added["rows"] < 50) and time.time() < deadline:
        time.sleep(0.01)
    before = dict(added)
    try:
        code = world.run()
    finally:
        after = dict(added)
        stop.set()
        for t in threads:
            t.join(10)
    assert not errors, errors
    assert code == 0, world.out
    assert after["parties"] > before["parties"] and after["rows"] > before["rows"]   # (they wrote meanwhile)
    unpacked = world.base / "unpacked"
    with zipfile.ZipFile(world.zip_path()) as zf:
        zf.extractall(str(unpacked), members=["bot/data/prm.db", "bot/data/messages.db"])
    conn = sqlite3.connect(str(unpacked / "bot" / "data" / "prm.db"))
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        parties = conn.execute("SELECT COUNT(*) FROM parties").fetchone()[0]
        deals = conn.execute("SELECT COUNT(*) FROM deals").fetchone()[0]
    finally:
        conn.close()
    assert parties == deals                                # each add_party is one transaction: never half of one
    assert 3 + before["parties"] <= parties <= 3 + after["parties"]
    prm = {d["name"]: d for d in manifest_of(world.zip_path())["databases"]}["prm.db"]["prm"]
    assert prm["deals"] == deals and prm["parties"] == parties
    conn = sqlite3.connect(str(unpacked / "bot" / "data" / "messages.db"))
    try:
        a, b = (conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("a", "b"))
    finally:
        conn.close()
    assert a == b and before["rows"] <= a <= after["rows"]


def test_a_wal_database_nobody_has_open_is_copied_too(world):
    for side in ("-wal", "-shm"):
        (world.data / ("messages.db" + side)).unlink(missing_ok=True)
    assert tool.snapshot_db(str(world.data / "messages.db"), str(world.base / "snap.db")) == ""
    assert tool.check_db(str(world.base / "snap.db"), prm=False) == {"integrity": "ok"}


def corrupt(path: Path):
    """A database whose index page is scrambled: it opens, the backup API copies it, integrity_check says no."""
    conn = sqlite3.connect(str(path))
    conn.execute("CREATE TABLE t (a TEXT)")
    conn.execute("CREATE INDEX i ON t (a)")
    conn.executemany("INSERT INTO t VALUES (?)", [(f"value-{i:06d}" * 3,) for i in range(3000)])
    conn.commit()
    root = conn.execute("SELECT rootpage FROM sqlite_master WHERE name = 'i'").fetchone()[0]
    size = conn.execute("PRAGMA page_size").fetchone()[0]
    conn.close()
    data = bytearray(path.read_bytes())
    for k in range((root - 1) * size + 100, root * size - 100):
        data[k] ^= 0x5A
    path.write_bytes(bytes(data))


def test_a_database_that_fails_its_integrity_check_is_a_failure_told_once(world):
    corrupt(world.data / "broken.db")
    assert world.run() == 1
    assert world.zips() == ["webot-backup-20261120-043000-partial.zip"]
    status = world.status()
    assert status["ok"] is False and status["complete"] is False
    assert "数据库 broken.db 完整性检查不通过" in status["problems"]
    assert world.teller.texts == ["备份没成功（11-20 04:30）：数据库 broken.db 完整性检查不通过。还没有成功过的备份，"
                                  "详情在 last-backup.json"]
    m = manifest_of(world.zip_path())
    assert m["complete"] is False
    broken = {d["name"]: d for d in m["databases"]}["broken.db"]
    assert broken["integrity"] != "ok" and "bot/data/broken.db" in names_of(world.zip_path())   # (kept: maybe saved)


def test_no_prm_db_in_the_data_folder_is_a_failure(world):
    (world.data / "prm.db").unlink()
    assert world.run() == 1
    assert "机器人的 data 里没有 prm.db（bot_dir 写对了吗？）" in world.status()["problems"]
    assert world.run(missing_ok=["bot/data/prm.db"], at=AT + timedelta(minutes=1)) == 0


# ── required and optional parts ─────────────────────────────────────────────

def test_a_missing_optional_part_is_fine_a_missing_required_one_is_not(world):
    (world.relay / "handcards.json").unlink()
    shutil.rmtree(world.ws / "inbox")
    shutil.rmtree(world.relay / "platform" / "kb-backup")
    (world.ws / ".prm_db").unlink()
    assert world.run() == 0
    parts = {p["id"]: p for p in manifest_of(world.zip_path())["parts"]}
    assert not parts["relay/handcards.json"]["present"] and not parts["workspace/inbox"]["present"]
    assert world.status()["prm_db_marker"] == "missing" and world.teller.texts == []
    shutil.rmtree(world.ws / "deals")
    later = AT + timedelta(days=1)
    assert world.run(at=later) == 1
    assert world.status()["problems"] == ["找不到案卷 deals"]
    assert world.teller.texts == ["备份没成功（11-21 04:30）：找不到案卷 deals。上次成功的是 11-20 04:30 的，"
                                  "详情在 last-backup.json"]
    assert world.zips() == ["webot-backup-20261120-043000.zip", "webot-backup-20261121-043000-partial.zip"]
    assert world.status()["last_good"] == {"at": "2026-11-20T04:30:00+08:00", "zip": "webot-backup-20261120-043000.zip"}
    assert world.run(at=later + timedelta(minutes=1), missing_ok=["workspace/deals"]) == 0


@pytest.mark.parametrize("gone, said", [
    (lambda w: (w.bot / ".env").unlink(), "找不到机器人设置 .env"),
    (lambda w: shutil.rmtree(w.relay / "platform" / "creator-invites"), "找不到邀约台账 creator-invites"),
    (lambda w: shutil.rmtree(w.relay / "platform" / "ledger"), "找不到平台执行台账 ledger"),
    (lambda w: shutil.rmtree(w.data), "找不到机器人数据库"),
    (lambda w: shutil.rmtree(w.ws / "kb"), "找不到知识库 kb"),
])
def test_each_required_part(world, gone, said):
    gone(world)
    assert world.run() == 1
    assert said in world.status()["problems"]
    assert len(world.teller.texts) == 1 and said in world.teller.texts[0]


def test_without_a_workspace_anywhere_it_says_so(world):
    write(world.relay / "config.json", json.dumps({"relay_url": "http://127.0.0.1:9"}))
    assert world.run() == 1
    assert world.status()["problems"][0] == ("不知道业务资料目录在哪：配置没写 workspace，worker 的 config.json 里也没有"
                                             " prm_workspace")
    assert world.run(workspace=str(world.ws), at=AT + timedelta(minutes=1)) == 0


@pytest.mark.skipif(os.name == "nt" or (hasattr(os, "geteuid") and os.geteuid() == 0), reason="POSIX permissions")
def test_an_unreadable_file_makes_a_partial_backup_with_the_rest(world):
    locked = world.ws / "deals" / "2.md"
    locked.chmod(0)
    try:
        assert world.run() == 1
    finally:
        locked.chmod(0o600)
    assert world.status()["problems"] == ["案卷 deals有 1 个文件读不了（PermissionError）"]
    names = names_of(world.zip_path())
    assert "workspace/deals/1.md" in names and "workspace/deals/2.md" not in names
    assert world.zips() == ["webot-backup-20261120-043000-partial.zip"]
    assert tool.verify_zip(str(world.zip_path()), io.StringIO(), io.StringIO()) == 0   # (what is in it is good)


# ── retention ───────────────────────────────────────────────────────────────

def test_retention_keeps_the_newest_and_a_failed_day_deletes_nothing(world):
    world.dest.mkdir()
    old = [f"webot-backup-2026111{d}-043000.zip" for d in range(5)]
    for name in old + ["webot-backup-20261115-043000-partial.zip", "notes.txt", "webot-backup-latest.zip"]:
        write(world.dest / name, data=b"old")
    assert world.run() == 0                                # keep 3
    assert world.zips() == ["webot-backup-20261113-043000.zip", "webot-backup-20261114-043000.zip",
                            "webot-backup-20261120-043000.zip", "webot-backup-latest.zip"]
    assert (world.dest / "notes.txt").exists()
    assert sorted(world.status()["deleted"]) == sorted(old[:3] + ["webot-backup-20261115-043000-partial.zip"])
    before = sorted(os.listdir(world.dest))
    shutil.rmtree(world.ws / "deals")
    assert world.run(at=AT + timedelta(days=1)) == 1
    after = sorted(os.listdir(world.dest))
    assert set(before) <= set(after)                       # nothing deleted on a failed day
    assert "webot-backup-20261121-043000-partial.zip" in after and world.status()["deleted"] == []
    write(world.ws / "deals" / "1.md", "x")
    assert world.run(at=AT + timedelta(days=2)) == 0
    assert world.zips() == ["webot-backup-20261114-043000.zip", "webot-backup-20261120-043000.zip",
                            "webot-backup-20261122-043000.zip", "webot-backup-latest.zip"]


def test_prune_never_deletes_the_newest_good_zip():
    import tempfile
    with tempfile.TemporaryDirectory() as folder:
        for name in ("webot-backup-20261120-043000.zip", "webot-backup-20261121-043000-partial.zip"):
            write(Path(folder) / name, data=b"x")
        assert tool.prune(folder, 0) == []                 # (keep 0 is read as 1; a newer partial one stays)
        assert sorted(os.listdir(folder)) == ["webot-backup-20261120-043000.zip",
                                              "webot-backup-20261121-043000-partial.zip"]


def test_a_second_backup_in_the_same_second_gets_its_own_name(world):
    assert world.run() == 0 and world.run() == 0
    assert world.zips() == ["webot-backup-20261120-043000-1.zip", "webot-backup-20261120-043000.zip"]


def test_leftovers_of_a_run_that_died_are_removed(world):
    write(world.dest / ".webot-backup-20261119-043000.zip.part", data=b"half")
    (world.dest / ".snap-20261119-043000-abc").mkdir()
    write(world.dest / ".snap-20261119-043000-abc" / "prm.db", data=b"x")
    assert world.run() == 0
    assert sorted(os.listdir(world.dest)) == [".backup.lock", "last-backup.json", "webot-backup-20261120-043000.zip"]


def test_one_backup_at_a_time(world):
    world.dest.mkdir()
    compat = tool._oscompat()
    handle = compat.open_lock(str(world.dest / ".backup.lock"))
    try:
        assert compat.try_lock(handle)
        assert world.run() == 4
    finally:
        compat.unlock(handle)
        handle.close()
    assert "另一个备份正在跑" in world.err and world.zips() == []
    assert not (world.dest / "last-backup.json").exists() and world.teller.texts == []


def test_a_dest_inside_a_backed_up_folder_is_refused(world):
    assert world.run(dest=str(world.ws / "kb" / "backups")) == 1
    assert not list((world.ws / "kb" / "backups").glob("*.zip"))
    assert "dest 在要备份的文件夹里面（备份会把自己也装进去）：换一个地方" in world.teller.texts[0]


def test_room_is_checked_before_writing(world, monkeypatch):
    real = shutil.disk_usage
    monkeypatch.setattr(tool.shutil, "disk_usage", lambda p: real(p)._replace(free=1000))
    assert world.run() == 1
    assert world.status()["problems"][0].startswith("备份的地方空间不够（要大约 ")
    assert world.zips() == []


# ── copy_to and send_to ─────────────────────────────────────────────────────

def test_copy_to_gets_the_same_zip_and_its_own_retention(world):
    usb = world.base / "usb" / "webot-backups"
    usb.mkdir(parents=True)
    for d in range(4):
        write(usb / f"webot-backup-2026111{d}-043000.zip", data=b"old")
    assert world.run(copy_to=str(usb)) == 0
    copied = usb / "webot-backup-20261120-043000.zip"
    assert copied.read_bytes() == world.zip_path().read_bytes()
    assert world.status()["copied"] == {"ok": True, "to": str(usb)}
    assert world.zips(usb) == ["webot-backup-20261112-043000.zip", "webot-backup-20261113-043000.zip",
                               "webot-backup-20261120-043000.zip"]
    assert "拷到 copy_to：好了（sha256 对得上）" in world.out
    assert world.status()["warnings"] == ["copy_to 也和机器人在同一块硬盘上：硬盘坏了一起丢。copy_to 要在另一块盘（或 U 盘）上"]
    assert world.run(send_to="backup-mac", runner=Runner(), finder=lambda c: "/opt/fake/tailscale",
                     at=AT + timedelta(minutes=1)) == 0
    assert world.status()["warnings"] == []                 # (another computer gets it)


def test_copy_to_that_cannot_be_made_is_told_and_nothing_is_deleted(world):
    write(world.base / "not-a-drive", "a file")
    world.dest.mkdir()
    write(world.dest / "webot-backup-20261101-043000.zip", data=b"old")
    assert world.run(copy_to=str(world.base / "not-a-drive" / "webot-backups"), keep=1) == 3
    status = world.status()
    assert status["ok"] is False and status["complete"] is True and status["zip"]
    assert status["problems"][0].startswith("没拷到 copy_to：copy_to 建不了（")
    assert (world.dest / "webot-backup-20261101-043000.zip").exists()
    assert world.teller.texts[0].startswith("备份做好了（11-20 04:30），但没拷到 copy_to：copy_to 建不了（")


def test_send_to_runs_tailscale_file_cp_with_a_timeout(world):
    runner = Runner((0, ""))
    assert world.run(send_to="backup-mac", runner=runner, finder=lambda configured: "/opt/fake/tailscale") == 0
    assert runner.calls == [(["/opt/fake/tailscale", "file", "cp", str(world.zip_path()), "backup-mac:"], 1800.0)]
    assert world.status()["sent"] == {"ok": True, "to": "backup-mac"}
    assert "发到另一台电脑：backup-mac 收下了" in world.out


@pytest.mark.parametrize("answer, finder, said", [
    ((1, "no such device\nmore"), "/opt/fake/tailscale", "没发到 backup-mac：tailscale 退出码 1：no such device"),
    ((None, ""), "/opt/fake/tailscale", "没发到 backup-mac：tailscale 超时（60 秒）"),
    ((0, ""), "", "没发到 backup-mac：这台电脑上找不到 tailscale（装了 Tailscale 吗？）"),
])
def test_a_send_that_fails_is_told_and_nothing_is_deleted(world, answer, finder, said):
    world.dest.mkdir()
    write(world.dest / "webot-backup-20261101-043000.zip", data=b"old")
    runner = Runner(answer)
    assert world.run(send_to="backup-mac", send_timeout=60, keep=1, runner=runner, finder=lambda c: finder) == 3
    assert world.status()["problems"] == [said]
    assert world.teller.texts == [f"备份做好了（11-20 04:30），但{said}。还没有成功过的备份，详情在 last-backup.json"]
    assert (world.dest / "webot-backup-20261101-043000.zip").exists()
    assert len(runner.calls) == (1 if finder else 0)
    assert world.zips() == ["webot-backup-20261101-043000.zip", "webot-backup-20261120-043000.zip"]


def test_tailscale_is_found_where_the_installer_puts_it():
    win = r"C:\Program Files\Tailscale\tailscale.exe"
    assert tool.find_tailscale(which=lambda n: None, isfile=lambda p: p == win, windows=True, environ={}) == win
    assert tool.find_tailscale(which=lambda n: None, isfile=lambda p: p == r"D:\Apps\Tailscale\tailscale.exe",
                               windows=True, environ={"ProgramFiles": r"D:\Apps"}) == r"D:\Apps\Tailscale\tailscale.exe"
    assert tool.find_tailscale(which=lambda n: "/usr/bin/tailscale", isfile=lambda p: False) == "/usr/bin/tailscale"
    mac = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
    assert tool.find_tailscale(which=lambda n: None, isfile=lambda p: p == mac, windows=False) == mac
    assert tool.find_tailscale(which=lambda n: None, isfile=lambda p: False, windows=True, environ={}) == ""
    assert tool.find_tailscale("/x/tailscale", isfile=lambda p: False) == ""


def test_run_program_gives_the_exit_code_what_it_said_and_stops_at_the_timeout():
    code, said = tool.run_program([sys.executable, "-c", "import sys; sys.stderr.write('不行\\n'); sys.exit(3)"], 30)
    assert (code, said) == (3, "不行")
    assert tool.run_program([sys.executable, "-c", "import time; time.sleep(30)"], 0.5) == (None, "")


# ── telling the admin ───────────────────────────────────────────────────────

def test_when_the_bot_cannot_be_told_the_failure_is_still_in_the_status_stderr_and_the_exit_code(world):
    shutil.rmtree(world.ws / "deals")
    assert world.run(teller=Teller((False, "连不上机器人（http://127.0.0.1:9）：refused"))) == 1
    assert world.status()["told"] == {"ok": False, "why": "连不上机器人（http://127.0.0.1:9）：refused"}
    assert "备份有问题：备份没成功（11-20 04:30）：找不到案卷 deals" in world.err
    assert "没发到管理员微信：连不上机器人" in world.err
    assert world.run(teller=Teller(RuntimeError("boom")), at=AT + timedelta(minutes=1)) == 1
    assert world.status()["told"] == {"ok": False, "why": "RuntimeError: boom"}


def test_the_teller_is_the_worker_config_s_unless_it_is_switched_off(world):
    assert world.run() == 0
    assert world.teller_paths == [str(world.relay / "config.json")]
    assert world.run(worker_config=str(world.base / "other.json"), at=AT + timedelta(minutes=1)) == 0
    assert world.teller_paths == [str(world.base / "other.json")]
    assert world.run(worker_config="", at=AT + timedelta(minutes=2)) == 0
    assert world.teller_paths == [""]
    assert tool.default_teller("") is None


def test_more_than_one_problem_is_one_line(world):
    shutil.rmtree(world.ws / "deals")
    (world.bot / ".env").unlink()
    assert world.run() == 1
    assert world.teller.texts == ["备份没成功（11-20 04:30）：找不到机器人设置 .env；另有 1 项。还没有成功过的备份，"
                                  "详情在 last-backup.json"]


def test_the_failure_reaches_the_admins_wechat_through_the_real_relay(world, monkeypatch):
    from test_relay_notify import ADMIN, Bot as RelayBot, TOKEN
    monkeypatch.delenv("RELAY_URL", raising=False)
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    bot = RelayBot()
    try:
        write(world.relay / "config.json", json.dumps({"relay_url": bot.url, "token": TOKEN,
                                                       "prm_workspace": str(world.ws)}))
        shutil.rmtree(world.ws / "deals")
        out, err = io.StringIO(), io.StringIO()
        code = tool.main(["run", "--config", world.config()], now=lambda: AT, out=out, err=err)
        assert code == 1
        assert world.status()["told"] == {"ok": True, "why": ""}
        bot.relay.tick()
        assert bot.sent == [(ADMIN, "备份没成功（11-20 04:30）：找不到案卷 deals。还没有成功过的备份，详情在 last-backup.json")]
    finally:
        bot.relay.stop()


# ── the settings ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("over, said", [
    ({"colour": "red"}, "备份的配置里有不认识的键：colour"),
    ({"bot_dir": ""}, "配置里要写 bot_dir"),
    ({"keep": 0}, "keep 要是 1 到 365 的整数"),
    ({"keep": True}, "keep 要是 1 到 365 的整数"),
    ({"send_to": "my mac; rm"}, "send_to 要是 Tailscale 里那台电脑的名字"),
    ({"send_timeout": 1}, "send_timeout 要是 10 到 86400 的秒数"),
    ({"missing_ok": "workspace/deals"}, "missing_ok 要是一列名字"),
])
def test_settings_that_cannot_be_used_are_refused_and_told(world, over, said):
    assert world.run(**over) == 2
    assert said in world.err
    assert world.teller_paths == [str(world.relay / "config.json")]
    assert len(world.teller.texts) == 1 and world.teller.texts[0].startswith("备份没做（11-20 04:30）：配置有问题：")
    assert said in world.teller.texts[0]
    assert world.zips() == []


def test_copy_to_cannot_be_dest(world):
    assert world.run(copy_to=str(world.dest)) == 2
    assert "copy_to 和 dest 是同一个文件夹" in world.err


def test_broken_settings_after_a_good_day_keep_the_last_good_one(world):
    assert world.run() == 0
    assert world.run(keep="many", at=AT + timedelta(days=1)) == 2
    assert world.teller.texts == ["备份没做（11-21 04:30）：配置有问题：keep 要是 1 到 365 的整数（留最近几份；最少 1：最后一份好的"
                                  "从不删）。上次成功的是 11-20 04:30 的，详情在 last-backup.json"]
    status = world.status()
    assert status["ok"] is False and status["config_error"] is True and "databases" not in status
    assert status["last_good"] == {"at": "2026-11-20T04:30:00+08:00", "zip": "webot-backup-20261120-043000.zip"}
    assert world.zips() == ["webot-backup-20261120-043000.zip"]
    assert world.run(at=AT + timedelta(days=2)) == 0       # (fixed: a normal day again)


def test_no_settings_file(world):
    out, err = io.StringIO(), io.StringIO()
    teller = Teller()
    code = tool.main(["run", "--config", str(world.base / "nothing.json")], teller_for=lambda p: teller,
                     now=lambda: AT, out=out, err=err)
    assert code == 2 and "读不了备份的配置" in err.getvalue() and len(teller.texts) == 1


def test_the_example_settings_load(tmp_path):
    cfg = tool.load_config(str(ROOT / "tools" / "backup" / "config.example.json"))
    assert cfg["keep"] == 14 and cfg["copy_to"] == "" and cfg["send_to"] == "" and cfg["missing_ok"] == []
    assert cfg["worker_config"] == os.path.join(cfg["relay_home"], "config.json")
    assert cfg["bot_dir"].endswith("dist")


def test_the_settings_file_may_start_with_a_bom(world):
    path = Path(world.config())
    path.write_bytes(b"\xef\xbb\xbf" + path.read_bytes())       # (Notepad)
    assert tool.load_config(str(path))["bot_dir"] == str(world.bot)


def test_a_workspace_other_than_the_workers_is_a_warning(world):
    other = world.base / "other_ws"
    shutil.copytree(str(world.ws), str(other))
    assert world.run(workspace=str(other)) == 0
    assert "配置的 workspace 和 worker 的 prm_workspace 不是同一个文件夹" in world.status()["warnings"]


def test_a_prm_db_marker_of_another_database_is_a_warning(world):
    write(world.ws / ".prm_db", "f" * 32 + "\n")
    assert world.run() == 0
    assert world.status()["prm_db_marker"] == "mismatch"
    assert any(w.startswith(".prm_db 和 prm.db 对不上") for w in world.status()["warnings"])


def test_the_same_disk_is_a_warning_not_a_failure(world):
    assert world.run() == 0
    assert any("同一块硬盘" in w for w in world.status()["warnings"]) and world.teller.texts == []


# ── status / verify / restore ───────────────────────────────────────────────

def test_status_prints_the_last_backup(world):
    assert world.run(command="status") == 1
    assert "还没有备份过" in world.out
    assert world.run() == 0
    assert world.run(command="status") == 0
    assert world.out.splitlines()[:3] == [
        "上一次备份：2026-11-20 04:30，成功",
        f"  webot-backup-20261120-043000.zip：{len(EXPECTED) - 1} 个文件，{tool.human(world.zip_path().stat().st_size)}",
        "  prm.db：合作单 3 张（最大 3 号），达人 3 位（在用 3 位）",
    ]
    shutil.rmtree(world.ws / "deals")
    world.run(at=AT + timedelta(days=1))
    assert world.run(command="status") == 1
    assert "  有问题：找不到案卷 deals" in world.out
    assert "  上次成功：2026-11-20 04:30（webot-backup-20261120-043000.zip）" in world.out


def test_verify_opens_every_database_again_and_cleans_up(world, monkeypatch):
    assert world.run() == 0
    temp = world.base / "tmp"
    temp.mkdir()
    monkeypatch.setattr(tool.tempfile, "tempdir", str(temp))
    out, err = io.StringIO(), io.StringIO()
    assert tool.main(["verify", str(world.zip_path())], out=out, err=err) == 0
    said = out.getvalue()
    assert f"webot-backup-20261120-043000.zip：CRC 都对，{len(EXPECTED) - 1} 个文件" in said
    assert "  prm.db：完整性 ok，合作单 3 张（最大 3 号），达人 3 位（在用 3 位），和备份时记下的一样" in said
    assert "  messages.db：完整性 ok" in said and "每一样的文件数都和清单一样" in said
    assert list(temp.iterdir()) == []


def test_verify_catches_a_damaged_zip_and_numbers_that_do_not_match(world):
    assert world.run() == 0
    path = world.zip_path()
    data = bytearray(path.read_bytes())
    at = data.find(b"j" * 300)                             # (the stored picture's bytes)
    data[at + 10] ^= 0xFF
    damaged = world.base / "damaged.zip"
    damaged.write_bytes(bytes(data))
    out, err = io.StringIO(), io.StringIO()
    assert tool.main(["verify", str(damaged)], out=out, err=err) == 1
    assert "校验不过：压缩包里有文件的 CRC 不对（坏了）" in err.getvalue()
    m = manifest_of(path)
    next(d for d in m["databases"] if d["name"] == "prm.db")["prm"]["deals"] = 4
    changed = world.base / "changed.zip"
    with zipfile.ZipFile(path) as src, zipfile.ZipFile(changed, "w") as dst:
        for info in src.infolist():
            dst.writestr(info, src.read(info) if info.filename != "MANIFEST.json"
                         else json.dumps(m, ensure_ascii=False).encode("utf-8"))
    out = io.StringIO()
    assert tool.main(["verify", str(changed)], out=out, err=io.StringIO()) == 1
    assert "（和备份时记下的不一样）" in out.getvalue() and "有问题：prm.db 的数和备份时记下的不一样" in out.getvalue()
    m["parts"][0]["entries"].append("bot/data/extra.db")
    assert tool.zip_counts(names_of(path), m) == ["机器人数据库：清单写的 1 个文件 zip 里没有"]


def test_restore_unpacks_into_an_empty_folder_with_its_steps(world):
    assert world.run() == 0
    target = world.base / "restore"
    out, err = io.StringIO(), io.StringIO()
    assert tool.main(["restore", str(world.zip_path()), "--to", str(target)], out=out, err=err) == 0
    unpacked = sorted(str(p.relative_to(target)).replace(os.sep, "/") for p in target.rglob("*") if p.is_file())
    assert unpacked == sorted(EXPECTED + ["RESTORE.md"])
    assert (target / "workspace" / "kb" / "合作政策.md").read_text(encoding="utf-8") == KB_TEXT
    conn = sqlite3.connect(str(target / "bot" / "data" / "prm.db"))
    assert conn.execute("SELECT COUNT(*) FROM deals").fetchone()[0] == 3
    conn.close()
    doc = (target / "RESTORE.md").read_text(encoding="utf-8")
    assert doc.startswith("# 从备份恢复：webot-backup-20261120-043000.zip")
    assert "合作单 3 张（最大 3 号）" in doc and "一共 3 张、最大的是 3 号" in doc
    assert "先改名留着" in doc and "什么都还没放回去" in doc and "用完" not in doc.split("\n")[0]
    assert f"`{world.ws / 'kb'}`" in doc and f"`{world.data / 'prm.db'}`" in doc
    if os.name == "nt":
        assert f'robocopy "{target / "workspace" / "kb"}" "{world.ws / "kb"}" /E' in doc
        assert f'ren "{world.data / "prm.db-wal"}" "prm.db-wal.old-20261120"' in doc
    else:
        assert f"cp -Rp \"{target / 'workspace' / 'kb'}\" \"{world.ws / 'kb'}\"" in doc
        assert f"mv \"{world.data / 'prm.db-wal'}\"" in doc
    assert "worker.py --check --kinds prm" in doc and "`relay/platform/hat-index/`：帽子图库" in doc
    assert SECRET not in doc and KB_TEXT not in doc
    if os.name != "nt":
        assert stat.S_IMODE((target / "bot" / ".env").stat().st_mode) == 0o600
        assert stat.S_IMODE(target.stat().st_mode) == 0o700
    assert "RESTORE.md" in out.getvalue()


def test_restore_refuses_a_folder_that_is_not_empty_or_is_a_live_one(world):
    assert world.run() == 0
    busy = world.base / "busy"
    write(busy / "something.txt", "x")
    err = io.StringIO()
    assert tool.main(["restore", str(world.zip_path()), "--to", str(busy)], out=io.StringIO(), err=err) == 2
    assert "不是空的，什么都没写" in err.getvalue() and sorted(os.listdir(busy)) == ["something.txt"]
    live = world.ws / "restore-here"
    live.mkdir()
    err = io.StringIO()
    assert tool.main(["restore", str(world.zip_path()), "--to", str(live)], out=io.StringIO(), err=err) == 2
    assert "--to 不能在机器人、业务资料目录或 .claude-relay 里面" in err.getvalue() and list(live.iterdir()) == []
    err = io.StringIO()
    assert tool.main(["restore", str(world.base / "none.zip"), "--to", str(world.base / "r")], out=io.StringIO(),
                     err=err) == 2


def test_restore_refuses_names_that_would_leave_the_folder(world):
    assert world.run() == 0
    evil = world.base / "evil.zip"
    with zipfile.ZipFile(world.zip_path()) as src, zipfile.ZipFile(evil, "w") as dst:
        for info in src.infolist():
            dst.writestr(info, src.read(info))
        dst.writestr("../outside.txt", "x")
    assert not tool.safe_member("../outside.txt") and not tool.safe_member("C:/x") and not tool.safe_member("/x")
    assert not tool.safe_member("a\\b") and not tool.safe_member("a//b") and tool.safe_member("workspace/kb/a.md")
    err = io.StringIO()
    code = tool.main(["restore", str(evil), "--to", str(world.base / "r")], out=io.StringIO(), err=err)
    assert code == 1 and not (world.base / "outside.txt").exists() and not (world.base / "r").exists()


def test_the_steps_of_a_windows_backup_are_windows_commands(world):
    assert world.run() == 0
    m = manifest_of(world.zip_path())
    m["os"] = "nt"
    m["sources"] = {"bot_dir": r"C:\Users\op\webot\dist", "workspace": r"C:\Users\op\prm_workspace",
                    "relay_home": r"C:\Users\op\.claude-relay", "config": r"C:\Users\op\.claude-relay\backup.json"}
    doc = tool.restore_doc(m, str(world.base / "staging"), "webot-backup-20261120-043000.zip")
    assert r"| `bot/data/prm.db` | `C:\Users\op\webot\dist\data\prm.db` | 机器人数据库 |" in doc
    assert r'if exist "C:\Users\op\webot\dist\data\prm.db-wal" ren "C:\Users\op\webot\dist\data\prm.db-wal" ' \
           r'"prm.db-wal.old-20261120"' in doc
    assert r'robocopy "' in doc and r'" "C:\Users\op\prm_workspace\deals" /E' in doc
    assert r'"C:\Users\op\.claude-relay\platform\creator-invites"' in doc
    assert "启动webot" in doc and r"C:\Users\op\webot\dist\webot.exe" in doc and "不要用 start.bat" in doc
    assert r"python -X utf8 tools\claude_relay\worker.py --check --kinds prm" in doc
    assert "Ctrl+C" in doc and "Terminate batch job" in doc


# ── Python 3.9 (macOS's own) ────────────────────────────────────────────────

SYSTEM_PYTHON = "/usr/bin/python3"


def _system_python_ok() -> bool:
    if not os.path.exists(SYSTEM_PYTHON):
        return False
    done = subprocess.run([SYSTEM_PYTHON, "-c", "import sys; print(sys.version_info >= (3, 9))"],
                          capture_output=True, text=True)
    return done.stdout.strip() == "True"


@pytest.mark.skipif(not _system_python_ok(), reason="no system Python 3.9+")
def test_the_system_python_runs_it(world):
    config = world.config(worker_config="")
    done = subprocess.run([SYSTEM_PYTHON, "-I", str(TOOL), "run", "--config", config], capture_output=True, text=True,
                          timeout=120)
    assert done.returncode == 0, done.stderr
    assert "校验通过" in done.stdout
    zip_path = world.zip_path()
    assert names_of(zip_path) == EXPECTED
    done = subprocess.run([SYSTEM_PYTHON, "-I", str(TOOL), "verify", str(zip_path)], capture_output=True, text=True,
                          timeout=120)
    assert done.returncode == 0, done.stderr
    done = subprocess.run([SYSTEM_PYTHON, "-I", str(TOOL), "restore", str(zip_path), "--to", str(world.base / "r")],
                          capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr
    assert (world.base / "r" / "RESTORE.md").exists()
