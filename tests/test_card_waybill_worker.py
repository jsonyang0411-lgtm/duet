"""卡片上的运单号 (the bot's PRM_CARD_WAYBILL, 2026-11-27), the worker's side (tools/claude_relay/worker.py): a draft job whose
text or told context holds the waybill the bot read off a courier card she shared (「（卡片上的运单号：…）」) gets one rule in
its prompt: that is the waybill she sent, never ask her for it again, put it into jst.return_order when she sends her
samples back, the reply need not repeat it; one read off the card's picture is said so in the note.  A job without it is
word for word as dc89acb's worker (git) makes it.  End to end (the real relay, PRM service and worker; a fake claude that
takes the waybill the prompt names; a fake node): her card, with the number in its XML or only on its picture (the real
WCDB backend finds the picture's file by its name, a fake recognizer reads it), becomes a draft with jst.return_order
carrying that waybill, previewed, approved once, made once, 「收到」 sent; nobody asks her for the number.  The worker stays
Python 3.9.  Every name, number, id and waybill here is made up."""

import hashlib
import json
import os
import subprocess
import sys
import textwrap
import types
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_card_waybill import TITLE, WAERR, card_xml, jpeg, xor
from test_prm_worker import TOKEN, BOSS_GROUP, group_job, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import node  # noqa: F401
from test_picture_text import Ocr

from platform_fakes import (
    JST_UID, RET_NICK, RET_NO, RET_ORDER, RET_WAYBILL, catalog, jst_mine, ret_done, ret_list, ret_preview, ret_row,
    ret_sample_row, rule,
)
from src.prm import card_waybill as C
from src.prm import picture_text as P
from src.prm.service import PrmService
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

ROOT = Path(__file__).resolve().parents[1]
BASE = "dc89acb"
CARD_LINE = f"[11-27 10:00] [小程序·顺丰速运+] {TITLE}（卡片上的运单号：{RET_WAYBILL}）"
READ_LINE = CARD_LINE + f"（卡片上的字：待上门 / 运单号 {RET_WAYBILL}）"
UNREAD_LINE = f"[11-27 10:00] [小程序·顺丰速运+] {TITLE}（卡片上的运单号：没读到）"


def private_job(text=CARD_LINE, **meta):
    return {"id": 7, "text": text, "meta": {"party_id": 1, "deal_id": 1, "name": "小美", **meta}}


def test_the_bot_and_the_worker_use_the_same_words(worker):
    assert worker.CARD_WAYBILL_MARK == C.MARK
    assert C.MARK in C.NUMBERS_NOTE and C.MARK in C.notes([], courier_card=True)
    assert P.MARK not in C.WORDS_NOTE and P.MARK not in C.NUMBERS_NOTE       # (never the picture words' rule by itself)
    assert worker.CARD_WAYBILL_MARK not in worker.PICTURE_TEXT_LINE


def test_a_job_with_a_cards_waybill_gets_the_rule_once_after_the_picture_rule_before_her_message(worker):
    for text in (CARD_LINE, READ_LINE, UNREAD_LINE, CARD_LINE + "\n[11-27 10:01] [图片]（图里的字：订单 已签收）"):
        lines = worker.prm_prompt(private_job(text), 1, "小美", "deals/1.md", [], []).split("\n")
        assert lines.count(worker.CARD_WAYBILL_LINE) == 1, text
        at = lines.index(worker.CARD_WAYBILL_LINE)
        assert at < lines.index("<creator_message>")
        if worker.PICTURE_TEXT_LINE in lines:
            assert lines.index(worker.PICTURE_TEXT_LINE) == at - 1               # (right after the picture words' rule)
        said = lines[lines.index("<creator_message>") + 1:lines.index("</creator_message>")]
        assert said == text.split("\n")                                         # (her message as it is)
    for word in ("这就是她发来的运单号", "不要再请她发、补发或者核对运单号", "jst.return_order", "waybills",
                 "不用复述单号", "卡片上的字", "批准前请对一下卡片", "没读到", "needs_attention 设为 true",
                 "「图里的字」那条说的复述核对不用于它"):
        assert word in worker.CARD_WAYBILL_LINE, word
    assert "\n" not in worker.CARD_WAYBILL_LINE


def test_the_rule_comes_with_the_mark_in_her_history_the_groups_lines_or_her_three_party_chat(worker):
    group = {**BOSS_GROUP, "lines": [*BOSS_GROUP["lines"], {"who": "群成员", "at": "11-27 09:58", "text": CARD_LINE}]}
    assert worker.card_waybill_line(group_job(text="", group=group, opening={"at": "11-27 10:00"})) == \
        worker.CARD_WAYBILL_LINE
    history = private_job(text="[11-27 10:05] 收到了吗", history=[{"who": "creator", "text": CARD_LINE}])
    assert worker.card_waybill_line(history) == worker.CARD_WAYBILL_LINE
    told = private_job(text="[11-27 10:05] 在吗", three_party_chat=[{"who": "老板", "at": "11-27 09:58",
                                                                    "text": CARD_LINE}])
    assert worker.card_waybill_line(told) == worker.CARD_WAYBILL_LINE
    # (the mark only in a part of the meta this job's prompt does not show: no rule)
    assert worker.card_waybill_line(private_job(text="[11-27 10:05] 在吗", group={"lines": [{"text": CARD_LINE}]})) == ""


def _old_worker():
    """dc89acb's worker.py (git), its neighbours read where they are now; None when git cannot give it."""
    try:
        source = subprocess.run(["git", "show", f"{BASE}:tools/claude_relay/worker.py"], cwd=ROOT, capture_output=True,
                                text=True, timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    # duet 这边加了达人资料那句说明（ensure_creator_profile），旧版补上同一句再比
    source = source.replace('就是任务里说的案卷；别的达人的案卷不能碰），', '就是任务里说的案卷；旁边同一个编号的「-达人资料.md」是系统写的档位、主播类型，只读；别的达人的不能碰），')
    module = types.ModuleType("old_worker_card_base")
    module.__file__ = str(ROOT / "tools/claude_relay/worker.py")
    sys.modules["old_worker_card_base"] = module
    exec(compile(source, module.__file__, "exec"), module.__dict__)
    return module


def test_without_the_mark_the_prompt_is_word_for_word_the_old_workers(worker):
    """No 「卡片上的运单号：」 anywhere the prompt tells (the line the bot made before, with the switch off; a plain job; a
    group's; a job with a picture's words): the rule is not there and the prompt is dc89acb's to the byte."""
    old = _old_worker()
    if old is None:
        pytest.skip("git cannot give dc89acb's worker")
    old_line = f"[11-27 10:00] [小程序] {TITLE} {WAERR}"
    jobs = [private_job(old_line), private_job("[11-27 10:00] 老师能寄样吗"),
            private_job("[11-27 10:00] [图片]（图里的字：订单 已签收）"), group_job(group=BOSS_GROUP),
            private_job(old_line, history=[{"who": "creator", "text": old_line}]),
            {"id": 8, "text": "", "meta": None}]
    for job in jobs:
        assert worker.card_waybill_line(job) == ""
        for got, failed in (([], []), (["图片-1.jpg"], ["文件.pdf"])):
            assert worker.prm_prompt(job, 1, "小美", "deals/1.md", got, failed) == old.prm_prompt(
                job, 1, "小美", "deals/1.md", got, failed)
    assert worker.prm_system_note({}) == old.prm_system_note({})


def test_the_rule_works_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    worker_py = os.path.join(str(ROOT), "tools", "claude_relay", "worker.py")
    script.write_text(
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {worker_py!a})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"job = {{'id': 7, 'text': {CARD_LINE!a}, 'meta': {{'party_id': 1, 'deal_id': 1, 'name': 'x'}}}}\n"
        "prompt = w.prm_prompt(job, 1, 'x', 'deals/1.md', [], [])\n"
        "assert prompt.count(w.CARD_WAYBILL_LINE) == 1, prompt\n"
        "plain = {'id': 8, 'text': '[11-27 10:00] hi', 'meta': {'party_id': 1}}\n"
        "assert w.card_waybill_line(plain) == '' and w.CARD_WAYBILL_LINE not in w.prm_prompt(plain, 1, 'x', 'd', [], [])\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home")}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")


# ── end to end: her card → jst.return_order with its waybill ───────────────────────────────────────────────────────

FAKE_CLAUDE = textwrap.dedent("""\
    import json, os, re, sys
    args = sys.argv[1:]
    prompt = json.loads(sys.stdin.readline())["message"]["content"]
    with open(os.environ["FAKE_CLAUDE_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"args": args, "prompt": prompt}) + "\\n")
    found = re.search("\\u5361\\u7247\\u4e0a\\u7684\\u8fd0\\u5355\\u53f7\\uff1a([A-Z0-9\\u3001]+)\\uff09", prompt)
    waybills = found.group(1).split("\\u3001") if found else []
    draft = {"intent": "寄回样品", "slots": {}, "stage_proposal": "", "message_kind": "other",
             "reply_draft": "收到" if waybills else "老师麻烦发一下运单号哦", "attachments_to_send": [],
             "needs_attention": False, "reason": "kb：她分享了快递卡片"}
    if waybills:
        draft["platform_action"] = {"action": "jst.return_order", "creator_platform_id": os.environ["FAKE_CREATOR_NO"],
                                    "waybills": waybills, "note": "卡片上的运单号"}
    print(json.dumps({"type": "result", "result": json.dumps(draft, ensure_ascii=False), "structured_output": draft,
                      "is_error": False, "total_cost_usd": 0.01, "permission_denials": []}, ensure_ascii=False))
""")


@pytest.fixture
def fake_claude(tmp_path, monkeypatch):
    """A claude that takes the waybill the prompt names after 「卡片上的运单号：」 into jst.return_order (and, without one,
    asks her for the waybill: what the drafts did before)."""
    script = tmp_path / "claude"
    script.write_text(f"#!{sys.executable}\n" + FAKE_CLAUDE, encoding="utf-8")
    script.chmod(0o755)
    log = tmp_path / "calls.jsonl"
    monkeypatch.setenv("FAKE_CLAUDE_LOG", str(log))
    monkeypatch.setenv("FAKE_CREATOR_NO", RET_NO)
    return SimpleNamespace(path=str(script), calls=lambda: [
        json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else [])


@pytest.fixture
def world(tmp_path, monkeypatch, node, workspace, worker, fake_claude):  # noqa: F811
    """The real relay and PRM service (PRM_CARD_WAYBILL on), the real WCDB backend over test_chat_peek's fake WeChat 4
    database as its backend (her card's picture found there by its name), a fake recognizer; the Mac's worker with a
    fake claude and a fake node."""
    from test_boss_groups_backend import HER, GroupDb
    from test_chat_peek import backend_of
    from test_new_friends import Clock as WeChatClock

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(worker.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(worker.platforms, "RETURN_READBACK_GAP_SEC", 0)
    cfg = SimpleNamespace(claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1",
                          claude_relay_port=0, claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
                          claude_relay_max_chars=1500, admin_wxid="wxid_admin", prm_copilot="on", prm_db=":memory:",
                          prm_card_waybill="on")
    relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), files_dir=tmp_path / "relay", send=lambda c, t: True)
    sent = []
    prm = PrmService(cfg, relay, store=PrmStore(":memory:"), send=lambda c, t: sent.append((c, t)) or True,
                     send_file=lambda c, p: True)
    db = GroupDb(WeChatClock())
    backend = backend_of(db, tmp_path)
    prm.boss_groups.attach(backend)
    ocr = Ocr(["待上门", f"运单号 {RET_WAYBILL}"])
    prm.card_reader = P.PictureText(ocr)
    prm.register(HER, "小美")
    relay.start()
    host, port = relay.address
    bot = SimpleNamespace(relay=relay, prm=prm, url=f"http://{host}:{port}", texts=[])
    (workspace / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **node.settings(jst_expect_uid=JST_UID))
    node.rules([rule(["samples", "--mine"], jst_mine(ret_sample_row())),
                rule(["return-create"], ret_preview(), execute=False),
                rule(["return-create"], ret_done(), execute=True),
                rule(["returns"], ret_list(ret_row()))])
    yield SimpleNamespace(bot=bot, db=db, backend=backend, her=HER, ocr=ocr, sent=sent, settings=s, node=node,
                          claude=fake_claude, tmp_path=tmp_path)
    prm.stop()
    relay.stop()


def her_card(w, xml, name=""):
    """She shares a card (with its picture's name in packed_info_data, and the picture where WeChat 4 keeps it when
    ``name``); the backend hands it on as its poller does (``_peek_message``: the same standardizing)."""
    from test_chat_peek import packed
    from test_chat_peek_records import put

    at = w.db.clock.now - 10
    w.db.say(w.her, w.her, xml, at, local_type=49)
    if name:
        w.db.chats[w.her][0]["packed_info_data"] = packed(name)
        put(w.tmp_path, w.her, "{m}/Img", f"{name}_t.dat", xor(jpeg((200, 10, 10), (600, 480))), at + 1)
    [line] = [x for x in w.backend.chat_lines(w.her)["lines"] if x["at"] == int(at)]
    message, _ = w.backend._peek_message(w.her, line["id"])
    w.bot.prm.handle(message)
    job = w.bot.relay.store.list_jobs(1)[0]
    with w.bot.relay.store._lock:                                  # no need to wait SETTLE_SEC in a test
        w.bot.relay.store._conn.execute("UPDATE relay_jobs SET ready_at = NULL WHERE id = ?", (job["id"],))
        w.bot.relay.store._conn.commit()
    return job


@pytest.mark.parametrize("where", ["xml", "picture"])
def test_her_card_becomes_a_return_order_with_its_waybill_and_nobody_asks_her_for_it(worker, world, where):  # noqa: F811
    w = world
    if where == "xml":
        job = her_card(w, card_xml(pagepath=f"pages/share/index.html?waybillNo={RET_WAYBILL}&from=share"))
    else:
        job = her_card(w, card_xml(), name=hashlib.md5(b"her card").hexdigest())
    assert f"（卡片上的运单号：{RET_WAYBILL}）" in job["text"] and "waerrpage" not in job["text"]
    assert len(w.ocr.calls) == (1 if where == "picture" else 0)
    run_one(worker, w.bot, w.settings)
    [call] = w.claude.calls()
    assert call["prompt"].count(worker.CARD_WAYBILL_LINE) == 1
    [packet] = w.bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert packet["status"] == "pending" and packet["tool"] == "jst.return_order" and preview["verdict"] == "ready", preview
    assert packet["platform"]["action"]["waybills"] == [RET_WAYBILL] and packet["text"] == "收到"
    assert preview["run"] == {"steps": ["create"], "platform": "DY", "nick": RET_NICK, "account": RET_NO}
    assert not any("--execute" in c["argv"] for c in w.node.calls())           # (previewed only)
    assert w.bot.prm.decide(packet["id"], "execute")["ok"]
    run_one(worker, w.bot, w.settings)
    [made] = [c["argv"] for c in w.node.calls() if "--execute" in c["argv"]]
    assert f"--lid={RET_WAYBILL}" in made and f"--daren={RET_NICK}" in made
    done = w.bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved" and done["platform"]["execution"]["created"]["return_order_no"] == RET_ORDER
    w.bot.prm.send_approved()
    assert w.sent == [(w.her, "收到")]                                          # (never 「发一下运单号」)


def test_with_the_switch_off_the_same_card_has_the_old_line_and_the_draft_asks_her_again(worker, world):  # noqa: F811
    """What happened on 2026-11-26 (the fake claude stands in for a model that sees no number): the old line, a draft
    that asks her for the waybill, no return order."""
    w = world
    w.bot.prm._card_waybill = False                                          # (the switch off, everything else alike)
    job = her_card(w, card_xml(), name=hashlib.md5(b"her card").hexdigest())
    assert job["text"].endswith(f"[小程序] {TITLE} {WAERR}") and w.ocr.calls == []
    run_one(worker, w.bot, w.settings)
    [packet] = w.bot.prm.store.packets()
    assert packet["tool"] == "message.send" and packet["text"] == "老师麻烦发一下运单号哦"
    assert worker.CARD_WAYBILL_LINE not in w.claude.calls()[0]["prompt"]
