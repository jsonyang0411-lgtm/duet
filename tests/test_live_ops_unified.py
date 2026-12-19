"""跨设备收件、按可见时间合并、来源核实和模拟下播，全部使用临时工作区。"""
import json
from datetime import datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest

from src.live_ops import recap_journal as journal
from src.live_ops.recap_actions import evaluate, fold_actions
from src.live_ops.recap_archive import Recorder, _save, archive, read_samples, session_dir, versions
from src.live_ops.recap_data import BEIJING, stamp
from src.live_ops.recap_history import history
from src.live_ops.recap_observed import unified_actions
from test_live_ops_recap import AT, DAY, VIDEO, frame, inputs, task
from tools.live_ops import sync_actions
from tools.live_ops.replay import replay_session

SESSION = dict(key="demo", day=DAY, first=DAY+"T16:00:00", account="acct", anchor="a",
               scene="overall", plan_id="1", advertiser_key=journal.advertiser_key("77"))


def ms(t):
    return int(datetime.fromisoformat(DAY + "T" + t).replace(tzinfo=BEIJING).timestamp() * 1000)


def event(tid="2", **changes):
    data = dict(id=str(uuid4()), start=ms("17:12:10"), end=ms("17:12:12"), source="gpt", plans=["1"],
                account=SESSION["advertiser_key"], scene="overall", command="heat-start",
                targets=[dict(id=tid, outcome="VERIFIED_SUCCESS")], params={"--budget": "100", "--videos": VIDEO},
                writes=1, executed=True, overall="VERIFIED", code=0, anomalous=False, reason="观察ROI")
    return {**data, **changes}


def put(root, row):
    path = root / journal.event_path(row)
    _save(path, row)
    return path


@pytest.fixture(autouse=True)
def inbox(tmp_path, monkeypatch):
    monkeypatch.setattr(journal, "journal_dir", lambda: tmp_path / "journal")
    return journal.journal_dir()


def test_scoped_atomic_and_late(inbox):
    end = event(received=ms("17:25:01"))
    start = {k: v for k, v in end.items() if k not in ("end", "writes", "executed", "overall", "code", "anomalous", "received")}
    start["targets"] = [dict(id="", outcome="UNKNOWN")]
    put(inbox, start)
    put(inbox, end)
    for event_row in (event(account=journal.advertiser_key("78")), event(plans=["2"]), event(scene="uni"),
                      event(start=ms("15:59:58")), event(command="heating-create", anchor="333")):
        put(inbox, event_row)
    (inbox / DAY / "bad.json").write_text("{")
    (inbox / DAY / "bad.json.tmp").write_text("{")
    early, gaps = journal.cli_actions(SESSION, [], DAY+"T17:25:00")
    assert gaps == 1 and len(early) == 1 and early[0]["state"] == "uncertain"
    late, _ = journal.cli_actions(SESSION, [], AT, early)
    assert len(late) == 1 and late[0]["state"] == "verified_success"
    assert late[0]["known"] == stamp(DAY+"T17:25:01") and late[0]["q"] == early[0]["q"]
    assert late[0]["children"][0]["id"] == "2"
    assert journal.cli_actions(dict(SESSION, end=DAY+"T17:12:00"), [], AT)[0] == []


def test_receipt_semantics(inbox):
    put(inbox, event(command="heat-stop", targets=[dict(id=str(i), outcome=state) for i, state in
        enumerate(["VERIFIED_SUCCESS", "NO_CHANGE_NEEDED", "FAILED", "ACCEPTED_UNVERIFIED"], 1)]))
    for ident, values in [("6", {"anomalous": True}), ("7", {"writes": 0}), ("8", {"writes": 2}),
                          ("9", {"targets": [dict(id="9", outcome="NO_CHANGE_NEEDED")], "writes": 0})]:
        put(inbox, event(ident, **values))
    put(inbox, event(source="cli", command="plan-roi-batch", writes=2, plans=["1", "2"],
                     targets=[dict(id="1", outcome="VERIFIED_SUCCESS"), dict(id="2", outcome="FAILED")]))
    actions, gaps = journal.cli_actions(SESSION, [], AT)
    assert not gaps
    partial, = [a for a in actions if a["state"] == "partial"]
    assert [c["outcome"] for c in partial["children"]] == ["VERIFIED", "NO_CHANGE", "FAILED", "UNCERTAIN"]
    assert {a["children"][0]["id"]: a["state"] for a in actions if a["action"] == "heat_start"} == {
        "6": "uncertain", "7": "failed", "8": "uncertain", "9": "no_change"}
    hit, = [a for a in actions if a["source"] == "cli"]
    assert hit["children"] == [{"id": "1", "outcome": "VERIFIED"}]


def test_close_all_sources_and_batches(inbox, tmp_path):
    for i in range(1, 18):
        put(inbox, event(str(i), batch=("a" if i <= 3 else "b") * 24))
    q = dict(plan_id="Q1", action="heat_start", budget_delta_yuan=100, live_plan_id="1", at=DAY+"T17:12:00",
             state="verified_success", verified_task_id="21")
    robot = fold_actions([q], SESSION, AT, {}, {})
    samples = inputs()
    report = archive(tmp_path, SESSION, samples, AT, actions=robot)
    rows = report["reports"][0]["actions"]
    assert sum(a["source"] == "gpt" for a in rows) == 17
    assert sum(a["source"] == "robot" for a in rows) == 1
    assert {a["children"][0]["id"] for a in rows if a["source"] == "observed"} == {"20", "22", "23", "30"}
    group, = [g for g in report["reports"][0]["groups"] if g["materials"] == [VIDEO] and g["purpose"] == "叠投"]
    assert [group[k]["pay_roi"] for k in ("first", "later", "total")] == [9.04, 1.28, 3.12]
    assert "GPT 直调 17 条" in report["summary"]
    assert history([report], task_id="2")[0]["actions"][0]["source"] == "gpt"


def task_read(time, amount, bid, group="running", detail=None):
    row = task(42, amount, 1, 100, created="15:30:00", status=group)
    row["bidYuan"] = bid
    row["status"]["detail"] = detail
    at = stamp(DAY+"T"+time)
    return dict(frame("tasks", [row]), at=at, seen_at=at)


def test_bid_and_mixed_sources(inbox):
    put(inbox, event("42", command="heat-bid", params={"--to": "52"}))
    samples = [task_read("17:11:57", 1, 50), task_read("17:12:15", 2, 52), task_read("17:17:20", 6, 52),
               task_read("17:27:30", 14, 52, "paused", "手动暂停"),
               task_read("17:28:30", 15, 52, "paused", "系统暂停")]
    rows, _ = unified_actions(samples, SESSION, AT, [])
    assert [a["source"] for a in rows] == ["gpt", "external", "system"]
    assert rows[1]["since"] == samples[2]["at"] and "手动暂停" in rows[1]["params"]["投放状态"]
    assert "系统调控" in evaluate(rows, [], samples)
    periods = rows[0]["children"][0]["periods"]["tasks"]
    assert [periods[k]["cost"] for k in ("约5分钟", "约15分钟", "回读至收盘")] == [4, 12, 13]
    put(inbox, event("42", command="heat-switch", start=ms("17:26:00"), end=ms("17:26:03"), params={"--to": "off"}))
    rows, _ = unified_actions(samples, SESSION, AT, [])
    assert [a["source"] for a in rows] == ["gpt", "gpt", "system"]


def test_roi_log_snapshot_and_cli(inbox, tmp_path):
    engine = SimpleNamespace(workspace=tmp_path, account_digest=lambda: SESSION["account"])
    recorder = Recorder(engine, {"session": SESSION})
    data = {"planId": "1", "listKey": "present", "rows": [
        {"modifyTs": str(ms(t) // 1000), "beforeRoi2Goal": n} for t, n in
        [("17:16:40", 4), ("17:12:11", 3), ("15:50:00", 2)]]}
    recorder.observe("plan-roi-log", data, ["--id", "1"], AT)
    main = inputs()[0]
    samples = [dict(main, at=stamp(DAY+"T17:10:00"), target=3, budget=1000),
               dict(main, at=stamp(DAY+"T17:20:00"), target=5, budget=1200),
               *read_samples(session_dir(tmp_path, SESSION), AT)]
    put(inbox, event("1", command="plan-roi", params={"--from": "3", "--to": "4"}))
    rows, _ = unified_actions(samples, SESSION, AT, [])
    assert [r["action"] for r in rows] == ["plan_roi", "plan_roi", "plan_change"]
    assert rows[1]["params"]["变更前目标"] == 4 and list(rows[2]["params"]) == ["预算"]
    assert "目标" in evaluate(rows, [], samples)
    assert len(unified_actions(samples[:2], SESSION, AT, [])[0]) == 2


def test_manual_review_and_receipts_after_close(tmp_path, inbox):
    source = [dict(f, seen_at=f["at"]) for f in inputs()]
    for f in source:
        _save(session_dir(tmp_path, SESSION) / "samples" / (f["kind"] + ".json.gz"), f)
    first = archive(tmp_path, SESSION, source, AT)
    original = (tmp_path / "sessions" / first["file"]).read_text()
    q = next(a["q"] for a in first["reports"][0]["actions"] if a["children"][0]["id"] == "3")
    with pytest.raises(ValueError):
        replay_session(tmp_path, "demo", DAY+"T21:00:00", True, ["Q1"])
    assert "本人确认手动" in replay_session(tmp_path, "demo", DAY+"T21:00:00", True, [q])
    put(inbox, event(received=ms("21:01:00")))
    new = replay_session(tmp_path, "demo", DAY+"T21:02:00", True)
    assert "GPT 直调" in new and "本人确认手动" in new
    early = replay_session(tmp_path, "demo", AT)
    assert "GPT 直调" not in early and "本人确认手动" not in early
    assert next(versions(tmp_path))["revision"]["cost"] == 0
    assert original == (tmp_path / "sessions" / first["file"]).read_text()


def test_sync_sender_and_receiver(inbox, tmp_path, monkeypatch):
    record = event()
    put(inbox, record)
    remote = tmp_path / "windows"
    answers = []
    def ssh(cmd, **kw):
        assert cmd[0] == "ssh" and "-oBatchMode=yes" in cmd
        with monkeypatch.context() as other:
            other.setattr(journal, "journal_dir", lambda: remote)
            other.setattr(sync_actions.time, "time_ns", lambda: (ms("17:13:00") + len(answers)*1000) * 1000000)
            ack = sync_actions.receive(kw["input"])
        answers.append(ack)
        return SimpleNamespace(stdout=ack.encode() if len(answers) > 1 else b"")
    monkeypatch.setattr(sync_actions.subprocess, "run", ssh)
    with pytest.raises(ValueError):
        sync_actions.send("win")
    assert sync_actions.send("win") == 1 and sync_actions.send("win") == 0
    assert len(answers) == 2 and answers[0] == answers[1]
    assert json.loads((remote / journal.event_path(record)).read_text())["received"] == ms("17:13:00")
    for altered in (dict(record, id="../out"), dict(record, cookie="x"), dict(record, params={"--name": "x"}),
                    dict(record, command="not-live"), dict(record, targets=[{"id":"1","outcome":"VERIFIED","extra":1}])):
        with pytest.raises(ValueError):
            sync_actions.receive(json.dumps(altered).encode())
    with pytest.raises(ValueError):
        sync_actions.send("-oInvalid")
    assert sync_actions.agent("win")["StartInterval"] == 30


def test_q_caller_marks_cli(monkeypatch):
    from test_live_ops_engine import qc
    calls = []
    def run(argv, **kw):
        calls.append(kw["env"])
        return SimpleNamespace(returncode=0, stdout=b"{}", stderr=b"")
    monkeypatch.setattr(qc.subprocess, "run", run)
    runner = qc.node_runner("/dy", "fake")
    runner(["node", "bin/dy.mjs", "qianchuan", "heat-start", "--execute"])
    assert calls[0]["DY_LIVE_OPS_ORIGIN"] == "robot"


def test_boost_steps_keep_partial_success(inbox):
    put(inbox, event(command="boost-edit", writes=2, params={"--budget": "160", "--duration": "2"},
                     targets=[dict(id="30", field="budget", outcome="VERIFIED_SUCCESS"),
                              dict(id="30", field="duration", outcome="FAILED")]))
    before = dict(frame("boost", [dict(task(30, 1, 0, 0, created="15:00:00"), budgetYuan=100,
                                       endTimeText="18:00:00")]), at=stamp(DAY+"T17:11:58"))
    after = dict(frame("boost", [dict(task(30, 2, 1, 60, created="15:00:00"), budgetYuan=160,
                                      endTimeText="19:00:00")]), at=stamp(DAY+"T17:12:15"))
    rows, _ = unified_actions([before, after], SESSION, AT, [])
    assert len(rows) == 2 and rows[0]["state"] == "partial" and list(rows[1]["params"]) == ["结束时间"]
    text = evaluate(rows, [], [before, after])
    assert "预算 · VERIFIED" in text and "时长 · FAILED" in text


def test_two_changes_in_one_second_only_one_matched(inbox):
    put(inbox, event("1", command="plan-roi", params={"--from": "3", "--to": "4"}))
    at = stamp(DAY+"T17:12:11")
    log = dict(kind="roi_log", source="plan-roi-log", at=AT, complete=True,
               rows=[dict(at=at, before=3), dict(at=at, before=4)])
    actions, _ = unified_actions([log], SESSION, AT, [])
    assert len(actions) == 2 and actions[1]["params"]["变更前目标"] == 4


def test_cross_day_receipt_once_and_no_id_is_uncertain(inbox):
    from src.live_ops.recap_archive import assign_actions, report_actions
    start = ms("23:59:58")
    put(inbox, event(start=start, end=start + 4000))
    put(inbox, event("", start=start + 5000, end=start + 6000))
    actions, gaps = journal.cli_actions(SESSION, [], "2026-12-18T00:01:00")
    assert not gaps and [a["state"] for a in actions] == ["verified_success", "uncertain"]
    reports = [dict(day=DAY), dict(day="2026-12-18")]
    assign_actions(reports, actions)
    assert [len(r["actions"]) for r in reports] == [1, 1] and report_actions(reports) == actions
