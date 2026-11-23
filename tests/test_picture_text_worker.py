"""认出图片里的字给起草用 (the bot's PRM_PICTURE_TEXT, 2026-11-23), the worker's side (tools/claude_relay/worker.py): a draft
job whose text or told context holds the words the bot read off a picture (「（图里的字：…）」, after her 「[图片]」 or after
a forwarded 聊天记录's line) gets one rule in its prompt: what those words are, how far to trust them, that a product
counts as recognised only when its title and price match exactly one in kb/products.md, that numbers and addresses read
only from a picture are repeated back to her.  A job without them is word for word as before (the exact prompts of
tests/test_prm_worker.py and the other worker tests keep those); a record's row with the notes of its pictures is told
whole in <group_context> and <three_party_chat>.  The worker stays Python 3.9.  Every name and line is made up."""

import json
import os
import subprocess

import pytest

from test_prm_worker import BOSS_GROUP, bot, fake_claude, group_job, run_one, settings, worker, workspace  # noqa: F401

from src.prm import boss_groups as bg
from src.prm import picture_text as P

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HER_TEXT = "[11-23 10:00] [图片]（图里的字：我的订单 / 测试牌 复古巴拿马草帽 / ¥ 299.00 / 已签收）\n[11-23 10:01] 这顶还有吗"
RECORD = "[聊天记录] 她：想要这顶；她：[图片]"
NOTES = "\n（聊天记录里第 2 条的图，图里的字：测试牌 复古草帽 ¥299）\n（聊天记录里第 3 条的图这台电脑上还没有，读不了）"
ABSENT = "\n（聊天记录里第 2 条的图这台电脑上还没有，读不了）"


def private_job(text=HER_TEXT, **meta):
    return {"id": 7, "text": text, "meta": {"party_id": 1, "deal_id": 1, "name": "小美", **meta}}


def test_the_bot_and_the_worker_use_the_same_words(worker):
    assert worker.PICTURE_TEXT_MARK == P.MARK and P.MARK in P.HER_NOTE and P.MARK in P.RECORD_READ
    assert worker.RECORD_NOTE_HEAD == P.RECORD_NOTE_HEAD and worker.RECORD_NOTES_CHARS == P.RECORD_NOTES_CHARS
    assert worker.RECORD_ROW_CHARS == bg.RECORD_LINE_CHARS and worker.RECORD_PREFIX == "[聊天记录"
    assert P.RECORD_READ.startswith(P.RECORD_NOTE_HEAD) and P.RECORD_ABSENT.startswith(P.RECORD_NOTE_HEAD)
    assert P.MARK not in P.RECORD_ABSENT                                        # (nothing read: no rule for it)


def test_a_job_with_a_pictures_words_gets_the_rule_once_after_the_attachments_before_her_message(worker):
    for got, note in (([], ""), (["图片-1.jpg"], ""), (["图片-1.jpg"], worker.PROVIDER_PICTURE_LINE)):
        lines = worker.prm_prompt(private_job(), 1, "小美", "deals/1.md", got, [], picture_note=note).split("\n")
        assert lines.count(worker.PICTURE_TEXT_LINE) == 1
        at = lines.index(worker.PICTURE_TEXT_LINE)
        assert at < lines.index("<creator_message>")
        if got:
            assert lines[at - 1 - bool(note)].startswith("达人这次还发来了附件")
        if note:
            assert lines[at - 1] == note                                        # (the other model's line first)
        said = lines[lines.index("<creator_message>") + 1:lines.index("</creator_message>")]
        assert said == HER_TEXT.split("\n")                                     # (her message as it is)
    for word in ("可能有错字、漏字、顺序乱", "kb/products.md", "只有唯一对上一款才算认出来", "以她打的字为准",
                 "复述一遍请她确认", "没有这一句的图照旧当作看不到", "订单截图、后台截图、地址、聊天截图"):
        assert word in worker.PICTURE_TEXT_LINE, word
    assert "\n" not in worker.PICTURE_TEXT_LINE


def test_the_rule_comes_with_the_words_in_the_groups_lines_her_history_or_her_three_party_chat(worker):
    group = {**BOSS_GROUP, "lines": [*BOSS_GROUP["lines"], {"who": "老板", "at": "11-23 09:58", "text": RECORD + NOTES}]}
    opening = group_job(text="", group=group, opening={"at": "11-23 10:00"})
    assert worker.picture_text_line(opening) == worker.PICTURE_TEXT_LINE
    prompt = worker.prm_prompt(opening, 1, "小美", "deals/1.md", [], [])
    assert prompt.count(worker.PICTURE_TEXT_LINE) == 1 and "<creator_message>" not in prompt
    history = private_job(text="[11-23 10:05] 在吗", history=[{"who": "creator", "text": "[11-23 09:00] " + HER_TEXT}])
    assert worker.picture_text_line(history) == worker.PICTURE_TEXT_LINE
    told = private_job(text="[11-23 10:05] 在吗", three_party_chat=[{"who": "老板", "at": "11-23 09:58",
                                                                    "text": RECORD + NOTES}])
    assert worker.picture_text_line(told) == worker.PICTURE_TEXT_LINE


def test_without_the_words_the_prompt_is_as_before(worker, monkeypatch):
    """No 「图里的字：」 anywhere the prompt tells (a plain job, a record whose pictures were not there, the words only in a
    part of the meta this job's prompt does not show): no rule, the prompt as without the feature."""
    group = {**BOSS_GROUP, "lines": [{"who": "老板", "at": "11-23 09:58", "text": RECORD + ABSENT}]}
    jobs = [private_job(text="[11-23 10:00] [图片]\n[11-23 10:01] 这顶还有吗"),
            group_job(group=group),
            private_job(text="[11-23 10:00] 在吗", group={"lines": [{"who": "老板", "text": RECORD + NOTES}]}),
            group_job(three_party_chat=[{"who": "老板", "at": "11-23 09:58", "text": RECORD + NOTES}]),
            {"id": 8, "text": "", "meta": None}]
    prompts = [worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []) for job in jobs[:4]]
    assert all(worker.picture_text_line(job) == "" for job in jobs)
    monkeypatch.setattr(worker, "picture_text_line", lambda job: "")
    assert prompts == [worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []) for job in jobs[:4]]
    assert all(worker.PICTURE_TEXT_LINE not in p for p in prompts)


def test_a_records_row_with_its_pictures_notes_is_told_whole_and_one_without_is_cut_as_before(worker):
    record = "[聊天记录] " + "她：想要白色；" * 140                              # (about 1000 characters)
    record = record[:1000]
    notes = "".join("\n" + P.RECORD_READ.format(n=n, text="字" * 170) for n in range(2, 6))
    row = " ".join((record + notes).split())
    meta = {"channel": "group", "group": {"name": "群", "boss": ["老板"],
                                          "lines": [{"who": "老板", "at": "11-23 09:58", "text": record + notes}]}}
    assert f"老板 11-23 09:58：{row}" in worker.group_context_block(meta).split("\n")
    chat = worker.three_party_chat_block({"three_party_chat": [{"who": "老板", "at": "11-23 09:58",
                                                                "text": record + notes}]})
    assert f"[11-23 09:58] 老板：{row}" in chat.split("\n")
    huge = "[聊天记录] " + "长" * 2000                                          # (no notes: cut where it always was)
    assert len(worker.three_party_chat_block({"three_party_chat": [{"who": "老板", "at": "", "text": huge}]})
               .split("\n")[2]) == len("老板：") + worker.RECORD_ROW_CHARS
    assert worker._row_chars(huge, 300) == worker.RECORD_ROW_CHARS and worker._row_chars("好", 300) == 300
    assert worker._row_chars(record + notes, 300) == worker.RECORD_ROW_CHARS + worker.RECORD_NOTES_CHARS


def test_the_rule_reaches_claude_through_a_real_job(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    meta = {"party_id": 1, "deal_id": bot.prm.store.deal_of(1)["id"], "name": "小美"}
    bot.relay.submit("wxid_creator01", "wxid_creator01", HER_TEXT, kind="prm", meta=meta, fresh=True)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    prompt = json.dumps(fake_claude.calls(), ensure_ascii=False)
    assert prompt.count("是机器人从那张图片上认出来的字") == 1 and "（图里的字：我的订单" in prompt


def test_the_rule_and_the_rows_work_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    worker_py = os.path.join(ROOT, "tools", "claude_relay", "worker.py")
    script.write_text(
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {worker_py!a})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"job = {{'id': 7, 'text': {HER_TEXT!a}, 'meta': {{'party_id': 1, 'deal_id': 1, 'name': 'x'}}}}\n"
        "prompt = w.prm_prompt(job, 1, 'x', 'deals/1.md', [], [])\n"
        "assert prompt.count(w.PICTURE_TEXT_LINE) == 1, prompt\n"
        "plain = {'id': 8, 'text': '[11-23 10:00] hi', 'meta': {'party_id': 1}}\n"
        "assert w.picture_text_line(plain) == ''\n"
        "assert w.PICTURE_TEXT_LINE not in w.prm_prompt(plain, 1, 'x', 'd', [], [])\n"
        f"text = {(RECORD + NOTES)!a}\n"
        "meta = {'channel': 'group', 'group': {'lines': [{'who': 'x', 'at': '11-23 09:58', 'text': text}]}}\n"
        "assert ' '.join(text.split()) in w.group_context_block(meta)\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home")}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
