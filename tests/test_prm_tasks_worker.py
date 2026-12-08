"""「做事」这一段, the worker's side (the bot's PRM_TASKS, 2026-11-26; tools/claude_relay/task_stage.py, worker.py
``tasks_settings`` / ``do_task_spot_job`` / ``do_task_prepare_job`` and the optional ``task`` field of a drafting answer).

The design (~/.claude-relay/platform/task-stage/design.md) fixes the steps in code and gives DeepSeek only narrow one-shot
judgements; the replay measured where it cannot be trusted: bare account numbers (a regex instead), the colour of a
one-colour picture (the hat index's instead), the first candidate in a picture comparison (two shuffled orders, only the
hats the shop sells, both answers equal, and still held for a person).  These tests run the real worker against: a fake
HTTP server on 127.0.0.1 standing in for api.deepseek.com (``task_stage.ASK_URL``, ``draft_context.PICK_URL``: tests
only), the fake ``node`` of tests/platform_fakes.py for `jst find` and `jst sample-create`, the fake hat_match.py of
tests/test_prm_draft_context_worker.py.  The relay and the PRM service are real (shadow and on).  Nothing calls a real
network or platform; every name, account, code and line here is made up.

What these cannot prove: how DeepSeek itself answers (replay.md measured it), and the real `jst` CLI's preview of an order
this module builds (the action is the one ``platforms.preview`` checks for any draft).
"""

import http.server
import json
import os
import subprocess
import sys
import threading
import time
import types
from pathlib import Path

import pytest

from test_prm_worker import CREATOR, ROOT, TOKEN, run_one, worker  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_draft_context_worker import CODE_A, CODE_B, CODE_C, FAKE_HAT, STYLE_1, coded_catalog, hat

from platform_fakes import DY_ITEM2, DY_ITEM3, DY_SKU2, DY_SKU2B, DY_SKU3, JST_SHOP_DY, JST_UID, jst_preview, rule

from src.prm import tasks as ts
from src.prm.service import PrmService, _job_error
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay, job_meta
from src.relay.store import RelayStore

KEY = "sk-task" + "0123456789abcdef" * 2          # a made-up key: only ever in the Authorization header
ADMIN = "wxid_admin"
ACCOUNT = "test_daren_01"                          # her 抖音号 (made up)
UID = "5100000000000077"
RECEIVER_LINE = "收件人 王小美 〈手机1〉 广东省 佛山市 南海区 某某路100号1栋101"
STYLE_2 = "ACE7CN202699010002"                     # CODE_C's style
SKUS = {"A7269901001": [{"code": CODE_A, "colour": "颜色:米白"}, {"code": CODE_B, "colour": "颜色:咖啡"}],
        "A7269901002": [{"code": CODE_C, "colour": "颜色:粉色"}]}


# ── a fake DeepSeek ───────────────────────────────────────────────────────────────────────────────────────────

class FakeDeepSeek:
    """chat/completions on 127.0.0.1: each request answered by the first of ``answers`` whose key is in its text
    (``spot``, ``extract``, ``pick``, ``colour``, ``grid``, ``title``): a dict (sent as JSON), a string (sent as it is),
    an int (that HTTP status), "slow" (sleeps past the client's timeout), or a list (one item a request, the last kept)."""

    KEYS = {"spot": "只判断一件事", "extract": "只从这些话里摘出建寄样单要用的字段", "pick": "候选 1",
            "colour": "她说的是其中哪一个", "grid": "图里出现了这一款的哪几个颜色", "title": "说的是哪一款"}

    def __init__(self):
        self.requests: list = []
        self.answers: dict = {}
        fake = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8"))
                content = body["messages"][0]["content"]
                text = content if isinstance(content, str) else " ".join(
                    b.get("text", "") for b in content if b.get("type") == "text")
                kind = next((k for k, w in FakeDeepSeek.KEYS.items() if w in text), "?")
                fake.requests.append({"kind": kind, "body": body, "text": text, "auth": self.headers.get("Authorization")})
                answer = fake.answers.get(kind, {"tasks": []} if kind == "spot" else {})
                if kind == "pick" and isinstance(answer, tuple):
                    answer = {"pick": fake.shown_as(content, answer), "same_colour": True, "sure": True, "why": "像"}
                if isinstance(answer, list):
                    answer = answer.pop(0) if len(answer) > 1 else answer[0]
                if answer == "slow":
                    time.sleep(2.5)
                    answer = {}
                if isinstance(answer, int):
                    self.send_response(answer)
                    self.end_headers()
                    return
                said = answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False)
                raw = json.dumps({"choices": [{"message": {"content": said}}]}, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = "http://127.0.0.1:%d/chat/completions" % self.server.server_address[1]

    @staticmethod
    def shown_as(content, rgb):
        """The candidate number (1..k) whose picture is closest to ``rgb`` (the index pictures here are one colour)."""
        import base64
        import io
        from PIL import Image
        urls = [b["image_url"]["url"] for b in content if b.get("type") == "image_url"][1:]
        seen = [Image.open(io.BytesIO(base64.b64decode(u.split(",", 1)[1]))).convert("RGB").resize((1, 1)).getpixel(
            (0, 0)) for u in urls]
        return 1 + min(range(len(seen)), key=lambda i: sum((a - b) ** 2 for a, b in zip(seen[i], rgb)))

    def of(self, kind):
        return [r for r in self.requests if r["kind"] == kind]

    def stop(self):
        self.server.shutdown()


@pytest.fixture
def deepseek(worker, monkeypatch):  # noqa: F811
    fake = FakeDeepSeek()
    monkeypatch.setattr(worker.task_stage, "ASK_URL", fake.url)
    monkeypatch.setattr(worker.draft_context, "PICK_URL", fake.url)
    monkeypatch.setattr(worker.task_stage, "ASK_TIMEOUT_SEC", 1.0)
    yield fake
    fake.stop()


# ── the bot (the real relay over HTTP and the PRM service, PRM_TASKS on or shadow) ────────────────────────────────

def make_bot(tmp_path, mode="on", **extra):
    cfg = types.SimpleNamespace(
        claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
        claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:", claude_relay_max_chars=1500,
        admin_wxid=ADMIN, prm_copilot="on", prm_db=":memory:", prm_tasks=mode, prm_draft_context="on", **extra)
    texts, order = [], []                          # (``order``: what the bot sent, texts and files, in its order)

    def send(chat, text):
        texts.append((chat, text))
        order.append(("text", chat, text))
        return True

    def send_file(chat, path):
        order.append(("file", chat, Path(path).name))
        return True

    relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), files_dir=tmp_path / "relay",
                        send=lambda c, t: texts.append((c, t)) or True)
    prm = PrmService(cfg, relay, store=PrmStore(":memory:"), send=send, send_file=send_file)
    prm.register(CREATOR, "小美")
    relay.start()
    host, port = relay.address
    return types.SimpleNamespace(relay=relay, prm=prm, url=f"http://{host}:{port}", texts=texts, order=order)


@pytest.fixture
def hats(tmp_path):
    index = tmp_path / "hat-index"
    index.mkdir()
    (index / "hat_match.py").write_text(FAKE_HAT, encoding="utf-8")
    (index / "skus.json").write_text(json.dumps(SKUS, ensure_ascii=False), encoding="utf-8")

    def answers(**values):
        (index / "answers.json").write_text(json.dumps({"match": {}, **values}, ensure_ascii=False), encoding="utf-8")

    answers()
    return types.SimpleNamespace(dir=index, answers=answers)


@pytest.fixture
def workspace(tmp_path):
    ws = tmp_path / "biz"
    for sub in ("kb", "assets"):
        (ws / sub).mkdir(parents=True)
    (ws / "kb" / "合作政策.md").write_text("佣金 20%", encoding="utf-8")
    (ws / "kb" / "products.json").write_text(json.dumps(coded_catalog(), ensure_ascii=False), encoding="utf-8")
    return ws


def mac_settings(bot, node, hats, tmp_path, workspace, *, tasks=True, couriers=("ZTO", "SF")):  # noqa: F811
    key_file = tmp_path / "deepseek.key"
    key_file.write_text(KEY + "\n", encoding="utf-8")
    key_file.chmod(0o600)
    values = dict(relay_url=bot.url, token=TOKEN, projects={}, default_project=str(tmp_path),
                  claude_bin=str(tmp_path / "no-claude"), permission_mode="auto", max_budget_usd=0, timeout_min=60,
                  model="", extra_args=[], prm_workspace=str(workspace), prm_model="", prm_timeout_min=5,
                  prm_max_budget_usd=0,
                  prm_provider={"enabled": True, "base_url": "https://api.deepseek.com/anthropic",
                                "key_file": str(key_file), "config_dir": str(tmp_path / "claude-deepseek")},
                  draft_context={"hat_index": str(hats.dir), "hat_python": sys.executable, "gap_sec": 0,
                                 "empty_retry_sec": 0},
                  **node.settings(jst_expect_uid=JST_UID, jst_shops={"dy": JST_SHOP_DY}, jst_logistics=list(couriers)))
    if tasks:
        values["tasks"] = {"enabled": True}
    return values


def find_out(platform, rows):
    return {"platform": platform, "total": len(rows), "pagesRead": 1, "hasNext": False, "stopped": None, "rows": rows}


def frow(no, nick, *, uid="", platform="DY"):
    none = {"available": False, "min": None, "max": None, "label": "无数据"}
    return {"id": f"id-{no}", "platform": platform, "platformNo": no, "uid": uid or None, "nickName": nick,
            "fansNum": 12345, "level": 3, "sales30d": none, "liveAvg": none, "added": False}


def says(bot, text, *, picture=None):
    """A line of hers as the WCDB backend hands it on (a picture: the relay's file already, as ``collect`` gives it)."""
    msg = {"message_id": f"m{time.time_ns()}", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
           "content": text, "msg_type": 1, "is_group": False, "timestamp": time.time()}
    if picture is None:
        bot.prm.handle(msg)
        return
    path = Path(str(bot.relay._files_dir)) / f"in-{time.time_ns()}-{picture}"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\xff\xd8\xff a picture " + picture.encode())
    party = bot.prm.store.party_by_wxid(CREATOR)
    bot.prm.tasks.heard(party, "[图片]", time.time(), chat_id=CREATOR, files=((picture, str(path), path.stat().st_size),))


def settle(bot, secs=ts.SETTLE_SEC + 1):
    """The lines kept SETTLE_SEC ago (no waiting in a test): the sweep's round may queue."""
    with bot.prm.tasks._lock:
        state = bot.prm.tasks._load()
        for entry in state["deals"].values():
            for x in entry["lines"]:
                x["heard"] = float(x["heard"]) - secs
        for k in list(state["due"]):
            state["due"][k] = 0.0
        bot.prm.tasks._save()
    bot.prm.tasks._last = 0.0
    bot.prm.tasks.sweep()


def drafting_jobs_done(bot):
    """Her ordinary draft jobs are not this module's: answered as a plain draft would be, out of the way."""
    for j in bot.relay.store.list_jobs(limit=50):
        meta = job_meta(j)
        if j["status"] == "pending" and not str(meta.get("op") or "").startswith("task_"):
            bot.relay.store.cancel(int(j["id"]))


def tasks_jobs(bot):
    return [{**j, "meta": job_meta(j)} for j in bot.relay.store.list_jobs(limit=50)
            if str(job_meta(j).get("op") or "").startswith("task_")]


def admin_lines(bot):
    bot.prm.boss_groups._told_at = 0.0
    bot.prm.boss_groups.sweep()
    return [t for c, t in bot.texts if c == ADMIN]


SPOT = {"tasks": [{"kind": "sample_order", "who": "她", "asked": "要寄样", "quote": "能寄两顶吗"}]}


def extract(receiver=None, **extra):
    out = {"receiver": receiver, "same_address": False, "colours": [], "all_colours": False, "picks_text": [],
           "exclude": [], "accounts": [], "offline": {"loan": False, "boss_offline": False, "no_account": False,
                                                     "return_date": ""}, "courier": "", "count": None}
    out.update(extra)
    return out


REC = {"name": "王小美", "phone": "〈手机1〉", "province": "广东省", "city": "佛山市", "district": "南海区",
       "address": "某某路100号1栋101", "line": "收件人 王小美"}


@pytest.fixture
def stage(tmp_path, node, hats, workspace, deepseek, monkeypatch):  # noqa: F811
    """A bot with PRM_TASKS on, her 抖音号 linked on her deal, a Mac that answers task jobs."""
    monkeypatch.setattr(ts, "SETTLE_SEC", 0.0)
    bot = make_bot(tmp_path)
    party = bot.prm.store.party_by_wxid(CREATOR)
    bot.prm.store.add_creator_link(party["id"], ACCOUNT, platform="dy", source="register")
    s = mac_settings(bot, node, hats, tmp_path, workspace)
    node.rules([rule(["sample-create"], jst_preview(), execute=False)])
    yield types.SimpleNamespace(bot=bot, s=s, node=node, hats=hats, ds=deepseek, party=party, workspace=workspace)
    bot.prm.stop()
    bot.relay.stop()


def run(worker, st):  # noqa: F811
    drafting_jobs_done(st.bot)
    run_one(worker, st.bot, st.s)


def spot_and_prepare(worker, st):  # noqa: F811
    settle(st.bot)
    run(worker, st)                                 # (the spot)
    settle(st.bot)
    run(worker, st)                                 # (the preparation)


# ── the keys and words both sides share ───────────────────────────────────────────────────────────────────────

def test_both_sides_name_the_ops_and_the_note_key_alike(worker):  # noqa: F811
    assert (worker.TASK_SPOT_OP, worker.TASK_PREPARE_OP) == (ts.SPOT_OP, ts.PREPARE_OP)
    assert (worker.task_stage.SPOT_OP, worker.task_stage.PREPARE_OP) == (ts.SPOT_OP, ts.PREPARE_OP)
    assert worker.TASK_NOTE_KEY == ts.NOTE_KEY
    assert all(w in worker.TASKS_OFF + worker.TASKS_NOT_READY for w in ts.NOT_READY_WORDS)
    assert set(worker.task_stage.KINDS) == set(ts.KINDS)
    # (2026-11-28: the bot's notes of a picture's words, the words of a hat off a screenshot, what is a picture)
    from src.prm import picture_text
    stage_ = worker.task_stage
    assert stage_.PICTURE_NOTE + "{text}）" == picture_text.HER_NOTE
    assert stage_.RECORD_NOTE_HEAD == picture_text.RECORD_NOTE_HEAD
    assert stage_.TEXT_HOW in ts.HOW_WORDS and stage_.CHIP in ts.COLOUR_WORDS
    assert stage_.IMAGE_SUFFIXES == worker.draft_context.IMAGE_SUFFIXES
    # (2026-12-01: a picture of hers, a GIF too; the catalogue's freshness; the worker's budget inside the bot's; a guess)
    assert stage_.PICTURE_SUFFIXES == ts.PICTURE_SUFFIXES and ".gif" in ts.PICTURE_SUFFIXES
    assert stage_.STALE_HOURS == worker.draft_context.STALE_HOURS
    assert worker.TASK_PICTURES_SEC + 300 < ts.PREP_MAX_SEC and stage_.PREPARE_LINES == ts.TASK_LINES
    assert ts.HOW_WORDS[stage_.TEXT_HOW] == stage_.TEXT_GUESS


def test_the_spot_prompt_is_the_measured_one_with_the_configured_brand_or_none(worker):  # noqa: F811
    """The measured prompt word for word, and one line more (2026-11-28, SPOT_ORDER_LINE: a question about an order
    placed already is no sample order), right before its 「寒暄、道谢…」 line."""
    stage_ = worker.task_stage
    line = stage_.SPOT_ORDER_LINE
    measured = Path(os.path.expanduser("~/.claude-relay/platform/task-stage/proto/steps.py"))
    if measured.exists():
        text = measured.read_text(encoding="utf-8")
        start = text.index('SPOT_PROMPT = """') + len('SPOT_PROMPT = """')
        proto = text[start:text.index('"""', start)]
        brand = proto.split("帽子品牌 ", 1)[1].split(" 的", 1)[0]
        assert stage_.spot_prompt(brand).replace(line, "", 1) == proto      # (the measured prompt, word for word)
        start = text.index('EXTRACT_PROMPT = """') + len('EXTRACT_PROMPT = """')
        assert stage_.EXTRACT_PROMPT == text[start:text.index('"""', start)]
    for brand in ("", "某品牌"):
        prompt = stage_.spot_prompt(brand)
        assert prompt.count(line) == 1 and line + "寒暄、道谢、只回「好的」" in prompt
        assert "- other_work：别的要我们去后台办的事（在 asked 里写清楚）\n" + line in prompt
    assert line.endswith("\n") and line.count("\n") == 1 and "sample_order" in line and "加急" in line
    assert stage_.spot_prompt("").startswith("你在帮一个帽子品牌的商务团队看微信。")
    assert stage_.spot_prompt("某品牌").startswith("你在帮帽子品牌 某品牌 的商务团队看微信。")
    assert "ACE7CN" not in stage_.spot_prompt("") + stage_.EXTRACT_PROMPT


# ── the spot ──────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_spot_is_one_narrow_request_and_opens_her_sample_task(worker, stage):  # noqa: F811
    st = stage
    st.ds.answers["spot"] = SPOT
    says(st.bot, "老师能寄两顶吗 我的电话 13812345678")
    settle(st.bot)
    [job] = tasks_jobs(st.bot)
    assert job["chat_id"] == ts.SPOT_CHAT and "party_id" not in job["meta"]       # (an older worker says no party)
    run(worker, st)
    [req] = st.ds.of("spot")
    body = req["body"]
    assert (body["temperature"], body["max_tokens"], body["thinking"]) == (0, 600, {"type": "disabled"})
    assert req["auth"] == f"Bearer {KEY}" and KEY not in json.dumps(job["meta"])
    assert "【新】[" in req["text"] and "她：老师能寄两顶吗" in req["text"]
    assert "13812345678" not in req["text"] and "〈手机1〉" in req["text"]       # (phones as the bot's placeholders)
    [task] = st.bot.prm.store.tasks()
    assert (task["kind"], task["state"], task["opened_by"], task["chat_id"]) == ("sample_order", "open", "her", CREATOR)
    assert task["window_from"] <= time.time() - ts.WINDOW_SEC + 5
    assert [e["kind"] for e in st.bot.prm.store.events(task["deal_id"], kinds=("task_open",))] == ["task_open"]


@pytest.mark.parametrize("answer", ["不是 JSON", {"tasks": "sample_order"}, 500, "slow"])
def test_a_failed_judgement_is_never_a_guessed_one(worker, stage, answer):  # noqa: F811
    st = stage
    st.ds.answers["spot"] = answer
    says(st.bot, "老师能寄样吗")
    settle(st.bot)
    run(worker, st)
    assert st.bot.prm.store.tasks() == []
    [job] = tasks_jobs(st.bot)
    assert job["status"] == "done"
    # (the worker answered ``ok`` false and no task; of an ended job the relay keeps that summary only, and the bot asks
    # again a little later, three times in all: tests/test_prm_tasks.py)
    assert json.loads(job["result_text"]) == {"op": ts.SPOT_OP, "summary": {"ok": False, "kinds": []}}
    deal = st.bot.prm.store.deal_of(st.party["id"])
    assert st.bot.prm.tasks._entry(deal["id"]).get("tries") == 1


def test_other_kinds_are_one_event_each_and_no_task(worker, stage):  # noqa: F811
    st = stage
    st.ds.answers["spot"] = {"tasks": [{"kind": "koulin", "who": "她", "asked": "要口令", "quote": "口令发我"},
                                       {"kind": "form", "who": "她那边", "asked": "填表", "quote": "表填一下"},
                                       {"kind": "nonsense", "who": "她"}]}
    says(st.bot, "口令发我一下 表也填一下")
    settle(st.bot)
    run(worker, st)
    assert st.bot.prm.store.tasks() == []
    deal = st.bot.prm.store.deal_of(st.party["id"])
    assert sorted(e["detail"]["kind"] for e in st.bot.prm.store.events(deal["id"], kinds=(ts.SEEN_EVENT,))) == [
        "form", "koulin"]


def test_a_worker_without_tasks_enabled_answers_so_and_the_bot_pauses(worker, stage):  # noqa: F811
    st = stage
    st.s.pop("tasks")
    says(st.bot, "老师能寄样吗")
    settle(st.bot)
    run(worker, st)
    [job] = tasks_jobs(st.bot)
    assert job["status"] == "failed" and worker.TASKS_OFF in _job_error(job)
    assert st.ds.requests == []
    assert st.bot.prm.tasks.status()["pause"] > time.time() + 3000         # (an hour: never a loop)
    says(st.bot, "在吗")
    settle(st.bot)
    assert len(tasks_jobs(st.bot)) == 1


def test_the_check_line_says_whether_task_jobs_can_run(worker, stage):  # noqa: F811
    assert worker.tasks_check_line(stage.s).startswith("tasks (PRM_TASKS, task_spot / task_prepare): on: ")
    assert KEY not in worker.tasks_check_line(stage.s)
    assert worker.tasks_check_line({**stage.s, "tasks": {}}).endswith(": off")
    off = worker.tasks_check_line({**stage.s, "prm_provider": {"enabled": False}})
    assert "NOT USED" in off and "prm_provider" in off


# ── the preparation, end to end ───────────────────────────────────────────────────────────────────────────────

def test_a_sure_picture_her_receiver_and_her_account_give_a_previewed_draft_waiting_for_execute(worker, stage):  # noqa: F811
    st = stage
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0), ("咖啡", CODE_B, 12.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
    st.ds.answers.update(spot=SPOT, extract=extract(REC))
    says(st.bot, "老师能寄这顶吗")
    says(st.bot, "[图片]", picture="图片-1.jpg")
    says(st.bot, RECEIVER_LINE)
    settle(st.bot)
    run(worker, st)                                 # (the spot)
    settle(st.bot)
    [queued] = [j for j in tasks_jobs(st.bot) if j["meta"]["op"] == ts.PREPARE_OP]     # (as the worker will get it)
    assert "party_id" not in queued["meta"] and queued["meta"]["task"]["party"] == st.party["id"]
    run(worker, st)                                 # (the preparation)
    prep = [j for j in tasks_jobs(st.bot) if j["meta"]["op"] == ts.PREPARE_OP]
    assert prep and prep[-1]["status"] == "done", prep
    assert set(prep[-1]["meta"]) == {"op", "summary"}                           # (ended: a summary, no line of hers)
    [create] = [c for c in st.node.calls() if "sample-create" in c["argv"]]
    assert "--execute" not in create["argv"]
    [task] = st.bot.prm.store.tasks()
    assert task["state"] == "ready", task
    packet = st.bot.prm.store.packet(task["packet_id"])
    action = packet["platform"]["action"]
    assert (action["shop"], action["creator_platform"], action["creator_account"]) == ("dy", "dy", ACCOUNT)
    assert action["items"] == [{"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}]}]
    assert action["logistics"] == "ZTO"                                       # (中通 unless she names another)
    assert action["receiver"]["phone"] == "〈手机1〉" and action["receiver"]["district"] == "南海区"
    assert packet["status"] == "pending" and packet["job_id"] is None
    assert packet["text"] == worker.task_stage.REPLY_READY
    assert packet["meta"]["task"]["id"] == task["id"]
    assert packet["meta"]["draft_context"]["gated"] is True
    assert [f["name"] for f in packet["meta"].get("operator_files") or []] == [f"对图单-{prep[-1]['id']}.jpg"]
    assert task["items"][0]["code"] == CODE_A and task["items"][0]["held"] is False
    assert task["account"]["source"] == "deal"
    assert [r["kind"] for r in st.ds.requests] == ["spot", "extract"]          # (a sure picture: no pick, no colour)


def test_shadow_prepares_the_same_and_puts_nothing_in_review(worker, tmp_path, node, hats, workspace, deepseek,  # noqa: F811
                                                            monkeypatch):
    monkeypatch.setattr(ts, "SETTLE_SEC", 0.0)
    bot = make_bot(tmp_path, mode="shadow")
    try:
        party = bot.prm.store.party_by_wxid(CREATOR)
        bot.prm.store.add_creator_link(party["id"], ACCOUNT, platform="dy", source="register")
        s = mac_settings(bot, node, hats, tmp_path, workspace)
        node.rules([rule(["sample-create"], jst_preview(), execute=False)])
        hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0)),
                                           hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
        deepseek.answers.update(spot=SPOT, extract=extract(REC))
        st = types.SimpleNamespace(bot=bot, s=s)
        says(bot, "老师能寄这顶吗")
        says(bot, "[图片]", picture="图片-1.jpg")
        says(bot, RECEIVER_LINE)
        spot_and_prepare(worker, st)
        [task] = bot.prm.store.tasks()
        assert task["state"] == "ready" and task["packet_id"] is None
        assert [p for p in bot.prm.store.packets() if p["tool"] == "jst.sample_order"] == []
        [line] = [t for t in admin_lines(bot) if "任务" in t]
        # (the compact notice, 2026-11-28: her account by its last characters, the courier, the city in its first line)
        assert line.split("\n")[0] == f"（试运行）任务 {task['id']} 小美的寄样单：1 顶 · 抖音 …{ACCOUNT[-4:]} · 中通 · 佛山"
        assert "13812345678" not in line and "某某路" not in line and "〈手机" not in line and ACCOUNT not in line
        # (its sheet goes right after it, the notice's last line says so: 2026-11-28)
        assert line.split("\n")[-2:] == [ts.TRIAL_READY, "（后面附 1 张对图单：寄样单里每一顶和她发的图并排对比（√ 图对得上 / ！要再看））"]
        sent = [(kind, value) for kind, chat, value in bot.order if chat == ADMIN]
        assert sent[sent.index(("text", line)) + 1][0] == "file"
    finally:
        bot.prm.stop()
        bot.relay.stop()


def test_a_bare_number_on_a_line_is_found_by_the_regex_and_checked_in_jushuitan(worker, stage, monkeypatch):  # noqa: F811
    st = stage
    monkeypatch.setattr(worker.platforms, "FIND_GAP_SEC", 0)
    st.bot.prm.store._conn.execute("DELETE FROM creator_links")
    st.bot.prm.store._conn.commit()
    st.node.rules([rule(["find", "--platform=XHS"], find_out("XHS", [])),
                   rule(["find", "--platform=DY"], find_out("DY", [frow(ACCOUNT, "测试达人", uid=UID)])),
                   rule(["sample-create"], jst_preview(), execute=False)])
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
    st.ds.answers.update(spot=SPOT, extract=extract(REC))           # (the model's accounts: none, as measured)
    says(st.bot, "老师能寄这顶吗")
    says(st.bot, "[图片]", picture="图片-1.jpg")
    says(st.bot, ACCOUNT)
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    finds = [c["argv"] for c in st.node.calls() if "find" in c["argv"]]
    assert any(f"--query={ACCOUNT}" in a for argv in finds for a in argv)
    [task] = st.bot.prm.store.tasks()
    assert task["account"]["source"] == "typed" and task["account"]["uid"] == UID
    action = st.bot.prm.store.packet(task["packet_id"])["platform"]["action"]
    assert action["creator_uid"] == UID and "creator_account" not in action    # (a UID when there is one)


def test_an_invented_receiver_piece_counts_as_missing_and_she_is_asked_one_line(worker, stage):  # noqa: F811
    st = stage
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
    st.ds.answers.update(spot=SPOT, extract=extract({**REC, "phone": "13900000000", "address": "编出来的路 9 号"}))
    says(st.bot, "老师能寄这顶吗")
    says(st.bot, "[图片]", picture="图片-1.jpg")
    says(st.bot, "收件人 王小美 广东省 佛山市 南海区")
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert task["state"] == "waiting_creator" and [g["name"] for g in task["gaps"]] == ["receiver"]
    assert not [c for c in st.node.calls() if "sample-create" in c["argv"]]       # (no preview while a gap stays)
    ask = st.bot.prm.store.packet(task["packet_id"])
    assert ask["text"] == "好的老师～麻烦发一下收件人、手机和地址哈～" and ask["status"] == "pending"
    assert ask["meta"][ts.ASK_KEY] == "receiver" and ask["tool"] == "message.send"


def test_her_named_colour_wins_and_is_held_and_a_model_pick_of_a_sold_hat_is_held_too(worker, stage):  # noqa: F811
    st = stage
    unsure = [hat("ACE7CN202699019999", "老款不卖了", 1.19, ("黑色", "A7269901999A-F", 2.0)),
              hat(STYLE_2, "测试药盒帽二", 1.185, ("粉色", CODE_C, 2.0)),
              hat(STYLE_1, "测试药盒帽", 1.18, ("驼色", CODE_A, 2.0))]
    sure = [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0), ("咖啡", CODE_B, 12.0)),
            hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]
    st.hats.answers(match={"图片-1.jpg": sure, "图片-2.jpg": unsure})
    # her picture 2: the index is not sure; the model is shown only the hats the shop sells and names the same twice
    pictures = {}
    for family in (STYLE_1, STYLE_2, "ACE7CN202699019999", "ACE7CN202699010009"):
        p = st.hats.dir / "images" / f"{family}.jpg"
        p.parent.mkdir(exist_ok=True)
        from PIL import Image
        Image.new("RGB", (64, 64), (len(pictures) * 60, 20, 20)).save(p)
        pictures[family] = p
    (st.hats.dir / "entries.json").write_text(json.dumps(
        [{"kind": "main", "style": f, "path": str(p)} for f, p in pictures.items()]), encoding="utf-8")
    st.ds.answers.update(spot=SPOT, extract=extract(REC, colours=[{"colour": "棕色", "of": ""}]),
                         pick=(60, 20, 20))                    # (STYLE_2's picture, wherever it is shown)
    from PIL import Image
    says(st.bot, "老师这两顶都要 棕色的")
    for name in ("图片-1.jpg", "图片-2.jpg"):
        path = Path(str(st.bot.relay._files_dir)) / f"in-{time.time_ns()}-{name}"
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (80, 80), (200, 100, 50)).save(path, "JPEG")
        st.bot.prm.tasks.heard(st.party, "[图片]", time.time(), chat_id=CREATOR,
                               files=((name, str(path), path.stat().st_size),))
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    picks = st.ds.of("pick")
    assert len(picks) == 2                                                     # (two shuffled orders)
    for p in picks:
        assert "老款不卖了" not in json.dumps(p["body"], ensure_ascii=False)        # (only the hats the shop sells)
        assert sum(1 for b in p["body"]["messages"][0]["content"] if b["type"] == "image_url") == 3
    [task] = st.bot.prm.store.tasks()
    by_code = {i["code"]: i for i in task["items"]}
    assert by_code[CODE_B]["how"] == "对图有把握" and by_code[CODE_B]["held"] is True    # (「棕色」 → 咖啡: named, held)
    assert CODE_A not in by_code                                                       # (her named colour wins)
    picked = [i for i in task["items"] if i["style"] != "A7269901001"]
    assert picked and all(i["held"] for i in picked)                                   # (a model pick: held)


def test_two_different_picks_leave_the_hat_to_a_person_with_the_closest_three(worker, stage):  # noqa: F811
    st = stage
    unsure = [hat(STYLE_2, "测试药盒帽二", 1.19, ("粉色", CODE_C, 2.0)),
              hat(STYLE_1, "测试药盒帽", 1.185, ("驼色", CODE_A, 2.0))]
    st.hats.answers(match={"图片-1.jpg": unsure})
    from PIL import Image
    paths = {}
    for i, family in enumerate((STYLE_1, STYLE_2)):
        p = st.hats.dir / "images" / f"{family}.jpg"
        p.parent.mkdir(exist_ok=True)
        Image.new("RGB", (64, 64), (i * 120, 40, 40)).save(p)
        paths[family] = p
    (st.hats.dir / "entries.json").write_text(json.dumps(
        [{"kind": "main", "style": f, "path": str(p)} for f, p in paths.items()]), encoding="utf-8")
    st.ds.answers.update(spot=SPOT, extract=extract(REC), pick=[{"pick": 1}, {"pick": 0}])   # (the second: none)
    says(st.bot, "老师能寄这顶吗")
    path = Path(str(st.bot.relay._files_dir)) / "in-pic-图片-1.jpg"
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (80, 80), (10, 100, 50)).save(path, "JPEG")
    st.bot.prm.tasks.heard(st.party, "[图片]", time.time(), chat_id=CREATOR,
                           files=(("图片-1.jpg", str(path), path.stat().st_size),))
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert [g["name"] for g in task["gaps"]] == ["pictures"] and task["state"] == "waiting_admin"
    [u] = task["fields"]["unresolved"]
    assert [t["style"] for t in u["top"]] == ["A7269901002", "A7269901001"]
    [line] = [t for t in admin_lines(st.bot) if "认不准" in t]
    assert line.startswith(f"任务 {task['id']} 小美要寄 1 顶，1 顶我认不准，别的都准备好了")
    assert f"回「任务 {task['id']} 1 编码」：第 1 张图寄这个编码（几个颜色写几个编码，空格隔开；一张图发一条）" in line


def test_she_names_shunfeng_and_the_order_goes_by_this_pcs_sf_code(worker, stage):  # noqa: F811
    st = stage
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
    st.ds.answers.update(spot=SPOT, extract=extract(REC, courier="顺丰"))
    says(st.bot, "老师寄顺丰哈")
    says(st.bot, "[图片]", picture="图片-1.jpg")
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert st.bot.prm.store.packet(task["packet_id"])["platform"]["action"]["logistics"] == "SF"


@pytest.mark.parametrize("case", ["loan", "boss"])
def test_an_offline_case_ends_in_the_boss_word_gap_and_builds_nothing(worker, stage, monkeypatch, case):  # noqa: F811
    st = stage
    monkeypatch.setattr(worker.platforms, "FIND_GAP_SEC", 0)
    st.bot.prm.store._conn.execute("DELETE FROM creator_links")
    st.bot.prm.store._conn.commit()
    st.node.rules([rule(["find"], find_out("DY", []))])
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
    off = {"loan": case == "loan", "boss_offline": False, "no_account": False, "return_date": "12 月 8 号"}
    st.ds.answers.update(spot=SPOT, extract=extract(REC, offline=off))
    says(st.bot, "剧组借两顶 12 月 8 号还" if case == "loan" else "老师能寄这顶吗")
    if case == "boss":
        st.bot.prm.tasks.heard(st.party, "这个选择线下寄", time.time(), chat_id=CREATOR, boss=True)
    says(st.bot, "[图片]", picture="图片-1.jpg")
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert [g["name"] for g in task["gaps"]] == ["boss_word"]
    assert not [c for c in st.node.calls() if "sample-create" in c["argv"]]
    assert [p for p in st.bot.prm.store.packets() if p["tool"] == "jst.sample_order"] == []
    [line] = [t for t in admin_lines(st.bot) if "线下" in t]
    assert "这一单要手动建成线下单" in line and "机器人这一版不建线下单" in line
    assert ("借样" if case == "loan" else "老板说「这个选择线下寄」") in line


def test_without_loan_or_the_boss_s_word_no_account_is_the_account_gap(worker, stage, monkeypatch):  # noqa: F811
    st = stage
    monkeypatch.setattr(worker.platforms, "FIND_GAP_SEC", 0)
    st.bot.prm.store._conn.execute("DELETE FROM creator_links")
    st.bot.prm.store._conn.commit()
    st.node.rules([rule(["find"], find_out("DY", []))])
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
    off = {"loan": False, "boss_offline": True, "no_account": True, "return_date": ""}
    st.ds.answers.update(spot=SPOT, extract=extract(REC, offline=off))       # (「先下单」: no 「线下」 in his words)
    says(st.bot, "老师能寄这顶吗，我没有带货号")
    st.bot.prm.tasks.heard(st.party, "建个先下单", time.time(), chat_id=CREATOR, boss=True)
    says(st.bot, "[图片]", picture="图片-1.jpg")
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert [g["name"] for g in task["gaps"]] == ["account"]
    [line] = [t for t in admin_lines(st.bot) if "只差她的平台号" in t]
    assert line.startswith(f"任务 {task['id']} 小美要寄样，只差她的平台号")
    assert f"回「任务 {task['id']} 线下」" in line


# ── the steps on their own (no network) ───────────────────────────────────────────────────────────────────────

def catalogue(worker):  # noqa: F811
    return worker.task_stage.Catalog(coded_catalog(), SKUS, ())


def test_the_colour_rule_in_its_order(worker):  # noqa: F811
    t = worker.task_stage
    cat = catalogue(worker)
    style = "A7269901001"
    notes = []
    # 1. the colours she named win: 「白色和棕色」 -> 米白 and 咖啡 (C36), a word that fits none is said
    assert t.colours_for(style, "dy", ["白色", "棕色"], False, None, CODE_A, cat, None, notes) == (
        [CODE_A, CODE_B], "named")
    assert t.colours_for(style, "dy", ["红色", "棕色"], False, None, CODE_A, cat, None, notes) == ([CODE_B], "named")
    assert any("她说的「红色」对不上" in n for n in notes)
    # 2. 齐色 (a 图片色 is no colour named)
    assert t.colours_for(style, "dy", ["图片色"], True, None, CODE_A, cat, None, []) == ([CODE_A, CODE_B], "all")
    # 3. a grid picture: its colours
    assert t.colours_for(style, "dy", [], False, lambda: ["米白", "咖啡"], CODE_B, cat, None, []) == (
        [CODE_A, CODE_B], "grid")
    assert t.colours_for(style, "dy", [], False, lambda: [], CODE_B, cat, None, []) == ([CODE_B], "index")
    assert t.colours_for(style, "dy", [], False, None, "", cat, None, []) == ([], "gap")
    assert cat.colour_by_word(style, "棕", "dy") == "咖啡"
    two = t.Catalog(coded_catalog(), {"A7269901001": [{"code": CODE_A, "colour": "颜色:驼色"},
                                                      {"code": CODE_B, "colour": "颜色:咖啡"}]}, ())
    assert two.colour_by_word(style, "棕色", "dy") is None                 # (驼 and 咖啡 both fit 棕: the model's M4)


def test_a_one_colour_picture_never_takes_the_models_colour(worker, deepseek):  # noqa: F811
    t = worker.task_stage
    asker = {"host": "api.deepseek.com", "model": "m", "key": KEY}
    deepseek.answers["grid"] = {"colours": ["咖啡"], "grid": False}
    assert t.picture_colours(asker, "data:image/jpeg;base64,AA==", "测试药盒帽", ["米白", "咖啡"]) == []
    deepseek.answers["grid"] = [{"colours": ["米白", "咖啡"], "grid": True}, {"colours": ["米白"], "grid": True}]
    assert t.picture_colours(asker, "data:image/jpeg;base64,AA==", "测试药盒帽", ["米白", "咖啡"]) == []   # (two differ)
    deepseek.answers["grid"] = {"colours": ["米白", "咖啡"], "grid": True}
    assert t.picture_colours(asker, "data:image/jpeg;base64,AA==", "测试药盒帽", ["米白", "咖啡"]) == ["咖啡", "米白"]


def test_the_grid_question_comes_before_the_picture_and_the_colours_both_answers_name_count(worker, deepseek):  # noqa: F811
    """2026-12-07, the real case (her zoom of a 货盘 item, a 2×2 collage of four colours, measured on DeepSeek from the
    Mac): with the picture first the model described it and never answered (the rule fell to the index's one colour);
    asked first, it named three of the four alike and the olive one 摩卡 or 奶茶 by turns.  The colours both answers name
    count (two at least, both saying grid); the index's colour of the picture goes too (``colours_for``)."""
    t = worker.task_stage
    asker = {"host": "api.deepseek.com", "model": "m", "key": KEY}
    options = ["米白", "咖啡", "黑色", "灰色"]
    deepseek.answers["grid"] = [{"colours": ["灰色", "咖啡", "黑色", "米白"], "grid": True},
                                {"colours": ["灰色", "咖啡", "黑色"], "grid": True}]
    assert t.picture_colours(asker, "data:image/jpeg;base64,AA==", "测试药盒帽", options) == ["咖啡", "灰色", "黑色"]
    [one, two] = deepseek.of("grid")
    for request in (one, two):
        blocks = request["body"]["messages"][0]["content"]
        assert [b["type"] for b in blocks] == ["text", "image_url"]                 # (the question first)
    # one answer no grid, one colour in common, a first answer that cannot be read: none (the second not asked then)
    deepseek.answers["grid"] = [{"colours": ["灰色", "咖啡"], "grid": True}, {"colours": ["灰色", "咖啡"], "grid": False}]
    assert t.picture_colours(asker, "data:image/jpeg;base64,AA==", "测试药盒帽", options) == []
    deepseek.answers["grid"] = [{"colours": ["灰色", "咖啡"], "grid": True}, {"colours": ["灰色", "黑色"], "grid": True}]
    assert t.picture_colours(asker, "data:image/jpeg;base64,AA==", "测试药盒帽", options) == []
    asked = len(deepseek.of("grid"))
    deepseek.answers["grid"] = "这是一张电商商品展示图"
    assert t.picture_colours(asker, "data:image/jpeg;base64,AA==", "测试药盒帽", options) == []
    assert len(deepseek.of("grid")) == asked + 1


def test_a_grid_takes_the_index_s_colour_of_her_picture_too(worker):  # noqa: F811
    """The model named an olive hat of a collage wrongly, the index matched it: its colour goes with the grid's (2026-12-07);
    a grid that names it already, no index colour, an index colour of another style: the grid's alone."""
    t = worker.task_stage
    cat = catalogue(worker)
    style = "A7269901001"
    assert t.colours_for(style, "dy", [], False, lambda: ["米白"], CODE_B, cat, None, []) == ([CODE_A, CODE_B], "grid")
    assert t.colours_for(style, "dy", [], False, lambda: ["米白", "咖啡"], CODE_B, cat, None, []) == (
        [CODE_A, CODE_B], "grid")
    assert t.colours_for(style, "dy", [], False, lambda: ["米白"], "", cat, None, []) == ([CODE_A], "grid")
    assert t.colours_for(style, "dy", [], False, lambda: ["米白"], "A7269902001A-F", cat, None, []) == ([CODE_A], "grid")


def test_the_regex_finds_bare_and_labelled_numbers_and_never_a_phone(worker):  # noqa: F811
    t = worker.task_stage
    lines = [{"at": 1, "who": "her", "text": "abc_123456"}, {"at": 2, "who": "her", "text": "13812345678"},
             {"at": 3, "who": "her_side", "text": "她的小红书号：xm_test_99 麻烦了"},
             {"at": 4, "who": "us", "text": "our_side_000001"}, {"at": 5, "who": "her", "text": "UID 1234567890"},
             {"at": 6, "who": "her", "text": "02"}]
    assert t.typed_accounts(lines) == [{"kind": "unknown", "no": "abc_123456"}, {"kind": "xhs", "no": "xm_test_99"},
                                       {"kind": "uid", "no": "1234567890"}]


def test_the_receiver_is_kept_only_where_it_is_her_own_words(worker):  # noqa: F811
    t = worker.task_stage
    lines = [{"at": 1, "who": "her", "text": "王小美，〈手机1〉，广东省佛山市南海区 某某路100号1栋101"}]
    rec, missing = t.verbatim_receiver(REC, lines)
    assert missing == [] and rec["address"] == "某某路100号1栋101"
    rec, missing = t.verbatim_receiver({**REC, "address": "别的路 1 号", "name": "李四"}, lines)
    assert missing == ["name", "address"]
    # 2026-11-27 (PC): a shop's 「复制地址」 puts 「详细地址」 between the street and the rest; the model joins them
    copied = [{"at": 1, "who": "her", "text": "【收货地址】：收件人: 王小美 手机号码: 〈手机1〉 所在地区: 广东省佛山市南海区"
                                            "桂城街道详细地址某某路100号1栋101室"}]
    joined = {**REC, "address": "桂城街道某某路100号1栋101室"}
    rec, missing = t.verbatim_receiver(joined, copied)
    assert missing == [] and rec["address"] == "桂城街道某某路100号1栋101室"
    assert t.verbatim_receiver({**REC, "address": "广东省佛山市南海区桂城街道某某路100号1栋101室"}, copied)[1] == []
    for made_up in ("桂城街道别的路1号", "详细地址", "某某路100号1栋102室"):
        assert t.verbatim_receiver({**REC, "address": made_up}, copied)[1] == ["address"]
    assert t.verbatim_receiver({**joined, "name": "地址王小美"}, copied)[1] == ["name"]   # (the name: never without labels)
    assert t.receiver_question(["district"]) == "老师，地址是哪个区呀？"
    assert t.receiver_question(["name", "phone"]) == "好的老师～麻烦发一下收件人、手机和地址哈～"


def test_the_courier_is_zto_by_default_and_hers_when_this_pc_has_it(worker):  # noqa: F811
    t = worker.task_stage
    assert t.courier_code("", ["SF", "ZTO"]) == ("ZTO", "")
    assert t.courier_code("顺丰", ["SF", "ZTO"]) == ("SF", "")
    code, note = t.courier_code("京东", ["SF", "ZTO"])
    assert code == "ZTO" and "京东" in note
    assert t.courier_code("", ["SF"])[0] == "SF"


def test_a_number_on_the_huopan_is_its_style(worker):  # noqa: F811
    t = worker.task_stage
    kb = ("### 3.1 测试药盒帽\n抖店商品 `%s`\n\n### 3.2 测试药盒帽二\n抖店商品 `%s`\n\n"
          "**货盘（11-16 版）的序号：**说明\n\n| 01 | 3.1 | 药盒帽 |\n| 02 | 3.2 | 药盒帽二 |\n\n") % (DY_ITEM2, DY_ITEM3)
    cat = t.Catalog(coded_catalog(), SKUS, (kb,))
    assert cat.huopan_ref("02") == "A7269901002" and cat.huopan_ref("第 1 款") == "A7269901001"
    assert cat.huopan_ref("09") == "" and cat.code_ref("要 A7269901002A-F 这个") == "A7269901002"


# ── the drafting answer's ``task`` (PRM_TASKS on) ────────────────────────────────────────────────────────────

def test_without_the_note_key_the_schema_and_the_system_note_are_as_before(worker, node):  # noqa: F811
    s = node.settings(jst_expect_uid=JST_UID, jst_shops={"dy": JST_SHOP_DY}, jst_logistics=["SF"])
    assert worker.prm_platforms(s) is not None
    assert worker.prm_schema() is worker.PRM_SCHEMA and "task" not in json.dumps(worker.prm_schema(cards=True))
    assert worker.prm_system_note(s) == worker.prm_system_note(s, task=False)
    with_task = worker.prm_schema(task=True)
    assert with_task["properties"]["task"] == worker.TASK_FIELD_SCHEMA
    assert with_task["required"] == worker.PRM_SCHEMA["required"]             # (optional: an old answer is as good)
    assert worker.prm_system_note(s, task=True).endswith(worker.PRM_TASK_NOTE)
    assert "【要我们办的事 task】" in worker.PRM_TASK_NOTE


def _old_worker():
    """worker.py of c0376f6 (git), its neighbours (platforms, draft_context …) read where they are now; None when git
    cannot give it."""
    try:
        source = subprocess.run(["git", "show", "c0376f6:tools/claude_relay/worker.py"], cwd=ROOT, capture_output=True,
                                text=True, timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    module = types.ModuleType("old_worker_c0376f6")
    module.__file__ = str(ROOT / "tools/claude_relay/worker.py")
    sys.modules["old_worker_c0376f6"] = module
    exec(compile(source, module.__file__, "exec"), module.__dict__)
    return module


def test_off_the_drafting_command_schema_note_and_prompt_are_byte_identical_to_c0376f6(worker, tmp_path):  # noqa: F811
    old = _old_worker()
    if old is None:
        pytest.skip("git cannot give c0376f6's worker")
    for s in ({}, {"platforms": {"jst": str(tmp_path)}}, {"platforms": {"jst": str(tmp_path)}, "xhs_plan_coupons": True}):
        assert worker.prm_system_note(s) == old.prm_system_note(s)
        for cards in (False, True):
            assert json.dumps(worker.prm_schema(cards), ensure_ascii=False) == json.dumps(old.prm_schema(cards),
                                                                                       ensure_ascii=False)
    base = {"claude_bin": sys.executable, "platforms": {"jst": str(tmp_path)}}
    assert worker.prm_claude_command(base) == old.prm_claude_command(base)
    job = {"id": 3, "text": "老师能寄样吗", "meta": {"party_id": 1, "deal_id": 1, "name": "小美"}}
    assert worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []) == old.prm_prompt(job, 1, "小美", "deals/1.md", [], [])


# ── the system Python 3.9 ─────────────────────────────────────────────────────────────────────────────────────

def test_the_worker_part_runs_on_the_system_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    key = tmp_path / "k.key"
    key.write_text(KEY + "\n", encoding="utf-8")
    key.chmod(0o600)
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys, threading, http.server\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!r})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        "class H(http.server.BaseHTTPRequestHandler):\n"
        "    def log_message(self, *a): pass\n"
        "    def do_POST(self):\n"
        "        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))\n"
        "        said = json.dumps({'tasks': [{'kind': 'sample_order', 'who': 'x', 'asked': 'a', 'quote': 'q'}]})\n"
        "        raw = json.dumps({'choices': [{'message': {'content': said}}]}).encode()\n"
        "        self.send_response(200); self.send_header('Content-Length', str(len(raw))); self.end_headers()\n"
        "        self.wfile.write(raw)\n"
        "srv = http.server.HTTPServer(('127.0.0.1', 0), H)\n"
        "threading.Thread(target=srv.serve_forever, daemon=True).start()\n"
        "w.task_stage.ASK_URL = 'http://127.0.0.1:%d/chat/completions' % srv.server_address[1]\n"
        "class Client:\n"
        "    def heartbeat(self, job_id, progress=None):\n"
        "        return {'cancel': False}\n"
        f"settings = {{'tasks': {{'enabled': True}}, 'prm_provider': {{'enabled': True, "
        f"'base_url': 'https://api.deepseek.com/anthropic', 'key_file': {str(key)!r}}}}}\n"
        "job = {'id': 8, 'kind': 'prm', 'meta': {'op': 'task_spot', 'lines': [{'at': 1, 'who': 'her', 'text': 'x', "
        "'new': True}]}}\n"
        "out = w.do_job(settings, job, Client(), w.Stopper(), ('prm',))\n"
        "answer = json.loads(out['text'])\n"
        "assert out['ok'] and answer['ok'] and answer['tasks'][0]['kind'] == 'sample_order', out\n"
        "t = w.task_stage\n"
        "assert t.typed_accounts([{'at': 1, 'who': 'her', 'text': 'abc_123456'}]) == [{'kind': 'unknown', 'no': "
        "'abc_123456'}]\n"
        "cat = t.Catalog({'platforms': {'dy': {'items': [{'id': '1', 'title': 'x', 'skus': [{'id': '2', 'code': "
        "'A7269901001A-F', 'name': 'a'}]}]}}}, {'A7269901001': [{'code': 'A7269901001A-F', 'colour': '颜色:咖啡'}]}, ())\n"
        "assert t.colours_for('A7269901001', 'dy', ['棕色'], False, None, '', cat, None, []) == (['A7269901001A-F'], "
        "'named')\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home")}
    run_ = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run_.returncode == 0, run_.stderr
    assert run_.stdout.startswith("ok")


def test_a_number_the_admin_gave_that_jushuitan_does_not_know_asks_again_and_builds_nothing(worker):  # noqa: F811
    t = worker.task_stage
    asked = []

    def find(searches):
        asked.append(searches)
        return {"searches": [{**s, "candidates": [], "rows": 0, "stopped": None} for s in searches]}

    out = t.find_account(find, {"answered": {"account": {"kind": "xhs", "no": "xm_none_0001"}},
                                "deal_accounts": [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}]},
                         [], ["小美"])
    assert out["account"] is None and out["why"] == "你给的号在聚水潭里没查到"
    assert asked == [[{"platform": "XHS", "query": "xm_none_0001", "by": "no"}]]     # (only the number she was given)
    stopped = t.find_account(lambda s: {"searches": [{**x, "candidates": [], "stopped": {"verdict": "login",
                                                                                          "message": "登录失效"}}
                                                     for x in s]}, {}, [], ["小美"])
    assert stopped["account"] is None and stopped["why"] == "登录失效" and stopped["candidates"] == []


def test_a_name_this_task_looked_up_already_is_not_asked_of_jushuitan_again(worker):  # noqa: F811
    """Every line of hers about the same thing prepares again; 聚水潭's search has its limits (the invitations use it
    too): the bot sends what the earlier preparations of the task looked up (``meta.looked``), those names are not
    searched again, what they found stands; a new name is searched; a look-up that stopped is no finding."""
    t = worker.task_stage
    asked = []
    two = [{"platform": "DY", "account": "dy_mei_8821", "nickname": "小美", "fans": 12000},
           {"platform": "XHS", "account": "xhs_mei_7731", "nickname": "小美", "fans": 800}]

    def find(searches, hits=None):
        asked.append([s["query"] for s in searches])
        return {"searches": [{**s, "candidates": [c for c in (hits or {}).get(s["query"], []) if c["platform"] ==
                                                  s["platform"]], "stopped": None} for s in searches]}

    # nothing found for three names: the next preparation searches none of them, only the new one (a profile link's)
    first = t.find_account(find, {}, [], ["甲甲", "乙乙", "丙丙"])
    assert first["searched"] == ["甲甲", "乙乙", "丙丙"] and first["why"] == "没查到" and not first.get("stopped")
    looked = {"names": first["searched"], "candidates": first["candidates"], "why": first["why"]}
    asked.clear()
    again = t.find_account(find, {"looked": looked}, [], ["甲甲", "乙乙", "丙丙"])
    assert asked == [] and again["why"] == "没查到" and again["searched"] == ["甲甲", "乙乙", "丙丙"]
    one = [{"platform": "XHS", "account": "xhs_ding_0001", "uid": "5f0a1b2c3d4e5f6a7b8c9d0e", "nickname": "丁丁"}]
    new = t.find_account(lambda s: find(s, {"丁丁": one}), {"looked": looked}, [], ["丁丁", "甲甲", "乙乙", "丙丙"])
    assert asked == [["丁丁", "丁丁"]] and new["account"]["account"] == "xhs_ding_0001" and new["account"]["source"] == "name"
    assert new["searched"] == ["甲甲", "乙乙", "丙丙", "丁丁"]

    # two candidates for a name: that question stands; no other name is tried past it, the number she types still is
    asked.clear()
    q = t.find_account(lambda s: find(s, {"小美": two}), {}, [], ["小美", "乙乙"])
    assert [c["account"] for c in q["candidates"]] == ["xhs_mei_7731", "dy_mei_8821"] and asked == [["小美", "小美"]]
    looked = {"names": q["searched"], "candidates": q["candidates"], "why": q["why"]}
    asked.clear()
    same = t.find_account(lambda s: find(s, {"乙乙": one}), {"looked": looked}, [], ["小美", "乙乙"])
    assert asked == [] and same["candidates"] == q["candidates"] and same["why"] == q["why"] == "按「小美」查到 2 位"
    typed = t.find_account(lambda s: find(s, {"dy_typed_0009": [{"platform": "DY", "account": "dy_typed_0009"}]}),
                           {"looked": looked}, [{"kind": "douyin", "no": "dy_typed_0009"}], ["小美", "乙乙"])
    assert asked == [["dy_typed_0009"]] and typed["account"]["source"] == "typed"

    # a look-up that stopped says so (the bot keeps nothing of it: asked again next time), and is no "nothing found"
    stopped = t.find_account(lambda s: {"searches": [{**x, "candidates": [], "stopped": {"verdict": "wall",
                                                                                          "message": "聚水潭要验证"}}
                                                     for x in s]}, {}, [], ["小美"])
    assert stopped["stopped"] is True and stopped["why"] == "聚水潭要验证"


def test_the_bosss_profile_link_picks_her_account_by_its_uid_and_its_name_goes_first(worker):  # noqa: F811
    """2026-12-04 (the real case; names, ids and numbers invented): the boss's first message in her group was her 小红书
    profile card 「@mumu.qq的个人主页」; a day later her side asked for samples and the preparation searched 「mumu qq」「mumu」
    (4 namesakes) and asked.  ``meta.boss_links`` now: its name searched first, the namesake whose UID is its id hers
    outright; such a name's namesakes whose UID is another id are other people; without the key all is as before."""
    t = worker.task_stage
    link_id, other = "65b1c2d3e4f5061728394a5b", "5e1f2a3b4c5d6e7f8091a2b3"
    mine = {"platform": "XHS", "account": "mm_test_1204", "uid": link_id, "nickname": "mumu.qq", "fans": 23000}
    stranger = {"platform": "XHS", "account": "mm_other_9901", "uid": other, "nickname": "mumu.qq", "fans": 300}
    four = [{"platform": "XHS", "account": f"mm_name_{n}", "uid": f"5f{n:022d}", "nickname": "mumu"} for n in range(4)]
    asked = []

    def find(searches, hits):
        asked.append(searches[0]["query"])
        return {"searches": [{**s, "candidates": [c for c in hits.get(s["query"], []) if c["platform"] == s["platform"]],
                              "stopped": None} for s in searches]}

    links = {"boss_links": [{"name": "mumu.qq", "ids": [link_id.upper()], "sure": True}, {"name": "", "ids": ["not-an-id"]},
                            "x"]}
    assert t.boss_links(links["boss_links"]) == [{"name": "mumu.qq", "ids": [link_id], "sure": True}]
    names = ["mumu qq", "mumu", "qq", "mumu.qq"]              # (the caller's order: the boss's name goes first anyway)
    out = t.find_account(lambda s: find(s, {"mumu.qq": [stranger, mine], "mumu": four}), links, [], names)
    assert asked == ["mumu.qq"] and out["account"]["account"] == "mm_test_1204"
    assert out["account"]["source"] == t.BOSS_LINK_SOURCE and out["account"]["name"] == "mumu.qq"
    # a search by another name: the namesake with the link's id wins among several
    asked.clear()
    out = t.find_account(lambda s: find(s, {"mumu": [*four, mine]}), links, [], ["mumu"])
    assert asked == ["mumu"] and out["account"]["account"] == "mm_test_1204"
    # the question an earlier preparation left: the link's account in it wins before anything is looked up
    asked.clear()
    looked = {"names": ["mumu qq", "mumu"], "candidates": [*four, mine], "why": "按「mumu」查到 5 位"}
    out = t.find_account(lambda s: find(s, {}), {**links, "looked": looked}, [], ["mumu qq", "mumu"])
    assert asked == [] and out["account"]["source"] == t.BOSS_LINK_SOURCE
    # the link's name searched before that question stands; its namesakes of other ids are other people
    out = t.find_account(lambda s: find(s, {"mumu.qq": [stranger]}),
                         {**links, "looked": {**looked, "candidates": four}}, [], ["mumu qq", "mumu", "mumu.qq"])
    assert asked == ["mumu.qq"] and out["account"] is None and len(out["candidates"]) == 4
    # her deal's account first, as ever; a number she typed before any name
    deal = [{"platform": "DY", "account": "dy_deal_0001", "uid": "", "source": "deal"}]
    assert t.find_account(lambda s: find(s, {}), {**links, "deal_accounts": deal}, [], names)["account"]["source"] == \
        "deal"
    asked.clear()
    typed = t.find_account(lambda s: find(s, {"dy_typed_0009": [{"platform": "DY", "account": "dy_typed_0009"}]}),
                           links, [{"kind": "douyin", "no": "dy_typed_0009"}], names)
    assert asked == ["dy_typed_0009"] and typed["account"]["source"] == "typed"
    # without the key: as before (the first name searched first, the namesakes asked)
    asked.clear()
    before = t.find_account(lambda s: find(s, {"mumu": [*four, mine]}), {}, [], ["mumu"])
    assert before["account"] is None and len(before["candidates"]) == 5 and before["why"] == "按「mumu」查到 5 位"
    # (review of 0fc1231) a link the bot is not sure of (a card of another name than the group's: another creator he
    # recommends?) proves nothing and goes first in nothing: the namesakes are asked about
    unsure = {"boss_links": [{"name": "mumu.qq", "ids": [link_id]}]}
    asked.clear()
    out = t.find_account(lambda s: find(s, {"mumu": [*four, mine], "mumu.qq": [stranger, mine]}), unsure, [],
                         ["mumu", "mumu.qq"])
    assert asked == ["mumu"] and out["account"] is None and len(out["candidates"]) == 5
    out = t.find_account(lambda s: find(s, {}), {**unsure, "looked": looked}, [], ["mumu qq", "mumu"])
    assert out["account"] is None and out["how"] == "name"                  # (the question stands, unproven)
    # an id whose account the admin refused (「不是这个号 N」, an auto-record taken off) proves nothing, nor is it taken
    refused = {"refused": {"keys": ["XHS:mm_test_1204"], "uids": [link_id]}}
    asked.clear()
    out = t.find_account(lambda s: find(s, {"mumu.qq": [stranger, mine]}), {**links, **refused}, [], ["mumu.qq"])
    assert out["account"]["account"] == "mm_other_9901" and out["account"]["source"] == "name"
    # the question an earlier preparation left wins only after the numbers she typed (never before)
    asked.clear()
    typed = t.find_account(lambda s: find(s, {"dy_typed_0009": [{"platform": "DY", "account": "dy_typed_0009"}]}),
                           {**links, "looked": looked}, [{"kind": "douyin", "no": "dy_typed_0009"}], ["mumu"])
    assert asked == ["dy_typed_0009"] and typed["account"]["source"] == "typed"


def test_a_preparation_searches_the_bosss_link_name_first_whatever_its_window(worker):  # noqa: F811
    """``prepare``: the boss's link names, then the links in its lines, then her groups' names and her 称呼."""
    t = worker.task_stage
    lines = [{"at": time.time(), "who": "her_side", "text": "老师这里辛苦安排寄样", "new": False}]
    asked = []

    def find(searches):
        asked.append(searches[0]["query"])
        return {"searches": [{**x, "candidates": [], "stopped": None} for x in searches]}

    real = t.extract
    t.extract = lambda asker, ls: (extract(None), True)
    try:
        meta = {"lines": lines, "names": ["mumu qq", "mumu", "qq"],
                "boss_links": [{"name": "mumu.qq", "ids": ["65b1c2d3e4f5061728394a5b"], "sure": True}]}
        out = t.prepare(meta, asker={"host": "h", "model": "m", "key": "k"}, find=find, photos=[],
                        sure=lambda e: False, sure_codes=lambda e: [], pick=None, picture_url=None,
                        cat=catalogue(worker), couriers=["ZTO"])
        assert asked == ["mumu.qq", "mumu qq", "mumu"] and out["searched"] == asked
        asked.clear()
        t.prepare({k: v for k, v in meta.items() if k != "boss_links"}, asker={"host": "h", "model": "m", "key": "k"},
                  find=find, photos=[], sure=lambda e: False, sure_codes=lambda e: [], pick=None, picture_url=None,
                  cat=catalogue(worker), couriers=["ZTO"])
        assert asked == ["mumu qq", "mumu", "qq"]                               # (without it: as before)
        # (review of 0fc1231) a link of his the bot is not sure of goes after her own names: it never uses them up
        asked.clear()
        t.prepare({**meta, "boss_links": [{"name": "lala.mm", "ids": ["65b1c2d3e4f5061728394a5b"]}]},
                  asker={"host": "h", "model": "m", "key": "k"}, find=find, photos=[], sure=lambda e: False,
                  sure_codes=lambda e: [], pick=None, picture_url=None, cat=catalogue(worker), couriers=["ZTO"])
        assert asked == ["mumu qq", "mumu", "qq"]
    finally:
        t.extract = real


def test_a_loan_whose_look_up_could_not_run_is_the_account_gap_never_an_offline_order(worker):  # noqa: F811
    """「借样 + 没查到号」 ends in the offline line; a look-up that stopped (a login lapsed, a wall) found nothing OUT:
    the account gap, with why."""
    t = worker.task_stage
    lines = [{"at": time.time(), "who": "her", "text": "剧组借两顶 12 月 8 号还", "new": False}]
    loan = {"version": 1}

    def run(find):
        t_extract = t.extract
        t.extract = lambda asker, ls: (extract(None, offline={"loan": True, "boss_offline": False, "no_account": False,
                                                              "return_date": "12 月 8 号"}), True)
        try:
            return t.prepare({"lines": lines, "names": ["小美"]}, asker={"host": "h", "model": "m", "key": "k"},
                             find=find, photos=[], sure=lambda e: False, sure_codes=lambda e: [], pick=None,
                             picture_url=None, cat=catalogue(worker), couriers=["ZTO"])
        finally:
            t.extract = t_extract

    nothing = run(lambda s: {"searches": [{**x, "candidates": [], "stopped": None} for x in s]})
    assert nothing["gaps"][0] == "boss_word" and nothing["offline"].startswith("借样") and not nothing["find_stopped"]
    stopped = run(lambda s: {"searches": [{**x, "candidates": [], "stopped": {"verdict": "login", "message": "登录失效"}}
                                          for x in s]})
    assert stopped["gaps"][0] == "account" and stopped["offline"] == "" and stopped["find_stopped"] is True
    assert stopped["account_why"] == "登录失效"


# ── 2026-11-27: the audit, the admin's colours, the accounts a boss forwarded ────────────────────────────────────────

AUDITED = {"command": "sample-audit", "outcome": "VERIFIED_SUCCESS", "willAudit": ["YP2610260000001"],
           "note": "读回 1 张都是待发货（或之后的状态）：审核通过了，仓库会发货"}


def _writes(node):  # noqa: F811
    return [next(w for w in ("sample-create", "sample-audit") if w in c["argv"]) for c in node.calls()
            if "--execute" in c["argv"]]


def _sure_order(worker, st):  # noqa: F811
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0), ("咖啡", CODE_B, 12.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
    st.ds.answers.update(spot=SPOT, extract=extract(REC))
    says(st.bot, "老师能寄这顶吗")
    says(st.bot, "[图片]", picture="图片-1.jpg")
    says(st.bot, RECEIVER_LINE.replace("〈手机1〉", "13812345678"))   # (a real number: 「执行」 puts it back)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    return task, st.bot.prm.store.packet(task["packet_id"])


@pytest.mark.parametrize("audit", ["ok", "refused"])
def test_an_order_a_task_prepared_is_made_and_audited_by_one_execute(worker, stage, audit):  # noqa: F811
    """The owner's rule (every sample order made is audited right away): the task's order is previewed with the plan
    ("create", "audit") as a 选款网站 one; 「执行」 runs `sample-create --execute` then `sample-audit --execute`; an
    audit refused is PARTIAL with the order's number (``platforms._jst_audit`` as it is)."""
    from platform_fakes import JST_ORDER, jst_done
    st = stage
    answer = AUDITED if audit == "ok" else {"outcome": "FAILED", "note": "平台没有审核通过：没有审核权限"}
    st.node.rules([rule(["sample-create"], jst_preview(), execute=False), rule(["sample-create"], jst_done(), execute=True),
                   rule(["sample-audit", f"--order-no={JST_ORDER}"], answer, execute=True, exit=0 if audit == "ok" else 1)])
    task, packet = _sure_order(worker, st)
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "ready" and preview["run"] == {"steps": ["create", "audit"]}
    assert {"label": "执行时还会做", "value": worker.platforms.AUDIT_FACT} in preview["facts"]
    assert _writes(st.node) == []                                              # (previewed only)
    assert task["items"][0]["colour_name"] == "米白" and task["fields"]["sold"] == {"A7269901001": 2}
    decided = st.bot.prm.decide(packet["id"], "execute")
    assert decided["ok"], decided
    run_one(worker, st.bot, st.s)
    assert _writes(st.node) == ["sample-create", "sample-audit"]
    [audited] = [c["argv"] for c in st.node.calls() if "sample-audit" in c["argv"]]
    assert f"--order-no={JST_ORDER}" in audited and f"--expect-uid={JST_UID}" in audited
    execution = st.bot.prm.store.packet(packet["id"])["platform"]["execution"]
    assert [s["name"] for s in execution["steps"]] == ["create", "audit"]
    if audit == "ok":
        assert execution["outcome"] == worker.platforms.VERIFIED
    else:
        assert execution["outcome"] == "PARTIAL"
        assert any(f"聚水潭寄样单 {JST_ORDER} 已经建好，审核没做成" in p and "不要再建一张" in p
                   for p in execution["problems"])


def test_a_new_preview_of_a_tasks_order_plans_the_audit_again(worker, stage):  # noqa: F811
    st = stage
    task, packet = _sure_order(worker, st)
    out = st.bot.prm._repreview(packet, time.time())
    assert out["ok"], out
    [job] = [j for j in st.bot.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == "platform_preview"]
    assert job_meta(job)["audit"] is True
    run_one(worker, st.bot, st.s)
    again = st.bot.prm.store.packet(packet["id"])["platform"]["preview"]
    assert again["run"] == {"steps": ["create", "audit"]} and not again.get("previewing")
    assert again["previewed_at"] > packet["platform"]["preview"]["previewed_at"]


def _prepared(worker, answered, *, all_colours=False, photos=None, premise=None, find=None, said=None,  # noqa: F811
              couriers=("ZTO",), marks=None):
    """``task_stage.prepare`` on its own: her two pictures (the first not sure, the second sure of CODE_C), her
    receiver, her 抖音号 on the deal; the extraction stands in (no network)."""
    t = worker.task_stage
    lines = [{"at": 1, "who": "her", "text": "老师这两款全部样品需齐色"}, {"at": 2, "who": "her", "text": RECEIVER_LINE}]
    photos = photos if photos is not None else [
        {"name": "图片-1.jpg", "hats": []},
        {"name": "图片-2.jpg", "hats": [hat(STYLE_2, "测试药盒帽二", 1.25, ("粉色", CODE_C, 2.0))]}]
    real = t.extract
    t.extract = lambda asker, ls: (extract(REC, all_colours=all_colours, **(said or {})), True)
    try:
        meta = {"lines": lines, "answered": answered,
                "deal_accounts": [] if premise else [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}],
                **({"premise_accounts": premise} if premise else {}), **({"marks": marks} if marks else {})}
        return t.prepare(meta, asker={"host": "h", "model": "m", "key": "k"},
                         find=find or (lambda s: {"searches": [{**x, "candidates": [], "stopped": None} for x in s]}),
                         photos=photos, sure=lambda e: e["name"] == "图片-2.jpg",
                         sure_codes=lambda e: [CODE_C] if e["name"] == "图片-2.jpg" else [], pick=None, picture_url=None,
                         cat=catalogue(worker), couriers=list(couriers))
    finally:
        t.extract = real


def test_the_admins_codes_are_a_pictures_hats_exactly_added_ones_join_and_a_removed_one_never_goes(worker):  # noqa: F811
    def hats(out):
        return [(i["no"], i["code"], i["how"], i["colour"], i["held"], i.get("colour_name")) for i in out["items"]]

    # picture 1: both colours the admin named (a list), picture 2 as the hat index saw it; nothing held of his
    out = _prepared(worker, {"codes": {"1": [CODE_A, CODE_B]}})
    assert hats(out) == [(1, CODE_A, "你给的编码", "admin", False, "米白"), (1, CODE_B, "你给的编码", "admin", False, "咖啡"),
                         (2, CODE_C, "对图有把握", "index", False, "粉色")]
    assert out["gaps"] == [] and out["action"]["items"] == [
        {"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}, {"sku_id": DY_SKU2B, "qty": 1}]},
        {"item_id": DY_ITEM3, "skus": [{"sku_id": DY_SKU3, "qty": 1}]}]
    assert out["sold"] == {"A7269901001": 2, "A7269901002": 1}
    # an older bot's one code as a string; 齐色 does not touch the admin's picture
    assert [i["code"] for i in _prepared(worker, {"codes": {"1": CODE_A}}, all_colours=True)["items"]] == [CODE_A, CODE_C]
    # added (tied to no picture), removed (picture 2's own hat never goes), a picture number with no picture
    out = _prepared(worker, {"codes": {"1": [CODE_A]}, "added": [CODE_B], "removed": [CODE_C]})
    assert hats(out) == [(1, CODE_A, "你给的编码", "admin", False, "米白"), (0, CODE_B, "你加的", "added", False, "咖啡")]
    assert f"{CODE_C}：你说去掉" in out["notes"]
    out = _prepared(worker, {"codes": {"1": [CODE_A], "3": [CODE_B]}})
    assert (0, CODE_B, "你给的编码", "admin", False, "咖啡") in hats(out)
    assert "第 3 张图不在这台电脑上：你给的编码照寄" in out["notes"]
    out = _prepared(worker, {"codes": {"1": [CODE_A], "3": [CODE_C]}})             # (picture 2's hat already: once)
    assert [i["code"] for i in out["items"]] == [CODE_A, CODE_C]
    # removed wins over given; codes of another shape are not the admin's
    out = _prepared(worker, {"codes": {"1": [CODE_A, CODE_B, "B7269901001A-F", 5]}, "removed": [CODE_B]})
    assert [i["code"] for i in out["items"]] == [CODE_A, CODE_C]
    # a hat her own picture found that the admin names too is his: never held, never left out as a style she did not want
    gone = _prepared(worker, {"codes": {"1": [CODE_A]}}, said={"exclude": ["A7269901002"]})
    assert [i["code"] for i in gone["items"]] == [CODE_A]                        # (her 「那款不要了」)
    kept = _prepared(worker, {"codes": {"1": [CODE_A]}, "added": [CODE_C]}, said={"exclude": ["A7269901002"]})
    assert hats(kept) == [(1, CODE_A, "你给的编码", "admin", False, "米白"), (2, CODE_C, "你加的", "added", False, "粉色")]
    # no picture of hers at all: 「任务 T 加 编码」 is the order
    out = _prepared(worker, {"added": [CODE_A, CODE_C]}, photos=[])
    assert [(i["no"], i["code"]) for i in out["items"]] == [(0, CODE_A), (0, CODE_C)] and out["gaps"] == []


def test_the_accounts_a_boss_forwarded_are_checked_in_jushuitan_after_the_ones_she_typed(worker):  # noqa: F811
    t = worker.task_stage
    premise = [{"kind": "xhs", "no": "xm_premise_01"}, {"kind": "uid", "no": "13812345678"},
               {"kind": "douyin", "no": "x"}, "nonsense", {"kind": "qq", "no": "123456"}]
    assert t.premise_numbers(premise) == [{"kind": "xhs", "no": "xm_premise_01", "from": "premise"}]
    asked = []

    def find(searches):
        asked.append([(s["platform"], s["query"], s["by"]) for s in searches])
        rows = [{"platform": "XHS", "account": "xm_premise_01", "uid": "5f0a1b2c3d4e5f6a7b8c9d0e", "nickname": "小美",
                 "fans": 900}]
        return {"searches": [{**s, "candidates": [c for c in rows if c["account"] == s["query"]], "stopped": None}
                             for s in searches]}

    out = _prepared(worker, {"codes": {"1": [CODE_A]}}, premise=premise[:1], find=find)
    assert asked[0] == [("XHS", "xm_premise_01", "no")]
    assert out["account"]["source"] == "premise" and out["account"]["account"] == "xm_premise_01"
    typed = t.find_account(find, {}, [{"kind": "douyin", "no": "dy_typed_0009"}, *t.premise_numbers(premise[:1])], [])
    assert asked[-2:] == [[("DY", "dy_typed_0009", "no")], [("XHS", "xm_premise_01", "no")]]   # (hers first)
    assert typed["account"]["source"] == "premise"


def test_the_bot_reads_a_typed_account_as_the_worker_does(worker):  # noqa: F811
    samples = ["UID：5100000000000099", "【链接需求】 达人昵称：小美 UID：5100000000000099 需要的款：02", "抖音号：dy_mei_0042",
               "小红书号 xm_test_99 麻烦了", "红书ID: abc_1234", "dy_mei_0042", "abc_123456", "13812345678", "〈手机1〉",
               "02", "12345", "谢谢老师", "uid 12345", "我的抖音号是 13812345678", "UID 1234567890", "abcdef",
               "〔她那边的人〕UID：5100000000000099", "〔她那边的人〕dy_mei_0042", "...___", "A7269901002A-F"]
    for text in samples:
        worker_says = bool(worker.task_stage.typed_accounts([{"at": 1, "who": "her", "text": text}]))
        assert ts.typed_account(text) is worker_says, text


# ── 2026-11-28: the admin's pictures on the held sheet, no hat lost to the 6-row cap, pictures with the question ─────

CODE_D = "A7269901002B-F"                          # a second colour of CODE_C's style (made up, as the others)
DY_SKU3B = "3100000000000000205"
BERET = hat("ACE7CN202699010009", "测试贝雷帽", 1.19, ("黑色", "A7269901009A-M", 9.0))      # (a style the shop does not sell)
PINK = hat(STYLE_2, "测试药盒帽二", 1.185, ("粉色", CODE_C, 9.0))
UNSURE_1, UNSURE_2 = [BERET, PINK], [PINK, {**BERET, "score": 1.18}]                    # (the hat 1 style ranked by neither)
UNSURE_3 = [hat(STYLE_1, "测试药盒帽", 1.19, ("咖啡", CODE_B, 9.0), ("驼色", CODE_A, 12.0)), PINK]
SURE_4 = [hat(STYLE_2, "测试药盒帽二", 1.25, ("粉色", CODE_C, 2.0), ("黑色", CODE_D, 14.0)),
          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]


def four_hats(st):
    """The shop sells a second colour of CODE_C's style too (黑色, CODE_D)."""
    c = coded_catalog()
    c["platforms"]["dy"]["items"][2]["skus"].append({"id": DY_SKU3B, "name": "均码黑色", "price": "300.00", "code": CODE_D})
    (st.workspace / "kb" / "products.json").write_text(json.dumps(c, ensure_ascii=False), encoding="utf-8")
    skus = {**SKUS, "A7269901002": [*SKUS["A7269901002"], {"code": CODE_D, "colour": "颜色:黑色"}]}
    (st.hats.dir / "skus.json").write_text(json.dumps(skus, ensure_ascii=False), encoding="utf-8")


def hat_runs(st):
    """The fake hat_match.py's sheet runs, oldest first: each run's rows as (the left picture's file name, code), and
    its labels (None: none passed)."""
    log = st.hats.dir / "calls.jsonl"
    runs = [json.loads(x)["args"] for x in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []
    return [([(Path(p).name, code) for p, _, code in (a.rpartition("=") for a in args[1:args.index("--json")])],
             json.loads(args[args.index("--labels") + 1]) if "--labels" in args else None)
            for args in runs if args[0] == "sheet"]


def test_the_admins_hats_show_his_pictures_every_hat_gets_a_row_and_the_question_carries_its_sheet(  # noqa: F811
        worker, stage, monkeypatch):
    """The 2026-11-28 case, made small.  Her pictures came in one burst, all named 「图片-1.jpg」 (the worker saves them as
    图片-1.jpg, 图片-1-2.jpg …); the index is unsure of the first three, the style of the first two (米白, 咖啡) ranked only
    by picture 3's, and sure of the fourth.  (C) The question about her pictures carries its sheets: each picture next to
    the shop's photo of each hat the notice names for it, labelled the notice's way, right after the 「任务 T」 notice
    (then deleted here).  The admin answers 「任务 T 1 A」「任务 T 2 B」「任务 T 去掉 3」「任务 T 加 D」.  (A) Picture 1 is next
    to A, picture 2 next to B (before: picture 3 next to both, the one whose ranking has the code), D next to no picture of
    hers; the index's own hat keeps its picture.  (B) More rows than one sheet takes (MAX_HELD_ROWS made 2 here): a
    second held sheet, every hat on one, never 「放不下了」.  A new preview of the order shows the same pictures (the
    draft's ``photo_given``, kept by the bot and sent back)."""
    st = stage
    dc = worker.draft_context
    monkeypatch.setattr(dc, "MAX_HELD_ROWS", 2)
    # (2026-12-04: the candidates are drawn on a sheet of their own with Pillow, tests/test_prm_task_huopan_zoom_worker.py;
    # without Pillow, as here, the index's sheets as before)
    monkeypatch.setattr(dc, "candidate_sheets", lambda *a, **kw: ([], "这台电脑的 Python 没有 Pillow"))
    four_hats(st)
    st.hats.answers(match={"图片-1.jpg": UNSURE_1, "图片-1-2.jpg": UNSURE_2, "图片-1-3.jpg": UNSURE_3,
                           "图片-1-4.jpg": SURE_4})
    st.ds.answers.update(spot=SPOT, extract=extract(REC))
    says(st.bot, "老师这几顶都要")
    for n in range(4):                              # (four pictures, one name: WeChat's 「图片-1.jpg」 each)
        path = Path(str(st.bot.relay._files_dir)) / f"in-{time.time_ns()}-图片-1.jpg"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\xff\xd8\xff her picture %d" % n)
        st.bot.prm.tasks.heard(st.party, "[图片]", time.time(), chat_id=CREATOR,
                               files=(("图片-1.jpg", str(path), path.stat().st_size),))
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert [g["name"] for g in task["gaps"]] == ["pictures"]
    [prep] = [j for j in tasks_jobs(st.bot) if j["meta"]["op"] == ts.PREPARE_OP]
    # (C) the question's sheets: pictures 1–3, each next to the hats the notice names for it, in its words
    # (2026-12-01: each candidate with its letter, as the notice says it)
    assert hat_runs(st) == [
        ([("图片-1.jpg", CODE_C), ("图片-1-2.jpg", CODE_C)],
         ["第 1 张图：a 像 A7269901002「测试药盒帽二」", "第 2 张图：a 像 A7269901002「测试药盒帽二」"]),
        ([("图片-1-3.jpg", CODE_B), ("图片-1-3.jpg", CODE_C)],
         ["第 3 张图：a 像 A7269901001「测试药盒帽」", "第 3 张图：b 也像 A7269901002「测试药盒帽二」"])]
    [notice] = [t for t in admin_lines(st.bot) if "认不准" in t]
    assert notice.splitlines()[0] == f"任务 {task['id']} 小美要寄 4 顶，3 顶我认不准，别的都准备好了"
    assert "· 第 3 顶：她的第 3 张图，a 像 A7269901001「测试药盒帽」，b 也像 A7269901002「测试药盒帽二」" in notice.splitlines()
    assert notice.splitlines()[-1] == "（后面附 2 张对图单：她的图和店里的图并排，每一行写着第几张图、像哪一款）"
    sent = [(kind, value) for kind, chat, value in st.bot.order if chat == ADMIN]
    at = sent.index(("text", notice))
    assert sent[at + 1:] == [("file", f"对图单-{prep['id']}-认款.jpg"), ("file", f"对图单-{prep['id']}-认款-2.jpg")]
    rows = st.bot.relay.store.operator_files(prep["id"])
    assert len(rows) == 2 and not any(Path(r["path"]).exists() for r in rows)       # (sent: deleted, her photo on them)
    # the admin answers: picture 1 is A, picture 2 is B, picture 3 not sent, D added (tied to no picture)
    for said in (f"任务 {task['id']} 1 {CODE_A}", f"任务 {task['id']} 2 {CODE_B}", f"任务 {task['id']} 去掉 3",
                 f"任务 {task['id']} 加 {CODE_D}"):
        st.bot.prm.tasks.admin_command(said, None)()
    settle(st.bot)
    run(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert task["state"] == "ready", task["gaps"]
    packet = st.bot.prm.store.packet(task["packet_id"])
    job = max(j["id"] for j in tasks_jobs(st.bot) if j["meta"]["op"] == ts.PREPARE_OP)      # (the newest preparation)
    # (before: picture 3, whose ranking has both codes, on the left of both)
    memory = dc.load_memory(worker.HOME_DIR, st.party["id"], st.workspace, time.time())
    assert {dc.candidate_of(c, memory)["entry"]["name"] for c in (CODE_A, CODE_B)} == {"图片-1-3.jpg"}
    # (A) + (B): the index's sure hat on the side-by-side sheet; the admin's on two held sheets, each next to his picture
    held_runs = [([("图片-1.jpg", CODE_A), ("图片-1-2.jpg", CODE_B)], ["你给的编码（第 1 张图）", "你给的编码（第 2 张图）"]),
                 ([(dc.NO_PICTURE_FILE, CODE_D)], ["你加的（不跟图）：左边没有她的图"])]
    assert hat_runs(st)[2:] == [([("图片-1-4.jpg", CODE_C)], None), *held_runs]
    assert [f["name"] for f in packet["meta"]["operator_files"]] == [
        f"对图单-{job}.jpg", f"对图单-{job}-扣着的.jpg", f"对图单-{job}-扣着的-2.jpg"]
    preview = packet["platform"]["preview"]
    assert [f["value"] for f in preview["facts"] if f["label"] == dc.HELD_LABEL] == [
        f"{CODE_A}：你给的编码（第 1 张图）；扣着的第 1 张对图单第 1 行，左边是她这次发的 图片-1.jpg，右边是这个编码自己的图",
        f"{CODE_B}：你给的编码（第 2 张图）；扣着的第 1 张对图单第 2 行，左边是她这次发的 图片-1-2.jpg，右边是这个编码自己的图",
        f"{CODE_D}：你加的（不跟图）；扣着的第 2 张对图单第 1 行，左边没有她的图，右边是这个编码自己的图"]
    # (C, 2026-12-01: one line a hat he gave, its held row; never 「运营在控制台点了」: he clicked nothing)
    for code in (CODE_A, CODE_B, CODE_D):
        assert len([f for f in preview["facts"] if f["value"].startswith(f"{code}：")]) == 1, code
    assert not any("运营在控制台点了" in f["value"] for f in preview["facts"])
    assert not any("放不下" in f["value"] for f in preview["facts"]) and preview["verdict"] == "ready"
    sha = {e["name"]: e["sha256"] for e in memory}
    assert packet["meta"]["photo_given"] == {
        CODE_A: {"no": 1, "rel": f"inbox/job-{job}/图片-1.jpg", "sha": sha["图片-1.jpg"]},
        CODE_B: {"no": 2, "rel": f"inbox/job-{job}/图片-1-2.jpg", "sha": sha["图片-1-2.jpg"]},
        CODE_D: {"no": 0, "rel": "", "sha": ""}}
    # a new preview of it shows the same pictures (her remembered ones)
    assert st.bot.prm._repreview(packet, time.time())["ok"]
    [again] = [j for j in st.bot.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == "platform_preview"]
    assert job_meta(again)["photo_given"] == packet["meta"]["photo_given"]
    run_one(worker, st.bot, st.s)
    assert hat_runs(st)[5:] == [([("图片-1-4.jpg", CODE_C)], None), *held_runs]
    assert len(st.bot.prm.store.packet(packet["id"])["meta"]["operator_files"]) == 3


def test_the_task_numbers_her_pictures_as_the_admin_does(worker):  # noqa: F811
    """The admin's 「任务 T N 编码」 is picture N as ``prepare`` numbers it: ONE definition (``numbered_pictures``,
    2026-12-01) that ``prepare``, ``admin_pictures`` (the held sheet's left picture) and ``question_rows`` (the question's
    sheet) all take: a forwarded 聊天记录's picture is not one; a picture with its place (``no``, the worker's
    ``place_photos``) is that number, one the index could not read, one not fetched, one left out of the job included;
    others count on.  「加」 is no picture; a removed code is none; a picture N that is not here gives no place."""
    t = worker.task_stage
    photos = [{"name": "图片-1.jpg", "rel": "inbox/job-9/图片-1.jpg", "hats": []},
              {"name": "图片-1-2.jpg", "rel": "inbox/job-9/图片-1-2.jpg", "hats": [], "error": "OSError"},
              {"name": "聊天记录图-3-ab12cd.jpg", "rel": "inbox/job-9/聊天记录图-3-ab12cd.jpg", "hats": [],
               "record": {"place": "3", "who": "她", "by": "她"}},
              {"name": "图片-1-3.jpg", "rel": "inbox/job-9/图片-1-3.jpg", "hats": [], "sha256": "ab" * 32}]
    assert {n: e["name"] for n, e in t.picture_numbers(photos).items()} == {
        1: "图片-1.jpg", 2: "图片-1-2.jpg", 3: "图片-1-3.jpg"}
    answered = {"codes": {"3": [CODE_B, CODE_A.lower()], "1": CODE_A, "7": [CODE_C], "x": [CODE_D]},
                "added": [CODE_D, CODE_B], "removed": [CODE_C]}
    assert t.admin_pictures(answered, photos) == {
        CODE_A: {"no": 1, "rel": "inbox/job-9/图片-1.jpg", "sha": ""},
        CODE_B: {"no": 3, "rel": "inbox/job-9/图片-1-3.jpg", "sha": "ab" * 32}, CODE_D: {"no": 0, "rel": "", "sha": ""}}
    assert t.admin_pictures({"codes": {"4": [CODE_A]}}, photos) == {CODE_A: {"no": 4, "rel": "", "sha": ""}}
    assert t.admin_pictures(None, photos) == {} and t.admin_pictures({"codes": "x"}, []) == {}
    # the reviewer's case (2026-12-01): a(1), b(2, the index could not read it), c(3), d (no place): picture 3 is c
    placed = [{"name": "a.jpg", "rel": "inbox/a.jpg", "no": 1, "hats": []},
              {"name": "b.jpg", "rel": "inbox/b.jpg", "no": 2, "error": "x", "hats": []},
              {"name": "c.jpg", "rel": "inbox/c.jpg", "no": 3, "hats": []}, {"name": "d.jpg", "rel": "inbox/d.jpg",
                                                                           "hats": []}]
    out = _prepared(worker, {"codes": {"3": [CODE_A]}}, photos=placed)
    assert [(i["no"], i["picture"]) for i in out["items"] if i["code"] == CODE_A] == [(3, "c.jpg")]
    assert t.admin_pictures({"codes": {"3": [CODE_A]}}, placed)[CODE_A]["rel"] == "inbox/c.jpg"
    # what the bot sends back with a new preview: only what the worker wrote
    assert t.given_of({CODE_A: {"no": 1, "rel": "inbox/job-9/图片-1.jpg", "sha": "ab" * 32}, "nope": {"no": 1, "rel": ""},
                       CODE_B: {"no": 1, "rel": "../x.jpg"}, CODE_C: {"no": True, "rel": ""},
                       CODE_D: {"no": 0, "rel": "", "sha": "x"}, "A7269901003A-F": {"no": 2, "rel": "inbox/a/../b.jpg"}}
                      ) == {CODE_A: {"no": 1, "rel": "inbox/job-9/图片-1.jpg", "sha": "ab" * 32},
                            CODE_D: {"no": 0, "rel": "", "sha": ""}}
    assert t.given_of("x") == {} and t.given_of(None) == {}


def test_picture_n_is_one_thing_for_prepare_the_admins_answers_and_the_question_sheet(worker):  # noqa: F811
    """A burst as the worker places it (``place_photos``): picture 1 sure, 2 not fetched, 3 unsure, a duplicate of 3's
    number, 4 the index failed on, 5 not matched, a 聊天记录's picture, then two the bot left out of the job.  For every
    N, the admin's code for picture N lands in ``prepare``'s order on the very picture ``admin_pictures`` gives the held
    sheet, and the question's sheet shows that picture for 「第 N 张图」: they drift apart, this fails."""
    t = worker.task_stage
    rels = [f"inbox/job-9/图片-1{'' if n == 1 else f'-{n}'}.jpg" for n in range(1, 6)] + [
        "inbox/job-9/聊天记录图-2-ab12cd.jpg"]
    pink = hat(STYLE_2, "测试药盒帽二", 1.25, ("粉色", CODE_C, 2.0))
    unsure = [hat(STYLE_1, "测试药盒帽", 1.19, ("咖啡", CODE_B, 9.0)), {**pink, "score": 1.18}]
    entries = [{"name": "图片-2.jpg", "rel": rels[0], "hats": [pink], "sha256": "01" * 32, "now": True},
               {"name": "图片-1-3.jpg", "rel": rels[2], "hats": unsure, "sha256": "03" * 32, "now": True},
               {"name": "图片-1-4.jpg", "rel": rels[3], "hats": [], "error": "OSError", "now": True},
               {"name": "聊天记录图-2-ab12cd.jpg", "rel": rels[5], "hats": [], "now": True,
                "record": {"place": "2", "who": "她", "by": "她"}}]
    photos = t.place_photos(entries, t.picture_places(rels, None), [rels[1]], 2, 6)
    at = next(i for i, e in enumerate(photos) if e.get("rel") == rels[2])
    photos.insert(at + 1, {**photos[at], "name": "图片-dup.jpg", "rel": "inbox/job-9/图片-dup.jpg",
                           "sha256": "0d" * 32})            # (two entries of one number: the first is picture 3)
    numbers = t.picture_numbers(photos)
    assert sorted(numbers) == [1, 2, 3, 4, 5, 7, 8]          # (6: the 聊天记录's picture, never one of hers)
    assert numbers[3]["name"] == "图片-1-3.jpg" and numbers[2].get("error") and numbers[7]["error"] == "left out"
    for n, entry in numbers.items():
        out = _prepared(worker, {"codes": {str(n): [CODE_A]}}, photos=photos)
        [item] = [i for i in out["items"] if i["code"] == CODE_A]
        given = t.admin_pictures({"codes": {str(n): [CODE_A]}}, photos)[CODE_A]
        assert (item["no"], item["picture"]) == (n, entry.get("name") or ""), n
        assert (given["no"], given["rel"], given["sha"]) == (n, str(entry.get("rel") or ""),
                                                              str(entry.get("sha256") or "")), n
    out = _prepared(worker, None, photos=photos)
    rows = t.question_rows(out, photos, catalogue(worker))
    assert {u["no"] for u in out["unresolved"]} >= {2, 3, 4, 5, 7, 8}
    for row in rows:                                         # (each 「第 N 张图」 row: a picture numbered N, the line's)
        no = int(row["label"].split(" ")[1])
        assert row["entry"]["name"] in [u["picture"] for u in out["unresolved"] if u["no"] == no], row["label"]
        assert any(e is row["entry"] for k, e in t.numbered_pictures(photos) if k == no), row["label"]
    # (picture 3's own rows come first and show picture 3; the duplicate's line, its own picture, as the notice lists it)
    assert [r["entry"]["name"] for r in rows if r["label"].startswith("第 3 张图")] == [
        "图片-1-3.jpg", "图片-1-3.jpg", "图片-dup.jpg", "图片-dup.jpg"]


def test_the_question_rows_follow_the_notice(worker):  # noqa: F811
    """Each picture the task could not tell next to each hat the notice names for it (「像」 the first, 「也像」 the
    others, its own best colour's code, else the first the shop sells of that style), then each hat it chose from a
    picture that the notice says 要你看一眼 (never the admin's); a candidate with no code is left out; 80 characters."""
    t = worker.task_stage
    cat = catalogue(worker)
    pic1 = {"name": "图片-1.jpg", "rel": "inbox/job-9/图片-1.jpg", "hats": [
        {"family": STYLE_2, "name": "测试药盒帽二", "colours": [{"codes": [CODE_C]}]},
        {"family": STYLE_1, "name": "测试药盒帽", "colours": []}]}
    pic2 = {"name": "图片-1-2.jpg", "rel": "inbox/job-9/图片-1-2.jpg", "hats": []}
    prepared = {"account": {"platform": "DY"}, "unresolved": [
        {"no": 1, "picture": "图片-1.jpg", "top": [{"style": "A7269901002", "name": "测试药盒帽二"},
                                                  {"style": "A7269901001", "name": "测试药盒帽"},
                                                  {"style": "A7269901099", "name": "店里没有的款" * 3}]},
        {"no": 5, "picture": "图片-9.jpg", "top": [{"style": "A7269901002", "name": "x"}]}],
        "items": [{"no": 2, "code": CODE_B, "held": True, "colour_name": "咖啡", "how": "模型比图两次一致"},
                  {"no": 2, "code": CODE_A, "held": False},
                  {"no": 1, "code": CODE_C, "held": True, "colour": "admin"},
                  {"no": 0, "code": CODE_C, "held": True},
                  {"no": 2, "code": CODE_C, "held": True, "missing": True}]}
    rows = t.question_rows(prepared, [pic1, pic2], cat)
    assert [(r["entry"]["name"], r["code"], r["label"]) for r in rows] == [
        ("图片-1.jpg", CODE_C, "第 1 张图：像 A7269901002「测试药盒帽二」"),
        ("图片-1.jpg", CODE_A, "第 1 张图：也像 A7269901001「测试药盒帽」"),     # (no colour of its own: the shop's first)
        ("图片-1-2.jpg", CODE_B, f"第 2 张图：{CODE_B} 咖啡（要你看一眼）")]
    assert all(len(r["label"]) <= 80 for r in t.question_rows({**prepared, "unresolved": [
        {"no": 1, "top": [{"style": "A7269901002", "name": "长" * 200}]}]}, [pic1], cat))
    # only the question about her pictures gets the sheet: the gap the bot tells first (src/prm/tasks.py ``_gaps``)
    order = ("account", "boss_word", "receiver", "picture_lost", "pictures", "colour", "items")   # (prepare's order)
    import itertools
    for n in range(len(order) + 1):
        for gaps in itertools.combinations(order, n):
            admin = [g for g in gaps if g in ts.ADMIN_GAPS]
            assert t.asks_pictures(gaps) is bool(admin and admin[0] == "pictures"), gaps


def test_the_no_picture_square_and_the_sheet_names_both_sides_read(worker, tmp_path):  # noqa: F811
    """The left side of a row with no picture of hers: a grey crossed square, a PNG any picture reader opens (written
    without Pillow).  The sheets' limits and names are the same on both sides."""
    from PIL import Image
    from src.prm import draft_context as bot_draft_context
    from src.relay.service import MAX_OPERATOR_FILES
    dc = worker.draft_context
    path = dc._blank_picture(tmp_path / "home")
    assert path is not None and path.name == dc.NO_PICTURE_FILE and dc._blank_picture(tmp_path / "home") == path
    with Image.open(path) as im:
        assert im.size == (360, 360) and im.convert("RGB").getpixel((180, 30)) == (243, 243, 243)
        assert im.convert("RGB").getpixel((180, 180)) == (185, 185, 185)          # (the cross)
    assert dc.OPERATOR_FILES_MAX == MAX_OPERATOR_FILES == bot_draft_context.MAX_OPERATOR_FILES
    assert worker.PHOTO_GIVEN == bot_draft_context.PHOTO_GIVEN
    names = [worker.held_sheet_name(12, part) for part in (1, 2, 3)]
    assert names == ["对图单-12-扣着的.jpg", "对图单-12-扣着的-2.jpg", "对图单-12-扣着的-3.jpg"]
    assert [bot_draft_context.held_part(n) for n in names] == [1, 2, 3]
    assert all(bot_draft_context.is_held_sheet(n) for n in names)
    question = worker.QUESTION_SHEET_NAME.format(job=12, part="")
    assert bot_draft_context.held_part(question) == 0 and question.startswith(bot_draft_context.SHEET_PREFIX)
    assert [len(p) for p in dc._parts(list(range(13)), 4)] == [6, 6, 1]
    assert [len(p) for p in dc._parts(list(range(30)), 3)] == [10, 10, 10]   # (past the files a job sends: longer)
    assert dc._parts([], 4) == []


def test_the_pictures_steps_run_on_the_system_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, sys, pathlib\n"
        f"spec = importlib.util.spec_from_file_location('t', {str(ROOT / 'tools/claude_relay/task_stage.py')!a})\n"
        "t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)\n"
        f"spec = importlib.util.spec_from_file_location('d', {str(ROOT / 'tools/claude_relay/draft_context.py')!a})\n"
        "d = importlib.util.module_from_spec(spec); sys.modules['d'] = d; spec.loader.exec_module(d)\n"
        "photos = [{'name': 'a.jpg', 'rel': 'inbox/job-1/a.jpg', 'hats': [{'family': 'ACE7CN202699010002', "
        "'colours': [{'codes': ['A7269901002A-F']}]}]}]\n"
        "assert t.admin_pictures({'codes': {'1': ['A7269901002A-F']}, 'added': ['A7269901002B-F']}, photos) == {"
        "'A7269901002A-F': {'no': 1, 'rel': 'inbox/job-1/a.jpg', 'sha': ''}, 'A7269901002B-F': {'no': 0, 'rel': '', "
        "'sha': ''}}\n"
        "assert [n for n, e in t.numbered_pictures([{'no': 2}, {'record': {'place': '1'}}, {}])] == [2, 3]\n"
        "rows = t.question_rows({'unresolved': [{'no': 1, 'top': [{'style': 'A7269901002', 'name': 'x'}]}]}, photos)\n"
        "assert [(r['code'], r['label']) for r in rows] == [('A7269901002A-F', '\\u7b2c 1 \\u5f20\\u56fe\\uff1a\\u50cf "
        "A7269901002\\u300cx\\u300d')], rows\n"
        "assert t.asks_pictures(['pictures']) and not t.asks_pictures(['account', 'pictures'])\n"
        "assert t.given_of({'A7269901002A-F': {'no': 1, 'rel': 'inbox/a.jpg'}}) == {'A7269901002A-F': {'no': 1, "
        "'rel': 'inbox/a.jpg', 'sha': ''}}\n"
        "home = pathlib.Path(sys.argv[1])\n"
        "p = d._blank_picture(home)\n"
        "assert p is not None and p.read_bytes()[:8] == b'\\x89PNG\\r\\n\\x1a\\n'\n"
        "assert [len(x) for x in d._parts(list(range(7)))] == [6, 1]\n"
        "c = d._given_candidate({'no': 0, 'rel': ''}, photos, home)\n"
        "assert d._given_candidate({'no': 1, 'rel': 'inbox/b.jpg', 'sha': 'f' * 64}, [{**photos[0], 'sha256': 'f' * 64}], "
        "home)['entry']['rel'] == 'inbox/job-1/a.jpg'\n"
        "assert c['entry'] is None and d._held_label('X', c, '', {}).endswith(d.NO_HER_PICTURE)\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run_ = subprocess.run([python, "-I", str(script), str(tmp_path / "home")], capture_output=True, text=True,
                          timeout=60, cwd=tmp_path, env=env)
    assert run_.returncode == 0, run_.stderr
    assert run_.stdout.startswith("ok")


def test_the_new_steps_run_on_the_system_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('t', {str(ROOT / 'tools/claude_relay/task_stage.py')!a})\n"
        "t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)\n"
        "assert t.admin_codes(['a7269901001a-f', 'A7269901001A-F', 'x', 3]) == ['A7269901001A-F']\n"
        "assert t.admin_codes('A7269901001B-F') == ['A7269901001B-F']\n"
        "assert t.premise_numbers([{'kind': 'xhs', 'no': 'xm_1234'}]) == [{'kind': 'xhs', 'no': 'xm_1234', "
        "'from': 'premise'}]\n"
        "cat = t.Catalog({'platforms': {'dy': {'items': [{'id': '1', 'title': 'x', 'skus': [{'id': '2', 'code': "
        "'A7269901001A-F', 'name': 'a'}]}]}}}, {'A7269901001': [{'code': 'A7269901001A-F', 'colour': '颜色:咖啡'}]}, ())\n"
        "out = t.prepare({'lines': [], 'answered': {'added': ['A7269901001A-F']}, 'deal_accounts': [{'platform': 'DY', "
        "'account': 'dy_x_0001', 'uid': '', 'source': 'deal'}]}, asker=None, find=lambda s: {'searches': []}, photos=[], "
        "sure=lambda e: False, sure_codes=lambda e: [], pick=None, picture_url=None, cat=cat, couriers=['ZTO'])\n"
        "assert [(i['code'], i['how'], i['colour_name']) for i in out['items']] == [('A7269901001A-F', '你加的', "
        "'咖啡')], out\n"
        "assert out['sold'] == {'A7269901001': 1}\n"
        # (2026-11-28: a shop page's words, the candidate they settle, the pictures' places and entries, her typed words)
        f"cat = t.Catalog({burst_catalog()!a}, {burst_skus()!a}, ())\n"
        f"page = t.shop_page({'¥399 / 均码 白色'!a})\n"
        f"assert t.chip_colour(page, {BURST_STYLES[1]!a}, 'dy', cat) == {'米白'!a}\n"
        f"hats = {[bhat(2, 1.16, 'A'), bhat(1, 1.155, 'A')]!a}\n"
        f"assert t.text_pick(page, hats, cat, 'dy')[1:] == ({'米白'!a}, '')\n"
        f"assert t.text_pick(t.shop_page({'¥240 / 均码 白色'!a}), hats, cat, 'dy')[0] is None\n"
        f"lines = [{{'at': 1, 'who': 'her', 'text': {'[图片]（图里的字：均码 黑色）'!a}, 'files': 1}}]\n"
        "places = t.picture_places(['inbox/job-1/a.jpg', 'inbox/job-1/b.jpg'], lines + lines)\n"
        "assert [p['no'] for p in places.values()] == [1, 2]\n"
        "got = t.place_photos([{'rel': 'inbox/job-1/a.jpg', 'hats': []}], places, ['inbox/job-1/b.jpg'], 1, 2)\n"
        "assert [(e['no'], e.get('error', '')) for e in got] == [(1, ''), (2, 'not fetched'), (3, 'left out')], got\n"
        f"assert {'黑色'!a} not in t.typed_text(lines) and t.only_read({'黑色'!a}, lines)\n"
        # (2026-12-01: the bot's numbers, a picture not here, a GIF, a price backing another candidate, freshness)
        "table = [{'no': 4, 'line': 0, 'file': 0}, {'no': 5, 'line': 0, 'lost': True}]\n"
        "places = t.picture_places(['inbox/job-1/a.gif'], lines, table)\n"
        "got = t.place_photos([], places, [], 0, 1, t.absent_pictures(table, 7, 1))\n"
        "assert [(e['no'], e['error']) for e in got] == [(4, 'unreadable'), (5, 'lost')], got\n"
        f"assert [h['family'] for h in t.price_backed(t.shop_page({'¥399 / 测试'!a}), {BURST_STYLES[2]!a}, hats, cat, "
        f"'dy')] == [{BURST_FAMILY[1]!a}]\n"
        "assert cat.stale() == ''\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run_ = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run_.returncode == 0, run_.stderr
    assert run_.stdout.startswith("ok")


# ── 2026-11-28: a burst of 8 pictures (screenshots of our own item pages); a question about an order placed already ──
# What happened on the PC (details made up here): 8 pictures in one second, the same file name; 7 were screenshots of the
# shop's 小红书 item pages (the model photo, 「¥399」, the SKU chip 「均码 白色」 at the bottom), one a grid photo.  Pictures
# 1–3 were one style in three colours (two model picks named wrong styles, the third was 「认不准」), picture 8 the beige
# one of picture 7's style: it was in neither the notice nor the order (``prepare`` left out every picture whose style an
# earlier one had put in).

BURST_STYLES = {n: f"A72699020{n:02d}" for n in range(1, 8)}
BURST_FAMILY = {n: f"ACE7CN2026990200{n:02d}" for n in range(1, 8)}
# n: (index name, price, [(colour letter, index colour, the shop's SKU name)])
BURST_HATS = {1: ("测试贝雷帽", "399.00", [("A", "米白", "均码白色"), ("B", "咖啡", "均码咖啡"), ("C", "黑色", "均码黑色")]),
              2: ("测试药盒帽", "260.00", [("A", "白色", "均码白色"), ("B", "黑色", "均码黑色")]),
              3: ("测试八角帽", "270.00", [("A", "棕咖", "均码棕咖"), ("B", "白色", "均码白色")]),
              4: ("测试毛线帽", "199.00", [("A", "黑色", "均码黑色"), ("B", "白色", "均码白色")]),
              5: ("测试渔夫帽", "220.00", [("A", "卡其", "均码卡其")]),
              6: ("测试鸭舌帽", "239.00", [("A", "灰色", "均码灰色")]),
              7: ("测试报童帽", "172.00", [("A", "咖啡", "均码咖啡"), ("B", "米色", "均码米色 手工装饰每顶样式不固定")])}


def burst_code(n, letter):
    return f"{BURST_STYLES[n]}{letter}-F"


def burst_sku(n, letter):
    return f"31000000000000003{n}{'ABC'.index(letter)}"


def burst_catalog():
    """Seven styles of the shop's 抖店 (made up), each its price and colours (codes, SKU ids)."""
    items = [{"id": f"30000000000000002{n:02d}", "title": name, "price": price,
              "skus": [{"id": burst_sku(n, letter), "code": burst_code(n, letter), "name": sku, "price": price}
                       for letter, _, sku in colours]}
             for n, (name, price, colours) in BURST_HATS.items()]
    return {"version": 1, "synced_at": time.time(), "platforms": {"dy": {"ok": True, "items": items}}}


def burst_skus():
    return {BURST_STYLES[n]: [{"code": burst_code(n, letter), "colour": f"颜色:{colour}"} for letter, colour, _ in colours]
            for n, (_, _, colours) in BURST_HATS.items()}


def bhat(n, score, *letters):
    """A hat of the index's ranking: style n with its colours ``letters`` in that order (the first one's ΔE 2)."""
    name, _, colours = BURST_HATS[n]
    by = {letter: colour for letter, colour, _ in colours}
    return hat(BURST_FAMILY[n], name, score, *((by[x], burst_code(n, x), 2.0 + 15 * i) for i, x in enumerate(letters)))


def burst_ranking(pick8_wrong_colour):
    """The index on the burst's 8 pictures (the worker saves them as 图片-1.jpg, 图片-1-2.jpg … 图片-1-8.jpg): 1–3 not
    sure (the two best ones 0.005 apart; style 1, the right one, first only on picture 3), 4–8 sure; picture 8's best
    colour is 咖啡 when ``pick8_wrong_colour`` (the photo misread), else 米色."""
    out = {1: [bhat(2, 1.16, "A"), bhat(1, 1.155, "A"), bhat(3, 1.15, "B")],      # (style 1 白 / 米白)
           2: [bhat(3, 1.16, "A"), bhat(1, 1.155, "B"), bhat(2, 1.15, "A")],      # (style 1 咖啡)
           3: [bhat(1, 1.16, "C"), bhat(2, 1.155, "B"), bhat(3, 1.15, "A")]}      # (style 1 黑色)
    out[4] = [bhat(4, 1.30, "A", "B"), bhat(5, 1.0, "A")]
    out[5] = [bhat(5, 1.30, "A"), bhat(6, 1.0, "A")]
    out[6] = [bhat(6, 1.30, "A"), bhat(5, 1.0, "A")]
    out[7] = [bhat(7, 1.30, "A", "B"), bhat(6, 1.0, "A")]
    out[8] = [bhat(7, 1.30, *("A", "B") if pick8_wrong_colour else ("B", "A")), bhat(6, 1.0, "A")]
    return {("图片-1.jpg" if no == 1 else f"图片-1-{no}.jpg"): hats for no, hats in out.items()}


def burst(st, words):
    """She sends 8 pictures in one second, every file named 图片-1.jpg (the relay's name for each), each a line of its
    own; ``words`` {picture number: what the bot read off it (PRM_PICTURE_TEXT)}."""
    from PIL import Image
    says(st.bot, "老师这几款都想要")
    for no in range(1, 9):
        path = Path(str(st.bot.relay._files_dir)) / f"in-{time.time_ns()}-{no}" / "图片-1.jpg"
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (90, 90), (25 * no, 120, 60)).save(path, "JPEG")
        line = "[图片]" + (f"（图里的字：{words[no]}）" if words.get(no) else "")
        st.bot.prm.tasks.heard(st.party, line, time.time(), chat_id=CREATOR,
                               files=(("图片-1.jpg", str(path), path.stat().st_size),))
    says(st.bot, RECEIVER_LINE)


def burst_stage(st, pick8_wrong_colour=False, colours=()):
    """The catalogue and the index of the burst; ``colours``: what the extraction says she named (one taken off a
    picture's words, as DeepSeek may: those are on the lines it reads)."""
    (st.workspace / "kb" / "products.json").write_text(json.dumps(burst_catalog(), ensure_ascii=False), encoding="utf-8")
    (st.hats.dir / "skus.json").write_text(json.dumps(burst_skus(), ensure_ascii=False), encoding="utf-8")
    st.hats.answers(match=burst_ranking(pick8_wrong_colour))
    st.ds.answers.update(spot=SPOT, grid={"colours": ["黑色", "白色"], "grid": True},
                         extract=extract(REC, colours=[{"colour": c, "of": ""} for c in colours]))


def every_picture(task):
    """Each picture number of the task's last preparation: the hats of the order (a hat two pictures showed: both) and
    the 「认不准」 ones."""
    return sorted({int(i["no"]) for i in task["items"] if i.get("no")}
                  | {int(n) for i in task["items"] for n in i.get("also") or []}
                  | {int(u["no"]) for u in task["fields"].get("unresolved") or []})


def test_a_burst_of_8_same_name_pictures_puts_each_in_the_order_or_the_notice(worker, stage):  # noqa: F811
    """The real case's shape, no words read off the pictures (PRM_PICTURE_TEXT off): 8 pictures in one second, every file
    「图片-1.jpg」; pictures 1–3 are 「认不准」 (no model pick can be made: the index has no pictures of its candidates),
    4–8 hats of their own, picture 8 the beige one of picture 7's style too (c998eb0's ``prepare`` left it out: its
    style was in already).  The job carries all 8, each line saying it brought one."""
    st = stage
    burst_stage(st)
    burst(st, {})
    settle(st.bot)
    run(worker, st)                                                           # (the spot)
    settle(st.bot)
    [prep] = [j for j in tasks_jobs(st.bot) if j["meta"].get("op") == ts.PREPARE_OP]
    assert [f["name"] for f in st.bot.relay.store.files(prep["id"])] == ["图片-1.jpg"] * 8
    assert [x.get("files") for x in prep["meta"]["lines"]] == [None] + [1] * 8 + [None]
    assert "left_out" not in prep["meta"]
    run(worker, st)                                                           # (the preparation)
    [task] = st.bot.prm.store.tasks()
    assert every_picture(task) == list(range(1, 9)), task
    assert [g["name"] for g in task["gaps"]] == ["pictures"] and task["state"] == "waiting_admin"
    assert [u["no"] for u in task["fields"]["unresolved"]] == [1, 2, 3]
    hats_ = [(i["no"], i["code"]) for i in task["items"]]
    assert hats_ == [(4, burst_code(4, "B")), (4, burst_code(4, "A")), (5, burst_code(5, "A")), (6, burst_code(6, "A")),
                     (7, burst_code(7, "A")), (8, burst_code(7, "B"))]           # (picture 8: its own colour of 7's style)
    [line] = [t for t in admin_lines(st.bot) if "认不准" in t]
    assert line.splitlines()[0] == f"任务 {task['id']} 小美要寄 9 顶，3 顶我认不准，别的都准备好了"
    assert all(code in line for _, code in hats_) and "第 8 张图" in line
    assert [r["kind"] for r in st.ds.requests if r["kind"] == "pick"] == []


def test_a_screenshot_of_our_item_page_settles_its_hat_by_its_price_and_its_chip(worker, stage):  # noqa: F811
    """The words the bot read off the screenshots: pictures 1–3 are style 1 by their ¥399 and white / coffee / black by
    their chips (no model pick, not 「认不准」, held for 「对过图」 all the same); picture 8's chip says 米色 though its photo
    looks 咖啡 (the chip wins); the 米色 the extraction took off picture 8's words is no colour she named."""
    st = stage
    burst_stage(st, pick8_wrong_colour=True, colours=("米色",))
    burst(st, {1: "11:42 / 测试贝雷帽 法式复古 / ¥399 / 已售 1000+ / 均码 白色 / 加入购物车",
               2: "¥399 / 测试贝雷帽 / 近期热销 均码 咖啡",
               3: "￥ 399 / 均码 黑色 / 立即购买",
               5: "¥220 / 测试渔夫帽", 6: "¥239 / 测试鸭舌帽",
               7: "¥172 / 近期热销 均码 咖啡",
               8: "¥172 / 近期热销均码米色手工装饰每顶样式不固定"})    # (Windows OCR: no space between Chinese words)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert every_picture(task) == list(range(1, 9)) and task["gaps"] == [], task
    by_no = {}
    for i in task["items"]:
        by_no.setdefault(i["no"], []).append(i)
    for no, letter in ((1, "A"), (2, "B"), (3, "C")):
        [i] = by_no[no]
        assert (i["code"], i["how"], i["colour"], i["held"]) == (burst_code(1, letter), "截图上的价格", "chip", True)
    assert sorted(i["code"] for i in by_no[4]) == [burst_code(4, "A"), burst_code(4, "B")]   # (a grid: M5, two colours)
    [seven] = by_no[7]
    [eight] = by_no[8]
    assert (seven["code"], seven["colour"], seven["held"]) == (burst_code(7, "A"), "chip", False)
    assert (eight["code"], eight["colour"], eight["held"]) == (burst_code(7, "B"), "chip", True)   # (the chip wins)
    assert [r["kind"] for r in st.ds.requests] == ["spot", "extract", "grid", "grid"]   # (no pick; a chip: no M5)
    assert any("「米色」只在她的图上的字里" in n for n in task["fields"]["notes"])
    packet = st.bot.prm.store.packet(task["packet_id"])
    sent = sorted(s["sku_id"] for item in packet["platform"]["action"]["items"] for s in item["skus"])
    assert sent == sorted(burst_sku(int(c[9:11]), c[11]) for c in (i["code"] for i in task["items"]))
    assert len(sent) == 9
    held = set(packet["meta"].get("photo_held") or [])
    assert held == {burst_code(1, "A"), burst_code(1, "B"), burst_code(1, "C"), burst_code(4, "B"), burst_code(7, "B")}
    assert task["state"] == "ready" and packet["status"] == "pending"


def test_a_sale_price_or_a_price_two_candidates_share_settles_nothing(worker, stage):  # noqa: F811
    """Wrong certainty: picture 1's screenshot shows ¥359 (style 1 on sale, listed at ¥399) and style 2 is listed at
    ¥359 with a white of its own: the price settles nothing, the picture stays 「认不准」 with the index's candidates (the
    right one among them).  Picture 3's ¥399 with 黑色: style 1 only (style 2 sells no higher), settled."""
    st = stage
    catalog = burst_catalog()
    for item in catalog["platforms"]["dy"]["items"]:
        if item["title"] == "测试药盒帽":
            item["price"] = "359.00"
            for sku in item["skus"]:
                sku["price"] = "359.00"
    burst_stage(st)
    (st.workspace / "kb" / "products.json").write_text(json.dumps(catalog, ensure_ascii=False), encoding="utf-8")
    burst(st, {1: "¥359 / 均码 白色", 2: "¥399 / ¥359 / 均码 白色", 3: "¥399 / 均码 黑色"})
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert every_picture(task) == list(range(1, 9))
    assert [u["no"] for u in task["fields"]["unresolved"]] == [1, 2]
    assert [t["style"] for t in task["fields"]["unresolved"][0]["top"]][:2] == [BURST_STYLES[2], BURST_STYLES[1]]
    [three] = [i for i in task["items"] if i["no"] == 3]
    assert (three["code"], three["how"]) == (burst_code(1, "C"), "截图上的价格")
    notes = task["fields"]["notes"]
    assert any(n.startswith("第 1 张图：截图上的 ¥359 也可能是 A7269902001（¥399）打折后的价") for n in notes), notes
    assert any(n.startswith("第 2 张图：截图上的价格和颜色对得上 2 款") for n in notes), notes


def test_pictures_not_fetched_not_matched_or_past_the_bots_cap_are_asked_about(worker, stage, monkeypatch):  # noqa: F811
    """A picture the index cannot read keeps its number and is a 「认不准」 of its own (c998eb0 left it out, and the later
    pictures' numbers moved), so is one the worker could not download (it was counted as 「没到电脑上」), and the pictures
    the bot could not fit in the job are asked about by their numbers after the last one."""
    st = stage
    monkeypatch.setattr(ts, "TASK_FILES", 3)
    burst_stage(st)
    ranking = burst_ranking(False)
    ranking.pop("图片-1-2.jpg")                                               # (the fake index: 「OSError」 for it)
    st.hats.answers(match=ranking)
    burst(st, {})
    settle(st.bot)
    run(worker, st)                                                           # (the spot)
    settle(st.bot)
    [prep] = [j for j in tasks_jobs(st.bot) if j["meta"].get("op") == ts.PREPARE_OP]
    Path(st.bot.relay.store.files(prep["id"])[2]["path"]).unlink()           # (picture 3: not downloaded)
    run(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert every_picture(task) == list(range(1, 9))
    unresolved = {u["no"]: u for u in task["fields"]["unresolved"]}
    assert sorted(unresolved) == [1, 2, 3, 4, 5, 6, 7, 8] and task["fields"]["lost"] == 0
    assert unresolved[2]["top"] == [] and unresolved[2]["why"].startswith("图库没对成（")
    assert unresolved[3]["why"] == worker.task_stage.NOT_FETCHED_WHY
    assert all(unresolved[n]["why"] == worker.task_stage.LEFT_OUT_WHY.format(n=3) for n in range(4, 9))
    [line] = [t for t in admin_lines(st.bot) if "认不准" in t]
    assert "第 2 顶：她的第 2 张图，图库没对成" in line and "第 3 顶：她的第 3 张图，worker 没把这张图下载下来" in line
    assert "第 8 顶：她的第 8 张图，这次没带上（一次最多认 3 张图）" in line


def test_a_shop_pages_words_give_its_prices_and_the_colour_on_its_chip(worker):  # noqa: F811
    t = worker.task_stage
    cat = t.Catalog(burst_catalog(), burst_skus(), ())
    s1, s7 = BURST_STYLES[1], BURST_STYLES[7]

    def chip(words, style=s1):
        return t.chip_colour(t.shop_page(words), style, "dy", cat)

    page = t.shop_page("¥399 / 券后 ￥359 / 均码 白色")
    assert page["prices"] == {t.Decimal("399.00")}                     # (2026-12-01: an item's own price only)
    for words in ("实付 ¥798 / 共2件", "到手价 ¥299", "合计：¥399", "满399减40 / 立减¥40", "预估到手 ¥359"):
        assert t.shop_page(words)["prices"] == set(), words
    assert t.shop_page("¥3 99")["prices"] == {t.Decimal("3.00")}       # (OCR noise: a price that matches nothing)
    assert chip("均码 白色") == "米白"                         # (the shop's SKU word 白色 is the index's 米白)
    assert chip("白色 均码 / 加入购物车") == chip("均码白色") == chip("均码 / 白色") == "米白"
    assert chip("M（56-58cm） 黑色") == "黑色" and chip("近期热销 均码 咖啡") == chip("均码 咖啡色") == "咖啡"
    assert chip("均码 米白色") == "米白"
    assert chip("黑色百搭贝雷帽 / ¥399 / 均码 白色") == "米白"   # (a colour of the title: not next to a size)
    for none in ("均码 / 白色 / 咖啡 / 黑色",                   # (the row of all its colours: not the one she chose)
                 "均码 / 白色咖啡黑色", "白色咖啡黑色 / 均码",     # (... read as one line by Windows OCR)
                 "均码 白色 / 均码 黑色",                       # (two chips)
                 "颜色 / 白色 / 咖啡 / 黑色 / 尺码 / 均码",     # (the SKU picker: which one is chosen is not read)
                 "白色 咖啡 黑色", "均码 红色", "", "¥399"):
        assert chip(none) == "", none
    assert chip("近期热销 均码 米色 手工装饰每顶样式不固定", s7) == chip("近期热销均码米色手工装饰每顶样式不固定", s7) == "米色"
    assert t.chip_colour(None, s1, "dy", cat) == ""
    assert t.picture_words("[图片]（图里的字：¥399 / 均码 M（56-58cm） 白色）") == "¥399 / 均码 M（56-58cm） 白色"
    assert t.picture_words("[图片]") == "" and t.picture_words("[图片]（图片没取到）") == ""


def test_the_price_and_the_chip_settle_one_candidate_only(worker):  # noqa: F811
    t = worker.task_stage
    cat = t.Catalog(burst_catalog(), burst_skus(), ())
    hats_ = [bhat(2, 1.16, "A"), bhat(1, 1.155, "A"), bhat(3, 1.15, "B")]
    got, colour, why = t.text_pick(t.shop_page("¥399 / 均码 白色"), hats_, cat, "dy")
    assert (got["family"], colour, why) == (BURST_FAMILY[1], "米白", "")
    # 260 is style 2's price and 白色 its colour, but style 3 sells white at 270 (260 may be 270 on sale): nothing, said;
    # 270 with 黑色: nobody (style 3 has no 黑色, style 2 sells at 260); no price, no chip: nothing, nothing said
    got, _, why = t.text_pick(t.shop_page("¥260 / 均码 白色"), hats_, cat, "dy")
    assert got is None and why == "截图上的 ¥260 也可能是 A7269902003（¥270）打折后的价，没用价格定"
    assert t.text_pick(t.shop_page("¥270 / 均码 黑色"), hats_, cat, "dy") == (None, "", "")
    assert t.text_pick(t.shop_page("均码 白色"), hats_, cat, "dy") == (None, "", "")
    assert t.text_pick(t.shop_page("¥399 / 均码 红色"), hats_, cat, "dy") == (None, "", "")
    # two candidates at the screenshot's prices with the chip's colour: neither (said)
    assert t.text_pick(t.shop_page("¥399 / ¥270 / 均码 白色"), hats_, cat, "dy") == (
        None, "", "截图上的价格和颜色对得上 2 款（A7269902001、A7269902003）")
    # a sale: the right one listed at 399 shows 359, the other one's listing is 359: the price proves nothing; one sold
    # far higher (a 9折 never makes 399 of 570) or lower proves nothing against it
    sale = burst_catalog()
    for item in sale["platforms"]["dy"]["items"]:
        if item["title"] in ("测试药盒帽", "测试八角帽"):
            for sku in item["skus"]:
                sku["price"] = "359.00" if item["title"] == "测试药盒帽" else "570.00"
    sale_cat = t.Catalog(sale, burst_skus(), ())
    got, _, why = t.text_pick(t.shop_page("¥359 / 均码 白色"), hats_, sale_cat, "dy")
    assert got is None and why == "截图上的 ¥359 也可能是 A7269902001（¥399）打折后的价，没用价格定"
    assert t.text_pick(t.shop_page("¥399 / 均码 白色"), hats_, sale_cat, "dy")[0]["family"] == BURST_FAMILY[1]
    # a candidate with the chip's colour whose price the catalogue does not know: nothing
    unknown = burst_catalog()
    for item in unknown["platforms"]["dy"]["items"]:
        if item["title"] == "测试八角帽":
            item.pop("price")
            for sku in item["skus"]:
                sku.pop("price")
    got, _, why = t.text_pick(t.shop_page("¥399 / 均码 白色"), hats_, t.Catalog(unknown, burst_skus(), ()), "dy")
    assert got is None and why == "A7269902003 在商品目录里没有价格，截图上的价格定不了是哪一款"
    # a price of another platform's listing counts (her account is 抖音, the screenshot 小红书)
    xhs = burst_catalog()
    xhs["platforms"]["xhs"] = {"ok": True, "items": [{"id": "64f1a2b3c4d5e6f7a8b9c9a1", "title": "测试报童帽 秋冬",
                                                       "price": "189.00", "skus": [
        {"id": "64f1a2b3c4d5e6f7a8b9c9a2", "code": burst_code(7, "B"), "name": "测试报童帽 秋冬 米色 均码 7天内发货",
         "price": "189.00"}]}]}
    seven = t.Catalog(xhs, burst_skus(), ())
    got = t.text_pick(t.shop_page("¥189 / 均码 米色"), [bhat(7, 1.18, "A", "B"), bhat(6, 1.17, "A")], seven, "dy")
    assert (got[0]["family"], got[1]) == (BURST_FAMILY[7], "米色")
    assert seven.colour_words(BURST_STYLES[7], "dy")["米色"][:2] == ["手工装饰每顶样式不固定", "米色"]
    # what a page's prices allow of a style (a model pick's veto, ``price_fits``)
    page = t.shop_page("¥399 / 均码 白色")
    # what a page's price says against a model pick (``price_backed``, 2026-12-01): only another candidate at that very
    # price (with the chip's colour when one was read) and the pick not at it
    backed = t.price_backed(t.shop_page("¥399 / 测试贝雷帽"), BURST_STYLES[2], hats_, cat, "dy")
    assert [h["family"] for h in backed] == [BURST_FAMILY[1]]
    assert [h["family"] for h in t.price_backed(t.shop_page("¥399 / 均码 黑色"), BURST_STYLES[2], hats_, cat, "dy")] == [
        BURST_FAMILY[1]]
    assert t.price_backed(t.shop_page("¥399 / 均码 红色"), BURST_STYLES[2], hats_, cat, "dy") == []   # (not its colour)
    assert t.price_backed(t.shop_page("¥399 / 均码 白色"), BURST_STYLES[1], hats_, cat, "dy") == []   # (the pick's own)
    for words in ("¥123 / 测试贝雷帽", "实付 ¥399", "测试贝雷帽", None):
        assert t.price_backed(t.shop_page(words) if words else None, BURST_STYLES[2], hats_, cat, "dy") == [], words
    # a stale catalogue settles nothing by its prices (the screenshot cells' rule)
    old = burst_catalog()
    old["synced_at"] = time.time() - (t.STALE_HOURS + 1) * 3600
    stale = t.Catalog(old, burst_skus(), ())
    got, _, why = t.text_pick(t.shop_page("¥399 / 均码 白色"), hats_, stale, "dy")
    assert got is None and why == "商品目录的抖店2 天没同步了，截图上的价格不拿来定款"
    assert t.price_backed(t.shop_page("¥399 / 测试贝雷帽"), BURST_STYLES[2], hats_, stale, "dy") == []
    failed = burst_catalog()
    failed["platforms"]["dy"]["ok"] = False
    assert t.Catalog(failed, burst_skus(), ()).stale() == "商品目录的抖店上次没同步成功"


def test_each_picture_keeps_its_place_and_its_lines_words(worker):  # noqa: F811
    t = worker.task_stage
    rels = ["inbox/job-9/图片-1.jpg", "inbox/job-9/报价.pdf", "inbox/job-9/图片-1-2.jpg", "inbox/job-9/图片-1-3.png"]
    lines = [{"at": 1, "who": "her", "text": "[图片]（图里的字：¥399 / 均码 白色）", "files": 1},
             {"at": 2, "who": "her", "text": "[文件] 报价.pdf", "files": 1},
             {"at": 3, "who": "her", "text": "老师这几款"},
             {"at": 4, "who": "her", "text": "[图片]", "files": 1},
             {"at": 5, "who": "her", "text": "[图片]（图里的字：均码 黑色）", "files": 1}]
    places = t.picture_places(rels, lines)
    assert places == {rels[0]: {"no": 1, "words": "¥399 / 均码 白色"}, rels[2]: {"no": 2, "words": ""},
                      rels[3]: {"no": 3, "words": "均码 黑色"}}
    # an older bot (no ``files``), or lines that do not add up to the files: the numbers, no words
    for told in ([{k: v for k, v in x.items() if k != "files"} for x in lines], lines[:2]):
        assert {r: v["words"] for r, v in t.picture_places(rels, told).items()} == {rels[0]: "", rels[2]: "", rels[3]: ""}
    # a 聊天记录's line that brought two pictures: no words for either (which is which is not known)
    two = [{"at": 1, "who": "boss", "text": "[聊天记录]（图里的字：x）", "files": 2}]
    assert t.picture_places(rels[2:], two) == {rels[2]: {"no": 1, "words": ""}, rels[3]: {"no": 2, "words": ""}}
    # the entries ``prepare`` gets: the index's (its keys kept), one not fetched and one with no entry each its own,
    # numbered by place; the left-out ones after them, LEFT_OUT_MAX one by one, the last one saying the rest
    got = t.place_photos([{"rel": rels[3], "hats": [1], "sha256": "x"}], places, [rels[0]], 0, 4)
    assert [(e["no"], e["rel"], e.get("error"), e.get("why"), e["words"]) for e in got] == [
        (1, rels[0], "not fetched", t.NOT_FETCHED_WHY, "¥399 / 均码 白色"), (2, rels[2], t.NOT_MATCHED, None, ""),
        (3, rels[3], None, None, "均码 黑色")]
    assert got[2]["hats"] == [1] and got[2]["sha256"] == "x"
    many = t.place_photos([], {}, [], t.LEFT_OUT_MAX + 3, 20)
    assert [e["no"] for e in many] == list(range(1, t.LEFT_OUT_MAX + 1))
    assert many[-1]["why"] == t.LEFT_OUT_WHY.format(n=20) + "，后面还有 3 张也没带上"
    assert t.place_photos([], {}, [], True, 20) == t.place_photos([], {}, [], "3", 20) == []


def test_a_colour_or_a_style_only_read_off_her_pictures_is_none_she_named(worker):  # noqa: F811
    t = worker.task_stage
    lines = [{"at": 1, "who": "her", "text": "[图片]（图里的字：¥399 / 测试贝雷帽 / 均码 白色）"},
             {"at": 2, "who": "her", "text": "老师要黑的那顶"},
             {"at": 3, "who": "us", "text": "老师要米色吗"},
             {"at": 4, "who": "boss", "text": "[聊天记录] 她：要02（聊天记录里第 2 条的图，图里的字：03 米色 测试药盒帽）"}]
    typed = t.typed_text(lines)
    assert "白色" not in typed and "03" not in typed and "黑的" in typed and "要02" in typed and "米色" in typed
    assert t.only_read("白色", lines) and t.only_read("测试贝雷帽", lines) and t.only_read("03", lines)
    assert not t.only_read("米色", lines)          # (we asked 「老师要米色吗」: typed in the conversation, 2026-12-01)
    assert not t.only_read("黑色", lines) and not t.only_read("02", lines) and not t.only_read("红色", lines)
    # no words read off any picture (PRM_PICTURE_TEXT off, the Mac): never, whatever the extraction wrote
    plain = [{"at": 1, "who": "her", "text": "[图片]"}, {"at": 2, "who": "her", "text": "要咖色的"}]
    assert t.read_text(plain) == "" and not t.only_read("咖啡色", plain) and not t.only_read("白色", plain)


def test_every_picture_is_a_hat_or_a_question_the_same_hat_twice_once(worker):  # noqa: F811
    """``prepare`` on its own: a picture the index could not match (``error``) is a question with its number, the very
    same hat twice is sent once (a note, the earlier hat names the picture too: ``also``), the photo entries' ``no`` are
    the numbers (the admin's codes for a picture that is not here are sent all the same)."""
    t = worker.task_stage
    cat = t.Catalog(burst_catalog(), burst_skus(), ())
    photos = [{"name": "图片-1.jpg", "no": 1, "hats": [bhat(5, 1.3, "A")]},
              {"name": "图片-1-2.jpg", "no": 2, "hats": [], "error": "对图超时"},
              {"name": "图片-1-4.jpg", "no": 4, "hats": [bhat(5, 1.3, "A")]},             # (picture 3's file: lost)
              {"name": "图片-1-5.jpg", "no": 5, "hats": [bhat(7, 1.3, "A", "B")],
               "words": "¥172 / 均码 米色"},
              {"name": "图片-1-6.jpg", "no": 6, "hats": [bhat(7, 1.3, "A", "B")]}]
    out = _prepare_alone(t, cat, photos, {"codes": {"3": [burst_code(6, "A")]}})
    assert [(i["no"], i["code"], i["colour"], i.get("also")) for i in out["items"]] == [
        (1, burst_code(5, "A"), "index", [4]), (5, burst_code(7, "B"), "chip", None),
        (6, burst_code(7, "A"), "index", None), (0, burst_code(6, "A"), "admin", None)]
    assert out["unresolved"] == [{"no": 2, "picture": "图片-1-2.jpg", "top": [], "why": "图库没对成（对图超时）"}]
    assert "第 4 张图和前面的图是同一顶（%s），寄一顶" % burst_code(5, "A") in out["notes"]
    assert "第 3 张图不在这台电脑上：你给的编码照寄" in out["notes"]
    assert out["gaps"] == ["pictures"] and out["action"] is None
    # a style she said she does not want goes, and the pictures that showed it are said
    out = _prepare_alone(t, cat, photos[:3], exclude=[BURST_STYLES[5]])
    assert [i["code"] for i in out["items"]] == [] and "A7269902005：她说不要这款，不寄（第 1、4 张图）" in out["notes"]


def _prepare_alone(t, cat, photos, answered=None, pick=None, sure=None, time_left=None, cut=None, **fields):
    real = t.extract
    t.extract = lambda asker, ls: (extract(REC, **fields), True)
    try:
        return t.prepare({"lines": [{"at": 1, "who": "her", "text": RECEIVER_LINE}], "answered": answered or {},
                          "deal_accounts": [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}],
                          **({"cut": cut} if cut else {})},
                         asker={"host": "h", "model": "m", "key": "k"}, find=lambda s: {"searches": []}, photos=photos,
                         sure=sure or (lambda e: bool(e.get("hats")) and not e.get("error")),
                         sure_codes=lambda e: [e["hats"][0]["colours"][0]["codes"][0]], pick=pick, picture_url=None,
                         cat=cat, couriers=["ZTO"], time_left=time_left)
    finally:
        t.extract = real


def _picked(n):
    return lambda entry: ({"picks": [{"family": BURST_FAMILY[n]}, {"family": BURST_FAMILY[n]}]}, "")


def test_a_model_pick_another_candidates_price_backs_is_asked_about_with_both(worker):  # noqa: F811
    """Today's path where the words settle nothing (no chip read): the model pick.  2026-12-01: the price overrules a pick
    only as positive evidence for another candidate (its catalogue price to the fen; the real case's two wrong picks, a
    ¥260 style for a ¥399 page of style 1): 「认不准」, the price's candidate first, the pick among those shown; a pick its
    price matches is used, the chip's colour (when there is one) its colour."""
    t = worker.task_stage
    cat = t.Catalog(burst_catalog(), burst_skus(), ())
    hats_ = [bhat(2, 1.16, "A"), bhat(1, 1.155, "A", "C"), bhat(3, 1.15, "B")]
    not_sure = (lambda e: False)
    wrong = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": hats_, "words": "¥399 / 测试贝雷帽"}],
                           pick=_picked(2), sure=not_sure)
    assert wrong["items"] == [] and [u["no"] for u in wrong["unresolved"]] == [1]
    [u] = wrong["unresolved"]
    assert [x["style"] for x in u["top"]] == [BURST_STYLES[1], BURST_STYLES[2], BURST_STYLES[3]]
    assert u["why"] == "模型比图挑的 A7269902002，截图上的价格却是 A7269902001 的"
    right = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": hats_, "words": "¥399 / 测试贝雷帽 / 均码黑色"}],
                           pick=_picked(1), sure=not_sure)
    assert [(i["code"], i["how"], i["colour"], i["held"], i["guess"]) for i in right["items"]] == [
        (burst_code(1, "C"), "截图上的价格", "chip", True, t.TEXT_GUESS)]      # (the chip read: the words' guess)
    plain = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": hats_, "words": "¥399 / 测试贝雷帽"}],
                           pick=_picked(1), sure=not_sure)
    assert [(i["code"], i["how"], i["colour"]) for i in plain["items"]] == [
        (burst_code(1, "A"), "模型比图两次一致", "index")]
    # no words (PRM_PICTURE_TEXT off): the pick as before
    off = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": hats_}], pick=_picked(2), sure=not_sure)
    assert [(i["code"], i["how"]) for i in off["items"]] == [(burst_code(2, "A"), "模型比图两次一致")]


@pytest.mark.parametrize("words", ["¥3 99 / 测试贝雷帽", "¥39900 / 测试贝雷帽", "实付 ¥798 / 共2件", "到手价 ¥299 / 测试贝雷帽",
                                   "别家店 ¥129 / 同款贝雷帽"])
def test_a_price_that_backs_no_other_candidate_never_throws_a_right_pick_away(worker, words):  # noqa: F811
    """The review (2026-12-01): OCR noise, what was paid, a price after a coupon, another shop's page threw the right
    pick of style 1 (¥399) away; the price is ignored unless it is another candidate's."""
    t = worker.task_stage
    cat = t.Catalog(burst_catalog(), burst_skus(), ())
    hats_ = [bhat(2, 1.16, "A"), bhat(1, 1.155, "A"), bhat(3, 1.15, "B")]
    out = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": hats_, "words": words}], pick=_picked(1),
                         sure=lambda e: False)
    assert [(i["code"], i["how"]) for i in out["items"]] == [(burst_code(1, "A"), "模型比图两次一致")]
    assert out["unresolved"] == []


def test_a_screenshot_guess_on_a_wrong_listing_is_a_held_guess_worded_so_and_a_stale_catalogue_guesses_nothing(worker):  # noqa: F811
    """The review (2026-12-01): price and chip can point at the wrong style (a catalogue synced during a sale, a colour the
    catalogue does not list yet, the right style not among the candidates, a sale deeper than SALE_FLOOR).  Such a hat is
    never certain: held, worded as a guess (TEXT_GUESS, a note); with a catalogue older than STALE_HOURS no guess."""
    t = worker.task_stage

    def catalogue(prices=None, drop=None, synced=None):
        c = burst_catalog()
        for item in c["platforms"]["dy"]["items"]:
            n = next(k for k, v in BURST_HATS.items() if v[0] == item["title"])
            if prices and n in prices:
                item["price"] = prices[n]
                for sku in item["skus"]:
                    sku["price"] = prices[n]
            if drop and n in drop:
                item["skus"] = [x for x in item["skus"] if not x["code"].endswith(drop[n] + "-F")]
        if synced is not None:
            c["synced_at"] = synced
        return t.Catalog(c, burst_skus(), ())

    hats_ = [bhat(1, 1.16, "A"), bhat(2, 1.155, "A")]
    for cat in (catalogue({1: "359.00", 2: "399.00"}), catalogue({1: "399.00", 2: "399.00"}, drop={1: "A"}),
                catalogue({1: "459.00", 2: "349.00"})):
        words = "¥349 / 均码 白色" if any(t.Decimal("349.00") in cat.style_prices(BURST_STYLES[n]) for n in (2,)) \
            else "¥399 / 均码 白色"
        out = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": hats_, "words": words}],
                             sure=lambda e: False)
        [item] = out["items"]
        assert (item["how"], item["held"], item["guess"]) == ("截图上的价格", True, t.TEXT_GUESS)
        assert f"第 1 张图：{t.TEXT_GUESS}，要你看一眼" in out["notes"]
    old = catalogue({1: "359.00", 2: "399.00"}, synced=time.time() - (t.STALE_HOURS + 2) * 3600)
    out = _prepare_alone(t, old, [{"name": "a.jpg", "no": 1, "hats": hats_, "words": "¥399 / 均码 白色"}],
                         sure=lambda e: False)
    assert out["items"] == [] and [u["no"] for u in out["unresolved"]] == [1]
    assert any("没同步了，截图上的价格不拿来定款" in n for n in out["notes"])


def test_the_bots_numbers_are_the_pictures_numbers_and_a_picture_not_here_or_unreadable_is_asked_about(worker):  # noqa: F811
    """The bot's ``meta.pictures`` (2026-12-01): its numbers are the pictures' for the task's life (a picture fetched
    later never moves another's), one not on that PC is a 「认不准」 of its own with LOST_WHY and 「任务 T 好了」, a GIF one
    「读不了」; only pictures not on the PC and nothing else: the ``picture_lost`` notice of before."""
    t = worker.task_stage
    cat = t.Catalog(burst_catalog(), burst_skus(), ())
    rels = ["inbox/job-2/图片-1.jpg", "inbox/job-2/图片-1-2.jpg", "inbox/job-2/图片-1-3.gif"]
    lines = [{"at": 1, "who": "her", "text": "[图片]", "files": 1}, {"at": 2, "who": "her", "text": "[图片]（图片没取到）"},
             {"at": 3, "who": "her", "text": "[图片]（图里的字：¥172 / 均码 米色）", "files": 1},
             {"at": 4, "who": "her", "text": "[图片]", "files": 1}]
    table = [{"no": 1, "line": 0, "file": 0}, {"no": 2, "line": 1, "lost": True}, {"no": 3, "line": 2, "file": 1},
             {"no": 4, "line": 3, "file": 2}]
    places = t.picture_places(rels, lines, table)
    assert places == {rels[0]: {"no": 1, "words": ""}, rels[1]: {"no": 3, "words": "¥172 / 均码 米色"},
                      rels[2]: {"no": 4, "words": ""}}
    photos = [{"rel": rels[0], "name": "图片-1.jpg", "hats": [bhat(5, 1.3, "A")]},
              {"rel": rels[1], "name": "图片-1-2.jpg", "hats": [bhat(7, 1.3, "A", "B")]}]
    entries = t.place_photos(photos, places, [], 0, 3, t.absent_pictures(table, 12, 3))
    assert [(e["no"], e.get("error")) for e in entries] == [(1, None), (2, "lost"), (3, None), (4, "unreadable")]
    out = _prepare_alone(t, cat, entries, {"codes": {"3": [burst_code(6, "A")]}})
    assert [(i["no"], i["code"]) for i in out["items"]] == [(1, burst_code(5, "A")), (3, burst_code(6, "A"))]
    assert [(u["no"], u["why"], u.get("lost")) for u in out["unresolved"]] == [
        (2, t.LOST_WHY.format(task=12), True), (4, "这种图（.gif）读不了", None)]
    assert out["gaps"] == ["pictures"]
    # only pictures not on the PC, nothing else: the notice of before
    alone = _prepare_alone(t, cat, t.place_photos([], {}, [], 0, 0, t.absent_pictures(table[1:2], 12, 0)))
    assert alone["gaps"] == ["picture_lost"] and [u["no"] for u in alone["unresolved"]] == [2]
    # an older bot (no table): numbers by place among the job's pictures, the GIF one of them
    assert t.picture_places(rels, lines)[rels[2]] == {"no": 3, "words": ""}


def test_no_time_left_leaves_a_picture_to_a_person_with_its_candidates_and_a_cut_holds_every_hat(worker):  # noqa: F811
    t = worker.task_stage
    cat = t.Catalog(burst_catalog(), burst_skus(), ())
    hats_ = [bhat(2, 1.16, "A"), bhat(1, 1.155, "A"), bhat(3, 1.15, "B")]
    asked = []
    out = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": hats_}],
                         pick=lambda e: asked.append(e) or _picked(1)(e), sure=lambda e: False, time_left=lambda: 5.0)
    assert asked == [] and out["items"] == []
    [u] = out["unresolved"]
    assert u["why"] == t.NO_TIME_WHY and [x["style"] for x in u["top"]] == [BURST_STYLES[2], BURST_STYLES[1],
                                                                            BURST_STYLES[3]]
    out = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": hats_}],
                         pick=lambda e: (None, t.NO_TIME), sure=lambda e: False)
    assert [u["why"] for u in out["unresolved"]] == [t.NO_TIME_WHY]
    sure = _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": [bhat(5, 1.3, "A")]}], cut=3)
    assert [(i["code"], i["held"]) for i in sure["items"]] == [(burst_code(5, "A"), True)]
    assert sure["caution"] == t.CUT_CAUTION.format(n=3) and sure["notes"][0] == sure["caution"]
    assert "caution" not in _prepare_alone(t, cat, [{"name": "a.jpg", "no": 1, "hats": [bhat(5, 1.3, "A")]}])


def test_the_bots_cancel_stops_a_preparation_and_nothing_is_previewed(worker, stage, monkeypatch):  # noqa: F811
    """The review (2026-12-01): ``pick()`` threw the heartbeat's cancel away and ran on.  Now the bot's cancel (its
    heartbeat's answer) stops the comparing: the job fails 「任务取消了」, nothing is previewed, the bot counts it."""
    st = stage
    burst_stage(st)
    burst(st, {})
    settle(st.bot)
    run(worker, st)                                                           # (the spot)
    settle(st.bot)
    monkeypatch.setattr(worker, "_platform_heartbeat", lambda client, job_id, doing: (lambda: True))
    run(worker, st)                                                           # (the preparation: cancelled)
    [prep] = [j for j in tasks_jobs(st.bot) if j["meta"].get("op") == ts.PREPARE_OP]
    row = st.bot.relay.store.get(prep["id"])
    assert row["status"] == "failed" and "任务取消了" in json.dumps(row, ensure_ascii=False, default=str)
    assert [c for c in st.node.calls() if "sample-create" in c["argv"]] == []
    [task] = st.bot.prm.store.tasks()
    assert task["attempts"] == 1 and task["state"] == "open"


def test_a_colour_we_asked_and_she_confirmed_is_hers_though_a_picture_shows_it_too(worker):  # noqa: F811
    t = worker.task_stage
    lines = [{"at": 1, "who": "us", "text": "老师要米色吗"}, {"at": 2, "who": "her", "text": "要的"},
             {"at": 3, "who": "her", "text": "[图片]（图里的字：¥172 / 均码 米色）"}]
    assert not t.only_read("米色", lines) and t.only_read("咖啡", lines + [
        {"at": 4, "who": "her", "text": "[图片]（图里的字：均码 咖啡）"}])


# ── 2026-12-01 (r2): a candidate's letter, the admin's pick of it, the admin's courier ───────────────────────────

UNSURE_PIC = [{"name": "图片-1.jpg", "rel": "inbox/job-9/图片-1.jpg", "sha256": "01" * 32,
               "hats": [hat(STYLE_1, "测试药盒帽", 1.19, ("咖啡", CODE_B, 9.0)),
                        hat(STYLE_2, "测试药盒帽二", 1.18, ("粉色", CODE_C, 9.0))]}]


def test_both_sides_say_the_letters_the_pick_and_the_couriers_alike(worker):  # noqa: F811
    t = worker.task_stage
    assert (ts.PICK_HOW, ts.MARK_LETTERS) == (t.PICK_HOW, t.MARKS)
    assert ts.COURIER_CODES == t.COURIERS
    assert all(ts._courier(code) == t.courier_word(code) for code in set(t.COURIERS.values()))


def test_each_candidate_gets_a_letter_and_a_letter_never_names_another_style(worker):  # noqa: F811
    t = worker.task_stage

    def unsure(no, *styles):
        return {"no": no, "picture": "", "top": [{"style": s, "name": s} for s in styles]}

    out = [unsure(1, "A7269902001", "A7269902002"), unsure(3, "A7269902001", "A7269902002", "A7269902003"),
           {"no": 4, "picture": "", "top": [], "why": "图库没对成"}]
    t.mark_candidates(out, None)
    assert [[x["mark"] for x in u["top"]] for u in out[:2]] == [["a", "b"], ["a", "b", "c"]] and out[2]["top"] == []
    # prepared again: picture 3's candidates changed; a style offered before keeps its letter, a new one a letter that
    # picture never had (never a reused one)
    again = [unsure(3, "A7269902004", "A7269902002")]
    t.mark_candidates(again, {"3": {"a": "A7269902001", "b": "A7269902002", "c": "A7269902003"}, "x": "y"})
    assert [x["mark"] for x in again[0]["top"]] == ["d", "b"]
    full = [unsure(5, "A7269902099")]
    t.mark_candidates(full, {"5": {m: f"A72699020{i:02d}" for i, m in enumerate(t.MARKS)}})
    assert "mark" not in full[0]["top"][0]                    # (no letter left: none, the bot asks for codes)
    # the question's sheet says them as the notice does
    rows = t.question_rows({"account": {"platform": "DY"}, "unresolved": [
        {"no": 1, "picture": "图片-1.jpg", "top": [{"style": "A7269901002", "name": "测试药盒帽二", "mark": "a"},
                                                  {"style": "A7269901001", "name": "测试药盒帽", "mark": "b"}]}]},
        UNSURE_PIC, catalogue(worker))
    assert [r["label"] for r in rows] == ["第 1 张图：a 像 A7269901002「测试药盒帽二」", "第 1 张图：b 也像 A7269901001「测试药盒帽」"]


def test_a_picked_candidate_is_its_style_held_as_a_photo_sure_match_is(worker):  # noqa: F811
    """「任务 T 1 b」 (the bot sends ``answered.styles``): picture 1's hat is that style; its colours by the rules of any
    hat, held exactly as a photo-sure match's (review of b737566 #5): the colour her picture shows of that style (the
    index's best colour of it for her picture) goes, any other (one she named) is held for 「对过图」 (2026-12-05: 齐色 adds
    no colour her picture does not show); only the ones that go are ``picked_codes`` (this job's gate, this draft).  A style the shop does not sell is asked again
    with why and takes no style a word of hers would name; a picture not here keeps the pick (no colour a photo
    showed: held)."""
    t = worker.task_stage

    def hats(out):
        return [(i["no"], i["code"], i["how"], i["colour"], i["held"]) for i in out["items"]]

    picked = {"styles": {"1": "A7269901001"}}
    out = _prepared(worker, picked, photos=UNSURE_PIC, said={"colours": [{"colour": "米白", "of": ""}]})
    assert hats(out) == [(1, CODE_A, t.PICK_HOW, "named", True)] and out["unresolved"] == [] and out["gaps"] == []
    assert "第 1 张图：你挑的 A7269901001，米白她的图上看不出来，要你看一眼" in out["notes"]
    assert t.picked_codes(out["items"]) == [] and t.admin_pictures(picked, UNSURE_PIC, out["items"]) == {}
    out = _prepared(worker, picked, photos=UNSURE_PIC, said={"colours": [{"colour": "咖啡", "of": ""}]})
    assert hats(out) == [(1, CODE_B, t.PICK_HOW, "named", False)] and t.picked_codes(out["items"]) == [CODE_B]
    assert t.admin_pictures(picked, UNSURE_PIC, out["items"]) == {
        CODE_B: {"no": 1, "rel": "inbox/job-9/图片-1.jpg", "sha": "01" * 32}}
    out = _prepared(worker, picked, photos=UNSURE_PIC, all_colours=True)     # (2026-12-05: her picture's colour, not 齐色)
    assert hats(out) == [(1, CODE_B, t.PICK_HOW, "index", False)]
    out = _prepared(worker, picked, photos=UNSURE_PIC)
    assert hats(out) == [(1, CODE_B, t.PICK_HOW, "index", False)] and t.picked_codes(out["items"]) == [CODE_B]
    out = _prepared(worker, {"styles": {"1": "A7269901099"}}, photos=UNSURE_PIC, said={"picks_text": [
        {"ref": "A7269901099", "colour": ""}]})
    assert out["items"] == [] and out["unresolved"] == [
        {"no": 1, "picture": "图片-1.jpg", "top": [], "why": "你挑的 A7269901099 在抖音店里没在卖"}]
    assert out["gaps"] == ["pictures"]
    out = _prepared(worker, {"styles": {"5": "A7269901001"}}, photos=UNSURE_PIC[:0],
                    said={"colours": [{"colour": "米白", "of": ""}]})
    assert hats(out) == [(5, CODE_A, t.PICK_HOW, "named", True)]           # (no picture of it here: nothing it showed)
    assert "第 5 张图不在这台电脑上：你挑的款照寄" in out["notes"]
    # (a code he gives for the picture wins over a pick of it: the bot keeps one of the two, and so does the worker)
    out = _prepared(worker, {"codes": {"1": [CODE_C]}, "styles": {"1": "A7269901001"}}, photos=UNSURE_PIC)
    assert hats(out) == [(1, CODE_C, "你给的编码", "admin", False)]
    # (a style she said she does not want that he picked: his pick stands, marked so for the notice)
    out = _prepared(worker, picked, photos=UNSURE_PIC, said={"exclude": ["A7269901001"]})
    assert hats(out) == [(1, CODE_B, t.PICK_HOW, "index", False)] and out["items"][0]["excluded"] is True
    assert "A7269901001：她说过不要这款，你挑了它，照寄" in out["notes"]
    # (the letters: the bot's table goes in, each candidate of an unsure picture comes back with one)
    out = _prepared(worker, None, photos=UNSURE_PIC, marks={"1": {"a": "A7269901002"}})
    assert [(x["style"], x["mark"]) for x in out["unresolved"][0]["top"]] == [("A7269901001", "b"), ("A7269901002", "a")]


def test_a_letter_holds_a_colour_her_photo_never_showed_as_a_photo_match_does(worker):  # noqa: F811
    """The reviewer's case (b737566 #5): her picture shows style 1 in 咖啡, she typed 米白 with no picture to it.  The
    photo-sure match holds 米白 for a look; the letter for the same style does the same now.  齐色 (2026-12-05: what her
    picture shows wins over it) sends the colour the picture shows, picked or matched alike."""
    t = worker.task_stage
    photo = [{"name": "图片-1.jpg", "hats": [hat(STYLE_1, "测试药盒帽", 1.25, ("咖啡", CODE_B, 2.0)),
                                             hat(STYLE_2, "测试药盒帽二", 1.24, ("粉色", CODE_C, 9.0))]}]
    said = {"colours": [{"colour": "米白", "of": ""}]}

    def run(answered, sure, **kw):
        real = t.extract
        t.extract = lambda asker, ls: (extract(REC, **kw), True)
        try:
            return t.prepare({"lines": [{"at": 1, "who": "her", "text": "老师要米白的"}],
                              "answered": answered, "deal_accounts": [
                {"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}]},
                asker={"host": "h", "model": "m", "key": "k"},
                find=lambda s: {"searches": [{**x, "candidates": [], "stopped": None} for x in s]},
                photos=photo, sure=lambda e: sure, sure_codes=lambda e: [CODE_B] if sure else [],
                pick=None, picture_url=None, cat=catalogue(worker), couriers=["ZTO"])
        finally:
            t.extract = real

    matched, picked = run(None, True, **said), run({"styles": {"1": "A7269901001"}}, False, **said)
    assert [(i["code"], i["held"]) for i in matched["items"]] == [(CODE_A, True)]
    assert [(i["code"], i["held"]) for i in picked["items"]] == [(CODE_A, True)] and t.picked_codes(picked["items"]) == []
    matched, picked = run(None, True, all_colours=True), run({"styles": {"1": "A7269901001"}}, False, all_colours=True)
    assert {(i["code"], i["held"]) for i in matched["items"]} == {(CODE_B, False)}
    assert {(i["code"], i["held"]) for i in picked["items"]} == {(CODE_B, False)}
    assert t.picked_codes(picked["items"]) == [CODE_B]


def test_the_admins_courier_wins_over_hers_and_one_this_pc_lacks_is_said(worker):  # noqa: F811
    t = worker.task_stage
    assert t.admin_courier("SF", ["ZTO", "SF"]) == ("SF", "")
    assert t.admin_courier("JD", ["ZTO", "SF"]) == ("ZTO", "你要的京东这台电脑没配，用了中通")
    out = _prepared(worker, {"codes": {"1": [CODE_A]}, "courier": "ZTO"}, said={"courier": "顺丰"}, couriers=("ZTO", "SF"))
    assert out["action"]["logistics"] == "ZTO"                     # (the admin's 中通 wins over her 顺丰)
    out = _prepared(worker, {"codes": {"1": [CODE_A]}, "courier": "SF"}, couriers=("ZTO",))
    assert out["action"]["logistics"] == "ZTO" and "你要的顺丰这台电脑没配，用了中通" in out["notes"]
    out = _prepared(worker, {"codes": {"1": [CODE_A]}, "courier": "SF"}, couriers=("ZTO", "SF"))
    assert out["action"]["logistics"] == "SF"


@pytest.mark.parametrize("colour", ["", "米白", "咖啡"])
def test_a_letter_answered_in_wechat_reaches_the_order_by_its_style_with_the_admins_courier(worker, stage,  # noqa: F811
                                                                                          colour):
    """End to end: the picture the index and the model could not tell is asked about with letters (the notice and its
    sheet alike); the admin answers 「任务 T 1 b」 and 「任务 T 顺丰」; the next preparation sends that style by 顺丰, and the
    answer says this PC's couriers.  Its colour: the one her picture shows of the style (none named, or she named that
    one) goes, let go by this job's photo gate and kept with the draft only (``meta.task.picked``: no confirmation of the
    deal's); another one she named (咖啡) is held for 「对过图」 (review of b737566 #5)."""
    st = stage
    unsure = [hat(STYLE_2, "测试药盒帽二", 1.19, ("粉色", CODE_C, 2.0)),
              hat(STYLE_1, "测试药盒帽", 1.185, ("米白", CODE_A, 2.0))]
    st.hats.answers(match={"图片-1.jpg": unsure})
    from PIL import Image
    paths = {}
    for i, family in enumerate((STYLE_1, STYLE_2)):
        p = st.hats.dir / "images" / f"{family}.jpg"
        p.parent.mkdir(exist_ok=True)
        Image.new("RGB", (64, 64), (i * 120, 40, 40)).save(p)
        paths[family] = p
    (st.hats.dir / "entries.json").write_text(json.dumps(
        [{"kind": "main", "style": f, "path": str(p)} for f, p in paths.items()]), encoding="utf-8")
    said = [{"colour": colour, "of": ""}] if colour else []
    st.ds.answers.update(spot=SPOT, extract=extract(REC, colours=said), pick=[{"pick": 1}, {"pick": 0}])
    says(st.bot, "老师能寄这顶吗")
    path = Path(str(st.bot.relay._files_dir)) / "in-pic-图片-1.jpg"
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (80, 80), (10, 100, 50)).save(path, "JPEG")
    st.bot.prm.tasks.heard(st.party, "[图片]", time.time(), chat_id=CREATOR,
                           files=(("图片-1.jpg", str(path), path.stat().st_size),))
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    n = task["id"]
    [line] = [x for x in admin_lines(st.bot) if "认不准" in x]
    assert (f"· 第 1 顶：她的第 1 张图，a 像 A7269901002「测试药盒帽二」，b 也像 A7269901001「测试药盒帽」"
            in line.splitlines())
    assert f"回「任务 {n} 1 a」：第 1 张图就是 a 那款（引用这条只回「a」也行）" in line.splitlines()
    assert task["fields"]["couriers"] == ["ZTO", "SF"]
    assert st.bot.prm.tasks.admin_command(f"任务 {n} 1 b", None)().startswith(f"好的，任务 {n} 第 1 张图是 b：A7269901001")
    assert st.bot.prm.tasks.admin_command(f"任务 {n} 顺丰", None)() == f"好的，任务 {n} 改发顺丰"
    settle(st.bot)
    run(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert task["state"] == "ready", (task["state"], task["gaps"])
    [item] = task["items"]
    code, held = (CODE_B, True) if colour == "咖啡" else (CODE_A, False)
    assert (item["no"], item["code"], item["how"], item["held"]) == (1, code, ts.PICK_HOW, held)
    packet = st.bot.prm.store.packet(task["packet_id"])
    assert packet["platform"]["action"]["logistics"] == "SF"
    assert packet["platform"]["action"]["items"] == [{"item_id": DY_ITEM2, "skus": [
        {"sku_id": DY_SKU2B if held else DY_SKU2, "qty": 1}]}]
    assert st.bot.prm.store.photo_confirmations(task["deal_id"]) == []     # (never the deal's)
    if not held:                                       # (the colour her picture shows: goes, this order's only)
        assert code not in (packet["meta"].get("photo_held") or []) and packet["meta"]["task"]["picked"] == [code]
        assert packet["platform"]["preview"]["verdict"] == "ready"
        assert packet["meta"]["photo_given"][code]["no"] == 1
        from src.prm import draft_context as bot_dc
        assert bot_dc.picked_of(packet) == [code] and bot_dc.withdrawn(packet, {}) == []   # (its own pick: never 「撤销了…」)
    else:                                              # (one her picture did not show: held for a look, said)
        assert code in packet["meta"]["photo_held"] and "picked" not in packet["meta"]["task"]
        assert "（你挑的款，她说的颜色）" in packet["meta"]["task"]["lines"][0]
