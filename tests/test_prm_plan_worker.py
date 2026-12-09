"""「大脑」试运行, the worker's side (the bot's PRM_PLAN ``shadow``, 2026-12-01; tools/claude_relay/plan_stage.py, the rules
file tools/claude_relay/plan_rules.md, worker.py ``plan_settings`` / ``do_plan_job`` / ``plan_check_line``).

The deciding step reads her whole state (the bot's masked request) and proposes a reply and at most three actions,
executing nothing.  These run the real worker against the fake DeepSeek of tests/test_prm_tasks_worker.py (on 127.0.0.1:
``task_stage.ASK_URL``, tests only) through the worker's own dispatch.  The bot's side is built elsewhere: its request
is written here by hand in the contract's shape.  Every name, account tail, order tail, waybill and line is made up.

What these cannot prove: how DeepSeek itself answers (the trial's recorded plans will show it).
"""

import json
import os
import re
import subprocess
import time

import pytest

from test_prm_worker import ROOT, worker  # noqa: F401
from test_prm_tasks_worker import KEY, FakeDeepSeek, deepseek  # noqa: F401

PLAN_KEY = "【怎么回答】只输出一个 JSON 对象"
OTHER_ID = "0123456789abcdef0123456789abcdef"       # another bot database's id (made up)
T0 = time.mktime((2026, 12, 1, 9, 30, 0, 0, 0, -1))
NOW = T0 + 120                                     # (the worker's clock in these tests: 12-01 09:32, a Tuesday)
NOW_LINE = "- 现在：12-01 09:32（周二）"
OFFERED = ["sample_order", "exclusive_link", "return_order", "send_assets", "find_account"]   # (no xhs_code)

STATE = {"mode": "copilot", "stage": "待寄出",
         "accounts": [{"platform": "dy", "tail": "0042", "from": "百应私信"}],
         "samples": [{"tail": "3141", "platform": "dy", "by": "bot", "status": "待发货", "hats": 3, "created": "11-30",
                      "shipped": None, "signed": None},
                     {"tail": "2718", "platform": "xhs", "by": "hand", "status": "已签收", "hats": 2, "created": "11-02",
                      "shipped": "11-03", "signed": "11-06"}],
         "task": {"kind": "sample_order", "state": "在准备", "missing": ["收件信息"]},
         "drafts": [{"id": 12, "what": "回复", "state": "等人批"}],
         "commissions": [{"item": "5501", "title": "测试贝雷帽", "state": "开好了"}],
         "links": [{"item": "5501", "title": "测试贝雷帽", "state": "结果不确定"}],
         "codes": [{"state": "发过了", "items": 4}],
         "returns": [{"state": "建好了"}],
         "sent": {"huopan": "11-28", "handcards": None, "site_link": "11-20"},
         "note": "老板说这位按老规矩来",
         "group": {"kind": "boss", "has_boss": True},
         "last_ours": {"at": T0 - 3600, "text": "好的老师，审核后尽快安排寄出"}}
STATE_LINES = [
    NOW_LINE,
    "- 在哪里说的：群里",
    "- 合作单的模式：副驾驶（机器人起草，运营看了再发）",
    "- 合作阶段：待寄出",
    "- 这个群：老板拉的群，老板在群里",
    "- 她的平台号：抖音，尾号 0042（百应私信）",
    "- 寄样单 尾号 3141：抖音，机器人建的，3 顶，11-30 建，现在：待发货",
    "- 寄样单 尾号 2718：小红书，手动建的，2 顶，11-02 建，现在：已签收，11-03 发出，11-06 签收",
    "- 开着的「做事」任务：寄样单，在准备，还缺：收件信息",
    "- 等着的草稿 #12：回复，等人批",
    "- 专属佣金：尾号 5501「测试贝雷帽」，开好了",
    "- 专属链接：尾号 5501「测试贝雷帽」，结果不确定",
    "- 小红书口令：发过了，4 款",
    "- 退样单：建好了",
    "- 货盘：11-28 发过",
    "- 直播手卡：机器人这里没有发过的记录",
    "- 选款链接：11-20 发过",
    "- 起草备注：老板说这位按老规矩来",
    f"- 我们最后说的一句：[{time.strftime('%m-%d %H:%M', time.localtime(T0 - 3600))}] 好的老师，审核后尽快安排寄出",
]


def request(**over) -> dict:
    """The bot's request (``meta.plan``), masked as the bot masks it: her phone a placeholder, no name of hers."""
    req = {"v": 1, "plan_id": 7, "where": "group",
           "lines": [{"at": T0, "who": "她", "text": "老师 我那个样品能加急吗 电话〈手机1〉"},
                     {"at": T0 + 60, "who": "她", "text": "周末要用"}],
           "recent": [{"at": T0 - 3600, "who": "我们", "text": "好的老师，审核后尽快安排寄出"},
                      {"at": T0 - 3500, "who": "老板", "text": "给她安排上"},
                      {"at": T0 - 3400, "who": "群成员", "text": "收到"}],
           "state": STATE, "tools": list(OFFERED), "brand": "某品牌"}
    req.update(over)
    return req


GOOD = {"read": "她在催 3141 那张寄样单快点发，周末要用", "reply": "好的老师，我让仓库尽快给您发出～",
        "actions": [], "ask_admin": "她周末要用，要不要催仓库加急发 3141 那张", "sure": "high"}
LINK = {"read": "她要专属链接", "reply": "好的稍等～",
        "actions": [{"tool": "exclusive_link", "args": {"what": "测试贝雷帽 黑色", "prefix": "【某某专属】"},
                     "why": "她要专属链接"},
                    {"tool": "find_account", "args": {"platform": "dy"}, "why": "核对她的抖音号"}],
        "ask_admin": "", "sure": "low"}


def plan_of(value) -> dict:
    return {"op": "plan", "v": 1, "plan": value}


class Client:
    def __init__(self):
        self.beats = []

    def heartbeat(self, job_id, progress=None):
        self.beats.append(progress)
        return {"cancel": False}


@pytest.fixture
def ds(deepseek, worker, monkeypatch):  # noqa: F811
    monkeypatch.setitem(FakeDeepSeek.KEYS, "plan", PLAN_KEY)
    monkeypatch.setattr(worker.plan_stage, "PLAN_TIMEOUT_SEC", 1.0)
    monkeypatch.setattr(worker.plan_stage, "clock", lambda: NOW)
    return deepseek


@pytest.fixture
def ws(tmp_path):
    folder = tmp_path / "biz"
    (folder / "kb").mkdir(parents=True)
    return folder


@pytest.fixture
def quiet(worker, monkeypatch):  # noqa: F811
    """Nothing but the one request may happen: no Claude run, no file of hers fetched, no case file, no platform
    command, no child process."""
    def never(*args, **kwargs):
        raise AssertionError("a plan job ran something it must not")
    for name in ("run_claude", "fetch_job_files", "fetch_prm_files", "ensure_case_file", "do_platform_job",
                 "platform_preview"):
        monkeypatch.setattr(worker, name, never)
    monkeypatch.setattr(worker.subprocess, "Popen", never)


def mac(tmp_path, ws, **extra) -> dict:
    key = tmp_path / "deepseek.key"
    key.write_text(KEY + "\n", encoding="utf-8")
    key.chmod(0o600)
    provider = {"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": str(key),
                "config_dir": str(tmp_path / "claude-deepseek")}
    return {"prm_workspace": str(ws), "prm_provider": provider, **extra}


def run_plan(worker, s, meta, client=None, job_id=9):  # noqa: F811
    out = worker.do_job(s, {"id": job_id, "kind": "prm", "text": "", "meta": meta}, client or Client(),
                        worker.Stopper(), ("prm",))
    return out, (json.loads(out["text"]) if out.get("ok") else None)


def plan_meta(**over) -> dict:
    return {"op": "plan", "party_id": 3, "plan": request(), **over}


# ── both sides name the same things ─────────────────────────────────────────────────────────────────────────────

def test_the_contracts_names_and_limits_are_pinned(worker):  # noqa: F811
    p = worker.plan_stage
    assert (p.PLAN_OP, p.PLAN_V) == ("plan", 1) == (worker.PLAN_OP, worker.PLAN_V)
    assert p.PLAN_TOOLS == ("sample_order", "exclusive_link", "xhs_code", "return_order", "send_assets",
                            "find_account", "platform_other", "wx_exclusive")
    assert p.PLAN_ARGS == {"sample_order": ("what", "courier"), "exclusive_link": ("what", "prefix"),
                           "xhs_code": ("what",), "return_order": ("waybills",), "send_assets": ("which",),
                           "find_account": ("platform",), "platform_other": ("what",), "wx_exclusive": ("what",)}
    assert p.ACTION_OF["platform_other"] == "cli.run"
    assert (p.READ_CHARS, p.REPLY_CHARS, p.WHY_CHARS, p.ASK_ADMIN_CHARS, p.PLAN_ACTIONS) == (60, 200, 40, 80, 3)
    assert p.ARG_CHARS["what"] == 60 and (p.WAYBILLS_MAX, p.ASSETS, p.PLATFORMS) == (
        5, ("huopan", "handcards", "site_link"), ("dy", "xhs", ""))
    assert p.SURE == ("high", "low") and p.CODES == ("model", "parse", "old", "off")
    assert (p.LINES_MAX, p.RECENT_MAX, p.LINE_CHARS) == (20, 30, 300)
    assert worker.PLAN_RULES_FILE == p.rules_path() and worker.PLAN_RULES_FILE.name == p.RULES_FILE == "plan_rules.md"
    assert worker.PLAN_RULES_FILE.parent == worker.PLAN_STAGE_FILE.parent
    assert p.problem("parse", "x") == {"op": "plan", "v": 1, "problem": "x", "code": "parse"}
    assert worker.plan_problem("off", "x") == p.problem("off", "x")
    assert p.PLAN_TOKENS > worker.task_stage.SPOT_TOKENS


# ── the request the model receives ──────────────────────────────────────────────────────────────────────────────

def test_one_request_with_the_rules_her_state_the_chat_and_the_tools(worker, ds, tmp_path, ws, quiet):  # noqa: F811
    ds.answers["plan"] = GOOD
    client = Client()
    out, answer = run_plan(worker, mac(tmp_path, ws), plan_meta(), client)
    assert out["ok"] and answer == plan_of(GOOD)
    [req] = ds.of("plan")
    assert len(ds.requests) == 1
    body = req["body"]
    assert (body["model"], body["temperature"], body["thinking"], body["max_tokens"]) == (
        "deepseek-flash", 0, {"type": "disabled"}, worker.plan_stage.PLAN_TOKENS)   # (「[1m]」 taken off)
    assert req["auth"] == f"Bearer {KEY}" and KEY not in req["text"] and KEY not in json.dumps(body)
    text = req["text"]
    rules = worker.PLAN_RULES_FILE.read_text(encoding="utf-8").strip()
    # (万能工具 off: the rules' line of its tool is not in the prompt, every other byte of the file is; 微信小店's lines
    # neither while its tool is not offered, 2026-12-09)
    off = "\n".join(line for line in rules.split("\n")
                    if not line.startswith("- platform_other") and not line.startswith("- wx_exclusive"))
    assert "【规则】\n" + off in text and "platform_other" not in text and off != rules
    assert "wx_exclusive" not in text and "微信小店" not in text
    assert text.startswith("你在帮帽子品牌 某品牌 的商务团队看微信")
    state = text.split("【她现在的情况】", 1)[1].split("\n\n", 1)[0]
    assert state.split("\n")[1:] == STATE_LINES                     # (one fact a line, in this order)
    for line in request()["lines"]:
        assert f"[{time.strftime('%m-%d %H:%M', time.localtime(line['at']))}] 她：{line['text']}" in text
    assert "群成员：收到" in text and "老板：给她安排上" in text
    assert text.index("【前面的聊天】") < text.index("【新来的话】") < text.index("【这个机器人能做的事】") < text.index(
        PLAN_KEY)
    tools = text.split("【这个机器人能做的事】", 1)[1].split("\n\n", 1)[0]
    assert [line.split("（", 1)[0] for line in tools.split("\n")[1:]] == [
        "- sample_order", "- exclusive_link", "- return_order", "- send_assets", "- find_account"]
    assert "xhs_code" not in tools
    assert '"sure": "high 或 low"' in text and "actions 最多 3 件" in text
    # (nothing of hers or ours added: no name, no phone, every number of four digits or more is the request's own)
    assert "小美" not in text and "〈手机1〉" in text and not re.search(r"1[3-9]\d{9}", text)
    given = json.dumps(request(), ensure_ascii=False) + rules
    assert all(n in given for n in re.findall(r"\d{4,}", text)), re.findall(r"\d{4,}", text)
    assert client.beats == [{"steps": 0, "doing": "想下一步", "plan": ""}]


def test_a_key_the_request_does_not_carry_is_not_printed(worker):  # noqa: F811
    """Absent: the bot knows nothing of it, so nothing is said; present and empty: the bot's record of none.  The
    time now (this computer's clock) is always the first line."""
    p = worker.plan_stage
    rules = "规则"
    bare = p.plan_prompt(request(state={}, where="nowhere"), rules, now=NOW)
    assert bare.split("【她现在的情况】", 1)[1].split("\n\n", 1)[0].split("\n")[1:] == [NOW_LINE]
    assert "没有" not in bare.split(p.STATE_HEAD, 1)[1].split(PLAN_KEY)[0]
    empty = p.plan_prompt(request(state={"accounts": [], "samples": [], "drafts": [], "commissions": [], "links": [],
                                         "codes": [], "returns": [], "sent": {"huopan": None}}, where="private"),
                          rules, now=NOW)
    state = empty.split("【她现在的情况】", 1)[1].split("\n\n", 1)[0].split("\n")[1:]
    assert state == [NOW_LINE, "- 在哪里说的：私聊", "- 她的平台号：机器人这里一个都没有", "- 寄样单：机器人这里没有她的寄样单",
                     "- 等着的草稿：没有", "- 专属佣金：机器人这里没有开过的", "- 专属链接：机器人这里没有建过的",
                     "- 小红书口令：机器人这里没有发过的", "- 退样单：机器人这里没有",
                     "- 货盘：机器人这里没有发过的记录"]
    one = p.plan_prompt(request(state={"accounts": [{"platform": "xhs", "tail": "9001"}]}), rules)
    assert "- 她的平台号：小红书，尾号 9001\n" in one and "寄样单" not in one.split("【规则】\n规则", 1)[1].split(
        "【新来的话】")[0]
    # (odd values are left out, never guessed; a line with a newline stays one line)
    odd = p.plan_prompt(request(state={"mode": "autopilot", "stage": "待\n寄出", "group": {"kind": "x"},
                                       "samples": "none", "task": [], "sent": []}), rules, now=NOW)
    facts = odd.split("【她现在的情况】", 1)[1].split("\n\n", 1)[0].split("\n")[1:]
    assert facts == [NOW_LINE, "- 在哪里说的：群里", "- 合作阶段：待 寄出"]


def test_the_time_now_is_the_workers_own_clock_with_its_weekday(worker, monkeypatch):  # noqa: F811
    p = worker.plan_stage
    days = [time.mktime((2026, 11, d, 23, 59, 0, 0, 0, -1)) for d in range(23, 30)]      # (11-23 is a Monday)
    assert [p.now_line(t) for t in days] == [f"现在：11-{d} 23:59（周{w}）" for d, w in zip(range(23, 30), "一二三四五六日")]
    monkeypatch.setattr(p, "clock", lambda: NOW)
    assert p.now_line() == NOW_LINE[2:] and NOW_LINE in p.plan_prompt(request(), "规则")
    assert p.plan_prompt(request(), "规则", now=days[0]).count("- 现在：11-23 23:59（周一）\n") == 1


# ── the op is announced (contract amendment 2) ──────────────────────────────────────────────────────────────────

def _asks(worker, monkeypatch, s, kinds):  # noqa: F811
    """The headers of one GET /relay/next of a worker doing ``kinds``."""
    seen = []
    client = worker.RelayClient("http://127.0.0.1:9", "t" * 32)
    monkeypatch.setattr(client, "_call", lambda method, path, body=None, timeout=15, headers=None: (
        seen.append((method, path.split("?")[0], headers)) or (204, None)))
    client.next_job(0, s, kinds)
    [(method, path, headers)] = seen
    assert (method, path) == ("GET", "/relay/next")
    return headers


def test_a_worker_serving_prm_jobs_announces_the_plan_op_and_no_other_does(worker, tmp_path, ws, monkeypatch):  # noqa
    """(2026-12-02: with it the op ``route`` of 对接人的私聊, the bot's PRM_STAFF_CHAT: plan_stage.py has both)"""
    s = mac(tmp_path, ws)
    prm = _asks(worker, monkeypatch, s, ("prm",))
    assert prm["X-Relay-Ops"] == "plan,route" and prm["X-Relay-Kinds"] == "prm"
    both = _asks(worker, monkeypatch, s, ("admin", "prm"))
    assert both["X-Relay-Ops"] == "plan,route" and both["X-Relay-Kinds"] == "admin,prm"
    admin = _asks(worker, monkeypatch, s, ("admin",))                    # (an admin-only worker: no such header)
    assert "X-Relay-Ops" not in admin and admin["X-Relay-Kinds"] == "admin"
    nowhere = _asks(worker, monkeypatch, {**s, "prm_workspace": ""}, ("admin", "prm"))   # (no usable workspace)
    assert "X-Relay-Ops" not in nowhere and nowhere["X-Relay-Kinds"] == "admin"
    monkeypatch.setattr(worker, "plan_stage", None)                     # (a worker without the module)
    assert "X-Relay-Ops" not in _asks(worker, monkeypatch, s, ("prm",))
    assert worker.worker_ops(s, ("prm",)) == []


def test_the_lines_are_the_newest_twenty_cut_and_without_an_unknown_speaker(worker):  # noqa: F811
    p = worker.plan_stage
    many = [{"at": T0 + n, "who": "她", "text": f"第{n}句"} for n in range(25)]
    many.append({"at": T0 + 30, "who": "路人", "text": "不该出现"})
    many.append({"at": T0 + 31, "who": "她那边", "text": "长" * 500})
    req, _ = p.clean_request(request(lines=many, tools=["xhs_code", "nonsense", "sample_order", "xhs_code"]))
    assert len(req["lines"]) == 20 and req["lines"][-1]["text"] == "长" * 300
    assert "不该出现" not in json.dumps(req, ensure_ascii=False) and req["lines"][0]["text"] == "第6句"
    assert req["tools"] == ["sample_order", "xhs_code"]
    assert p.clean_request(request(recent=[{"at": T0, "who": "我们", "text": "x"}] * 40))[0]["recent"] == [
        {"at": T0, "who": "我们", "text": "x"}] * 30


def test_the_model_is_plan_model_or_the_providers_drafting_one_never_the_small_one(worker, ds, tmp_path, ws):  # noqa
    ds.answers["plan"] = GOOD
    s = mac(tmp_path, ws)
    s["prm_provider"].update(model="deepseek-big", small_model="deepseek-small")
    run_plan(worker, s, plan_meta())
    run_plan(worker, {**s, "plan": {"model": "deepseek-other[1m]"}}, plan_meta())
    run_plan(worker, {**s, "plan": {"model": "  "}}, plan_meta())
    assert [r["body"]["model"] for r in ds.of("plan")] == ["deepseek-big", "deepseek-other", "deepseek-big"]


# ── the answer, strictly ────────────────────────────────────────────────────────────────────────────────────────

def _five(tool="sample_order"):
    return [{"tool": tool, "args": {"what": f"第{n}款"}, "why": "她要"} for n in range(5)]


@pytest.mark.parametrize("said, expected", [
    (json.dumps(GOOD, ensure_ascii=False), plan_of(GOOD)),
    (json.dumps(LINK, ensure_ascii=False), plan_of(LINK)),
    ("```json\n" + json.dumps(GOOD, ensure_ascii=False) + "\n```", plan_of(GOOD)),
    ("好的，这是我的判断：\n" + json.dumps(GOOD, ensure_ascii=False) + "\n就这样", plan_of(GOOD)),
    (json.dumps({"op": "plan", "v": 1, "plan": GOOD}, ensure_ascii=False), plan_of(GOOD)),
    # extra keys: dropped at every level
    (json.dumps({**LINK, "mood": "开心", "plan_id": 99, "actions": [
        {**LINK["actions"][0], "price": "99", "args": {**LINK["actions"][0]["args"], "uid": "12345678", "price": "9"}},
        {**LINK["actions"][1], "args": {"platform": "dy", "account": "abcd1234"}}]}, ensure_ascii=False),
     plan_of(LINK)),
    # too many actions: three kept; an unknown tool, a tool not offered, an action that is no object: dropped
    (json.dumps({**GOOD, "actions": [{"tool": "make_coffee", "args": {}}, {"tool": "xhs_code", "args": {"what": "x"}},
                                     "sample_order", *_five()]}, ensure_ascii=False),
     plan_of({**GOOD, "actions": [{"tool": "sample_order", "args": {"what": f"第{n}款"}, "why": "她要"}
                                  for n in range(3)]})),
    # wrong sure: low; its case and spaces aside
    (json.dumps({**GOOD, "sure": "maybe"}, ensure_ascii=False), plan_of({**GOOD, "sure": "low"})),
    (json.dumps({**GOOD, "sure": True}, ensure_ascii=False), plan_of({**GOOD, "sure": "low"})),
    (json.dumps({k: v for k, v in GOOD.items() if k != "sure"}, ensure_ascii=False), plan_of({**GOOD, "sure": "low"})),
    (json.dumps({**GOOD, "sure": " HIGH "}, ensure_ascii=False), plan_of(GOOD)),
    # absent reply / ask_admin / actions: empty
    (json.dumps({"read": "她只是道谢"}, ensure_ascii=False),
     plan_of({"read": "她只是道谢", "reply": "", "actions": [], "ask_admin": "", "sure": "low"})),
])
def test_an_answer_is_read_into_the_contracts_shape(worker, said, expected):  # noqa: F811
    assert worker.plan_stage.read_answer(said, request()) == expected


def test_over_long_fields_are_cut_and_args_kept_to_the_whitelist(worker):  # noqa: F811
    p = worker.plan_stage
    said = {"read": "读" * 100, "reply": "好" * 300, "ask_admin": "问" * 100, "sure": "high", "actions": [
        {"tool": "sample_order", "args": {"what": "款" * 100, "courier": "顺丰" * 10}, "why": "因" * 50},
        {"tool": "return_order", "args": {"waybills": [f"SF{n:013d}{'0' * 40}" for n in range(7)] + [5, ""]}},
        {"tool": "send_assets", "args": {"which": " HuoPan "}, "why": 7}]}
    plan = p.read_answer(json.dumps(said, ensure_ascii=False), request())["plan"]
    assert (plan["read"], plan["reply"], plan["ask_admin"]) == ("读" * 60, "好" * 200, "问" * 80)
    assert plan["actions"][0] == {"tool": "sample_order", "args": {"what": "款" * 60, "courier": "顺丰" * 5},
                                  "why": "因" * 40}
    bills = plan["actions"][1]["args"]["waybills"]
    assert len(bills) == 5 and all(len(b) == 40 and b.startswith("SF") for b in bills)
    assert plan["actions"][2] == {"tool": "send_assets", "args": {"which": "huopan"}, "why": ""}
    odd = {"read": "x", "actions": [
        {"tool": "send_assets", "args": {"which": "货盘"}}, {"tool": "find_account", "args": {"platform": "douyin"}},
        {"tool": "exclusive_link", "args": {"what": ["a", "b"], "prefix": "【" + "专" * 30 + "】"}},
        {"tool": "return_order", "args": {"waybills": "SF0000000000001"}}]}
    plan = p.read_answer(json.dumps(odd, ensure_ascii=False), request())["plan"]
    assert [a["args"] for a in plan["actions"]] == [{}, {}, {"prefix": "【" + "专" * 19}]   # (three at most)
    two = p.read_answer(json.dumps({"read": "x", "reply": "好的老师\r\n\n 我这边确认下～ "}, ensure_ascii=False),
                        request())["plan"]
    assert two["reply"] == "好的老师\n我这边确认下～"                  # (her two short lines kept, nothing else)


@pytest.mark.parametrize("said", [
    "好的，我觉得应该先回她一句", "", "[]", "null", json.dumps(["read"]),
    json.dumps({"reply": "好的"}, ensure_ascii=False),                       # (no read)
    json.dumps({"read": "  "}, ensure_ascii=False),
    json.dumps({"read": 5}, ensure_ascii=False),
    json.dumps({"read": "x", "reply": 5}, ensure_ascii=False),
    json.dumps({"read": "x", "ask_admin": ["问"]}, ensure_ascii=False),
    json.dumps({"read": "x", "actions": "sample_order"}, ensure_ascii=False),
    json.dumps({"read": "x", "actions": {"tool": "sample_order"}}, ensure_ascii=False),
    '{"read": "x", "actions": [',
])
def test_an_answer_of_another_shape_is_a_parse_problem_never_a_guessed_plan(worker, said):  # noqa: F811
    answer = worker.plan_stage.read_answer(said, request())
    assert answer["code"] == "parse" and set(answer) == {"op", "v", "problem", "code"}
    assert answer["problem"] in (worker.plan_stage.NOT_JSON, worker.plan_stage.NOT_SHAPE)


@pytest.mark.parametrize("answer, code, words", [
    ("好的我觉得要寄样", "parse", "不是要的 JSON"),
    ({"reply": "好的"}, "parse", "缺了 read"),
    (500, "model", "DeepSeek 没答上来（HTTP 500）"),
    ("slow", "model", "DeepSeek 没答上来（超时）"),
])
def test_the_job_answers_a_problem_for_a_bad_answer_an_http_error_or_a_timeout(worker, ds, tmp_path, ws, caplog,  # noqa
                                                                             answer, code, words):
    ds.answers["plan"] = answer
    with caplog.at_level("INFO"):
        out, got = run_plan(worker, mac(tmp_path, ws), plan_meta())
    assert out["ok"] and got == {"op": "plan", "v": 1, "problem": got["problem"], "code": code}
    assert words in got["problem"] and len(ds.of("plan")) == 1
    assert "加急" not in caplog.text and "要寄样" not in caplog.text and f"no plan, {code}" in caplog.text


def test_the_log_has_counts_and_tools_never_words(worker, ds, tmp_path, ws, caplog):  # noqa: F811
    ds.answers["plan"] = LINK
    with caplog.at_level("INFO"):
        run_plan(worker, mac(tmp_path, ws), plan_meta())
    line = [r.getMessage() for r in caplog.records if "#9 plan" in r.getMessage()][-1]
    assert line == "#9 plan (party 3, 2 line(s)): exclusive_link, find_account, sure low"
    for words in ("加急", "周末", "专属链接", "好的稍等", "测试贝雷帽", "某某专属"):
        assert words not in caplog.text


# ── the job: dispatch, party, prm_db_check, set-up ──────────────────────────────────────────────────────────────

def test_a_job_without_her_party_id_is_an_old_problem_and_nothing_is_asked(worker, ds, tmp_path, ws, quiet):  # noqa
    meta = plan_meta()
    meta.pop("party_id")
    out, answer = run_plan(worker, mac(tmp_path, ws), meta)
    assert out["ok"] and answer == {"op": "plan", "v": 1, "problem": worker.PLAN_NO_PARTY, "code": "old"}
    for odd in ("", None, "三"):
        assert run_plan(worker, mac(tmp_path, ws), plan_meta(party_id=odd))[1]["code"] == "old"
    assert ds.requests == []


@pytest.mark.parametrize("plan, words", [
    ({**request(), "v": 2}, "第 2 版"), ({**request(), "v": "1"}, "不对"), ("看看", "不对"), (None, "不对"),
    (request(lines=[]), "没有她的话"), (request(lines=[{"at": T0, "who": "我们", "text": "x"}]), "没有她的话"),
])
def test_a_request_this_worker_cannot_read_is_an_old_problem_and_nothing_is_asked(worker, ds, tmp_path, ws,  # noqa
                                                                                plan, words):
    out, answer = run_plan(worker, mac(tmp_path, ws), plan_meta(plan=plan))
    assert out["ok"] and answer["code"] == "old" and words in answer["problem"]
    assert ds.requests == []


def test_another_bot_databases_job_is_refused_before_anything(worker, ds, tmp_path, ws, quiet):  # noqa: F811
    """Behind ``prm_db_check`` as a draft is: another database's case files refuse it (the job fails as every prm
    job does then, no model asked); the bot's own, or a folder it may adopt, go on."""
    ds.answers["plan"] = GOOD
    s = mac(tmp_path, ws)
    (ws / worker.PRM_DB_MARKER).write_text(OTHER_ID, encoding="utf-8")
    mine = {worker.PRM_DB_KEY: {"id": "f" * 32, "max_party": 5}}
    out = worker.do_job(s, {"id": 9, "kind": "prm", "text": "", "meta": {**plan_meta(), **mine}}, Client(),
                        worker.Stopper(), ("prm",))
    assert out == {"ok": False, "text": "", "error": worker.PRM_DB_REFUSED + worker.PRM_DB_MISMATCH, "duration_s": 0}
    assert ds.requests == []
    worker.write_prm_db_marker(ws, "f" * 32)
    assert run_plan(worker, s, {**plan_meta(), **mine})[1] == plan_of(GOOD)
    (ws / worker.PRM_DB_MARKER).unlink()                             # (no marker yet: adopted, as for a draft)
    assert run_plan(worker, s, {**plan_meta(), **mine})[1] == plan_of(GOOD)
    assert (ws / worker.PRM_DB_MARKER).exists() and len(ds.of("plan")) == 2
    assert not (ws / "deals" / "3.md").exists()                      # (no case file made for a plan)


def test_a_job_with_files_fetches_none_of_them(worker, ds, tmp_path, ws, quiet):  # noqa: F811
    ds.answers["plan"] = GOOD
    job = {"id": 9, "kind": "prm", "text": "", "meta": plan_meta(),
           "files": [{"name": "图片-1.jpg", "size": 10, "url": "/relay/files/1"}]}
    out = worker.do_job(mac(tmp_path, ws), job, Client(), worker.Stopper(), ("prm",))
    assert json.loads(out["text"]) == plan_of(GOOD) and not (ws / "inbox" / "job-9").exists()


def test_a_missing_or_empty_rules_file_is_an_off_problem(worker, ds, tmp_path, ws, monkeypatch, quiet):  # noqa: F811
    monkeypatch.setattr(worker, "PLAN_RULES_FILE", tmp_path / "plan_rules.md")
    out, answer = run_plan(worker, mac(tmp_path, ws), plan_meta())
    assert out["ok"] and answer["code"] == "off" and answer["problem"] == (
        worker.PLAN_NOT_READY + f"规则文件 {tmp_path / 'plan_rules.md'} 没找到")
    (tmp_path / "plan_rules.md").write_text(" \n", encoding="utf-8")
    assert run_plan(worker, mac(tmp_path, ws), plan_meta())[1]["problem"].endswith("是空的")
    assert ds.requests == []
    assert worker.plan_check_line(mac(tmp_path, ws)).endswith(f"not available: 规则文件 {tmp_path / 'plan_rules.md'} 是空的")


@pytest.mark.parametrize("change, words", [
    ({"prm_provider": None}, "prm_provider 没打开"),
    ({"prm_provider": {"enabled": False}}, "prm_provider 没打开"),
    ({"prm_provider": {"enabled": True, "base_url": "ftp://x"}}, "prm_provider 没配好"),
    ({"prm_provider": {"enabled": True, "base_url": "https://api.example.com/anthropic", "key_file": "/k"}},
     "不是 api.deepseek.com"),
    ({"prm_provider": {"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": "/no/such.key"}},
     "/no/such.key"),
    ({"plan": {"model": "坏 名字"}}, "plan.model 不像模型名"),
    ({"plan": {"model": 5}}, "plan.model 要写模型名"),
])
def test_a_worker_whose_provider_cannot_be_used_answers_off_in_one_sentence(worker, ds, tmp_path, ws, change,  # noqa
                                                                          words):
    s = mac(tmp_path, ws)
    for key, value in change.items():
        if value is None:
            s.pop(key)
        else:
            s[key] = value
    out, answer = run_plan(worker, s, plan_meta())
    assert out["ok"] and answer["code"] == "off" and answer["problem"].startswith(worker.PLAN_NOT_READY)
    assert words in answer["problem"] and KEY not in answer["problem"] and "\n" not in answer["problem"]
    assert ds.requests == []
    line = worker.plan_check_line(s)
    assert line.startswith("plan (PRM_PLAN 大脑, op plan): not available: ") and words in line


def test_a_worker_without_the_module_answers_off(worker, ds, tmp_path, ws, monkeypatch):  # noqa: F811
    monkeypatch.setattr(worker, "plan_stage", None)
    out, answer = run_plan(worker, mac(tmp_path, ws), plan_meta())
    assert answer == {"op": "plan", "v": 1, "code": "off",
                      "problem": worker.PLAN_NOT_READY + f"{worker.PLAN_STAGE_FILE} 没加载"}
    assert ds.requests == []


def test_the_check_line_says_whether_plan_jobs_can_run(worker, tmp_path, ws):  # noqa: F811
    s = mac(tmp_path, ws)
    line = worker.plan_check_line(s)
    assert line == ("plan (PRM_PLAN 大脑, op plan): available: DeepSeek deepseek-flash (from prm_provider.model) at "
                    f"https://api.deepseek.com/chat/completions (key file found); rules {worker.PLAN_RULES_FILE} "
                    f"({len(worker.PLAN_RULES_FILE.read_text(encoding='utf-8').strip())} chars); proposes a reply and "
                    "actions, executes nothing")
    assert KEY not in line
    assert "deepseek-other (from plan.model)" in worker.plan_check_line({**s, "plan": {"model": "deepseek-other"}})
    source = (ROOT / "tools/claude_relay/worker.py").read_text(encoding="utf-8")
    assert "        print(tasks_check_line(settings))\n        print(plan_check_line(settings))\n" in source


# ── the rules file ──────────────────────────────────────────────────────────────────────────────────────────────

def test_the_rules_file_says_each_tool_the_cases_that_went_wrong_and_the_wording(worker):  # noqa: F811
    rules = worker.PLAN_RULES_FILE.read_text(encoding="utf-8")
    for tool in worker.plan_stage.PLAN_TOOLS:
        assert f"- {tool} " in rules, tool
    for words in ("催发货", "加急", "寄快一点", "物流到哪了", "单号发我", "还没签收", "「收到了」「谢谢」「好的」", "7 天内",
                  "等着的草稿", "开着的「做事」任务", "投诉", "人工接管", "暂停", "运营在亲自跟她", "「老师」「您」",
                  "不用「！」", "不用表情", "最多问一个问题", "不说库存", "重拍", "不报佣金比例", "运单号、日期、价格",
                  "什么都不执行", 'sure "low"', "ask_admin", "find_account"):
        assert words in rules, words
    assert not re.search(r"\d{3,}|¥|元|%|％", rules)                  # (no prices, no numbers of anything real)
    assert "ACE7CN" not in rules


# ── the system Python 3.9 ───────────────────────────────────────────────────────────────────────────────────────

def test_the_plan_stage_runs_on_the_system_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'tools/claude_relay/plan_stage.py')!r})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"req = json.loads({json.dumps(request(), ensure_ascii=True)!r})\n"
        f"good = {json.dumps(json.dumps(GOOD, ensure_ascii=True))}\n"
        "rules, why = p.read_rules()\n"
        "assert rules and not why, why\n"
        "text = p.plan_prompt(req, rules)\n"
        "assert p.rules_for(rules, req['tools']) in text and '\\u5468\\u672b\\u8981\\u7528' in text and '- xhs_code\\uff08' not in text\n"
        "assert '- sample_order\\uff08' in text\n"
        "assert p.read_answer(good, req)['plan']['sure'] == 'high'\n"
        "assert p.read_answer('```json\\n' + good + '\\n```', req)['plan']['sure'] == 'high'\n"
        "assert p.read_answer('no', req)['code'] == 'parse'\n"
        "seen = []\n"
        "def ask(asker, content, max_tokens, timeout):\n"
        "    seen.append((asker['model'], max_tokens, timeout, content == text))\n"
        "    return good, ''\n"
        "asker = {'host': 'api.deepseek.com', 'model': 'm', 'key': 'k' * 20, 'label': 'DeepSeek'}\n"
        "assert p.decide(asker, req, rules, ask=ask)['plan']['read']\n"
        "assert seen == [('m', p.PLAN_TOKENS, p.PLAN_TIMEOUT_SEC, True)], seen\n"
        "assert p.decide(asker, req, rules, ask=lambda *a: (None, 'x'))['code'] == 'model'\n"
        "assert p.decide(asker, dict(req, v=2), rules, ask=ask)['code'] == 'old' and len(seen) == 1\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run_ = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path,
                          env=env)
    assert run_.returncode == 0, run_.stderr
    assert run_.stdout.startswith("ok")
