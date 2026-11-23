"""Which bot database the case files belong to (2026-11-19).

A Windows bot restarted from another folder came up on an empty PRM database: its creators were numbered from 1 again,
and the drafts worker wrote other creators' events into the case files ``deals/<party_id>.md`` of the first ones.  Now
the PRM database has an id of its own (``PrmStore.db_identity``), the relay puts it on every prm job it hands out
(``meta.prm_db``) and in GET /relay/health, and the worker keeps it next to the case files (``.prm_db``): another
database's job touches nothing there.

Against the real relay, PRM service and worker (tests/test_prm_worker.py's fixtures and fake ``claude``); every name and
number here is made up.
"""

import json
import os
import sqlite3
import stat
import subprocess
import time
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_worker import (  # noqa: F401
    CREATOR, ROOT, TOKEN, bot, creator_says, fake_claude, run_one, settings, worker, workspace)
from src.prm.store import DB_ID_KEY, PrmStore
from src.relay.service import PRM_DB_FEATURE, PRM_DB_KEY, ClaudeRelay
from src.relay.store import PRM, RelayStore
from src.web.server import _relay_job_for_console

OTHER_ID = "0123456789abcdef0123456789abcdef"       # another database's id (made up)


def health(url: str) -> tuple[bytes, dict]:
    request = urllib.request.Request(url + "/relay/health", headers={"Authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(request, timeout=10) as answer:
        body = answer.read()
    return body, json.loads(body)


def case(workspace: Path, n: int, text: str = "") -> Path:
    (workspace / "deals").mkdir(exist_ok=True)
    path = workspace / "deals" / f"{n}.md"
    path.write_text(text or f"# 合作单：测试达人{n}（编号 {n}）\n\n## 进展记录\n\n- 11-01 寄了 2 顶\n", encoding="utf-8")
    return path


def marker(workspace: Path, text: str) -> Path:
    path = workspace / ".prm_db"
    path.write_text(text, encoding="utf-8")
    return path


def attention(bot) -> str:
    return bot.prm.store.deal(1)["attention"]


# ── the bot: the database's identity ──────────────────────────────────────

def test_the_database_gets_its_id_once_and_keeps_it_over_a_reopen(tmp_path):
    path = tmp_path / "prm.db"
    store = PrmStore(path)
    first = store.db_identity()
    assert len(first["id"]) == 32 and int(first["id"], 16) >= 0 and first["max_party"] == 0
    store.close()
    again = PrmStore(path)
    assert again.db_identity() == first                           # the same id after a reopen
    again.close()
    assert PrmStore(tmp_path / "other.db").db_identity()["id"] != first["id"]
    assert PrmStore(":memory:").db_identity()["id"] != PrmStore(":memory:").db_identity()["id"]


def test_a_database_from_before_the_id_gets_one_on_its_first_open_and_keeps_what_it_had(tmp_path):
    path = tmp_path / "prm.db"
    conn = sqlite3.connect(path)                                  # an older bot's database: prm_meta without the id
    conn.execute("CREATE TABLE prm_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '')")
    conn.execute("INSERT INTO prm_meta (key, value) VALUES ('auto_mode', '1')")
    conn.commit()
    conn.close()
    store = PrmStore(path)
    made = store.db_identity()["id"]
    assert len(made) == 32 and store.meta_value("auto_mode") == "1" and store.meta_value(DB_ID_KEY) == made
    store.close()
    assert PrmStore(path).db_identity()["id"] == made


def test_max_party_is_the_highest_creator_number_the_database_ever_gave(tmp_path):
    store = PrmStore(tmp_path / "prm.db")
    for n in range(3):
        store.add_party(f"wxid_test{n}", f"测试达人{n}")
    assert store.db_identity()["max_party"] == 3
    with store._lock:                                             # (no creator is ever deleted; were one, still 3)
        store._conn.execute("DELETE FROM parties WHERE id = 3")
        store._conn.commit()
    assert store.db_identity()["max_party"] == 3


# ── the relay: every prm job and GET /relay/health carry it ────────────────

def test_a_prm_job_carries_the_identity_as_it_is_at_hand_out_and_the_stored_job_does_not(worker, bot, fake_claude,
                                                                                         tmp_path, workspace):
    job_id = creator_says(bot, "你好")
    bot.prm.register("wxid_creator02", "测试达人二")             # registered after the job was queued
    client = worker.RelayClient(bot.url, TOKEN)
    job = client.next_job(wait=0, settings=settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    assert job["id"] == job_id
    assert job["meta"][PRM_DB_KEY] == {"id": bot.prm.store.db_identity()["id"], "max_party": 2}   # read at hand-out
    stored = bot.relay.store.get(job_id)
    assert PRM_DB_KEY not in json.loads(stored["meta"])          # what the console and the bot read: as it was
    assert set(_relay_job_for_console(stored)) == {"id", "kind", "status", "text", "project", "created_at",
                                                   "claimed_at", "finished_at", "duration_s", "result", "error",
                                                   "cancel_requested"}
    assert "prm_db" not in json.dumps(bot.relay.snapshot())


def test_health_says_the_identity_and_its_feature_with_prm_on(bot):
    _, answer = health(bot.url)
    assert answer[PRM_DB_KEY] == bot.prm.store.db_identity() and PRM_DB_FEATURE in answer["features"]
    bot.prm.register("wxid_creator02", "测试达人二")
    assert health(bot.url)[1][PRM_DB_KEY]["max_party"] == 2


def test_without_prm_nothing_of_it_byte_for_byte(tmp_path, worker):
    cfg = SimpleNamespace(claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1",
                          claude_relay_port=0, claude_relay_prefix="cc", claude_relay_wxids=[],
                          claude_relay_db=":memory:", claude_relay_max_chars=1500, admin_wxid="wxid_admin")
    relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), files_dir=tmp_path / "relay", send=lambda c, t: True)
    relay.register_kind(PRM, lambda job: True)                   # a job of the prm kind, but no PRM service
    relay.start()
    try:
        host, port = relay.address
        url = f"http://{host}:{port}"
        body, _ = health(url)
        assert body == json.dumps({"ok": True, "kinds": ["admin", "prm"], "operator_files": True, "features": []},
                                  ensure_ascii=False).encode("utf-8")
        relay.submit("wxid_test", "wxid_test", "你好", kind=PRM, fresh=True, meta={"party_id": 1, "deal_id": 1})
        status, data = worker.RelayClient(url, TOKEN)._call("GET", "/relay/next?wait=0",
                                                            headers={"X-Relay-Kinds": "prm"})
        assert status == 200 and data["kind"] == PRM and data["meta"] == {"party_id": 1, "deal_id": 1}
        assert relay.prm_db_identity() is None
    finally:
        relay.stop()


def test_a_cc_task_carries_no_identity_with_prm_on(worker, bot):
    bot.relay.store.add("wxid_admin", "wxid_admin", "看一下日志", "", time.time())        # a cc task
    client = worker.RelayClient(bot.url, TOKEN)
    status, data = client._call("GET", "/relay/next?wait=0", headers={"X-Relay-Kinds": "admin"})
    assert status == 200 and data["kind"] == "admin" and PRM_DB_KEY not in data["meta"]


def test_an_identity_the_bot_cannot_read_is_handed_out_empty_and_the_worker_refuses_it(worker, bot, fake_claude,
                                                                                       tmp_path, workspace):
    def broken():
        raise sqlite3.ProgrammingError("Cannot operate on a closed database.")
    bot.relay.prm_db = broken
    assert bot.relay.prm_db_identity() == {"id": "", "max_party": 0}
    creator_says(bot, "你好")
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    assert fake_claude.calls() == [] and not (workspace / ".prm_db").exists()
    assert "草稿没写成：没动案卷：机器人没给出能用的数据库标识（编号不对）：先重启 Windows 上的机器人再来" in attention(bot)


# ── the worker: the marker next to the case files ──────────────────────────

def test_the_first_job_writes_the_marker_and_the_next_ones_run_with_it(worker, bot, fake_claude, tmp_path, workspace):
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace))
    creator_says(bot, "你好")
    run_one(worker, bot, s)
    path = workspace / ".prm_db"
    db_id = bot.prm.store.db_identity()["id"]
    assert path.read_bytes() == (db_id + "\n").encode() and stat.S_IMODE(path.stat().st_mode) == 0o600
    assert not list(workspace.glob(".prm_db.*"))                 # (no temp file left)
    creator_says(bot, "在吗")
    run_one(worker, bot, s)
    assert len(fake_claude.calls()) == 2 and len(bot.prm.store.packets()) == 2
    assert path.read_bytes() == (db_id + "\n").encode()


def test_another_databases_job_is_refused_and_nothing_is_touched(worker, bot, fake_claude, tmp_path, workspace):
    old = case(workspace, 1)
    before = old.read_bytes()
    marker(workspace, OTHER_ID + "\n")
    creator_says(bot, "我要样品，电话 13812345678")
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    assert fake_claude.calls() == []                             # no model run
    assert old.read_bytes() == before and sorted(os.listdir(workspace / "deals")) == ["1.md"]
    assert (workspace / ".prm_db").read_text(encoding="utf-8") == OTHER_ID + "\n"
    assert not (workspace / "inbox" / "job-1").exists() and bot.prm.store.packets() == []
    assert ("#1 草稿没写成：没动案卷：这台电脑的案卷属于另一个机器人数据库：先核对 webot.exe 是不是从原来的文件夹启动的"
            "（合作单编号有没有从 1 重新开始）；确实换了新库，就把案卷目录里的 .prm_db 删掉再来") in attention(bot)
    assert json.loads(bot.relay.store.get(1)["result_json"])["error"] == worker.PRM_DB_REFUSED + worker.PRM_DB_MISMATCH


def test_a_refused_job_is_not_dispatched_again_by_itself(worker, bot, fake_claude, tmp_path, workspace):
    """A refused draft is one failed job and one line on the deal; nothing asks it again by itself (her next message
    is a job of its own, refused as well, and its line takes the first one's place)."""
    marker(workspace, OTHER_ID)
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace))
    creator_says(bot, "你好")
    run_one(worker, bot, s)
    for _ in range(3):
        bot.relay.tick()
        bot.prm.send_approved()
    assert [j["status"] for j in bot.relay.store.list_jobs(10)] == ["failed"]
    assert attention(bot).count("没动案卷") == 1
    creator_says(bot, "在吗")
    run_one(worker, bot, s)
    assert [j["status"] for j in bot.relay.store.list_jobs(10)] == ["failed", "failed"]
    assert fake_claude.calls() == [] and attention(bot).count("没动案卷") == 1 and "#2 草稿没写成" in attention(bot)


def test_no_marker_and_case_files_the_bot_can_own_adopts(worker, bot, fake_claude, tmp_path, workspace):
    case(workspace, 1)                                           # the bot knows 1 creator, the case files go to 1
    creator_says(bot, "你好")
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    assert len(fake_claude.calls()) == 1
    assert (workspace / ".prm_db").read_text(encoding="utf-8").strip() == bot.prm.store.db_identity()["id"]


def test_no_marker_and_case_files_beyond_the_bots_creators_is_refused(worker, bot, fake_claude, tmp_path, workspace):
    first = case(workspace, 1)
    case(workspace, 47)
    (workspace / "deals" / "notes.md").write_text("不是案卷", encoding="utf-8")   # (only deals/<n>.md counts)
    before = first.read_bytes()
    creator_says(bot, "你好")
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    assert fake_claude.calls() == [] and first.read_bytes() == before and not (workspace / ".prm_db").exists()
    assert ("#1 草稿没写成：没动案卷：案卷目录里的案卷编到了 47 号，机器人的数据库只有 1 位达人：多半是机器人开在了空的或别的数据库上，"
            "先核对 webot.exe 是不是从原来的文件夹启动的；确实换了新库，就把旧案卷移走再来") in attention(bot)


def test_a_marker_saved_by_notepad_with_a_bom_is_read(worker, bot, fake_claude, tmp_path, workspace):
    db_id = bot.prm.store.db_identity()["id"]
    (workspace / ".prm_db").write_bytes(b"\xef\xbb\xbf" + db_id.upper().encode() + b"\r\n\r\n")
    creator_says(bot, "你好")
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    assert len(fake_claude.calls()) == 1 and len(bot.prm.store.packets()) == 1


def test_an_older_bots_job_runs_as_before(worker, bot, fake_claude, tmp_path, workspace):
    """A bot without the identity (older than 2026-11-19): nothing checked, the marker stays as it is (even another
    database's), and the prompt is the one a job with the identity gets."""
    bot.relay.prm_db = None                                       # (the older bot hands out no identity)
    marker(workspace, OTHER_ID)
    case(workspace, 47)
    creator_says(bot, "你好")
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    [call] = fake_claude.calls()
    assert len(bot.prm.store.packets()) == 1 and (workspace / ".prm_db").read_text(encoding="utf-8") == OTHER_ID
    job = {"id": 9, "text": "[11-19 10:05] 你好", "meta": {"party_id": 1, "deal_id": 1, "name": "小美"}}
    stamped = {**job, "meta": {**job["meta"], PRM_DB_KEY: {"id": OTHER_ID, "max_party": 1}}}
    assert worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []) == worker.prm_prompt(
        stamped, 1, "小美", "deals/1.md", [], [])


def test_every_kind_of_creator_job_is_refused_on_another_database(worker, workspace, monkeypatch, tmp_path):
    """A clean-up, a platform job (preview, execute), a 选款网站 job, a 做手卡: refused before any of them starts,
    on the Mac's path (Claude) and the Windows one (DeepSeek, no Git Bash yet) alike."""
    marker(workspace, OTHER_ID)
    before = case(workspace, 2).read_bytes()

    def never(*args, **kwargs):
        raise AssertionError("ran on another database's case files")
    for name in ("purge_case_file", "do_platform_job", "do_site_link_job", "do_site_order_job", "run_claude",
                 "ensure_case_file", "fetch_prm_files"):
        monkeypatch.setattr(worker, name, never)
    s = {"prm_workspace": str(workspace), "prm_provider": {"enabled": True, "key_file": str(tmp_path / "no.key")}}
    identity = {PRM_DB_KEY: {"id": "f" * 32, "max_party": 5}}
    metas = [{"op": "purge"}, {"op": "platform_execute", "key": "k1", "action": {"action": "jst.sample_order"}},
             {"op": "platform_preview", "action": {}}, {"site_link": {"max": 3}}, {"site_order": {"id": 1}},
             {"handcards": {"items": []}}, {}]
    for windows in (False, True):
        monkeypatch.setattr(worker.oscompat, "IS_WINDOWS", windows)
        monkeypatch.setattr(worker.oscompat, "git_bash", lambda: None)
        for n, meta in enumerate(metas):
            job = {"id": 30 + n, "kind": "prm", "text": "你好", "meta": {"party_id": 2, "deal_id": 2, **meta, **identity}}
            result = worker.do_prm_job(s, job, None, None)
            assert result == {"ok": False, "text": "", "error": worker.PRM_DB_REFUSED + worker.PRM_DB_MISMATCH,
                              "duration_s": 0}, meta
    assert (workspace / "deals" / "2.md").read_bytes() == before


def test_the_clean_up_refused_says_why_in_the_deals_record(worker, bot, fake_claude, tmp_path, workspace):
    old = case(workspace, 1, "# 合作单：测试达人（编号 1）\n\n- 收件地址：测试省测试市测试路 1 号\n")
    before = old.read_bytes()
    marker(workspace, OTHER_ID)
    bot.relay.submit(CREATOR, CREATOR, "", kind="prm", fresh=True, input_closed=True,
                     meta={"op": "purge", "party_id": 1, "deal_id": 1})
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    assert old.read_bytes() == before
    event = bot.prm.store.events(1, limit=1)[0]
    assert event["kind"] == "purge_case" and event["detail"]["ok"] is False
    assert event["detail"]["result"] == worker.PRM_DB_REFUSED + worker.PRM_DB_MISMATCH


def test_an_unreadable_or_garbled_marker_refuses(worker, workspace):
    job = {"id": 3, "meta": {}}
    good = {PRM_DB_KEY: {"id": "a" * 32, "max_party": 4}}
    (workspace / ".prm_db").mkdir()                              # not a file
    assert worker.prm_db_check(workspace, job, good).startswith(worker.PRM_DB_REFUSED + "案卷目录里的 .prm_db 读不了")
    (workspace / ".prm_db").rmdir()
    marker(workspace, "")                                        # an empty one: another database's
    assert worker.prm_db_check(workspace, job, good) == worker.PRM_DB_REFUSED + worker.PRM_DB_MISMATCH
    for given in ("x", {"id": "A" * 31, "max_party": 1}, {"id": "a" * 32, "max_party": -1},
                  {"id": "a" * 32, "max_party": True}, {"id": "a" * 32}):
        assert worker.prm_db_check(workspace, job, {PRM_DB_KEY: given}).startswith(
            worker.PRM_DB_REFUSED + "机器人没给出能用的数据库标识"), given
    assert worker.prm_db_check(workspace, job, {}) == ""        # no identity: nothing checked


def test_a_marker_that_cannot_be_written_refuses(worker, workspace, monkeypatch):
    def full(*args, **kwargs):
        raise OSError(28, "No space left on device")
    monkeypatch.setattr(worker.os, "replace", full)
    refused = worker.prm_db_check(workspace, {"id": 4}, {PRM_DB_KEY: {"id": "b" * 32, "max_party": 0}})
    assert refused.startswith(worker.PRM_DB_REFUSED + "案卷目录里写不了 .prm_db")
    assert not (workspace / ".prm_db").exists() and not list(workspace.glob(".prm_db.*"))


def test_the_check_says_how_the_case_files_stand(worker, bot, workspace):
    db_id = bot.prm.store.db_identity()["id"]
    line = worker.prm_db_line
    assert line(workspace, {"ok": True}) == ("case files' bot database (.prm_db): the bot does not send a database "
                                             "identity (an older bot, or PRM is off there): jobs run unchecked")
    answer = health(bot.url)[1]
    assert line(workspace, answer).endswith(
        f"marker none; bot {db_id[:8]}, max_party 1; case files up to 0; verdict: would adopt (the first job writes "
        ".prm_db)")
    case(workspace, 1)
    marker(workspace, db_id)
    assert line(workspace, answer).endswith(f"marker {db_id[:8]}; bot {db_id[:8]}, max_party 1; case files up to 1; "
                                            "verdict: match")
    marker(workspace, OTHER_ID)
    assert line(workspace, answer).endswith(
        f"marker {OTHER_ID[:8]}; bot {db_id[:8]}, max_party 1; case files up to 1; verdict: MISMATCH: another bot "
        "database's case files, its jobs are refused")
    (workspace / ".prm_db").unlink()
    case(workspace, 12)
    assert line(workspace, answer).endswith(
        "marker none; bot %s, max_party 1; case files up to 12; verdict: case files beyond the bot's parties "
        "(12 > 1): its jobs are refused" % db_id[:8])
    assert not (workspace / ".prm_db").exists()                  # (--check writes nothing)
    (workspace / ".prm_db").mkdir()                              # not a file
    said = line(workspace, answer)
    assert said.startswith("case files' bot database (.prm_db): marker ?; ") and "verdict: .prm_db cannot be read" in said


def test_the_check_prints_the_line_against_the_real_bot(worker, bot, fake_claude, tmp_path, workspace, capsys,
                                                         monkeypatch):
    config = tmp_path / "config.json"
    config.write_text(json.dumps(settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace))), encoding="utf-8")
    monkeypatch.delenv("RELAY_URL", raising=False)
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    assert worker.main(["--config", str(config), "--check", "--kinds", "prm"]) == 0
    out = capsys.readouterr().out
    db_id = bot.prm.store.db_identity()["id"]
    assert (f"case files' bot database (.prm_db): marker none; bot {db_id[:8]}, max_party 1; case files up to 0; "
            "verdict: would adopt") in out
    assert not (workspace / ".prm_db").exists()


def test_the_guard_works_on_the_macs_own_python(tmp_path):
    """The worker stays standard library and Python 3.9 (macOS's /usr/bin/python3): the guard's whole path through
    ``do_prm_job`` (adopt, match, a marker with a BOM, mismatch, case files beyond the bot's creators)."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    ws = tmp_path / "biz"
    (ws / "kb").mkdir(parents=True)
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, os, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!r})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        "w.ensure_case_file = lambda *a: (_ for _ in ()).throw(SystemExit('past the check'))\n"
        f"ws = {str(ws)!r}\n"
        "s = {'prm_workspace': ws}\n"
        "me = {'id': 'c' * 32, 'max_party': 3}\n"
        "def job(n, ident):\n"
        "    return {'id': n, 'kind': 'prm', 'text': 'x', 'meta': {'party_id': 1, 'deal_id': 1, 'prm_db': ident}}\n"
        "def run(n, ident):\n"
        "    try:\n"
        "        return w.do_prm_job(s, job(n, ident), None, None)\n"
        "    except SystemExit as e:\n"
        "        return str(e)\n"
        "assert run(1, me) == 'past the check'\n"
        "assert open(os.path.join(ws, '.prm_db')).read() == 'c' * 32 + '\\n'\n"
        "assert run(2, me) == 'past the check'\n"
        "open(os.path.join(ws, '.prm_db'), 'wb').write(b'\\xef\\xbb\\xbf' + b'c' * 32 + b'\\r\\n')\n"
        "assert run(3, me) == 'past the check'\n"
        "r = run(4, {'id': 'd' * 32, 'max_party': 3})\n"
        "assert r['ok'] is False and r['error'] == w.PRM_DB_REFUSED + w.PRM_DB_MISMATCH, r\n"
        "os.unlink(os.path.join(ws, '.prm_db'))\n"
        "open(os.path.join(ws, 'deals', '9.md'), 'w').write('x')\n"
        "r = run(5, me)\n"
        "assert r['error'] == w.PRM_DB_REFUSED + w.PRM_DB_BEYOND.format(top=9, known=3), r\n"
        "assert not os.path.exists(os.path.join(ws, '.prm_db'))\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home")}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok (3, 9)")
