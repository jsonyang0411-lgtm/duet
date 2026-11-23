"""群里亲手回话不转人工接管 (PRM_GROUP_KEEP_COPILOT on Windows, 2026-11-17), the Mac side (tools/claude_relay/worker.py): a
draft job told an operator's line by hand in the group with the copilot on (the bot's ``meta.hand_reply`` = ``{"at":
<when the latest was written>}``, the line in ``meta.history``) says so after the history block (``hand_reply_line``: the
operator answered her by hand in the group at HH:MM, no takeover; what he answered is not answered again nor
contradicted; a mere 「好的」「稍等」 does not answer her; nothing left: reply_draft empty, why in reason) instead of
「人工接管结束了，下面是达人最新发来的消息。」.  Without the key, or with a malformed one, every prompt is word for word as
before, and the worker stays Python 3.9.  Every name is made up."""

import os
import subprocess
import time

import pytest

from test_prm_worker import (BEFORE_JOBS, ROOT, bot, fake_claude, group_job, run_one, settings, worker,  # noqa: F401
                             workspace)

AT = time.mktime((2026, 11, 17, 14, 35, 0, 0, 0, -1))
SAID = "[11-17 14:35] 两三百，我发您看看款式"
HISTORY = [{"who": "operator", "text": SAID}]
TAKEOVER = "人工接管结束了，下面是达人最新发来的消息。"


def hand_job(text="[11-17 14:31] 你们家帽子多少钱", **meta):
    return group_job(text=text, **{"history": HISTORY, "hand_reply": {"at": AT}, **meta})


def test_a_line_by_hand_in_the_group_is_told_as_such_and_no_takeover_is_claimed(worker):
    line = worker.hand_reply_line({"hand_reply": {"at": AT}})
    assert line == worker.HAND_REPLY_LINE.format(at="14:35")
    for said in ("运营 14:35 在群里亲手回她的话", "没有转人工接管", "每一句前面是她说的时间", "不要再答一遍",
                 "不要说得和运营不一样", "「好的」「稍等」「我看一下」", "不要再说稍等", "reply_draft 就空着", "在 reason 里写为什么"):
        assert said in line, said
    lines = worker.prm_prompt(hand_job(), 1, "小美", "deals/1.md", [], []).split("\n")
    assert TAKEOVER not in lines and "人工接管结束了" not in "\n".join(lines)
    at = lines.index(line)
    assert lines[at - 2:at] == [SAID, "</operator_message>"]                  # right after the record
    assert lines[at + 2:at + 5] == ["<creator_message>", "[11-17 14:31] 你们家帽子多少钱", "</creator_message>"]
    # an int and a float alike; her lines read too late in the history too: still the operator's sentence
    assert worker.hand_reply_line({"hand_reply": {"at": int(AT)}}) == line
    missed = hand_job(history=[{"who": "creator", "text": "[11-17 08:00] 样品寄出了吗", "missed": True}, *HISTORY])
    told = worker.prm_prompt(missed, 1, "小美", "deals/1.md", [], []).split("\n")
    assert line in told and "下面是达人最新发来的消息。" not in told


def test_without_the_key_or_with_a_bad_one_every_prompt_is_as_before(worker):
    for job, got, failed, invite, before in BEFORE_JOBS:
        for bad in (None, "14:35", True, 1, [], {}, {"at": None}, {"at": "1763361300"}, {"at": True}, {"at": False},
                    {"at": float("nan")}, {"at": float("inf")}, {"at": -5}, {"at": 0}, {"at": 10 ** 20},
                    {"at": 10 ** 400}, {"at": [AT]}, {"when": AT}):
            told = {**job, "meta": {**job["meta"], "hand_reply": bad}}
            assert worker.prm_prompt(told, 1, "小美", "deals/1.md", got, failed, invite=invite) == before, bad
            assert worker.hand_reply_line(told["meta"]) == "", bad
        assert worker.prm_prompt(job, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
    # a good one changes that one sentence only (a job with a history and her message)
    job, got, failed, invite, before = BEFORE_JOBS[0]
    told = {**job, "meta": {**job["meta"], "hand_reply": {"at": AT}}}
    assert worker.prm_prompt(told, 1, "小美", "deals/1.md", got, failed, invite=invite) == before.replace(
        TAKEOVER, worker.HAND_REPLY_LINE.format(at="14:35"))


def test_a_job_with_no_message_of_hers_says_nothing_after_the_record_as_before(worker):
    """A 开场白 (no message of hers) told the line by hand: the record before its wording, no sentence after it."""
    job = hand_job(text="", opening={"how": "boss_group", "by": "boss_group"})
    prompt = worker.prm_prompt(job, 1, "小美", "deals/1.md", [], [])
    assert "</operator_message>" in prompt and "没有转人工接管" not in prompt and TAKEOVER not in prompt


def test_a_job_told_a_line_by_hand_runs_through_the_worker(worker, bot, fake_claude, tmp_path, workspace):
    meta = {"party_id": 1, "deal_id": bot.prm.store.deal_of(1)["id"], "name": "小美", **hand_job()["meta"]}
    bot.relay.submit("40000000001@chatroom", "wxid_creator01", "[11-17 14:31] 你们家帽子多少钱", kind="prm", meta=meta,
                     fresh=True)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    [call] = fake_claude.calls()
    lines = call["prompt"].split("\n")
    line = worker.HAND_REPLY_LINE.format(at="14:35")
    assert lines.index(SAID) < lines.index(line) < lines.index("[11-17 14:31] 你们家帽子多少钱")
    assert TAKEOVER not in lines


def test_the_line_by_hand_works_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    job, got, failed, invite, before = BEFORE_JOBS[0]
    script = tmp_path / "smoke.py"
    # (long UTF-8 source lines break Python 3.9's reader: the values go in as ASCII escapes, ``!a``)
    script.write_text(
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!a})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"job = {hand_job()!a}\n"
        f"lines = w.prm_prompt(job, 1, {'小美'!a}, 'deals/1.md', [], []).split('\\n')\n"
        "line = w.HAND_REPLY_LINE.format(at='14:35')\n"
        f"assert lines[lines.index(line) - 1] == '</operator_message>' and {TAKEOVER!a} not in lines\n"
        "assert w.hand_reply_line({'hand_reply': {'at': 10 ** 400}}) == ''\n"
        "assert w.hand_reply_line({'hand_reply': {'at': float('nan')}}) == ''\n"
        f"plain = {job!a}\n"
        f"assert w.prm_prompt(plain, 1, {'小美'!a}, 'deals/1.md', {got!a}, {failed!a}, invite={invite!a}) == {before!a}\n"
        "plain['meta']['hand_reply'] = {'at': 'x'}\n"
        f"assert w.prm_prompt(plain, 1, {'小美'!a}, 'deals/1.md', {got!a}, {failed!a}, invite={invite!a}) == {before!a}\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home"),
           "TZ": os.environ.get("TZ", "")}
    env = {k: v for k, v in env.items() if v}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
