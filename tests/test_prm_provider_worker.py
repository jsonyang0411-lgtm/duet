"""备用起草模型 (config.json ``prm_provider``, 2026-11-18): the creators' draft jobs by claude against another
Anthropic-compatible endpoint (DeepSeek), off by default; the bot keeps such a draft with her picture waiting.

A fake ``claude`` stands in for Claude Code (no model is ever called): it logs its command line and the environment
it was given, and answers with a structured draft, or with the error output a refused key, an unreachable endpoint or
an unknown model gives.  The worker runs against the real relay and PRM service (tests/test_prm_worker.py's).

What these cannot prove: how the real Claude Code and DeepSeek's endpoint behave (the error texts are modelled on
Claude Code's ``API Error: 401 …`` / ``Connection error.`` results; the owner measured the rest on the Windows PC).
"""

import json
import os
import stat
import subprocess
import sys
import textwrap
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, ROOT, TOKEN, bot, creator_says, run_one, settings, worker, workspace  # noqa: F401

from src.prm import result as bot_result
from src.prm.result import parse_draft

KEY = "sk-test" + "0123456789abcdef" * 2          # a made-up key: it must never show up anywhere but claude's env

FAKE_CLAUDE = textwrap.dedent("""\
    import json, os, sys
    args = sys.argv[1:]
    prompt = json.loads(sys.stdin.readline())["message"]["content"]
    watched = ("ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL",
               "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL",
               "CLAUDE_CONFIG_DIR", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "https_proxy",
               "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_GIT_BASH_PATH", "PRM_WORKSPACE", "PRM_PARTY_ID", "PRM_JOB_ID")
    with open(os.environ["FAKE_CLAUDE_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"args": args, "prompt": prompt,
                            "env": {k: os.environ[k] for k in watched if k in os.environ}}) + "\\n")
    mode = open(os.environ["FAKE_CLAUDE_MODE"], encoding="utf-8").read().strip()
    if mode == "error401":
        print(json.dumps({"type": "result", "subtype": "success", "is_error": True,
                          "result": 'API Error: 401 {"error":{"message":"Authentication Fails, Your api key is invalid",'
                                    '"type":"authentication_error"}}'}))
        sys.exit(1)
    if mode == "conn":
        print(json.dumps({"type": "result", "subtype": "success", "is_error": True,
                          "result": "API Error: Connection error."}))
        sys.exit(1)
    if mode == "model":
        print(json.dumps({"type": "result", "subtype": "success", "is_error": True,
                          "result": 'API Error: 400 {"error":{"message":"Model Not Exist","type":"invalid_request_error"}}'}))
        sys.exit(1)
    if mode == "echo-key":       # (it never should: the worker takes it out of everything all the same)
        sys.stderr.write("debug token " + os.environ.get("ANTHROPIC_AUTH_TOKEN", "") + "\\n")
        print(json.dumps({"type": "result", "subtype": "success", "is_error": True, "result": "something odd"}))
        sys.exit(1)
    draft = json.loads(open(os.environ["FAKE_CLAUDE_DRAFT"], encoding="utf-8").read())
    print(json.dumps({"type": "result", "result": json.dumps(draft, ensure_ascii=False), "structured_output": draft,
                      "is_error": False, "total_cost_usd": 0.0, "permission_denials": []}, ensure_ascii=False))
""")

PLAIN = {"intent": "要样品", "slots": {"收件人": "小美"}, "stage_proposal": "address", "message_kind": "address_confirm",
         "reply_draft": "确认一下：小美〈手机1〉", "attachments_to_send": [], "needs_attention": False, "reason": "齐了"}
# what the eval feared: a flagged draft written as a holding line that also says 有货 (gates.night_holding_problem lets
# it through: no digit, no red word, a cue word)
HOLDING = {**PLAIN, "message_kind": "other", "reply_draft": "这款有货的老师，我确认一下颜色再回您～", "needs_attention": True,
           "reason": "看图认的款，拿不准"}


@pytest.fixture
def fake_claude(tmp_path, monkeypatch):
    script = tmp_path / "claude"
    script.write_text(f"#!{sys.executable}\n" + FAKE_CLAUDE, encoding="utf-8")
    script.chmod(0o755)
    log, mode, draft = tmp_path / "calls.jsonl", tmp_path / "mode.txt", tmp_path / "draft.json"
    monkeypatch.setenv("FAKE_CLAUDE_LOG", str(log))
    monkeypatch.setenv("FAKE_CLAUDE_MODE", str(mode))
    monkeypatch.setenv("FAKE_CLAUDE_DRAFT", str(draft))

    def answer(how="draft", **fields):
        mode.write_text(how, encoding="utf-8")
        draft.write_text(json.dumps({**PLAIN, **fields}, ensure_ascii=False), encoding="utf-8")

    answer()
    return SimpleNamespace(path=str(script), answer=answer, calls=lambda: [
        json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else [])


@pytest.fixture
def key_file(tmp_path):
    path = tmp_path / "secret" / "deepseek.key"
    path.parent.mkdir()
    path.write_text(KEY + "\n# a note on the second line\n", encoding="utf-8")
    path.chmod(0o600)
    return path


def provider(key_file, tmp_path, **extra):
    return {"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": str(key_file),
            "config_dir": str(tmp_path / "claude-deepseek"), **extra}


def picture_job(bot, text="[11:05] 这顶有吗", name="图片-1.jpg"):  # noqa: F811
    """A draft job of her message with a picture, as the bot queues one (``_reply_meta``; in the 下班时段 or 自动模式
    ``meta.night`` as ``PrmService._submit`` adds it)."""
    path = Path(str(bot.relay._files_dir)) / f"sent-{time.time_ns()}-{name}"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\xff\xd8\xff a picture")
    party = bot.prm.store.party_by_wxid(CREATOR)
    deal = bot.prm.store.deal_of(party["id"])
    meta = bot.prm._reply_meta({"party_id": party["id"], "deal_id": deal["id"], "name": "小美"})
    if bot.prm._night_active(time.time()):
        meta["night"] = bot.prm._night_meta(time.time())
    _, job_id = bot.relay.submit(CREATOR, CREATOR, text, kind="prm", files=((name, str(path), 10),), meta=meta,
                                 fresh=True)
    return job_id


def job_error(job) -> str:
    """The worker's reason for a failed job (the relay keeps it in ``result_json``)."""
    return str(json.loads(job.get("result_json") or "{}").get("error") or "")


# ── off: nothing changes ─────────────────────────────────────────────────────

@pytest.mark.parametrize("value", [None, {}, {"enabled": False, "key_file": "/nope"}, {"enabled": "true"}, "on", []],
                         ids=["absent", "empty", "disabled", "a-string-true", "not-a-dict", "a-list"])
def test_off_the_command_line_the_environment_and_the_prompt_are_as_before(worker, bot, fake_claude, tmp_path,  # noqa: F811
                                                                           workspace, monkeypatch, value):
    """Absent or not ``enabled: true``: the draft job's claude gets exactly today's command line and environment, and
    a picture job's prompt has no line of the other model."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "an-anthropic-key-of-this-mac")
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:7897")
    base = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_model="claude-opus-5-5",
                    prm_max_budget_usd=2)
    s = dict(base) if value is None else {**base, "prm_provider": value}
    assert worker.provider_settings(s) == (None, "")
    assert worker.prm_claude_command(s) == worker.prm_claude_command(base) == worker.prm_claude_command(s, provider=None)
    picture_job(bot)
    run_one(worker, bot, s)
    [call] = fake_claude.calls()
    assert call["args"] == worker.prm_claude_command(base)[1:]
    assert call["args"][call["args"].index("--model") + 1] == "claude-opus-5-5" and "--max-budget-usd" in call["args"]
    assert call["env"]["ANTHROPIC_API_KEY"] == "an-anthropic-key-of-this-mac" and call["env"]["HTTPS_PROXY"]
    assert not any(k in call["env"] for k in ("ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CONFIG_DIR"))
    assert worker.PROVIDER_PICTURE_LINE not in call["prompt"]
    [packet] = bot.prm.store.packets()
    assert packet["needs_attention"] is False and "hold" not in packet["meta"]


def test_the_prompt_is_word_for_word_the_same_without_the_picture_note(worker):  # noqa: F811
    job = {"id": 9, "text": "[11:05] 这顶有吗", "meta": {}}
    plain = worker.prm_prompt(job, 1, "小美", "deals/1.md", ["inbox/job-9/图片-1.jpg"], [])
    assert worker.prm_prompt(job, 1, "小美", "deals/1.md", ["inbox/job-9/图片-1.jpg"], [], picture_note="") == plain
    noted = worker.prm_prompt(job, 1, "小美", "deals/1.md", ["inbox/job-9/图片-1.jpg"], [],
                              picture_note=worker.PROVIDER_PICTURE_LINE)
    lines = noted.split("\n")
    assert lines[lines.index(worker.PROVIDER_PICTURE_LINE) - 1].startswith("达人这次还发来了附件")
    assert noted.replace(worker.PROVIDER_PICTURE_LINE + "\n", "") == plain


# ── on: the endpoint, the key, the model, its own config folder ──────────────

def test_on_a_draft_runs_against_the_other_endpoint_with_its_key_model_and_folder(worker, bot, fake_claude, tmp_path,  # noqa: F811
                                                                                 workspace, key_file, monkeypatch):
    """The key goes into claude's environment only (never the command line, the worker's log, the prm log or the
    result); the Mac's Anthropic key, OAuth token and proxies (from this shell and from Claude Code's settings) do not
    reach it; --model is the provider's (not prm_model's claude-opus, which DeepSeek would map to a model without
    images); no --max-budget-usd; its own CLAUDE_CONFIG_DIR, made 0700."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "an-anthropic-key-of-this-mac")
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "an-oauth-token")
    monkeypatch.setenv("https_proxy", "http://127.0.0.1:7897")
    monkeypatch.setenv("CLAUDE_CODE_GIT_BASH_PATH", r"C:\Program Files\Git\bin\bash.exe")
    claude_settings = tmp_path / "claude-home" / "settings.json"
    claude_settings.parent.mkdir()
    claude_settings.write_text(json.dumps({"env": {"HTTPS_PROXY": "http://127.0.0.1:7897"}}), encoding="utf-8")
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(claude_settings.parent))
    worker.setup_logging("worker-prm.log")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_model="claude-opus-5-5",
                 prm_max_budget_usd=2, prm_provider=provider(key_file, tmp_path))
    creator_says(bot, "我是小美，电话 13812345678")
    run_one(worker, bot, s)
    [call] = fake_claude.calls()
    env = call["env"]
    assert env["ANTHROPIC_BASE_URL"] == "https://api.deepseek.com/anthropic" and env["ANTHROPIC_AUTH_TOKEN"] == KEY
    assert env["ANTHROPIC_MODEL"] == env["ANTHROPIC_DEFAULT_OPUS_MODEL"] == env["ANTHROPIC_DEFAULT_SONNET_MODEL"] \
        == "deepseek-flash[1m]" and env["ANTHROPIC_DEFAULT_HAIKU_MODEL"] == "deepseek-flash"
    assert env["CLAUDE_CONFIG_DIR"] == str(tmp_path / "claude-deepseek")
    assert stat.S_IMODE(os.stat(env["CLAUDE_CONFIG_DIR"]).st_mode) == 0o700
    assert not any(k in env for k in ("ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "HTTPS_PROXY", "https_proxy"))
    assert env["CLAUDE_CODE_GIT_BASH_PATH"] and env["PRM_PARTY_ID"] and env["PRM_JOB_ID"]
    args = call["args"]
    assert args[args.index("--model") + 1] == "deepseek-flash[1m]" and "--max-budget-usd" not in args
    assert KEY not in json.dumps(args) and args[:2] == ["-p", "--output-format"]
    # the rest of the command line is the guarded one, word for word
    plain = worker.prm_claude_command({**s, "prm_provider": {}, "prm_model": "deepseek-flash[1m]",
                                       "prm_max_budget_usd": 0, "max_budget_usd": 0})
    assert args == plain[1:]
    [packet] = bot.prm.store.packets()
    assert packet["text"] == "确认一下：小美〈手机1〉" and packet["needs_attention"] is False
    for path in [*(worker.HOME_DIR / "logs" / "prm").glob("*.md"), worker.HOME_DIR / "worker-prm.log"]:
        assert KEY not in path.read_text(encoding="utf-8"), path
    assert KEY not in json.dumps(bot.relay.store.get(bot.relay.store.list_jobs(1)[0]["id"]), ensure_ascii=False)


def test_cc_tasks_stay_with_claude(worker, key_file, tmp_path):  # noqa: F811
    """The provider is for the creators' drafts only: a cc task's command line knows nothing of it."""
    s = {"claude_bin": sys.executable, "permission_mode": "auto", "wechat_approval": False, "max_budget_usd": 0,
         "model": "claude-opus-5-5", "extra_args": [], "prm_provider": provider(key_file, tmp_path)}
    cmd = worker.claude_command(s, None)
    assert cmd == worker.claude_command({**s, "prm_provider": {}}, None)
    assert "deepseek" not in json.dumps(cmd)


# ── her picture: the draft waits for a person, whatever would send it ────────

def test_a_picture_job_by_the_other_model_waits_for_a_person_even_in_auto_mode(worker, bot, fake_claude, tmp_path,  # noqa: F811
                                                                               workspace, key_file):
    """自动模式 on (the night's rules at any hour) and the model's flagged holding line that says 有货: the bot would
    send it by itself (gates.night_holding_problem finds nothing in it).  By the other model with her picture: forced
    要注意, the fixed reason first, ``hold``: it waits, and the card says why; the prompt has the line."""
    assert bot.prm.set_auto_mode(True)["auto_mode"]["on"] is True
    fake_claude.answer(**HOLDING)
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_provider=provider(key_file, tmp_path))
    picture_job(bot)
    run_one(worker, bot, s)
    [call] = fake_claude.calls()
    assert worker.PROVIDER_PICTURE_LINE in call["prompt"]
    [packet] = bot.prm.store.packets()
    said = worker.PROVIDER_PICTURE_REASON.format(label="DeepSeek")
    assert (packet["status"], packet["route"]) == ("pending", "review")
    assert packet["needs_attention"] is True and packet["reason"].startswith(said)
    assert packet["meta"]["hold"] == said and packet["meta"]["night_held"] == said
    assert "看图认的款" in packet["reason"]


def test_without_the_provider_the_same_flagged_holding_line_goes_out_in_auto_mode(worker, bot, fake_claude, tmp_path,  # noqa: F811
                                                                                 workspace):
    """The other side of the test above (what the hold closes): by Claude, today's rule stands and the holding line
    goes out by itself in 自动模式 (route night)."""
    assert bot.prm.set_auto_mode(True)["auto_mode"]["on"] is True
    fake_claude.answer(**HOLDING)
    picture_job(bot)
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    [packet] = bot.prm.store.packets()
    assert (packet["status"], packet["route"]) == ("approved", "night")


def test_a_picture_draft_by_the_other_model_waits_even_when_its_kinds_gate_is_auto(worker, bot, fake_claude, tmp_path,  # noqa: F811
                                                                                   workspace, key_file):
    """A plain draft of a kind whose gate is ``auto`` (earned by Claude's drafts) would go out at once; with her
    picture and the other model it waits.  A text job of the same kind by the other model still goes by the gate."""
    bot.prm.store.set_gate("address_confirm", "auto", time.time())
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_provider=provider(key_file, tmp_path))
    picture_job(bot)
    run_one(worker, bot, s)
    [packet] = bot.prm.store.packets()
    assert packet["status"] == "pending" and packet["needs_attention"] is True
    creator_says(bot, "我是小美，电话 13812345678")
    run_one(worker, bot, s)
    newest = max(bot.prm.store.packets(), key=lambda p: p["id"])
    assert newest["status"] in ("approved", "sent") and newest["route"] == "auto" and not newest["needs_attention"]


def test_a_night_picture_job_is_not_made_for_a_bot_that_does_not_know_hold(worker, bot, fake_claude, tmp_path,  # noqa: F811
                                                                         workspace, key_file):
    """An older bot ignores ``hold`` and may send a flagged draft as a holding line at night: with the night's (or
    自动模式's) rules on the job, the worker asks GET /relay/health first and makes no such draft (the job fails, its
    reason says why); a day job is drafted, flagged."""
    bot.relay.keeps_hold = False                         # (an older bot: its health answer has no "hold")
    assert bot.prm.set_auto_mode(True)["auto_mode"]["on"] is True
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_provider=provider(key_file, tmp_path))
    job_id = picture_job(bot)
    run_one(worker, bot, s)
    assert fake_claude.calls() == []
    job = bot.relay.store.get(job_id)
    assert job["status"] == "failed" and "Windows 上的机器人比这台电脑的 worker 旧（不认 hold）" in job_error(job)
    assert bot.prm.store.packets() == []
    bot.prm.set_auto_mode(False)
    picture_job(bot)
    run_one(worker, bot, s)
    [packet] = bot.prm.store.packets()
    assert packet["status"] == "pending" and packet["needs_attention"] is True


def test_the_bot_says_it_keeps_hold_only_with_the_prm_service(worker, bot):  # noqa: F811
    client = worker.RelayClient(bot.url, TOKEN)
    assert client.bot_holds() is True and worker.provider_hold_problem(client) == ""
    bot.relay.keeps_hold = False
    assert client.bot_holds() is False
    down = worker.RelayClient("http://127.0.0.1:9", TOKEN)
    assert "问不到" in worker.provider_hold_problem(SimpleNamespace(bot_holds=lambda: down.bot_holds(pause=lambda s: None)))


def test_the_bot_reads_hold_and_ignores_anything_else_there(worker):  # noqa: F811
    base = {"intent": "x", "slots": {}, "stage_proposal": "", "message_kind": "faq", "reply_draft": "好的",
            "attachments_to_send": [], "needs_attention": True, "reason": "r"}
    assert parse_draft(json.dumps(base)).hold == ""
    assert parse_draft(json.dumps({**base, "hold": "  要人\n看过  "})).hold == "要人 看过"
    for odd in (True, 1, ["x"], {"a": 1}, None):
        assert parse_draft(json.dumps({**base, "hold": odd})).hold == ""
    assert parse_draft(json.dumps({**base, "hold": "x" * 500})).hold == "x" * bot_result.HOLD_CHARS
    assert worker.HOLD_HEALTH_KEY == bot_result.HOLD_HEALTH_KEY


# ── it fails in plain words ──────────────────────────────────────────────────

@pytest.mark.parametrize("how, said", [
    ("error401", "DeepSeek 不认这个密钥（401）"),
    ("conn", "连不上 DeepSeek（https://api.deepseek.com/anthropic）"),
    ("model", "DeepSeek 不认模型名「deepseek-flash[1m]」"),
])
def test_a_refused_key_an_unreachable_endpoint_or_an_unknown_model_fails_the_job_in_plain_words(  # noqa: F811
        worker, bot, fake_claude, tmp_path, workspace, key_file, how, said):
    fake_claude.answer(how)
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_provider=provider(key_file, tmp_path))
    creator_says(bot, "你好")
    job_id = bot.relay.store.list_jobs(1)[0]["id"]
    run_one(worker, bot, s)
    job = bot.relay.store.get(job_id)
    assert job["status"] == "failed" and said in job_error(job), job_error(job)
    assert KEY not in job_error(job)


def test_the_key_is_taken_out_of_whatever_the_run_said(worker, bot, fake_claude, tmp_path, workspace, key_file):  # noqa: F811
    fake_claude.answer("echo-key")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_provider=provider(key_file, tmp_path))
    creator_says(bot, "你好")
    job_id = bot.relay.store.list_jobs(1)[0]["id"]
    run_one(worker, bot, s)
    job = bot.relay.store.get(job_id)
    assert job["status"] == "failed" and KEY not in json.dumps(job, ensure_ascii=False, default=str)
    for path in (worker.HOME_DIR / "logs" / "prm").glob("*.md"):
        text = path.read_text(encoding="utf-8")
        assert KEY not in text and "debug token ***" in text


def test_a_key_file_that_is_missing_empty_open_to_others_or_odd_fails_before_claude_runs(worker, bot, fake_claude,  # noqa: F811
                                                                                         tmp_path, workspace, key_file):
    """The reason names the file and what is wrong, never what is in it; claude never starts."""
    cases = []
    gone = tmp_path / "nowhere.key"
    cases.append((provider(gone, tmp_path), "读不了"))
    empty = tmp_path / "empty.key"
    empty.write_text("\n", encoding="utf-8")
    empty.chmod(0o600)
    cases.append((provider(empty, tmp_path), "第一行是空的"))
    open_key = tmp_path / "open.key"
    open_key.write_text(KEY, encoding="utf-8")
    open_key.chmod(0o644)
    cases.append((provider(open_key, tmp_path), "权限 0644"))
    odd = tmp_path / "odd.key"
    odd.write_text("two words here", encoding="utf-8")
    odd.chmod(0o600)
    cases.append((provider(odd, tmp_path), "不像一个密钥"))
    cases.append(({**provider(key_file, tmp_path), "base_url": "http://api.deepseek.com/anthropic"}, "https://"))
    cases.append(({**provider(key_file, tmp_path), "model": "deep seek; rm"}, "不像模型名"))
    cases.append(({k: v for k, v in provider(key_file, tmp_path).items() if k != "key_file"}, "key_file 没写"))
    for cfg, said in cases:
        creator_says(bot, "你好")
        job_id = bot.relay.store.list_jobs(1)[0]["id"]
        run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_provider=cfg))
        job = bot.relay.store.get(job_id)
        assert job["status"] == "failed" and said in job_error(job) and "备用起草模型" in job_error(job), (
            said, job_error(job))
        assert KEY not in job_error(job) and "two words" not in job_error(job)
    assert fake_claude.calls() == []


def test_check_reports_the_provider_never_its_key(worker, key_file, tmp_path):  # noqa: F811
    line = worker.provider_line({"prm_provider": provider(key_file, tmp_path)})
    assert "DeepSeek deepseek-flash[1m]" in line and str(key_file) in line and ": found;" in line and KEY not in line
    assert "ON BUT NOT USABLE" in worker.provider_line({"prm_provider": {"enabled": True, "key_file": ""}})
    assert worker.provider_line({}).endswith("off (drafts by Claude, as configured)")
    open_key = tmp_path / "open.key"
    open_key.write_text(KEY, encoding="utf-8")
    open_key.chmod(0o644)
    assert "权限 0644" in worker.provider_line({"prm_provider": provider(open_key, tmp_path)})


def test_the_provider_code_runs_on_the_macs_own_python(tmp_path, key_file):
    """Standard library and Python 3.9 (macOS's /usr/bin/python3): the settings, the key, the environment."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!r})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"cfg, why = w.provider_settings({{'prm_provider': {provider(key_file, tmp_path)!r}}})\n"
        "assert why == '' and cfg['model'] == 'deepseek-flash[1m]', why\n"
        "key, why = w.provider_key(cfg)\n"
        "assert why == '' and key\n"
        "added, dropped = w.provider_env(cfg, key, environ={'ANTHROPIC_API_KEY': 'x', 'https_proxy': 'y', 'PATH': 'z'})\n"
        "assert sorted(dropped) == ['ANTHROPIC_API_KEY', 'https_proxy'] and added['ANTHROPIC_AUTH_TOKEN'] == key\n"
        "print('ok')\n", encoding="utf-8")
    done = subprocess.run([python, str(script)], capture_output=True, text=True, timeout=60)
    assert done.returncode == 0 and done.stdout.strip() == "ok", done.stderr


# ── picture_hold "unseen" (2026-11-23): a job whose pictures of hers are all understood need not wait ─────────────

def files_job(bot, names=("图片-1.jpg",), words=None, records=(), text="[11:05] 这顶有吗"):  # noqa: F811
    """A draft job of hers with the files ``names`` (each a few bytes), as the bot queues one; ``words``: what its
    PRM_PICTURE_TEXT read off her pictures (``meta.picture_words``); ``records``: a 聊天记录's pictures after them
    (``meta.record_pictures``, src/prm/record_files.py)."""
    from src.prm import record_files

    files = []
    for name in [*names, *records]:
        path = Path(str(bot.relay._files_dir)) / f"sent-{time.time_ns()}-{name}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\xff\xd8\xff a picture " + name.encode())
        files.append((name, str(path), 10))
    party = bot.prm.store.party_by_wxid(CREATOR)
    deal = bot.prm.store.deal_of(party["id"])
    meta = bot.prm._reply_meta({"party_id": party["id"], "deal_id": deal["id"], "name": "小美"})
    if words:
        meta[record_files.WORDS_KEY] = dict(words)
    if records:
        meta[record_files.KEY] = [{"name": n, "place": "2", "who": "她", "by": "老板", "at": "11-23 15:00"}
                                  for n in records]
    _, job_id = bot.relay.submit(CREATOR, CREATOR, text, kind="prm", files=tuple(files), meta=meta, fresh=True)
    return job_id


def drafted(worker, bot, fake_claude, s, **job):  # noqa: F811
    """One job by the worker: (the claude call, the packet), the job's number taken out of the prompt and the env."""
    job_id = files_job(bot, **job)
    run_one(worker, bot, s)
    call = fake_claude.calls()[-1]
    packet = bot.prm.store.packet_for_job(job_id)
    env = {k: v for k, v in call["env"].items() if k != "PRM_JOB_ID"}
    return {**call, "env": env, "prompt": call["prompt"].replace(f"job-{job_id}", "job-N")}, packet


def test_picture_hold_always_written_or_not_and_unseen_with_a_picture_not_understood_are_the_same(  # noqa: F811
        worker, bot, fake_claude, tmp_path, workspace, key_file):
    """The default (no ``picture_hold``) and "always" give the same command line, environment, prompt and draft, and
    so does "unseen" for a picture nothing understood (no words read, no hat index): today's line and hold."""
    seen = []
    for hold in (None, "always", "unseen", " Always "):
        extra = {} if hold is None else {"picture_hold": hold}
        s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), prm_provider=provider(key_file, tmp_path,
                                                                                                  **extra))
        call, packet = drafted(worker, bot, fake_claude, s)
        seen.append((call["args"], call["env"], call["prompt"], packet["text"], packet["needs_attention"],
                     packet["reason"], packet["meta"].get("hold")))
        assert worker.PROVIDER_PICTURE_LINE in call["prompt"] and worker.PROVIDER_PICTURE_SEEN_LINE not in call["prompt"]
    assert seen[0] == seen[1] == seen[2] == seen[3]
    assert seen[0][-1] == worker.PROVIDER_PICTURE_REASON.format(label="DeepSeek")
    assert worker.provider_settings({"prm_provider": provider(key_file, tmp_path)})[0]["picture_hold"] == "always"


@pytest.mark.parametrize("read, held", [(10, False), (42, False), (9, True), (0, True)])
def test_unseen_a_picture_with_ten_characters_read_off_it_goes_by_the_gate(worker, bot, fake_claude, tmp_path,  # noqa: F811
                                                                           workspace, key_file, read, held):
    """「这顶有吗」 with her order screenshot the bot read 10 characters or more off: understood, no hold, the draft goes
    by its kind's gate (auto here: out at once); fewer: as today, it waits."""
    fake_claude.answer(reply_draft="确认一下，收件人是小美对吧～")
    bot.prm.store.set_gate("address_confirm", "auto", time.time())
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 prm_provider=provider(key_file, tmp_path, picture_hold="unseen"))
    call, packet = drafted(worker, bot, fake_claude, s, words={"图片-1.jpg": read} if read else None)
    said = worker.PROVIDER_PICTURE_REASON.format(label="DeepSeek")
    if held:
        assert worker.PROVIDER_PICTURE_LINE in call["prompt"] and worker.PROVIDER_PICTURE_SEEN_LINE not in call["prompt"]
        assert packet["status"] == "pending" and packet["meta"]["hold"] == said and packet["needs_attention"] is True
    else:
        assert worker.PROVIDER_PICTURE_SEEN_LINE in call["prompt"] and worker.PROVIDER_PICTURE_LINE not in call["prompt"]
        lines = call["prompt"].split("\n")
        assert lines[lines.index(worker.PROVIDER_PICTURE_SEEN_LINE) - 1].startswith("达人这次还发来了附件")
        assert packet["status"] in ("approved", "sent") and packet["route"] == "auto"
        assert "hold" not in packet["meta"] and packet["needs_attention"] is False and said not in packet["reason"]
    for word in ("<photo_matches>", "图里的字：", "不要自己看图猜", "有没有货也不说", "也不要让她重拍、补图或发更清楚的"):
        assert word in worker.PROVIDER_PICTURE_SEEN_LINE, word
    assert "一定先给运营看" not in worker.PROVIDER_PICTURE_SEEN_LINE


@pytest.mark.parametrize("names, words", [
    (("报价单.pdf",), {"报价单.pdf": 99}),                       # (no picture: never understood, words or not)
    (("图片-1.jpg", "图片-2.jpg"), {"图片-1.jpg": 30}),           # (one of two pictures not understood)
    (("聊天截图-1.jpg",), {}),                                    # (the chat window's screenshot: nothing read off it)
    (("图片-1.jpg", "图片-1.jpg"), {"图片-1.jpg": 30}),           # (two pictures of two messages joined: one name)
])
def test_unseen_a_file_not_understood_keeps_the_hold(worker, bot, fake_claude, tmp_path, workspace, key_file,  # noqa: F811
                                                      names, words):
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 prm_provider=provider(key_file, tmp_path, picture_hold="unseen"))
    call, packet = drafted(worker, bot, fake_claude, s, names=names, words=words)
    assert worker.PROVIDER_PICTURE_LINE in call["prompt"]
    assert packet["meta"]["hold"] == worker.PROVIDER_PICTURE_REASON.format(label="DeepSeek")


@pytest.mark.parametrize("hold", ["always", "unseen"])
def test_a_records_pictures_never_count_either_way(worker, bot, fake_claude, tmp_path, workspace, key_file, hold):  # noqa: F811
    """A forwarded 聊天记录's pictures (the bot's PRM_RECORD_PICTURES) are no files of hers: a job with only them has
    neither the other model's line nor its hold (both settings); with her picture understood besides, "unseen" lets it
    go though the record's picture had no words read."""
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 prm_provider=provider(key_file, tmp_path, picture_hold=hold))
    call, packet = drafted(worker, bot, fake_claude, s, names=(), records=("聊天记录图-2-a1b2c3.jpg",))
    assert worker.PROVIDER_PICTURE_LINE not in call["prompt"] and worker.PROVIDER_PICTURE_SEEN_LINE not in call["prompt"]
    assert "hold" not in packet["meta"] and packet["needs_attention"] is False
    call, packet = drafted(worker, bot, fake_claude, s, words={"图片-1.jpg": 20}, records=("聊天记录图-2-a1b2c3.jpg",))
    if hold == "unseen":
        assert "hold" not in packet["meta"] and worker.PROVIDER_PICTURE_SEEN_LINE in call["prompt"]
    else:
        assert packet["meta"]["hold"] and worker.PROVIDER_PICTURE_LINE in call["prompt"]


def test_unseen_a_night_picture_job_for_a_bot_that_does_not_know_hold_is_still_not_made(worker, bot, fake_claude,  # noqa: F811
                                                                                         tmp_path, workspace, key_file):
    """The check before anything is fetched stays as it is (whether her pictures will be understood is not known yet)."""
    bot.relay.keeps_hold = False
    assert bot.prm.set_auto_mode(True)["auto_mode"]["on"] is True
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 prm_provider=provider(key_file, tmp_path, picture_hold="unseen"))
    job_id = picture_job(bot)
    run_one(worker, bot, s)
    assert fake_claude.calls() == [] and bot.relay.store.get(job_id)["status"] == "failed"


def test_no_rule_line_asks_her_for_a_new_or_a_clearer_picture(worker):  # noqa: F811
    """2026-11-24 (the operator's rule after a real draft asked for 「一张清楚的正面图」 of our own listing pictures): what she
    sends is taken as right and clear; a picture the index cannot name is ours to sort out, a person names the style."""
    dc = worker.draft_context
    told = (worker.PROVIDER_PICTURE_LINE, worker.PROVIDER_PICTURE_SEEN_LINE, dc.PHOTO_RULE, dc.ORDER_RULE)
    for text in told:
        for asked in ("再发一张", "正面图", "拍全", "光线", "先问她"):
            assert asked not in text, (asked, text[:40])
    for text in (worker.PROVIDER_PICTURE_LINE, worker.PROVIDER_PICTURE_SEEN_LINE, dc.PHOTO_RULE):
        assert "不要让她重拍、补图或发更清楚的" in text and "默认是对的、清楚的" in text, text[:40]
    assert "请运营认款" in dc.PHOTO_RULE and "只写一句接住的话" in dc.PHOTO_RULE
    # (the verdict a picture gets and the line under it say nothing of an unclear picture either)
    low = dc.verdict([{"score": 0.1, "colours": []}], dc.DEFAULTS)
    assert low.startswith("没把握") and "看不清" not in low and "图库里可能还没有" in low


def test_check_says_what_picture_hold_does(worker, key_file, tmp_path):  # noqa: F811
    always = worker.provider_line({"prm_provider": provider(key_file, tmp_path)})
    assert "picture_hold always: a draft of a job with a file of hers always waits for a person" in always
    unseen = worker.provider_line({"prm_provider": provider(key_file, tmp_path, picture_hold="UNSEEN")})
    assert "picture_hold unseen: a draft of a job with her files waits for a person only when one of them is not " \
           "understood" in unseen and "有把握" in unseen and "10+ characters" in unseen and "WARNING" not in unseen
    odd = worker.provider_line({"prm_provider": provider(key_file, tmp_path, picture_hold="sometimes")})
    assert "picture_hold always" in odd and 'WARNING: prm_provider.picture_hold is "sometimes"' in odd
    assert worker.provider_settings({"prm_provider": provider(key_file, tmp_path, picture_hold=7)})[0][
        "picture_hold"] == "always"
    assert KEY not in unseen + odd


def test_picture_hold_runs_on_the_macs_own_python(tmp_path, key_file):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!r})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"cfg, why = w.provider_settings({{'prm_provider': {provider(key_file, tmp_path, picture_hold='unseen')!r}}})\n"
        "assert why == '' and cfg['picture_hold'] == 'unseen', cfg\n"
        "job = {'id': 3, 'files': [{'id': 1, 'name': 'a.jpg'}, {'id': 2, 'name': 'b.jpg'}], 'meta': {}}\n"
        "assert w.unseen_files(job, None, {'picture_words': {'a.jpg': 10, 'b.jpg': 9}}) == ['b.jpg']\n"
        "assert w.unseen_files(job, None, {'picture_words': {'a.jpg': 10, 'b.jpg': 11}}) == []\n"
        "assert 'picture_hold unseen' in w.provider_line({'prm_provider': "
        f"{provider(key_file, tmp_path, picture_hold='unseen')!r}}})\n"
        "print('ok')\n", encoding="utf-8")
    done = subprocess.run([python, str(script)], capture_output=True, text=True, timeout=60)
    assert done.returncode == 0 and done.stdout.strip() == "ok", done.stderr
