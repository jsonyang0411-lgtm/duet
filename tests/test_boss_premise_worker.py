"""老板私聊转来的聊天记录也算前提 (the bot's PRM_BOSS_PREMISE, 2026-11-23), the Mac side (tools/claude_relay/worker.py): a draft
job whose ``meta.premise_accounts`` names her platform accounts (kept on her deal from what a boss forwarded) gets ONE
line saying the deal knows them (use them, do not ask her again; ask only when the preview cannot find the account; one
read off a picture may be misread).  A job without the key (an older bot, the switch off), or with anything else in it,
is word for word as before, and the worker stays Python 3.9.  Every name and number is made up."""

import json
import os
import subprocess

import pytest

from test_prm_worker import (BEFORE_JOBS, ROOT, bot, fake_claude, group_job, run_one, settings, worker,  # noqa: F401
                             workspace)

from src.prm import premise

ACCOUNTS = [{"kind": "xhs", "no": "xiaomei_01", "source": "picture"},
            {"kind": "uid", "no": "5100000000000002", "source": "text"}]
LINE = ("合作单上记着她的平台号（老板转来的聊天记录里的，图上认出来的可能有错字）：小红书号 xiaomei_01（图上认出的）；"
        "抖音 UID 5100000000000002。要用平台号时先用它，不要再问她；平台预览说找不到这个号时再问她。")


def test_the_bot_and_the_worker_use_the_same_key_and_labels(worker):
    assert worker.PREMISE_KEY == premise.KEY
    assert worker.PREMISE_LABELS == premise.LABELS


def test_her_accounts_get_one_line_before_her_message(worker):
    job = group_job(**{premise.KEY: ACCOUNTS})
    lines = worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []).split("\n")
    assert lines.count(LINE) == 1
    assert lines.index(LINE) < lines.index("<creator_message>")
    # her private chat's job (and a 开场白's, a step's: every job of hers with the key) the same
    private = {"id": 7, "text": "[11-23 10:00] 口令发一下", "meta": {"party_id": 1, "deal_id": 1, "name": "小美",
                                                                  premise.KEY: ACCOUNTS[:1]}}
    said = worker.prm_prompt(private, 1, "小美", "deals/1.md", [], [])
    assert ("合作单上记着她的平台号（老板转来的聊天记录里的，图上认出来的可能有错字）：小红书号 xiaomei_01（图上认出的）。"
            "要用平台号时先用它，不要再问她；平台预览说找不到这个号时再问她。") in said.split("\n")


def test_only_accounts_of_their_shape_are_told_each_kind_once(worker):
    odd = [{"kind": "xhs", "no": "xiaomei_01"}, {"kind": "xhs", "no": "another_02"}, {"kind": "uid", "no": "abc123"},
           {"kind": "douyin", "no": "dy test"}, {"kind": "phone", "no": "13800001111"}, "xiaomei_01", None,
           {"kind": "douyin", "no": "dy_test.01", "source": "text"}]
    assert worker.premise_line({premise.KEY: odd}) == (
        "合作单上记着她的平台号（老板转来的聊天记录里的，图上认出来的可能有错字）：小红书号 xiaomei_01；抖音号 dy_test.01。"
        "要用平台号时先用它，不要再问她；平台预览说找不到这个号时再问她。")
    for nothing in ([], None, "xiaomei_01", {"kind": "xhs"}, [{"kind": "uid", "no": "12ab"}]):
        assert worker.premise_line({premise.KEY: nothing}) == "", nothing


def test_without_the_key_or_with_nothing_usable_every_prompt_is_as_before(worker):
    for job, got, failed, invite, before in BEFORE_JOBS:
        assert worker.prm_prompt(job, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
        told = {**job, "meta": {**job["meta"], premise.KEY: [{"kind": "xhs", "no": "?"}]}}
        assert worker.prm_prompt(told, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
    plain = worker.prm_prompt(group_job(), 1, "小美", "deals/1.md", [], [])
    assert "合作单上记着她的平台号" not in plain
    for odd in (None, True, 1, "xiaomei_01", {}, [], [1]):
        assert worker.prm_prompt(group_job(**{premise.KEY: odd}), 1, "小美", "deals/1.md", [], []) == plain, odd


def test_a_bai_ying_draft_is_as_before(worker):
    job = {"id": 9, "text": "老师好", "meta": {"party_id": 1, "deal_id": 1, "name": "小美", "channel": "buyin",
                                             "conversation": "c1", premise.KEY: ACCOUNTS}}
    plain = {**job, "meta": {k: v for k, v in job["meta"].items() if k != premise.KEY}}
    assert worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []) == worker.prm_prompt(plain, 1, "小美", "deals/1.md", [], [])


def test_the_line_reaches_claude_through_a_real_job(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    meta = {"party_id": 1, "deal_id": bot.prm.store.deal_of(1)["id"], "name": "小美", premise.KEY: ACCOUNTS}
    bot.relay.submit("wxid_creator", "wxid_creator", "[11-23 10:00] 辛苦做口令", kind="prm", meta=meta, fresh=True)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    prompt = json.dumps(fake_claude.calls(), ensure_ascii=False)
    assert prompt.count("合作单上记着她的平台号") == 1 and "小红书号 xiaomei_01（图上认出的）" in prompt


def test_the_line_works_on_the_macs_own_python(tmp_path):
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
        f"assert w.premise_line({ {premise.KEY: ACCOUNTS}!a}) == {LINE!a}\n"
        f"lines = w.prm_prompt({group_job(**{premise.KEY: ACCOUNTS})!a}, 1, {'小美'!a}, 'deals/1.md', [], []).split('\\n')\n"
        f"assert lines.count({LINE!a}) == 1\n"
        "assert w.premise_line({'premise_accounts': [{'kind': 'uid', 'no': 'x'}]}) == ''\n"
        f"assert w.prm_prompt({job!a}, 1, {'小美'!a}, 'deals/1.md', {got!a}, {failed!a}, invite={invite!a}) == {before!a}\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home"),
           "TZ": os.environ.get("TZ", "")}
    env = {k: v for k, v in env.items() if v}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
