"""老板转进群的聊天记录也算他交代的事 (the bot's PRM_BOSS_ASKS, part D, 2026-11-23), the Mac side
(tools/claude_relay/worker.py): a group job whose ``meta.boss_ask`` says ``record`` gets BOSS_ASK_RECORD_LINE instead of
the @ line (no line of the boss's own; the record is the premise: in <group_context> for the group's 开场白, the marked
line of <creator_message> once we spoke there; the same exception; a 开场白 may be one short line, sent only once the
专属佣金 is verified).  The @ variant and every job without the key are word for word as before; Python 3.9 too.
Every name and number is made up."""

import json
import os
import subprocess

import pytest

from test_prm_worker import (BEFORE_JOBS, BOSS_GROUP, BOSS_GROUP_LINE, ROOT, bot, fake_claude, group_job,  # noqa: F401
                             run_one, settings, worker, workspace)

RECORD_TEXT = "[11-23 15:01] 〔老板交代〕[聊天记录] 老板：她的帽子是自己买的，要个专属链接；她：我的抖音 UID 5100000000000002"
OPENING = {"how": "boss_group", "by": "boss_group"}


def record_job(text=RECORD_TEXT, **meta):
    return group_job(text=text, **{"boss_ask": {"at": 1795417260.0, "record": True}, **meta})


def opening_job(**meta):
    return group_job(text="", **{"opening": OPENING, "boss_ask": {"at": 1795417260.0, "record": True}, **meta})


@pytest.mark.parametrize("words", [
    "老板转进群的聊天记录交代的事", "老板没有 @ 我们", "前因后果", "<group_context>", "〔老板交代〕", "<creator_message>",
    "不写老板的名字", "不要说「您说的」", "例外只有这一种", "dy.designated_commission", "一位一位照抄",
    "群里的开场白", "老师好～专属链接这边马上给您弄哈", "专属佣金核验成功以后才发出去", "不写链接", "不写任何号码"])
def test_the_record_variant_says_what_the_brief_asks(worker, words):
    assert words in worker.BOSS_ASK_RECORD_LINE, words


def test_the_record_variant_carries_the_ats_exception_word_for_word(worker):
    exception = worker.BOSS_ASK_LINE[worker.BOSS_ASK_LINE.index("例外只有这一种："):]
    assert exception in worker.BOSS_ASK_RECORD_LINE and "\n" not in worker.BOSS_ASK_RECORD_LINE


def test_a_record_ask_gets_the_variant_right_after_the_groups_line_and_an_at_keeps_its_own(worker):
    lines = worker.prm_prompt(record_job(), 1, "小美", "deals/1.md", [], []).split("\n")
    assert lines[1] == BOSS_GROUP_LINE and lines[2] == worker.BOSS_ASK_RECORD_LINE
    assert worker.BOSS_ASK_LINE not in lines
    said = lines[lines.index("<creator_message>") + 1:lines.index("</creator_message>")]
    assert said == [RECORD_TEXT]
    # the group's 开场白 answering it: the variant, then the opening's own line; no <creator_message>
    opening = worker.prm_prompt(opening_job(), 1, "小美", "deals/1.md", [], []).split("\n")
    assert opening[2] == worker.BOSS_ASK_RECORD_LINE and worker.opening_line(opening_job()["meta"]) in opening
    assert "<creator_message>" not in opening
    # an @ (no ``record``, or one that is not true) keeps the @ line word for word
    for ask in ({"at": 1.0}, {"at": 1.0, "record": False}, {"at": 1.0, "record": "true"}, {"at": 1.0, "record": 1}):
        told = worker.prm_prompt(group_job(text=RECORD_TEXT, boss_ask=ask), 1, "小美", "deals/1.md", [], [])
        assert worker.BOSS_ASK_LINE in told.split("\n") and worker.BOSS_ASK_RECORD_LINE not in told


def test_without_the_key_every_prompt_is_as_before(worker):
    for job, got, failed, invite, before in BEFORE_JOBS:
        assert worker.prm_prompt(job, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
        told = {**job, "meta": {**job["meta"], "boss_ask": {"at": 1.0, "record": True}}}   # (not a group job)
        assert worker.prm_prompt(told, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
    assert worker.boss_ask_line({"boss_ask": {"at": 1.0, "record": True}}) == ""


def test_the_line_reaches_claude_through_a_real_job(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    meta = {"party_id": 1, "deal_id": bot.prm.store.deal_of(1)["id"], "name": "小美", "channel": "group",
            "group": BOSS_GROUP, "opening": OPENING, "boss_ask": {"at": 1795417260.0, "record": True}}
    bot.relay.submit("200000001@chatroom", "200000001@chatroom", "", kind="prm", meta=meta, fresh=True)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    prompt = json.dumps(fake_claude.calls(), ensure_ascii=False)
    assert prompt.count("这一份是老板转进群的聊天记录交代的事") == 1 and "这一份是老板在群里 @ 我们交代的事" not in prompt


def test_the_variant_works_on_the_macs_own_python(tmp_path):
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
        f"lines = w.prm_prompt({record_job()!a}, 1, {'小美'!a}, 'deals/1.md', [], []).split('\\n')\n"
        f"assert lines[1] == {BOSS_GROUP_LINE!a} and lines[2] == w.BOSS_ASK_RECORD_LINE\n"
        "assert w.boss_ask_line({'channel': 'group', 'boss_ask': {'at': 1.0}}) == w.BOSS_ASK_LINE\n"
        f"assert w.prm_prompt({job!a}, 1, {'小美'!a}, 'deals/1.md', {got!a}, {failed!a}, invite={invite!a}) == {before!a}\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home"),
           "TZ": os.environ.get("TZ", "")}
    env = {k: v for k, v in env.items() if v}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
