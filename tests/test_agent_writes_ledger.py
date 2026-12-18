"""The old bot's uncertain writes (review F11): the worker's ledger holds them, and the agent will not write the same thing
over them, before it files a proposal and again before it executes one."""

import json
import os
import time
import uuid

import pytest

from agent_writes_support import Env, designated
from platform_fakes import DY_ITEM, DY_ITEM2, DY_UID, FakeNode, dy_designated_done, dy_designated_preview, rule

PREVIEW = rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False)
DONE = rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)


@pytest.fixture
def node(tmp_path, monkeypatch):
    node = FakeNode(tmp_path / "mac", monkeypatch, python_cli=True)
    node.rules([PREVIEW, DONE])
    return node


@pytest.fixture
def env(tmp_path, monkeypatch, node):
    return Env(tmp_path, monkeypatch, node.settings()["platforms"])


def executes(node):
    return [c["argv"] for c in node.calls() if "--execute" in c["argv"]]


def entry(env, *, status="done", outcome="INDETERMINATE", age=3600.0, item=DY_ITEM, creator=DY_UID, action="dy.designated_commission",
          packet=None, mtime_age=None):
    """An entry of the worker's ledger as ``platforms.claim`` / ``settle`` leave it."""
    key = uuid.uuid4().hex
    ledger = env.worker.platform_ledger()
    started = time.time() - age
    what = {"action": action, "item_id": item, "creator_platform_id": creator, "commission_rate": "20"}
    kept = {"packet_id": packet} if packet else {}
    env.platforms.claim(ledger, key, {"key": key, "status": "started", "started_at": started, "action": what,
                                      "run": {"steps": ["designated"]}, **kept})
    if status == "done":
        env.platforms.settle(ledger, key, {"key": key, "status": "done", "action": what, "run": {"steps": ["designated"]},
                                           "finished_at": started + 30, "record": {"outcome": outcome, "problems": []}, **kept})
    stamp = time.time() - (age if mtime_age is None else mtime_age)
    os.utime(ledger / f"{key}.json", (stamp, stamp))
    return key


def propose(env):
    return env.call("propose_platform_action", designated())


@pytest.mark.parametrize("kw, words", [
    (dict(status="started", age=3600), "一直没有写下结果"),
    (dict(status="done", outcome="INDETERMINATE"), "结果不确定（INDETERMINATE）"),
    (dict(status="done", outcome="ACCEPTED_UNVERIFIED"), "ACCEPTED_UNVERIFIED"),
    (dict(status="done", outcome="PARTIAL"), "PARTIAL"),
    (dict(status="done", outcome="UNKNOWN"), "UNKNOWN"),
], ids=["started-and-never-ended", "indeterminate", "accepted-unverified", "partial", "unknown"])
def test_an_uncertain_write_of_the_old_bot_stops_the_same_proposal(env, node, kw, words):
    entry(env, **kw)
    out = propose(env)
    then = time.time() - kw.get("age", 3600)       # (the entry was stamped a moment ago: its minute, or the one before it)
    whens = {time.strftime("%m-%d %H:%M", time.localtime(then - back)) for back in (0, 60)}
    assert out.error and out.untrusted and "老机器人" in out.text and words in out.text and any(w in out.text for w in whens)
    assert "我已处理" in out.text and "平台后台" in out.text and f"…{DY_UID[-4:]}" in out.text and DY_UID not in out.text
    assert env.rows() == [] and executes(node) == []


@pytest.mark.parametrize("kw", [
    dict(status="started", age=120),                                  # a run that may still be on its way (< 10 minutes)
    dict(status="done", outcome="VERIFIED_SUCCESS"), dict(status="done", outcome="FAILED"), dict(status="done", outcome="NOT_RUN"),
    dict(status="done", outcome="STATE_CONFLICT"),
    dict(status="done", outcome="INDETERMINATE", age=20 * 86400),     # older than 14 days
    dict(status="done", outcome="INDETERMINATE", item=DY_ITEM2),      # another item
    dict(status="done", outcome="INDETERMINATE", creator="5100000000000999"),
    dict(status="done", outcome="INDETERMINATE", action="dy.channel_goods"),
    dict(status="done", outcome="INDETERMINATE", packet="agent-5001-1"),   # the agent's own: its own block covers it
    dict(status="started", age=3600, packet="agent-7-2"),
], ids=["young-started", "verified", "failed", "not-run", "state-conflict", "14-days-old", "other-item", "other-creator",
        "other-action", "agents-own-uncertain", "agents-own-started"])
def test_entries_that_are_no_reason_do_not_stop_a_proposal(env, node, kw):
    entry(env, **kw)
    out = propose(env)
    assert not out.error, out.text


def test_an_old_file_in_the_ledger_is_not_looked_at_and_a_broken_one_does_not_stop_anything(env, node):
    entry(env, status="done", outcome="INDETERMINATE", age=3600, mtime_age=15 * 86400)              # (not touched for 15 days)
    (env.worker.platform_ledger() / "broken.json").write_text("{not json", encoding="utf-8")
    (env.worker.platform_ledger() / "list.json").write_text("[1, 2]", encoding="utf-8")
    assert not propose(env).error


def test_an_entry_that_turns_up_after_the_proposal_stops_the_execution_and_nothing_is_written(env, node):
    assert not propose(env).error
    entry(env, status="done", outcome="INDETERMINATE", age=7200)                  # (the old bot's run ended uncertain meanwhile)
    out = env.proposals.operator_line("s1", "执行 1")
    assert "没有执行" in out.text and "老机器人" in out.text and "我已处理" in out.text
    assert env.state() == "proposed" and executes(node) == [] and "老机器人的台账" in out.note
    assert env.rows()[0]["key"] == ""                                              # (no approval key was taken)


def test_with_nothing_in_the_ledger_the_whole_run_goes_through_as_before(env, node):
    assert not propose(env).error
    done = env.proposals.operator_line("s1", "执行 1")
    assert "已做好" in done.text and len(executes(node)) == 1
    (key,) = [r["key"] for r in env.rows()]
    ledger = env.worker.platform_ledger()
    assert json.loads((ledger / f"{key}.json").read_text(encoding="utf-8"))["packet_id"] == "agent-1-1"
    assert not propose(env).error           # the agent's own finished entry is no reason for the old bot's rule …
    assert "已经做过了" in env.proposals.operator_line("s1", "执行 2").text       # … its own block (done = once) says it
    assert len(executes(node)) == 1
