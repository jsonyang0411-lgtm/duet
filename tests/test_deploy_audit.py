"""Synthetic, offline six-database site. Never import the gateway's live configuration."""
from __future__ import annotations

import ast
import hashlib
import json
import sqlite3
import time
from contextlib import closing
from functools import lru_cache
from pathlib import Path

import pytest

from tools import agent_snapshot
from tools.deploy_audit import audit, compare, frozen


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch, tmp_path):
    for key in ("WEBOT_ENV_FILE", "WEBOT_LOCAL_ENV_FILE", "PRM_DB", "CLAUDE_RELAY_DB"):
        monkeypatch.delenv(key, raising=False)
    for key in ("APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME"):
        monkeypatch.setenv(key, str(tmp_path))


@lru_cache(None)
def _literal(module, name):
    source = Path(__file__).resolve().parents[1] / "src" / (module + ".py")
    for node in ast.parse(source.read_text("utf-8")).body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) == name:
            return ast.literal_eval(node.value)
    raise AssertionError(name)


def _write(path, data):
    path.write_text(json.dumps(data), "utf-8")


def _sql(path, sql, *args):
    with closing(sqlite3.connect(path)) as db, db:
        db.execute(sql, args)


def seed(root):
    """Return audit arguments. The same home and relay_db can be passed to agent_snapshot.snapshot."""
    home, gateway = root / "home", root / "gateway"
    agent = home / "agent"
    for folder in (agent / "workspace", home / "platform/ledger", gateway / "agent_send_uploads"):
        folder.mkdir(parents=True)
    prm, relay = gateway / "prm.db", gateway / "claude_relay.db"
    config, assistant = gateway / "config.json", home / "assistant.json"
    _write(config, {"prm_db": str(prm), "claude_relay_db": str(relay)})
    _write(assistant, {"bot_db": str(prm)})
    _write(home / "config.json", {"agent": {"autonomy": {"mode": "manual"}, "site_poll_minutes": 0}})
    _write(agent / "watch.json", dict(source_id="a" * 32, cursor=0, recovery="", unchecked=[], outbox=[],
                                      admin={"ref": "b" * 32}, pending={}, ships_pending=[],
                                      auto={}, autonomy={"mode": "manual"}))
    _write(agent / "ships.json", {})
    _write(agent / "site_subs.json", {})
    for path, module in ((agent / "dossiers.db", "agent/dossier"), (agent / "memory.db", "agent/memory"),
                         (relay, "relay/store"), (gateway / "agent_events.db", "relay/agent_events"),
                         (gateway / "agent_send.db", "relay/agent_send"), (prm, "prm/store")):
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript(_literal(module, "SCHEMA" if module == "agent/memory" else "_SCHEMA"))
            if module.endswith("/store"):
                for table, column, spec in _literal(module, "_ADDED_COLUMNS"):
                    if column not in {row[1] for row in db.execute(f"PRAGMA table_info({table})")}:
                        db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {spec}")
            if module == "relay/agent_events":
                db.execute("CREATE TABLE agent_source(id INTEGER PRIMARY KEY,uid TEXT NOT NULL)")
                db.execute("INSERT INTO agent_source VALUES(1,?)", ("a" * 32,))
    with closing(sqlite3.connect(agent / "agent.db")) as db, db:
        for name in ("proposals", "requirements", "sample_orders", "scheduler", "trust"):
            db.executescript(_literal("agent/" + name, "SCHEMA"))
    return home, relay, config, assistant


def _watch(home, **values):
    path = home / "agent/watch.json"
    _write(path, dict(json.loads(path.read_bytes()), **values))


def _event(site, ref="secret-chat"):
    home, relay, *_ = site
    db = relay.with_name("agent_events.db")
    _sql(db, "INSERT INTO agent_events(ref,kind,who,at,created) VALUES(?,'private','other',123,?)", ref, time.time())
    with closing(sqlite3.connect(db)) as conn:
        _watch(home, cursor=conn.execute("SELECT max(id) FROM agent_events").fetchone()[0])


def _item(site, ident, status, ref="secret-chat", key=""):
    db = site[0] / "agent/agent.db"
    _sql(db, "INSERT INTO items(id,bundle,n,kind,title,lines,payload,run,images,digest,targets,state,key,"
             "previewed_at,created_at,updated_at) VALUES(?,5010,?,'send','secret-title','[]','{}','{}','[]',"
             "'secret-digest','[]',?,?,1,1,1)", ident, ident, status, key)
    _sql(db, "INSERT INTO item_inputs VALUES(?,?)", ident, json.dumps({ref: [1, None]}))


def _send(site, ident, digest="secret-digest", state="sent"):
    _sql(site[1].with_name("agent_send.db"),
         "INSERT INTO agent_sends(send_id,digest,ref,chat_id,status,done,total,queued_at,deadline) "
         "VALUES(?,?,'secret-chat','secret-id',?,5,5,1,2)", ident, digest, state)


def _job(site, state="done", delivered=0, refused=1, kind="admin"):
    _sql(site[1], "INSERT INTO relay_jobs(chat_id,sender_id,text,status,created_at,delivered,delivery_refused,kind)"
                  " VALUES('secret-chat','secret-sender','secret-body',?,1,?,?,?)", state, delivered, refused, kind)


def test_snapshot_includes_wal_and_all_rows_without_external_db(tmp_path):
    home, relay, config, assistant = seed(tmp_path)
    before = frozen(home, relay)
    with closing(sqlite3.connect(relay)) as db:
        db.executescript("PRAGMA journal_mode=WAL; CREATE TABLE extra(k TEXT PRIMARY KEY,v BLOB) WITHOUT ROWID;"
                         "INSERT INTO extra VALUES ('sample',x'3132');")
        first = frozen(home, relay)
        assert set(first) == {*agent_snapshot.DATABASES, *agent_snapshot.GATEWAY}
        assert before["relay.db"] != first["relay.db"]
        db.execute("UPDATE extra SET v=x'3233'")
        db.commit()
        changed = frozen(home, relay)
        assert first["relay.db"] != changed["relay.db"]
        relay.with_name("prm.db").unlink()
        source, copy = tmp_path / "snapshot", tmp_path / "trial"
        agent_snapshot.snapshot(home, source, relay_db=relay)
        agent_snapshot.restore(source, copy, full=True)
        assert frozen(copy, copy / "gateway/relay.db") == changed == frozen(home, relay)


def test_env_relative_paths_and_local_overrides(tmp_path, monkeypatch):
    home, relay, _, assistant = seed(tmp_path)
    root = relay.parent
    env, local = root / ".env", root / ".env.local"
    env.write_text("PRM_DB=unknown.db\nCLAUDE_RELAY_DB='claude_relay.db' # live\n", "utf-8")
    local.write_text("PRM_DB=prm.db\nCLAUDE_RELAY_DB=\n", "utf-8")
    assert audit(home, relay, env, assistant, gateway_root=root, local_env=local)["cursor"] == 0
    assert not (root / "unknown.db").exists()
    with pytest.raises(ValueError):
        audit(home, relay, env, assistant, local_env=local)
    monkeypatch.setenv("CLAUDE_RELAY_DB", "other.db")
    with pytest.raises(ValueError):
        audit(home, relay, env, assistant, gateway_root=root, local_env=local)


@pytest.mark.parametrize("source", ["WEBOT_LOCAL_ENV_FILE", "APPDATA", "LOCALAPPDATA", "HOME", "exe"])
def test_gateway_does_not_silently_use_unbound_local_env(tmp_path, monkeypatch, source):
    home, relay, _, assistant = seed(tmp_path)
    root = relay.parent
    config = root / ".env"
    config.write_text("PRM_DB=prm.db\nCLAUDE_RELAY_DB=claude_relay.db\n", "utf-8")
    parent = {"HOME": tmp_path / ".webot", "exe": root, "WEBOT_LOCAL_ENV_FILE": tmp_path}.get(
        source, tmp_path / "webot")
    parent.mkdir(exist_ok=True)
    local = parent / ".env.local"
    if source == "WEBOT_LOCAL_ENV_FILE":
        monkeypatch.setenv(source, str(local))
    local.write_text("PRM_DB=\n", "utf-8")
    with pytest.raises(ValueError, match="配置清单"):
        audit(home, relay, config, assistant, gateway_root=root)
    assert audit(home, relay, config, assistant, gateway_root=root, local_env=local)["last"] == 0


@pytest.mark.parametrize("problem", ["missing", "mismatch", "duplicate", "view", "missing_column", "bad_type", "same_db"])
def test_external_store_fails_closed_without_creating_or_disclosing(tmp_path, problem):
    args = seed(tmp_path)
    home, relay, config, assistant = args
    prm = relay.with_name("prm.db")
    if problem == "missing":
        prm.unlink()
    elif problem == "mismatch":
        _write(assistant, {"bot_db": str(relay)})
    elif problem == "duplicate":
        config.write_text('{"prm_db":"secret","prm_db":"unknown"}', "utf-8")
    elif problem == "view":
        _sql(prm, "ALTER TABLE parties RENAME TO secret")
        _sql(prm, "CREATE VIEW parties AS SELECT * FROM secret")
    elif problem == "missing_column":
        _sql(prm, "ALTER TABLE friend_adds RENAME COLUMN link_on_accept TO secret")
    elif problem == "bad_type":
        _sql(prm, "DROP TABLE friend_add_attempts")
        _sql(prm, "CREATE TABLE friend_add_attempts(id INTEGER PRIMARY KEY,add_id INTEGER,kind TEXT,"
                  "reason TEXT,at REAL,finished_at TEXT)")
    else:
        _write(assistant, {"bot_db": str(relay)})
        _write(config, {"prm_db": str(relay)})
    with pytest.raises(ValueError) as error:
        audit(*args)
    assert "secret" not in str(error.value) and str(tmp_path) not in str(error.value)
    assert prm.exists() == (problem != "missing")


def test_old_anomalies_retained_and_new_evidence_bound_to_event(tmp_path):
    args = seed(tmp_path)
    for ident, state in enumerate(("proposed", "failed", "unknown"), 1):
        _item(args, ident, state)
    _job(args)
    _job(args, delivered=1, refused=0, kind="prm")
    _send(args, "secret-id")
    before = audit(*args)
    assert "secret" not in json.dumps(before)
    assert before["summary"]["delivery_refused"] == dict(backlog=0, refused=1, delivered=1)
    assert before["summary"]["sends"]["sent"] == 1
    _item(args, 4, "proposed")
    with pytest.raises(ValueError):
        compare(before, audit(*args))
    _event(args)
    _sql(args[0] / "agent/agent.db", "INSERT INTO input_versions VALUES('secret-chat',2,'secret-marker')")
    after = audit(*args)
    result = compare(json.loads(json.dumps(before)), after)
    assert result["old_proposed"] == result["old_failed"] == result["old_unknown"] == 1
    assert result["new_records"]["items"] == result["new_events"] == result["changed_inputs"] == 1
    assert "secret" not in json.dumps(after)
    _sql(args[0] / "agent/agent.db", "UPDATE items SET title='edited' WHERE id=1")
    with pytest.raises(ValueError):
        compare(before, audit(*args))


@pytest.mark.parametrize("change", ["refused", "schedule", "authorization", "approval", "execution", "ledger",
                                    "input_version", "unknown", "old_unknown", "send", "source"])
def test_reject_drift_including_same_counts(tmp_path, change):
    args = seed(tmp_path)
    home, relay, *_ = args
    db = home / "agent/agent.db"
    _job(args)
    _item(args, 1, "unknown")
    _send(args, "secret-1")
    before = audit(*args)
    if change == "refused":
        _sql(relay, "UPDATE relay_jobs SET delivery_refused=0,delivered=1")
    elif change == "schedule":
        _sql(db, "INSERT INTO scheduled_sends(source,chat_ref,messages,files,deliver_at,state,created_at,updated_at)"
                 " VALUES('operator_schedule','secret','[]','[]',4000000000,'sent',1,1)")
    elif change == "authorization":
        _sql(db, "INSERT INTO trust_levels(unit) VALUES('secret')")
    elif change == "approval":
        _sql(db, "INSERT INTO approval_log VALUES(1,'secret','secret',1,'secret')")
    elif change == "execution":
        _item(args, 2, "done", key="secret")
    elif change == "ledger":
        (home / "platform/ledger/secret").write_text("secret", "utf-8")
    elif change == "input_version":
        _sql(db, "INSERT INTO input_versions VALUES('secret',1,NULL)")
    elif change == "unknown":
        _item(args, 2, "unknown")
    elif change == "old_unknown":
        _sql(db, "UPDATE items SET released=1")
    elif change == "send":
        _sql(relay.with_name("agent_send.db"), "UPDATE agent_sends SET send_id='secret-2'")
    else:
        _sql(relay.with_name("agent_events.db"), "UPDATE agent_source SET uid=?", "c" * 32)
        _watch(home, source_id="c" * 32)
    with pytest.raises(ValueError) as error:
        compare(before, audit(*args))
    assert "secret" not in str(error.value)


@pytest.mark.parametrize("problem", ["queue", "approved", "executing", "due", "source", "cursor", "event_gap",
                                     "full", "outbox", "trust", "inbox", "backlog", "invalid_refusal", "job"])
def test_busy_or_invalid_preflight(tmp_path, problem):
    args = seed(tmp_path)
    home, relay, *_ = args
    db = home / "agent/agent.db"
    if problem == "queue":
        _send(args, "id", state="queued")
    elif problem in ("approved", "executing"):
        _item(args, 1, problem)
    elif problem == "due":
        _sql(db, "INSERT INTO scheduled_sends(source,chat_ref,messages,files,deliver_at,state,created_at,updated_at)"
                 " VALUES('operator_schedule','secret','[]','[]',?,'pending',1,1)", time.time() + 20)
    elif problem == "source":
        _watch(home, source_id="c" * 32)
    elif problem == "cursor":
        _watch(home, cursor=1)
    elif problem == "event_gap":
        _event(args)
        _watch(home, cursor=0)
        _sql(relay.with_name("agent_events.db"), "DELETE FROM agent_events")
    elif problem == "full":
        _watch(home, autonomy={"mode": "full"})
    elif problem == "outbox":
        _watch(home, outbox=["secret"])
    elif problem == "trust":
        _sql(db, "INSERT INTO trust_levels(unit,phase) VALUES('secret','auto')")
    elif problem == "inbox":
        _sql(db, "INSERT INTO inbox VALUES('secret',1,'secret')")
    elif problem == "backlog":
        _job(args, refused=0)
    elif problem == "invalid_refusal":
        _job(args, delivered=1)
    else:
        _job(args, state="running")
    with pytest.raises(ValueError):
        audit(*args)


def test_reviewed_send_requires_exact_receipt_event_and_no_reuse(tmp_path):
    args = seed(tmp_path)
    before = audit(*args)
    _send(args, "first")
    reviewed = {hashlib.sha256(b"first").hexdigest()}
    with pytest.raises(ValueError):
        compare(before, audit(*args), reviewed_sends=reviewed)
    _event(args)
    after = audit(*args)
    with pytest.raises(ValueError):
        compare(before, after)
    assert compare(before, after, reviewed_sends=reviewed)["reviewed_sends"] == 1
    _event(args)
    _send(args, "second")
    with pytest.raises(ValueError, match="重复发送"):
        compare(after, audit(*args), reviewed_sends={hashlib.sha256(b"second").hexdigest()})


def test_missing_refusal_column_cannot_pass_on_empty_database(tmp_path):
    args = seed(tmp_path)
    _sql(args[1], "ALTER TABLE relay_jobs RENAME COLUMN delivery_refused TO bad")
    with pytest.raises(ValueError, match="必要字段"):
        audit(*args)


def test_ledger_receipt_replay_and_pruning(tmp_path):
    args = seed(tmp_path)
    _send(args, "old")
    sends = args[1].with_name("agent_send.db")
    receive = ("INSERT INTO agent_sent_messages(send_id,chat_id,kind,value,at) "
               "VALUES('old','secret-chat','text','secret-message',?)")
    _sql(sends, receive, time.time() - 2000)
    before = audit(*args)
    _sql(sends, "DELETE FROM agent_sent_messages")
    compare(before, audit(*args))
    _sql(sends, receive, time.time())
    with pytest.raises(ValueError, match="旧发送"):
        compare(before, audit(*args))


def test_only_match_natural_dossier_changes_to_related_event(tmp_path):
    args = seed(tmp_path)
    before = audit(*args)
    db = args[0] / "agent/dossiers.db"
    _sql(db, "INSERT INTO creators(name,nkey,created_at,updated_at) VALUES('secret','secret',1,1)")
    _sql(db, "INSERT INTO links VALUES(1,'secret-chat','secret','secret','private','creator',1)")
    _event(args, "other")
    with pytest.raises(ValueError, match="档案"):
        compare(before, audit(*args))
    _event(args)
    after = audit(*args)
    assert "secret" not in json.dumps(after)
    assert compare(before, after)["new_records"] == {"links": 1, "creators": 1}


def test_deadline_and_legacy_refusal_are_preserved(tmp_path):
    args = seed(tmp_path)
    _job(args)
    _sql(args[0] / "agent/agent.db",
         "INSERT INTO scheduled_sends(source,chat_ref,messages,files,deliver_at,state,created_at,updated_at)"
         " VALUES('operator_schedule','secret','[]','[]',?,'pending',1,1)", time.time() + 3600)
    before = audit(*args)
    assert before["summary"]["schedules"]["pending"] == 1
    assert compare(before, audit(*args))["reviewed_sends"] == 0
    with pytest.raises(ValueError, match="临近"):
        audit(*args, window=7200)
