"""Synthetic cutover with pre-existing broken proposal references. No production credentials."""
from contextlib import closing
import hashlib
import json
import sqlite3

import pytest
from test_agent_snapshot_optional import stopped
from tools import agent_snapshot as backup


def sha(data):
    return hashlib.sha256(data).hexdigest()


def put(path, obj):
    path.write_text(json.dumps(obj), encoding="utf8")


@pytest.fixture
def old(stopped, tmp_path):
    home, target, relay = stopped
    base = tmp_path / "本地 素材"
    assets = base / "assets"
    assets.mkdir(parents=True)
    work = tmp_path / "旧工作区"
    work.mkdir()
    sheets = tmp_path / "对图单"
    sheets.mkdir()
    legacy = tmp_path / "旧对图"
    put(home / "config.json", {"agent": {"workspace": str(work)}, "prm_workspace": str(base)})
    put(home / "assistant.json", {"sheets_dir": str(sheets)})
    (sheets / "present.png").write_bytes(b"sheet")
    (assets / "1.png").write_bytes(b"image")
    (work / "present").write_bytes(b"spec")
    files = [dict(path=f"assets/{n}.png", sha256=sha(b"image")) for n in [1, 2]]
    dbfile = home / "agent/agent.db"
    with closing(sqlite3.connect(dbfile)) as db, db:
        db.executescript("""
            ALTER TABLE items RENAME TO old_items;
            CREATE TABLE items(id INTEGER PRIMARY KEY, bundle,n,state,kind,key,record,released,payload,images,digest);
            CREATE TABLE scheduled_sends(id INTEGER PRIMARY KEY, state,files);
            CREATE TABLE card_files(bundle,files);
        """)
        for ident, kind, payload, images in [
            (1,"order",dict(spec="lost.json",spec_sha256=sha(b"lost")), [str(legacy / "old.png")]),
            (2,"order",dict(spec="other.json",spec_sha256=sha(b"other")), [str(sheets / "present.png")]),
            (3,"send",dict(files=files), [f["path"] for f in files]),
            (4,"order",dict(spec="present",spec_sha256=sha(b"spec")), []),
        ]:
            db.execute("INSERT INTO items VALUES(?,?,1,'proposed',?,'','{}',0,?,?,'hash')",
                       (ident, 5000+ident, kind, json.dumps(payload), json.dumps(images)))
        db.execute("INSERT INTO items VALUES(5,5005,1,'unknown','platform','old','{}',0,'{}','[]','hash')")
    return home, target, relay, legacy, dbfile, work, assets


def change(dbfile, sql, args=()):
    with closing(sqlite3.connect(dbfile)) as db, db:
        db.execute(sql, args)


def test_only_reviewed_proposals_can_be_archived(old, tmp_path):
    home, target, relay, legacy, dbfile, work, assets = old
    before = backup.digest(dbfile)
    report = backup.review(home, legacy)
    assert (report["total"], report["present"], report["missing"]) == (9, 4, 5)
    assert {o[0] for e in report["review"] for o in e["owners"]} == {5001,5002,5003}
    assert "lost.json" not in json.dumps(report)
    with pytest.raises(FileNotFoundError):
        backup.snapshot(home, tmp_path / "strict", workspace=work, assets=assets, relay_db=relay)
    token = report["token"]
    assert backup.snapshot(home, target, relay_db=relay, reviewed=token, legacy=legacy) == {"proposed":4,"unknown":1}
    for wrong in [None, "wrong"]:
        with pytest.raises(ValueError):
            backup.restore(target, tmp_path / "unsafe", full=True, reviewed=wrong)
    with pytest.raises(ValueError):
        backup.restore(target, tmp_path / "partial", reviewed=token)
    review = tmp_path / "review"
    backup.restore(target, review, full=True, reviewed=token)
    assert (review / "agent/assets/1.png").read_bytes() == b"image"
    assert (review / "agent/sheets/present.png").read_bytes() == b"sheet"
    assert (review / "agent/workspace/present").read_bytes() == b"spec"
    assert not (review / "agent/workspace/lost.json").exists()
    assert not (work / "lost.json").exists() and backup.digest(dbfile) == before
    with backup.readonly(review / "agent/agent.db") as restored, backup.readonly(dbfile) as src:
        assert list(restored.execute("SELECT * FROM items")) == list(src.execute("SELECT * FROM items"))


@pytest.mark.parametrize("assignment", ["state='unknown'", "state='approved'", "state='executing'", "kind='platform'",
                                        "key='started'", "record='{\"written\":true}'", "released=1"])
def test_unsafe_history_is_blocked(old, assignment):
    home, _, _, legacy, dbfile, *_ = old
    change(dbfile, "UPDATE items SET " + assignment + " WHERE id=1")
    with pytest.raises(ValueError):
        backup.review(home, legacy)


@pytest.mark.parametrize("state", ["pending", "sending", "delegated"])
def test_scheduled_never_waived(old, state):
    home, _, _, legacy, dbfile, *_ = old
    change(dbfile, "INSERT INTO scheduled_sends VALUES(1,?,?)", (state, json.dumps([dict(path="lost.json", sha256=sha(b"a"))])))
    with pytest.raises(ValueError):
        backup.review(home, legacy)


def test_shared_card_missing_image_not_waived_if_any_unknown(old):
    home, _, _, legacy, dbfile, *_ = old
    change(dbfile, "UPDATE items SET bundle=5002, n=2 WHERE id=5")
    change(dbfile, "INSERT INTO card_files VALUES(5002,?)", (json.dumps(["missing.png"]),))
    with pytest.raises(ValueError):
        backup.review(home, legacy)


@pytest.mark.parametrize("case", ["scope", "changed", "reappeared", "new_loss", "wrong_token", "no_full"])
def test_handoff_requires_identical_scope_and_six_dbs(old, case):
    home, target, relay, legacy, dbfile, work, assets = old
    token = backup.review(home, legacy)["token"]
    if case == "scope":
        change(dbfile, "UPDATE items SET n=2 WHERE id=2")
    if case == "changed":
        (work / "present").write_bytes(b"different")
    if case == "reappeared":
        (assets / "2.png").write_bytes(b"image")
    if case == "new_loss":
        (assets / "1.png").unlink()
    if case == "wrong_token":
        token = "0"*64
    if case == "no_full":
        relay = None
    with pytest.raises(ValueError):
        backup.snapshot(home, target, relay_db=relay, legacy=legacy, reviewed=token)
    assert not (target / "manifest.json").exists()


def test_wrong_or_absent_root_is_not_a_missing_reference(old):
    home, _, _, legacy, _, _, assets = old
    with pytest.raises(ValueError):
        backup.review(home)
    assets.rename(assets.with_name("renamed"))
    with pytest.raises(FileNotFoundError):
        backup.review(home, legacy)


def test_no_escape_and_no_permission_bypass(old, monkeypatch):
    home, _, _, legacy, dbfile, *_ = old
    change(dbfile, "UPDATE items SET images=? WHERE id=2", (json.dumps(["../outside"]),))
    with pytest.raises(ValueError):
        backup.review(home, legacy)
    change(dbfile, "UPDATE items SET images='[]' WHERE id=2")

    def denied(path):
        raise PermissionError()
    monkeypatch.setattr(backup, "digest", denied)
    with pytest.raises(PermissionError):
        backup.review(home, legacy)


def test_manifest_alone_cannot_erase_attachment(old, tmp_path):
    home, target, relay, legacy, *_ = old
    token = backup.review(home, legacy)["token"]
    backup.snapshot(home, target, relay_db=relay, legacy=legacy, reviewed=token)
    (target / "agent/assets/1.png").unlink()
    put(target / "manifest.json", backup.inventory(target, skip_manifest=True))
    with pytest.raises(ValueError):
        backup.restore(target, tmp_path / "review", full=True, reviewed=token)


def test_read_only_gate_requires_all_old_cards_stale_and_unknown_intact(old):
    home, target, relay, legacy, dbfile, *_ = old
    token = backup.review(home, legacy)["token"]
    backup.snapshot(home, target, relay_db=relay, legacy=legacy, reviewed=token)
    with pytest.raises(ValueError):
        backup.check_retired(target, home, token)
    change(dbfile, "UPDATE items SET state='stale' WHERE state='proposed'")
    before = backup.digest(dbfile)
    assert backup.check_retired(target, home, token) == dict(retired=4, unknown=1)
    assert before == backup.digest(dbfile)
    change(dbfile, "UPDATE items SET released=1 WHERE state='unknown'")
    with pytest.raises(ValueError):
        backup.check_retired(target, home, token)


def test_present_old_picture_kept_and_missing_image_on_card_reported(old):
    home, target, relay, legacy, dbfile, *_ = old
    legacy.mkdir()
    (legacy / "old.png").write_bytes(b"old")
    change(dbfile, "INSERT INTO card_files VALUES(5002,?)", (json.dumps(["lost.png"]),))
    checked = backup.review(home, legacy)
    assert any(r["field"] == "card_files" for r in checked["review"])
    backup.snapshot(home, target, relay_db=relay, legacy=legacy, reviewed=checked["token"])
    assert (target / "agent/old_sheets/old.png").read_bytes() == b"old"
