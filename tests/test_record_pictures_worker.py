"""聊天记录里的图也交给起草 (the bot's PRM_RECORD_PICTURES, 2026-11-23), the worker's side (tools/claude_relay/worker.py
``record_pictures`` / ``fetch_job_files`` / ``record_pictures_line``, draft_context.py ``record_mark`` / ``hers``), and
the 备用起草模型's ``picture_hold`` "unseen" with the hat index (``unseen_files``).

A job may carry a forwarded 聊天记录's pictures besides her files (``meta.record_pictures``: which item of which record,
who wrote it).  They are downloaded after hers (RECORD_JOB_FILES in all), listed in a line of their own (never in
「达人这次还发来了附件」), matched against the hat index with hers and named so in <photo_matches>; a sample order counts
one as her photo only when she or her side wrote that item.  A job without them is as before.  The real case runs end
to end at the bottom: the boss's record with her order screenshot and her UID, the 开场白 that answers it.

The relay and the PRM service are real (test_prm_worker's, test_prm_boss_groups' for the group), claude a fake
(test_prm_platform_worker's), the hat index test_prm_draft_context_worker's fake hat_match.py, the platform CLIs
platform_fakes' FakeNode.  Every name, id and number is made up.
"""

import json
import os
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, ROOT, bot, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import DESIGNATED, fake_claude, node  # noqa: F401
from test_prm_draft_context_worker import (CLOSE, CODE_A, PINK, SAMPLE_ORDER, SURE, coded_catalog,  # noqa: F401
                                           hats, her_row, mac, order_rules, prompt_of)

from platform_fakes import dy_designated_preview, rule
from src.prm import record_files as R

AT = "11-23 15:00"
TEXT = "[11-23 15:00] [聊天记录] 老板：她要这顶；她：[图片]"


def record_name(place, tag="a1b2c3", suffix=".jpg"):
    return f"{R.PREFIX}{place}-{tag}{suffix}"


def submit(bot, tmp_path, *, hers=(), records=(), text=TEXT, **meta):  # noqa: F811
    """A draft job as the bot queues one: her files ``hers`` [(name, bytes)] and after them a 聊天记录's pictures
    ``records`` [(name, bytes, place, who, by)], ``meta.record_pictures`` naming those."""
    files, marks = [], []
    folder = tmp_path / "sent"
    folder.mkdir(exist_ok=True)
    for name, body in hers:
        path = folder / f"{time.time_ns()}-{name}"
        path.write_bytes(body)
        files.append((name, str(path), len(body)))
    for name, body, place, who, by in records:
        path = folder / f"{time.time_ns()}-{name}"
        path.write_bytes(body)
        files.append((name, str(path), len(body)))
        marks.append({"name": name, "place": place, "who": who, "by": by, "at": AT})
    party = bot.prm.store.party_by_wxid(CREATOR)
    deal = bot.prm.store.deal_of(party["id"])
    job_meta = bot.prm._reply_meta({"party_id": party["id"], "deal_id": deal["id"], "name": "小美", **meta})
    if marks:
        job_meta[R.KEY] = marks
    _, job_id = bot.relay.submit(CREATOR, CREATOR, text, kind="prm", files=tuple(files), meta=job_meta, fresh=True)
    return job_id


def photo_rows(prompt):
    """The lines of the <photo_matches> block (the rule lines before it name the tag too)."""
    start = prompt.index("<photo_matches>\n") + len("<photo_matches>\n")
    return prompt[start:prompt.index("\n</photo_matches>", start)].split("\n")


def plain(fake_claude):  # noqa: F811
    fake_claude.answers(intent="问款", slots={}, stage_proposal="", message_kind="faq", reply_draft="好的老师～",
                        platform_action=None)


# ── a job without them: as before ─────────────────────────────────────────────

def test_a_job_without_a_records_pictures_is_as_before(worker):  # noqa: F811
    job = {"id": 9, "text": "[11:05] 这顶有吗", "meta": {"party_id": 1}}
    base = worker.prm_prompt(job, 1, "小美", "deals/1.md", ["inbox/job-9/图片-1.jpg"], [])
    assert worker.prm_prompt(job, 1, "小美", "deals/1.md", ["inbox/job-9/图片-1.jpg"], [], record_note="") == base
    assert worker.record_pictures(job["meta"]) == {} and worker.record_pictures_line([]) == ""
    assert worker.record_pictures({R.KEY: "x"}) == {} and worker.record_pictures(None) == {}


def test_a_marks_values_are_checked(worker):  # noqa: F811
    marks = worker.record_pictures({R.KEY: [
        {"name": "a.jpg", "place": "3", "who": "她", "by": "老板", "at": AT},
        {"name": "b.jpg", "place": "3a", "who": "坏人", "by": "谁", "at": "昨天"}, "junk", {"name": 7},
        {"name": "a.jpg", "place": "9", "who": "老板"}]})
    assert marks == {"a.jpg": {"place": "3", "who": "她", "by": "老板", "at": AT},
                     "b.jpg": {"place": "", "who": "别人", "by": "", "at": ""}}
    assert worker.picture_words({R.WORDS_KEY: {"图片-1.jpg": 12, "x": True, "y": -1, "z": "9"}}) == {"图片-1.jpg": 12}


# ── they have a line of their own ──────────────────────────────────────────────

def test_a_records_pictures_have_a_line_of_their_own_never_her_attachments_line(worker, bot, fake_claude, tmp_path,  # noqa: F811
                                                                                 workspace):
    plain(fake_claude)
    a, b = record_name("3"), record_name("5")
    job_id = submit(bot, tmp_path, hers=[("图片-1.jpg", b"\xff\xd8\xff hers")],
                    records=[(a, b"\xff\xd8\xff three", "3", "她", "老板"), (b, b"\xff\xd8\xff five", "5", "老板", "老板")])
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    lines = fake_claude.calls()[-1]["prompt"].split("\n")
    attach = [line for line in lines if line.startswith("达人这次还发来了附件")]
    assert attach == [f"达人这次还发来了附件（用 Read 打开，图片可以直接看）：inbox/job-{job_id}/图片-1.jpg"]
    said = worker.RECORD_PICTURES_LINE.format(pictures="、".join([
        f"inbox/job-{job_id}/{a}（{AT} 老板转进群里的聊天记录里第 3 条，她发的）",
        f"inbox/job-{job_id}/{b}（{AT} 老板转进群里的聊天记录里第 5 条，老板发的）"]))
    assert lines.index(said) == lines.index(attach[0]) + 1 and lines.count(said) == 1
    assert said.index("不是她这次发的附件") and "attachments_to_send" in said
    folder = workspace / "inbox" / f"job-{job_id}"
    assert (folder / a).read_bytes() == b"\xff\xd8\xff three" and (folder / b).read_bytes() == b"\xff\xd8\xff five"
    party = bot.prm.store.party_by_wxid(CREATOR)["id"]
    guard = worker.prm_guard({"hook_event_name": "PreToolUse", "tool_name": "Read",
                              "tool_input": {"file_path": f"inbox/job-{job_id}/{a}"}, "cwd": str(workspace)},
                             str(workspace), party, job_id)
    assert guard == ""                                               # (the model may Read them: this job's folder)
    [packet] = bot.prm.store.packets()
    assert packet["status"] == "pending" and packet["text"] == "好的老师～"


def test_only_a_records_pictures_no_attachments_line(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    plain(fake_claude)
    a = record_name("2", suffix=".png")
    job_id = submit(bot, tmp_path, records=[(a, b"\x89PNG two", "2", "她那边", "她那边")])
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    prompt = fake_claude.calls()[-1]["prompt"]
    assert "达人这次还发来了附件" not in prompt and "还有附件没能从 Windows 取到" not in prompt
    assert f"inbox/job-{job_id}/{a}（{AT} 她那边的人转来的聊天记录里第 2 条，她那边发的）" in prompt


def test_a_job_takes_nine_files_at_most_hers_first(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    plain(fake_claude)
    hers = [(f"报价单{n}.pdf", b"%PDF-1.4 " + bytes([n])) for n in range(7)]
    records = [(record_name(str(p)), b"\xff\xd8\xff " + bytes([p]), str(p), "她", "她") for p in (1, 2, 3, 4)]
    job_id = submit(bot, tmp_path, hers=hers, records=records)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    prompt = fake_claude.calls()[-1]["prompt"]
    assert all(f"inbox/job-{job_id}/{name}" in prompt for name, _ in hers)
    assert [p for p in (1, 2, 3, 4) if f"inbox/job-{job_id}/{record_name(str(p))}" in prompt] == [1, 2]
    assert sorted(os.listdir(workspace / "inbox" / f"job-{job_id}")) == sorted(
        [name for name, _ in hers] + [record_name("1"), record_name("2")])


# ── the hat index ────────────────────────────────────────────────────────────

def test_the_hat_index_matches_a_records_pictures_and_names_them(worker, bot, mac):  # noqa: F811
    """<photo_matches> names each as the record's picture it is (which item, who wrote it); one she wrote may stand for a
    sample order's code, one the boss wrote never; her photo memory keeps the mark."""
    order_rules(mac, rows=[her_row(items=PINK)])
    a, b = record_name("3"), record_name("5")
    mac.hats.answers(match={a: SURE, b: SURE})
    job_id = submit(bot, mac.workspace.parent, records=[(a, b"\xff\xd8\xff three", "3", "她", "老板"),
                                                        (b, b"\xff\xd8\xff five", "5", "老板", "老板")])
    run_one(worker, bot, mac.settings)
    [match] = [c for c in mac.hats.calls() if c["args"][0] == "match"]
    assert [os.path.basename(p) for p in match["args"][1:match["args"].index("--top")]] == [a, b]
    rows = photo_rows(prompt_of(mac))
    assert rows[0].startswith("她发的图（和转发的聊天记录里的图）在")
    assert f"{a}（这次交来的老板转进群里的聊天记录里第 3 条的图（她发的），inbox/job-{job_id}/{a}）：有把握" in rows
    assert f"{b}（这次交来的老板转进群里的聊天记录里第 5 条的图（老板发的），inbox/job-{job_id}/{b}）：有把握" in rows
    assert f"  可以用来建寄样单的编码：{CODE_A}" in rows
    assert "  这张图不能用来建寄样单（是聊天记录里老板发的，不是她的图）：只用来认是哪一款" in rows
    memory = json.loads((mac.home / "platform" / "draft-context" / "photos" / f"party-{mac.party['id']}.json")
                        .read_text(encoding="utf-8"))
    assert [p["record"]["who"] for p in memory["photos"]] == ["她", "老板"]


@pytest.mark.parametrize("who, ready", [("她", True), ("她那边", True), ("老板", False), ("我们", False)])
def test_a_sample_order_counts_a_records_picture_only_when_she_or_her_side_wrote_it(worker, bot, mac, who,  # noqa: F811
                                                                                   ready):
    order_rules(mac, rows=[her_row(items=PINK)])                  # (her earlier order: another hat)
    a = record_name("3")
    mac.hats.answers(match={a: SURE})
    mac.claude.answers(message_kind="money", reply_draft="寄样单建好啦", platform_action=SAMPLE_ORDER)   # (CODE_A)
    submit(bot, mac.workspace.parent, records=[(a, b"\xff\xd8\xff three", "3", who, "老板")])
    run_one(worker, bot, mac.settings)
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    if ready:
        assert preview["verdict"] == "ready", preview["problems"]
        facts = [f["value"] for f in preview["facts"] if f["label"] == "对图"]
        assert any(f.startswith(f"{CODE_A} 驼色：对的是这次交来的老板转进群里的聊天记录里第 3 条{who}发的图 {a}") for f in facts)
    else:
        assert preview["verdict"] == "blocked" and packet["meta"]["photo_held"] == [CODE_A]
        assert any("这顶没有照片对过" in p for p in preview["problems"])


def test_a_picture_she_sent_herself_before_stays_hers_in_a_record(worker, bot, mac):  # noqa: F811
    """The same screenshot was hers (she sent it) before the boss forwarded it in a record: it stays her picture."""
    order_rules(mac, rows=[her_row(items=PINK)])
    body = b"\xff\xd8\xff the same screenshot"
    a = record_name("3")
    mac.hats.answers(match={"图片-1.jpg": SURE, a: SURE})
    submit(bot, mac.workspace.parent, hers=[("图片-1.jpg", body)], text="[11-23 14:00] 这顶")
    run_one(worker, bot, mac.settings)
    submit(bot, mac.workspace.parent, records=[(a, body, "3", "老板", "老板")])
    run_one(worker, bot, mac.settings)
    rows = photo_rows(prompt_of(mac))
    assert any(r.startswith(f"{a}（这次发的，") for r in rows) and f"  可以用来建寄样单的编码：{CODE_A}" in rows


# ── 备用起草模型's picture_hold "unseen", with the hat index ────────────────────

KEY = "sk-test" + "0123456789abcdef" * 2


def provider(tmp_path, **extra):
    key = tmp_path / "secret" / "deepseek.key"
    key.parent.mkdir(exist_ok=True)
    key.write_text(KEY + "\n", encoding="utf-8")
    key.chmod(0o600)
    return {"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": str(key),
            "config_dir": str(tmp_path / "claude-deepseek"), **extra}


@pytest.mark.parametrize("answer, held", [(SURE, False), (CLOSE, True)])
def test_unseen_a_picture_the_hat_index_is_sure_of_is_understood_one_it_is_not_waits(worker, bot, mac, answer,  # noqa: F811
                                                                                   held):
    mac.hats.answers(match={"图片-1.jpg": answer})
    plain(mac.claude)
    submit(bot, mac.workspace.parent, hers=[("图片-1.jpg", b"\xff\xd8\xff her hat")], text="[11-23 14:00] 这顶有吗")
    run_one(worker, bot, {**mac.settings, "prm_provider": provider(mac.workspace.parent, picture_hold="unseen")})
    prompt = prompt_of(mac)
    [packet] = bot.prm.store.packets()
    said = worker.PROVIDER_PICTURE_REASON.format(label="DeepSeek")
    if held:
        assert worker.PROVIDER_PICTURE_LINE in prompt and worker.PROVIDER_PICTURE_SEEN_LINE not in prompt
        assert packet["meta"]["hold"] == said and packet["needs_attention"] is True
    else:
        assert worker.PROVIDER_PICTURE_SEEN_LINE in prompt and worker.PROVIDER_PICTURE_LINE not in prompt
        assert "hold" not in packet["meta"] and packet["needs_attention"] is False and said not in packet["reason"]
    assert prompt.index("<photo_matches>") > prompt.index(worker.PROVIDER_PICTURE_SEEN_LINE if not held
                                                          else worker.PROVIDER_PICTURE_LINE)


def test_unseen_a_sure_record_picture_never_lets_an_unread_picture_of_hers_go(worker, bot, mac):  # noqa: F811
    a = record_name("3")
    mac.hats.answers(match={"图片-1.jpg": CLOSE, a: SURE})
    plain(mac.claude)
    submit(bot, mac.workspace.parent, hers=[("图片-1.jpg", b"\xff\xd8\xff her hat")],
           records=[(a, b"\xff\xd8\xff three", "3", "她", "老板")])
    run_one(worker, bot, {**mac.settings, "prm_provider": provider(mac.workspace.parent, picture_hold="unseen")})
    [packet] = bot.prm.store.packets()
    assert packet["meta"]["hold"] == worker.PROVIDER_PICTURE_REASON.format(label="DeepSeek")


# ── the worker stays Python 3.9 ─────────────────────────────────────────────────

def test_the_record_pictures_code_runs_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    worker_py = str(ROOT / "tools" / "claude_relay" / "worker.py")
    script.write_text(
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {worker_py!a})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"marks = w.record_pictures({{'record_pictures': [{{'name': 'r.jpg', 'place': '3', 'who': {'她'!a}, "
        f"'by': {'老板'!a}, 'at': {AT!a}}}]}})\n"
        "line = w.record_pictures_line([('inbox/job-1/r.jpg', dict(marks['r.jpg'], name='r.jpg'))])\n"
        f"assert {'第 3 条'!a} in line and line.startswith(w.RECORD_PICTURES_LINE[:5]), line\n"
        "dc = w.draft_context\n"
        f"entry = {{'name': 'r.jpg', 'rel': 'inbox/job-1/r.jpg', 'now': True, 'hats': [], 'verdict': '', "
        f"'error': '', 'record': {{'place': '3', 'who': {'老板'!a}, 'by': {'老板'!a}}}}}\n"
        "assert not dc.hers(entry) and dc.hers({'name': 'x'})\n"
        "assert dc.record_mark(entry['record'])['at'] == ''\n"
        "job = {'id': 1, 'files': [{'id': 1, 'name': 'a.pdf'}, {'id': 2, 'name': 'r.jpg'}], 'meta': {}}\n"
        "meta = {'record_pictures': [{'name': 'r.jpg', 'place': '3'}]}\n"
        "assert w.unseen_files(job, None, meta) == ['a.pdf']\n"
        "two = [{'id': 1, 'name': 'p-1.jpg'}, {'id': 2, 'name': 'p-1.jpg'}, {'id': 3, 'name': 'q.png'}]\n"
        "assert w.local_names(two) == ['p-1.jpg', 'p-1-2.jpg', 'q.png'], w.local_names(two)\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home")}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")


# ── the real case, end to end ──────────────────────────────────────────────────

@pytest.fixture
def boss_bot(tmp_path):
    """A 老板拉的群 the scan takes over (she, the boss, us), PRM_BOSS_ASKS, PRM_RECORD_PICTURES and PRM_DRAFT_CONTEXT on,
    the relay listening for the worker (test_prm_boss_groups' fake backend with a record's pictures)."""
    from test_prm import Clock
    from test_prm_boss_groups import boss_makes, make
    from test_prm_record_pictures import AskBackend

    b = make(Clock(time.time()), tmp_path / "bot", backend=AskBackend(slow=True), prm_boss_asks="on",
             prm_record_pictures="on", prm_draft_context="on")
    assert boss_makes(b) == 1
    b.relay.start()
    host, port = b.relay.address
    b.url = f"http://{host}:{port}"
    yield b
    b.prm.stop()
    b.relay.stop()


def test_the_real_case_the_bosss_record_with_her_order_screenshot_reaches_the_model_and_the_hat_index(  # noqa: F811
        worker, boss_bot, fake_claude, node, hats, workspace, tmp_path):
    """The boss makes the group and forwards his chat with her (her UID typed in it, a screenshot of her order), no @:
    the 开场白 that answers it carries the screenshot (who wrote it: her); the worker downloads it, lists it in its own
    line, the hat index is 有把握 of it (<photo_matches> names it), the other model with picture_hold "unseen" holds
    nothing for it, and the draft with dy.designated_commission still waits for 「执行」."""
    from test_forwarded_records import as_message, record_xml
    from test_picture_text import picture
    from test_prm_boss_groups import BOSS_ID, GROUP, gmsg
    from platform_fakes import DY_UID

    b = boss_bot
    (workspace / "kb" / "products.json").write_text(json.dumps(coded_catalog(), ensure_ascii=False), encoding="utf-8")
    b.backend.files["3"] = picture(tmp_path / "wechat", "order.png", size=(750, 1624), colour=(240, 240, 240))
    items = [("1", "老板测试", "她的帽子是自己买的，要个专属链接", []), ("1", "小美", f"我的抖音 UID {DY_UID}", []),
             ("2", "小美", "", [])]
    special = as_message(record_xml(items, title="老板测试和小美的聊天记录"))["special"]
    b.prm.handle(gmsg(b, "[文件]", sender=BOSS_ID, msg_type=49, special=special, message_id="boss-real",
                      ts=b.clock.now - 20))
    b.backend.catch_up()
    b.prm.boss_groups.sweep()
    [opening] = b.relay.store.list_jobs(limit=10)
    meta = json.loads(opening["meta"])
    assert meta["opening"] and meta["boss_ask"]["record"] is True and "draft_context" in meta
    [mark] = meta[R.KEY]
    assert (mark["place"], mark["who"], mark["by"]) == ("3", "她", "老板")
    hats.answers(match={mark["name"]: SURE})
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False)])
    fake_claude.answers(message_kind="money", reply_draft="老师好～专属链接这边马上给您弄哈", platform_action=DESIGNATED)
    s = settings(SimpleNamespace(url=b.url), fake_claude, tmp_path, token="t" * 32, prm_workspace=str(workspace),
                 **node.settings(), draft_context={"hat_index": str(hats.dir), "hat_python": sys.executable,
                                                   "gap_sec": 0, "empty_retry_sec": 0},
                 prm_provider=provider(tmp_path, picture_hold="unseen"))
    b.clock.now += 9
    run_one(worker, b, s)
    prompt = fake_claude.calls()[-1]["prompt"]
    rel = f"inbox/job-{opening['id']}/{mark['name']}"
    assert (workspace / rel).is_file() and "达人这次还发来了附件" not in prompt
    assert f"{rel}（{mark['at']} 老板转进群里的聊天记录里第 3 条，她发的）" in prompt
    photos = "\n".join(photo_rows(prompt))
    assert f"{mark['name']}（这次交来的老板转进群里的聊天记录里第 3 条的图（她发的），{rel}）：有把握" in photos
    assert f"可以用来建寄样单的编码：{CODE_A}" in photos
    assert worker.PROVIDER_PICTURE_LINE not in prompt and worker.PROVIDER_PICTURE_SEEN_LINE not in prompt
    [packet] = b.prm.store.packets()
    assert (packet["status"], packet["chat_id"], packet["tool"]) == ("pending", GROUP, "dy.designated_commission")
    assert not packet["meta"].get("hold") and worker.PROVIDER_PICTURE_REASON[:8] not in packet["reason"]
    assert b.prm.decide(packet["id"], "send")["ok"] is False and b.texts == []      # (a platform action: 「执行」 only)
