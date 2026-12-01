"""老板私聊交代的事 (the bot's PRM_BOSS_DM, 2026-11-25), the Mac side (tools/claude_relay/worker.py, draft_context.py): a draft
job of a boss's ask in his private chat (``meta.boss_dm``) gets ONE rule line right after the deal's line (do what he
asks if a platform action can, a sample order from the pictures by jst.sample_order; the reply is a short line TO HIM;
what cannot be done is said plainly and marked); the pictures he handed over count for the photo check (he vouches for
them); a group's 开场白 whose 寄样已安排 is a draft of its own (``meta.boss_dm_ship``) asks her for no picks.  A job
without the keys is word for word as before, and the worker stays Python 3.9.  Every name and number is made up."""

import json
import os
import subprocess

import pytest

from test_prm_worker import (BEFORE_JOBS, ROOT, bot, fake_claude, group_job, run_one, settings, worker,  # noqa: F401
                             workspace)

from src.prm import boss_dm as D
from src.prm import record_files as R

ASK = {"at": 1764036000.0, "boss": "老板", "lines": 1, "records": 1, "pictures": 1}


def dm_job(**meta):
    return {"id": 8, "text": f"{D.MARK}[11-25 10:00] 按图给她建寄样单\n[11-25 09:59] [聊天记录] 甲：[图片]",
            "meta": {"party_id": 1, "deal_id": 1, "name": "小美", D.META: dict(ASK), **meta}}


def test_the_bot_and_the_worker_use_the_same_words(worker):
    assert worker.BOSS_DM_MARK == D.MARK
    assert worker.RECORD_VOUCHED == (D.BY_RECORD, D.BY_OWN) == (R.BY_DM, R.BY_DM_OWN)
    assert set(worker.RECORD_VOUCHED) <= set(worker.RECORD_BY)


def test_the_ask_gets_one_line_right_after_the_deals_line(worker):
    lines = worker.prm_prompt(dm_job(), 1, "小美", "deals/1.md", [], []).split("\n")
    assert lines.count(worker.BOSS_DM_LINE) == 1 and lines.index(worker.BOSS_DM_LINE) == 1
    assert lines.index(worker.BOSS_DM_LINE) < lines.index("<creator_message>")
    for said in ("jst.sample_order", "发给老板的一句短话", "needs_attention", "老板给的图就当她要的款来对", D.MARK):
        assert said in worker.BOSS_DM_LINE
    for odd in (None, True, 1, "x", []):
        assert worker.boss_dm_line({D.META: odd}) == ""


def test_without_the_keys_every_prompt_is_as_before(worker):
    for job, got, failed, invite, before in BEFORE_JOBS:
        assert worker.prm_prompt(job, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
        for key in (D.META, D.SHIP_META):
            odd = {**job, "meta": {**job["meta"], key: "yes"}}
            assert worker.prm_prompt(odd, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
    plain = worker.prm_prompt(group_job(), 1, "小美", "deals/1.md", [], [])
    assert worker.BOSS_DM_LINE not in plain and worker.BOSS_DM_SHIP_LINE not in plain


def test_a_groups_opening_with_the_notice_of_its_own_asks_no_picks(worker):
    opening = group_job(opening={"how": "boss_group", "by": "boss_group"})
    opening["text"] = ""
    lines = worker.prm_prompt({**opening, "meta": {**opening["meta"], D.SHIP_META: {"notice": 5}}}, 1, "小美",
                              "deals/1.md", [], []).split("\n")
    assert lines.count(worker.BOSS_DM_SHIP_LINE) == 1
    assert "不要问她要哪几款" in worker.BOSS_DM_SHIP_LINE
    assert worker.BOSS_DM_SHIP_LINE not in worker.prm_prompt(opening, 1, "小美", "deals/1.md", [], [])


def test_his_pictures_are_listed_as_his_and_count_for_the_photo_check(worker):
    records = [("inbox/job-8/聊天记录图-1-abcdef.jpg", {"place": "1", "who": "别人", "by": D.BY_RECORD, "at": "11-25 09:59"}),
               ("inbox/job-8/老板私聊图-2-abcdef.jpg", {"place": "", "who": "老板", "by": D.BY_OWN, "at": "11-25 10:00"})]
    line = worker.record_pictures_line(records)
    assert "inbox/job-8/聊天记录图-1-abcdef.jpg（11-25 09:59 老板私聊交代时转来的聊天记录里第 1 条，别人发的）" in line
    assert "inbox/job-8/老板私聊图-2-abcdef.jpg（11-25 10:00 老板私聊交代时自己发的图）" in line
    dc = worker.draft_context
    assert dc.hers({"record": records[0][1]}) and dc.hers({"record": records[1][1]})
    assert not dc.hers({"record": {"place": "1", "who": "别人", "by": "老板", "at": ""}})        # (as before)
    assert not dc.hers({"record": {"place": "1", "who": "老板", "by": "老板私聊", "at": ""}})


def test_the_line_reaches_claude_through_a_real_job(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    meta = {"party_id": 1, "deal_id": bot.prm.store.deal_of(1)["id"], "name": "小美", D.META: dict(ASK)}
    bot.relay.submit("wxid_boss01", "wxid_boss01", f"{D.MARK}[11-25 10:00] 按图给她建寄样单", kind="prm", meta=meta,
                     fresh=True, input_closed=True)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    prompt = json.dumps(fake_claude.calls(), ensure_ascii=False)
    assert prompt.count("这一份是老板在他和我们的私聊里交代的事") == 1


def test_the_lines_work_on_the_macs_own_python(tmp_path):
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
        f"lines = w.prm_prompt({dm_job()!a}, 1, {'小美'!a}, 'deals/1.md', [], []).split('\\n')\n"
        "assert lines.count(w.BOSS_DM_LINE) == 1 and lines.index(w.BOSS_DM_LINE) == 1\n"
        f"assert w.boss_dm_ship_line({ {D.SHIP_META: {'notice': 1}}!a}) == w.BOSS_DM_SHIP_LINE\n"
        f"assert w.draft_context.hers({ {'record': {'place': '', 'who': '老板', 'by': D.BY_OWN, 'at': ''}}!a})\n"
        f"assert w.prm_prompt({job!a}, 1, {'小美'!a}, 'deals/1.md', {got!a}, {failed!a}, invite={invite!a}) == {before!a}\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home"),
           "TZ": os.environ.get("TZ", "")}
    env = {k: v for k, v in env.items() if v}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
