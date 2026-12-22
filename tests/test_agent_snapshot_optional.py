"""P19 full backup for an older installation with the selection site disabled."""
import json
import sqlite3
from contextlib import closing

import pytest

from tools import agent_snapshot as backup


@pytest.fixture
def stopped(tmp_path):
    home, gateway = tmp_path / "home", tmp_path / "gateway"
    agent = home / "agent"
    agent.mkdir(parents=True)
    (home / "platform/ledger").mkdir(parents=True)
    (gateway / "agent_send_uploads").mkdir(parents=True)
    (home / "config.json").write_bytes(b'{"agent":{}}')
    for name in ("watch.json", "ships.json"):
        (agent / name).write_bytes(b'{"version":1}')
    for name in backup.DATABASES + backup.GATEWAY:
        directory = agent if name in backup.DATABASES else gateway
        with closing(sqlite3.connect(directory / name)) as db, db:
            db.executescript("""
                CREATE TABLE items(state,payload,images);
                INSERT INTO items VALUES('unknown','{}','[]'),('proposed','{}','[]');
                CREATE TABLE relay_jobs(id);
                CREATE TABLE agent_events(id);
                CREATE TABLE agent_sends(id);
            """)
    return home, tmp_path / "copy", gateway / "relay.db"


def test_absent_is_explicit_and_never_created(stopped, tmp_path):
    home, copy, relay = stopped
    assert backup.snapshot(home, copy, relay_db=relay) == {"unknown": 1, "proposed": 1}
    review = tmp_path / "review"
    assert backup.restore(copy, review, full=True) == {"unknown": 1, "proposed": 1}
    for path in (home, copy, review):
        assert not (path / "agent/site_subs.json").exists()
    point = copy / "machine/point.json"
    data = json.loads(point.read_bytes())
    assert data.pop("absent_state") == ["site_subs.json"] and data["databases"] == 6
    point.write_text(json.dumps(data), encoding="utf-8")
    (copy / "manifest.json").write_text(json.dumps(backup.inventory(copy, skip_manifest=True)), encoding="utf-8")
    with pytest.raises(ValueError):
        backup.restore(copy, tmp_path / "no_marker", full=True)


def test_present_is_required_even_when_disabled(stopped, tmp_path):
    home, copy, relay = stopped
    state = home / "agent/site_subs.json"
    state.write_bytes(b'{"submissions":{}}')
    backup.snapshot(home, copy, relay_db=relay)
    saved = copy / "agent/site_subs.json"
    assert state.read_bytes() == saved.read_bytes()
    assert "absent_state" not in json.loads((copy / "machine/point.json").read_bytes())
    saved.unlink()
    with pytest.raises(ValueError):
        backup.restore(copy, tmp_path / "missing", full=True)


@pytest.mark.parametrize("problem", ["enabled", "invalid", "directory", "tmp", "watch", "ships", "unreadable"])
def test_cannot_excuse_other_errors(stopped, problem, monkeypatch):
    home, copy, relay = stopped
    state = home / "agent/site_subs.json"
    if problem == "enabled":
        (home / "config.json").write_bytes(b'{"agent":{"site_poll_minutes":5}}')
    elif problem == "invalid":
        state.write_bytes(b'{')
    elif problem == "directory":
        state.mkdir()
    elif problem == "tmp":
        state.with_suffix(".json.tmp").write_bytes(b'{}')
    elif problem == "unreadable":
        state.write_bytes(b'{}')
        digest = backup.digest

        def denied(path):
            if path == state:
                raise PermissionError()
            return digest(path)
        monkeypatch.setattr(backup, "digest", denied)
    else:
        (state.parent / (problem + ".json")).unlink()
    with pytest.raises((OSError, ValueError)):
        backup.snapshot(home, copy, relay_db=relay)
    assert not (copy / "manifest.json").exists()


def test_state_appearing_while_stopped_blocks(stopped, monkeypatch):
    home, copy, relay = stopped
    inventory = backup.inventory

    def changed(path, **kw):
        if path == home / "platform/ledger":
            (home / "agent/site_subs.json").write_bytes(b'{}')
        return inventory(path, **kw)
    monkeypatch.setattr(backup, "inventory", changed)
    with pytest.raises(ValueError):
        backup.snapshot(home, copy, relay_db=relay)
    assert not (copy / "manifest.json").exists()
