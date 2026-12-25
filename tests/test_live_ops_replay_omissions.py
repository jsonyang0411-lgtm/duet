"""补回归档遗漏的审批，不能跨场次、跨账号，也不能改写旧报表。"""
import json

import pytest

from src.live_ops import recap_journal
from src.live_ops.recap_actions import fold_actions
from src.live_ops.recap_archive import _save, archive, report_actions, session_dir, versions
from test_live_ops_recap import AT, DAY, inputs
from test_live_ops_unified import SESSION
from tools.live_ops.replay import replay_session


def _row(number, **kwargs):
    return {**dict(plan_id=f"Q{number}", action="heat_start", live_plan_id=SESSION["plan_id"],
                   scene=SESSION["scene"], at=DAY+"T17:12:00", account_digest=SESSION["account"],
                   state="verified_success", results=[{"outcome": "VERIFIED", "task_id": str(number)}]),
            **kwargs}


@pytest.fixture
def initial(tmp_path, monkeypatch):
    monkeypatch.setattr(recap_journal, "journal_dir", lambda: tmp_path / "journal")
    frames = [dict(f, seen_at=f["at"]) for f in inputs()]
    for frame in frames:
        _save(session_dir(tmp_path, SESSION) / "samples" / (frame["kind"] + ".json.gz"), frame)
    actions = fold_actions([_row(101)], SESSION, AT, {}, {})
    report = archive(tmp_path, SESSION, frames, AT, actions=actions)
    return tmp_path / "sessions" / report["file"]


def _write(root, *rows):
    (root / "qc_ledger.jsonl").write_text("\n".join(map(json.dumps, rows)), encoding="utf-8")


def test_replay_accepts_only_proven_omitted_cards(tmp_path, initial):
    _write(tmp_path, _row(101), _row(102), _row(103, account_digest="other"),
           _row(104, live_plan_id="9"), _row(105, scene="uni"), _row(106, account_digest=None),
           _row(107, at=DAY+"T15:59:00"), _row(108, at=DAY+"T20:05:00"),
           _row(109, reviewed_at=DAY+"T22:05:00"))
    before = initial.read_bytes()
    assert "Q102" in replay_session(tmp_path, SESSION["key"])
    assert initial.read_bytes() == before
    replay_session(tmp_path, SESSION["key"], DAY+"T21:00:00", review=True)
    assert initial.read_bytes() == before
    report = next(versions(tmp_path))
    found = [a["q"] for a in report_actions(report["reports"]) if a["source"] == "robot"]
    assert sorted(found) == ["Q101", "Q102"]
    with pytest.raises(ValueError, match="没有新增"):
        replay_session(tmp_path, SESSION["key"], DAY+"T21:10:00", review=True)


def test_replay_may_not_replace_missing_original_with_new_card(tmp_path, initial):
    _write(tmp_path, _row(102))
    with pytest.raises(ValueError, match="原始账本"):
        replay_session(tmp_path, SESSION["key"], DAY+"T21:00:00", review=True)
