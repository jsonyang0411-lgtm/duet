"""老板在群里 @ 我们交代的事 (the bot's PRM_BOSS_ASKS, 2026-11-23), the Mac side (tools/claude_relay/worker.py): a draft
job of a linked group whose ``meta.boss_ask`` is a dict (a boss's @ of this account there, its words marked
「〔老板交代〕」) is told, right after the group's own lines, what the mark means (do it by the kb, the reply is for her
side in the group: 「老师」「您」, no boss's name, no @) and its one exception (no sample order of ours: this draft
opens her 专属佣金 itself, one product, the UID copied, ≤ 25 %, the prefix in the slots, reply empty; the product or
the UID not known: one short question).  A job without the key (an older bot, the switch off), or with anything that is
not a dict, is word for word as before, and the worker stays Python 3.9.  Every name and number is made up."""

import json
import os
import subprocess

import pytest

from test_prm_worker import (BEFORE_JOBS, BOSS_GROUP, BOSS_GROUP_LINE, ROOT, bot, fake_claude, group_job,  # noqa: F401
                             run_one, settings, worker, workspace)

from src.prm import service as prm_service

MARK = "〔老板交代〕"
ASK_TEXT = f"[11-23 14:31] {MARK}@商务号\u2005做下专属链接"


def ask_job(text=ASK_TEXT, **meta):
    return group_job(text=text, **{"boss_ask": {"at": 1795415460.0}, **meta})


def test_the_bot_and_the_worker_mark_a_bosss_ask_with_the_same_words(worker):
    assert worker.BOSS_ASK_MARK == prm_service.BOSS_ASK_MARK == MARK and MARK in worker.BOSS_ASK_LINE


def test_a_bosss_ask_gets_one_line_right_after_the_groups(worker):
    lines = worker.prm_prompt(ask_job(), 1, "小美", "deals/1.md", [], []).split("\n")
    assert lines[1] == BOSS_GROUP_LINE and lines[2] == worker.BOSS_ASK_LINE
    assert lines.count(worker.BOSS_ASK_LINE) == 1
    said = lines[lines.index("<creator_message>") + 1:lines.index("</creator_message>")]
    assert said == [ASK_TEXT]                                             # the boss's words as they are, the mark kept
    # with her side's other people drafted too: after their line
    both = worker.prm_prompt(ask_job(group={**BOSS_GROUP, "her_side": True}), 1, "小美", "deals/1.md", [], [])
    assert both.split("\n")[1:4] == [BOSS_GROUP_LINE, worker.HER_SIDE_LINE, worker.BOSS_ASK_LINE]
    assert "\n" not in worker.BOSS_ASK_LINE


@pytest.mark.parametrize("words", [
    "「只回她说的」这一份不算", "照 kb/ 把老板交代的事办了", "回复发在群里", "「老师」「您」", "不写老板的名字", "不 @ 任何人",
    "她没有我们寄的样", "dy.designated_commission", "一份只填一个商品", "kb/products.md", "恰好对上一个",
    "一位一位照抄", "不超过 25", "他没说就填 25", "「专属链接前缀」", "「【合作单上她的称呼专属】」", "实在写不成就记「要」",
    "reply_draft 空着", "系统再派一步建这个商品的链接", "只问一句缺的那一样", "寄样、发货盘、做手卡、报价",
    "「老板在群里 @ 我们交代的事」"])
def test_the_line_says_what_the_brief_asks(worker, words):
    assert words in worker.BOSS_ASK_LINE, words


def test_without_the_key_or_with_another_value_every_prompt_is_as_before(worker):
    for job, got, failed, invite, before in BEFORE_JOBS:
        assert worker.prm_prompt(job, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
        told = {**job, "meta": {**job["meta"], "boss_ask": {"at": 1.0}}}                  # (not a group job: nothing)
        assert worker.prm_prompt(told, 1, "小美", "deals/1.md", got, failed, invite=invite) == before
    plain = worker.prm_prompt(group_job(text=ASK_TEXT), 1, "小美", "deals/1.md", [], [])
    assert worker.BOSS_ASK_LINE not in plain
    for odd in (None, True, 1, "yes", [], [1.0]):
        told = worker.prm_prompt(group_job(text=ASK_TEXT, boss_ask=odd), 1, "小美", "deals/1.md", [], [])
        assert told == plain, odd
    assert worker.boss_ask_line({"channel": "group", "boss_ask": {"at": 1.0}}) == worker.BOSS_ASK_LINE
    assert worker.boss_ask_line({"boss_ask": {"at": 1.0}}) == ""
    assert worker.boss_ask_line({"channel": "buyin", "boss_ask": {"at": 1.0}}) == ""


def test_the_line_reaches_claude_through_a_real_job(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    meta = {"party_id": 1, "deal_id": bot.prm.store.deal_of(1)["id"], "name": "小美", "channel": "group",
            "group": BOSS_GROUP, "boss_ask": {"at": 1795415460.0}}
    bot.relay.submit("200000001@chatroom", "200000001@chatroom", ASK_TEXT, kind="prm", meta=meta, fresh=True)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    prompt = json.dumps(fake_claude.calls(), ensure_ascii=False)
    assert prompt.count("这一份是老板在群里 @ 我们交代的事") == 1 and MARK + "@商务号" in prompt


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
        f"lines = w.prm_prompt({ask_job()!a}, 1, {'小美'!a}, 'deals/1.md', [], []).split('\\n')\n"
        f"assert lines[1] == {BOSS_GROUP_LINE!a} and lines[2] == w.BOSS_ASK_LINE\n"
        f"assert w.BOSS_ASK_MARK == {MARK!a}\n"
        "assert w.boss_ask_line({'channel': 'group', 'boss_ask': True}) == ''\n"
        f"assert w.prm_prompt({job!a}, 1, {'小美'!a}, 'deals/1.md', {got!a}, {failed!a}, invite={invite!a}) == {before!a}\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home"),
           "TZ": os.environ.get("TZ", "")}
    env = {k: v for k, v in env.items() if v}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
