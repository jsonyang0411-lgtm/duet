"""老板私聊交代的事 with the bot's PRM_TASKS=on (2026-11-27), the worker's side (tools/claude_relay/worker.py
``BOSS_DM_TASKS_LINE`` / ``boss_dm_tasks_line``): a boss's ask whose job says the bot's task stage makes the sample order
(``meta.boss_dm.tasks`` true) gets ONE more rule right after BOSS_DM_LINE: fill no jst.sample_order, the reply to him a
short acknowledgement.  Any other job's prompt is 9279894's (git), byte for byte; the worker stays Python 3.9.  Every
name and number is made up."""

import json
import os
import subprocess
import sys
import types

import pytest

from test_boss_dm_worker import ASK, dm_job
from test_prm_worker import (BEFORE_JOBS, ROOT, bot, fake_claude, run_one, settings, worker,  # noqa: F401
                             workspace)

from src.prm import boss_dm as D

BASE = "9279894"


def test_the_bot_and_the_worker_use_the_same_key(worker):  # noqa: F811
    assert worker.BOSS_DM_TASKS_KEY == D.TASKS_KEY == "tasks"


def test_the_tasks_line_comes_right_after_the_asks_line_only_when_the_job_says_so(worker):  # noqa: F811
    job = dm_job()
    job["meta"][D.META][D.TASKS_KEY] = True
    lines = worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []).split("\n")
    assert lines.index(worker.BOSS_DM_LINE) == 1 and lines.index(worker.BOSS_DM_TASKS_LINE) == 2
    assert lines.count(worker.BOSS_DM_TASKS_LINE) == 1 and lines.index(worker.BOSS_DM_TASKS_LINE) < lines.index(
        "<creator_message>")
    for said in ("「做事」", "不要填 jst.sample_order", "给老板的一句短话", "不说已经建好", "不写号码"):
        assert said in worker.BOSS_DM_TASKS_LINE
    for odd in (False, 1, "true", None, [], {}):
        meta = {D.META: {**ASK, D.TASKS_KEY: odd}}
        assert worker.boss_dm_tasks_line(meta) == ""
    assert worker.boss_dm_tasks_line({D.TASKS_KEY: True}) == ""            # (not a boss's ask)
    assert worker.boss_dm_tasks_line({D.META: "yes"}) == ""


def _old_worker():
    """worker.py of 9279894 (git), its neighbours read where they are now; None when git cannot give it."""
    try:
        source = subprocess.run(["git", "show", f"{BASE}:tools/claude_relay/worker.py"], cwd=ROOT, capture_output=True,
                                text=True, timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    module = types.ModuleType(f"old_worker_{BASE}")
    module.__file__ = str(ROOT / "tools/claude_relay/worker.py")
    sys.modules[module.__name__] = module
    exec(compile(source, module.__file__, "exec"), module.__dict__)
    return module


def test_without_the_key_every_prompt_is_9279894s(worker):  # noqa: F811
    old = _old_worker()
    if old is None:
        pytest.skip("git cannot give 9279894's worker")
    jobs = [(dm_job(), [], [], ""), *((job, got, failed, invite) for job, got, failed, invite, _ in BEFORE_JOBS)]
    off = dm_job()
    off["meta"][D.META][D.TASKS_KEY] = False
    jobs.append((off, [], [], ""))
    for job, got, failed, invite in jobs:
        assert (worker.prm_prompt(job, 1, "小美", "deals/1.md", got, failed, invite=invite)
                == old.prm_prompt(job, 1, "小美", "deals/1.md", got, failed, invite=invite))


def test_the_line_reaches_claude_through_a_real_job(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    meta = {"party_id": 1, "deal_id": bot.prm.store.deal_of(1)["id"], "name": "小美",
            D.META: {**ASK, D.TASKS_KEY: True}}
    bot.relay.submit("wxid_boss01", "wxid_boss01", f"{D.MARK}[11-27 14:05] 他又要新寄两个，你帮他建一下单", kind="prm",
                     meta=meta, fresh=True, input_closed=True)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    prompt = json.dumps(fake_claude.calls(), ensure_ascii=False)
    assert prompt.count("这一件的寄样单由机器人的「做事」那一段准备") == 1


def test_the_line_works_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    job = dm_job()
    job["meta"][D.META][D.TASKS_KEY] = True
    script = tmp_path / "smoke.py"
    # (long UTF-8 source lines break Python 3.9's reader: the values go in as ASCII escapes, ``!a``)
    script.write_text(
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!a})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"lines = w.prm_prompt({job!a}, 1, {'小美'!a}, 'deals/1.md', [], []).split('\\n')\n"
        "assert lines.index(w.BOSS_DM_TASKS_LINE) == 2, lines[:3]\n"
        f"assert w.BOSS_DM_TASKS_LINE not in w.prm_prompt({dm_job()!a}, 1, {'小美'!a}, 'deals/1.md', [], [])\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home"),
           "TZ": os.environ.get("TZ", "")}
    env = {k: v for k, v in env.items() if v}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
