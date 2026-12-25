"""用本地收端替身验证分批同步和部分成功回执，全程不连 SSH。"""
import hashlib
import json
import subprocess
from types import SimpleNamespace

import pytest

from src.live_ops import recap_journal as journal
from test_live_ops_unified import event, put
from tools.live_ops import sync_actions as sync


@pytest.fixture
def link(tmp_path, monkeypatch):
    local, remote = tmp_path / "local", tmp_path / "remote"
    monkeypatch.setattr(journal, "journal_dir", lambda: local)
    monkeypatch.setattr(sync, "BATCH_SIZE", 2, raising=False)
    batches = []

    def ssh(cmd, **kw):
        assert cmd[0] == "ssh" and kw["check"]
        data = kw["input"]
        batches.append(data)
        with monkeypatch.context() as other:
            other.setattr(journal, "journal_dir", lambda: remote)
            receipt = sync.receive(data)
        return SimpleNamespace(stdout=receipt.encode() + b"\n")

    monkeypatch.setattr(sync.subprocess, "run", ssh)
    rows = [event(id=f"00000000-0000-4000-8000-{i:012d}") for i in range(5)]
    paths = [put(local, row) for row in rows]
    return SimpleNamespace(root=local, remote=remote, ssh=ssh, batches=batches, rows=rows, paths=paths)


def sent(link):
    return [name for path in link.root.glob("sent-*.txt") for name in path.read_text().splitlines()]


def test_conflict_does_not_block_sibling_or_following_batches(link):
    conflict = put(link.remote, dict(link.rows[0], reason="另一条记录", received=123))
    original = conflict.read_bytes()
    with pytest.raises(ValueError):
        sync.send("win")
    assert conflict.read_bytes() == original
    assert [len(data.splitlines()) for data in link.batches] == [2, 2, 1]
    assert sorted(sent(link)) == [p.name for p in link.paths[1:]]
    assert all((link.remote / journal.event_path(row)).exists() for row in link.rows[1:])
    assert json.loads(link.paths[0].read_text(encoding="utf-8")) == link.rows[0]
    with pytest.raises(ValueError):
        sync.send("win")
    assert len(link.batches) == 4 and json.loads(link.batches[-1]) == link.rows[0]
    assert conflict.read_bytes() == original


def test_batch_with_no_successes_still_continues_to_next_batch(link):
    for row in link.rows[:2]:
        put(link.remote, dict(row, reason="另一条记录"))
    with pytest.raises(ValueError):
        sync.send("win")
    assert sorted(sent(link)) == [p.name for p in link.paths[2:]]


@pytest.mark.parametrize("failure", ["network", "mismatch"])
def test_confirmed_batch_survives_next_batch_failure(link, monkeypatch, failure):
    def broken(cmd, **kw):
        if not link.batches:
            return link.ssh(cmd, **kw)
        if failure == "network":
            raise subprocess.TimeoutExpired("ssh", 25)
        return SimpleNamespace(stdout=hashlib.sha256(link.batches[0]).hexdigest().encode())

    monkeypatch.setattr(sync.subprocess, "run", broken)
    with pytest.raises((subprocess.TimeoutExpired, ValueError)):
        sync.send("win")
    assert sorted(sent(link)) == [p.name for p in link.paths[:2]]
    monkeypatch.setattr(sync.subprocess, "run", link.ssh)
    assert sync.send("win") == 3 and sync.send("win") == 0
    assert sorted(sent(link)) == [p.name for p in link.paths]
    assert [len(data.splitlines()) for data in link.batches] == [2, 2, 1]


@pytest.mark.parametrize("failure", ["foreign", "wrong_batch", "duplicate", "malformed"])
def test_invalid_partial_receipt_marks_nothing(link, monkeypatch, failure):
    def forged(cmd, **kw):
        data = kw["input"]
        digest = hashlib.sha256(data).hexdigest()
        first = hashlib.sha256(data.splitlines()[0]).hexdigest()
        receipts = {
            "foreign": {"batch": digest, "accepted": [first, "f" * 64]},
            "wrong_batch": {"batch": "0" * 64, "accepted": [first]},
            "duplicate": {"batch": digest, "accepted": [first, first]},
            "malformed": {"batch": digest, "accepted": [None]},
        }
        return SimpleNamespace(stdout=json.dumps(receipts[failure]).encode())

    monkeypatch.setattr(sync.subprocess, "run", forged)
    with pytest.raises(ValueError):
        sync.send("win")
    assert not sent(link)


def test_full_receipt_does_not_change_format(link):
    data = b"".join(json.dumps(row).encode() + b"\n" for row in link.rows[:2])
    assert sync.receive(data) == hashlib.sha256(data).hexdigest()
