"""我们自己的退样地址 (2026-12-08, no switch: a wrong reading fixed; tools/claude_relay/task_stage.py
``our_return_address`` / ``carries_ours`` / ``waybills_typed`` / ``ours_receiver``, plan_stage.py ``settle_ours``,
worker.py ``return_address``, src/prm/plan.py ``_keep_addr`` / ``_with_addr``, src/prm/retention.py ``address_spans``).

The real case (shapes only): a creator's agency wrote in her group a photo of the hats, then a line with OUR OWN return
address (the kb's §6 「样品要退回吗」) and an SF waybill.  The brain read the address as her receiver (sample_order), 「做事」
took it as the receiver.  Now the worker knows the address from the kb; a line of hers / her side's that carries it is
marked for the brain, is never a receiver, opens no sample order, and with a waybill of her side's is a return_order
whatever the model said.  Every name, number, address and waybill here is made up.
"""

import json
import time
from types import SimpleNamespace

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, draft  # noqa: F401
from test_prm_worker import worker  # noqa: F401
from test_prm_tasks_worker import KEY, REC, FakeDeepSeek, catalogue, deepseek, extract  # noqa: F401

from src.prm import plan as pl
from src.prm import retention
from src.prm import tasks as ts
from src.prm.service import SETTLE_SEC
from src.relay.service import job_meta

OURS_NAME, OURS_PHONE = "测试仓管", "13900000000"
OURS_ADDRESS = "广东省测试市某某镇样品路18号A栋2楼"
KB = ("# 合作政策\n\n## 5. 佣金\n佣金照规矩。\n\n## 6. 样品要退回吗\n要的，用完寄回（顺丰到付）：\n"
      f"收件人：{OURS_NAME}，电话：{OURS_PHONE}，地址：{OURS_ADDRESS}\n寄出后把运单号发给我们。\n\n"
      "## 7. 别的\n地址：广东省测试市别的镇别的路1号\n")
WAYBILL = "SF1234567890123"
OURS_LINE = f"收件人：{OURS_NAME}，电话：{OURS_PHONE}，地址：{OURS_ADDRESS}"
T0 = time.mktime((2026, 12, 8, 15, 43, 0, 0, 0, -1))


def ours(worker):  # noqa: F811
    return worker.task_stage.our_return_address([KB])


# ── the address, the street, the waybills (task_stage) ───────────────────────────────────────────────────────────

def test_our_return_address_is_read_from_the_kbs_return_section(worker):  # noqa: F811
    t = worker.task_stage
    got = t.our_return_address([KB])
    assert got == {"name": OURS_NAME, "phone": OURS_PHONE, "address": OURS_ADDRESS, "street": "某某镇样品路18号a栋2楼"}
    # (another kb file first, a bold heading, a reworded section that still says 退样: found all the same)
    assert t.our_return_address(["# 常见问答\n地址：别处", KB])["address"] == OURS_ADDRESS
    assert t.our_return_address([f"**6. 退样**\n收件人：{OURS_NAME}，地址：{OURS_ADDRESS}\n**7. 别的**\n"])["street"] \
        == got["street"]


@pytest.mark.parametrize("kb", [
    "# 合作政策\n## 6. 寄样\n地址：广东省测试市某某镇样品路18号A栋2楼",          # (no section about sending back)
    "# 合作政策\n## 6. 样品要退回吗\n要的，寄回给运营。\n## 7. 别的\n地址：广东省测试市某某镇样品路18号",  # (no address in it)
    "# 合作政策\n## 6. 样品要退回吗\n地址：广东省测试市样品路1号",          # (a street too short to go by)
    "", "随便写的"])
def test_a_kb_without_the_section_or_an_address_knows_none(worker, kb):  # noqa: F811
    assert worker.task_stage.our_return_address([kb]) is None
    assert worker.task_stage.our_return_address([]) is None


@pytest.mark.parametrize("line, hit", [
    (OURS_LINE, True),
    (f"{OURS_NAME} 〈手机1〉 测试市某某镇样品路18号A栋2楼", True),                 # (no province, the phone a placeholder)
    ("某某镇 样品路 18 号 Ａ栋 2 楼", True),                                     # (spaces, full-width)
    ("寄到：某某镇样品路18号（A栋）", True),                                     # (the building left out)
    ("广东省测试市某某镇样品路20号", False),                                      # (a neighbour on the same road)
    ("某某镇样品路18号", True),
    ("样品路18号", False),                                                       # (too little of it)
    ("收件人：小美，地址：广东省测试市某某镇花园路3号", False),
    ("老师，样品我们寄回了", False)])
def test_a_line_carries_our_address_by_its_street_never_a_neighbours(worker, line, hit):  # noqa: F811
    assert worker.task_stage.carries_ours(line, ours(worker)) is hit
    assert worker.task_stage.carries_ours(line, None) is False


def test_the_waybill_like_numbers_of_a_line(worker):  # noqa: F811
    t = worker.task_stage
    assert t.waybills_typed(WAYBILL) == [WAYBILL] and t.waybills_typed(f"顺丰 {WAYBILL}") == [WAYBILL]
    assert t.waybills_typed("773012345678901") == ["773012345678901"]           # (a bare number of a waybill's shape)
    assert t.waybills_typed("运单号：ZT0000000001234") == ["ZT0000000001234"]
    for none in ("订单号 773012345678901", "13812345678", "〈手机1〉", "老师收到了", "2026-12-08 15:44"):
        assert t.waybills_typed(none) == [], none


def test_the_note_and_the_tools_are_the_same_on_both_stages(worker):  # noqa: F811
    assert worker.task_stage.OURS_NOTE == worker.plan_stage.OURS_NOTE
    assert pl.ADDR_KEY == "addr"


# ── the brain (plan_stage) ───────────────────────────────────────────────────────────────────────────────────────

def request(**over) -> dict:
    """The bot's request of the real case: her side's photo, our address (masked as the bot masks it, its street apart
    under ADDR_KEY), the waybill."""
    req = {"v": 1, "plan_id": 7, "where": "group",
           "lines": [{"at": T0, "who": "她那边", "text": "[图片]"},
                     {"at": T0 + 60, "who": "她那边", "text": f"收件人：{OURS_NAME}，电话：〈手机1〉，地址：广东省测试市（详细地址已清除）",
                      "addr": [OURS_ADDRESS]},
                     {"at": T0 + 61, "who": "她那边", "text": WAYBILL}],
           "state": {"mode": "copilot", "samples": [{"tail": "3141", "platform": "self", "by": "bot", "hats": 13,
                                                     "status": "已签收"}]},
           "tools": ["sample_order", "exclusive_link", "xhs_code", "return_order", "send_assets", "find_account"],
           "brand": ""}
    req.update(over)
    return req


WRONG = {"read": "她那边发了图和收件人，要按图寄样", "reply": "款式我确认下，样品这边给您安排",
         "actions": [{"tool": "sample_order", "args": {"what": "她发来的图片那款，按图安排", "courier": ""}, "why": "图和收件人"},
                     {"tool": "find_account", "args": {"platform": ""}, "why": "建单要她的号"}],
         "ask_admin": "", "sure": "high"}


def decide(worker, req, answer, ours_=None, seen=None):  # noqa: F811
    def ask(asker, content, max_tokens, timeout):
        if seen is not None:
            seen.append(content)
        return json.dumps(answer, ensure_ascii=False), ""
    return worker.plan_stage.decide({"host": "h", "model": "m", "key": "k"}, req, "规则", ask=ask, now=T0 + 120,
                                    **({"ours": ours_} if ours_ is not None else {}))


def test_the_real_case_is_a_return_whatever_the_model_said(worker):  # noqa: F811
    p = worker.plan_stage
    seen: list = []
    got = decide(worker, request(), WRONG, ours(worker), seen)["plan"]
    assert got == {"read": p.OURS_READ, "reply": "", "ask_admin": "", "sure": "high",
                   "actions": [{"tool": "return_order", "args": {"waybills": [WAYBILL]}, "why": p.OURS_WHY},
                               WRONG["actions"][1]]}
    [prompt] = seen
    assert f"她那边：收件人：{OURS_NAME}，电话：〈手机1〉，地址：广东省测试市（详细地址已清除）{p.OURS_NOTE}" in prompt
    assert "样品路" not in prompt and p.OURS_NOTE not in prompt.split(WAYBILL)[1]      # (the street never shown)
    # (the model asking the admin, unsure, or writing a return_order of its own: the same return)
    for odd in ({"sure": "low", "ask_admin": "要不要寄样"}, {"actions": [{"tool": "return_order", "args": {"waybills": []},
                                                                         "why": "x"}]}):
        assert decide(worker, request(), {**WRONG, **odd}, ours(worker))["plan"]["actions"][0] == {
            "tool": "return_order", "args": {"waybills": [WAYBILL]}, "why": p.OURS_WHY}


def test_our_address_without_a_waybill_only_never_starts_a_sample_order(worker):  # noqa: F811
    req = request(lines=request()["lines"][:2])
    got = decide(worker, req, WRONG, ours(worker))["plan"]
    assert got == {**WRONG, "actions": [WRONG["actions"][1]]}
    # (a waybill of the boss's is no return of hers; return_order not offered: nothing forced)
    boss = request(lines=[*req["lines"], {"at": T0 + 61, "who": "老板", "text": WAYBILL}])
    assert decide(worker, boss, WRONG, ours(worker))["plan"]["actions"] == [WRONG["actions"][1]]
    none = request(tools=["sample_order", "find_account"])
    assert decide(worker, none, WRONG, ours(worker))["plan"]["actions"] == [WRONG["actions"][1]]


def test_unknown_address_or_none_in_her_lines_the_prompt_and_the_plan_are_as_before(worker):  # noqa: F811
    plain = request()
    bare = json.loads(json.dumps(plain))
    del bare["lines"][1]["addr"]                                                         # (the request of before)
    before, now_, other = [], [], []
    assert decide(worker, bare, WRONG, None, before)["plan"] == WRONG
    assert decide(worker, plain, WRONG, None, now_)["plan"] == WRONG                     # (no address known)
    other_kb = worker.task_stage.our_return_address([KB.replace("样品路18号", "仓库路99号")])
    assert decide(worker, plain, WRONG, other_kb, other)["plan"] == WRONG                # (another address)
    assert before[0] == now_[0] == other[0]                                              # (byte for byte)


def test_the_plan_job_reads_the_kb_at_each_job(worker, tmp_path, monkeypatch):  # noqa: F811
    ws = tmp_path / "biz"
    (ws / "kb").mkdir(parents=True)
    s = {"prm_workspace": str(ws)}
    assert worker.return_address(s) is None and "not found" in worker.return_address_line(s)
    (ws / "kb" / "合作政策.md").write_text(KB, encoding="utf-8")
    assert worker.return_address(s)["street"] == ours(worker)["street"]
    line = worker.return_address_line(s)
    assert "found" in line and "样品路" not in line and OURS_PHONE not in line and OURS_NAME not in line
    assert worker.return_address({}) is None


# ── 认事 and 做事 (task_stage) ────────────────────────────────────────────────────────────────────────────────────

def test_spot_never_opens_a_sample_order_on_our_address(worker, deepseek):  # noqa: F811
    t = worker.task_stage
    deepseek.answers["spot"] = {"tasks": [{"kind": "sample_order", "who": "她那边", "asked": "按图寄样", "quote": "收件人"},
                                          {"kind": "return_order", "who": "她那边", "asked": "退样", "quote": WAYBILL}]}
    asker = {"host": "api.deepseek.com", "model": "m", "key": KEY}
    lines = [{"at": T0, "who": "her_side", "text": "[图片]", "new": True},
             {"at": T0 + 60, "who": "her_side", "text": OURS_LINE.replace(OURS_PHONE, "〈手机1〉"), "new": True},
             {"at": T0 + 61, "who": "her_side", "text": WAYBILL, "new": True}]
    got = t.spot(asker, lines, ours=ours(worker))
    assert [x["kind"] for x in got["tasks"]] == ["return_order"]
    assert t.OURS_NOTE in deepseek.requests[-1]["text"]
    plain = t.spot(asker, lines)                                                         # (not known: as before)
    assert [x["kind"] for x in plain["tasks"]] == ["sample_order", "return_order"]
    assert t.OURS_NOTE not in deepseek.requests[-1]["text"]
    before = t.spot(asker, lines, ours=t.our_return_address([KB.replace("样品路18号", "仓库路99号")]))
    assert deepseek.requests[-1]["text"] == deepseek.requests[-2]["text"] and len(before["tasks"]) == 2


def prepared(worker, lines, *, fields, extra=None, ours_=None):  # noqa: F811
    t = worker.task_stage
    real = t.extract
    t.extract = lambda asker, ls: (extract(**fields), True)
    try:
        return t.prepare({"lines": lines, "answered": {"added": ["A7269901001A-F"]},
                          "deal_accounts": [{"platform": "DY", "account": "test_daren_01", "uid": "", "source": "deal"}],
                          **(extra or {})},
                         asker={"host": "h", "model": "m", "key": "k"}, find=lambda searches: {"searches": []},
                         photos=[], sure=lambda e: True, sure_codes=lambda e: [], pick=None, picture_url=None,
                         cat=catalogue(worker), couriers=["ZTO"], **({"ours": ours_} if ours_ is not None else {}))
    finally:
        t.extract = real


def test_do_shi_never_takes_our_address_as_her_receiver(worker):  # noqa: F811
    t = worker.task_stage
    line = OURS_LINE.replace(OURS_PHONE, "〈手机1〉")
    lines = [{"at": 1, "who": "her_side", "text": "老师再寄这顶"}, {"at": 2, "who": "her_side", "text": line}]
    rec = {"name": OURS_NAME, "phone": "〈手机1〉", "province": "广东省", "city": "测试市", "district": "某某镇",
           "address": "样品路18号A栋2楼", "line": "收件人：测试仓管"}
    last = {"name": "王小美", "phone": "〈手机2〉", "province": "广东省", "city": "佛山市", "district": "南海区",
            "address": "某某路100号1栋101"}
    before = prepared(worker, lines, fields={"receiver": rec})
    assert before["action"]["receiver"]["address"] == "样品路18号A栋2楼"                # (as it was: taken)
    got = prepared(worker, lines, fields={"receiver": rec}, extra={"last_receiver": last}, ours_=ours(worker))
    assert got["action"] is None and "receiver" in got["gaps"] and t.OURS_RECEIVER_NOTE in got["notes"]
    assert "receiver_reused" not in got                                                  # (her last one not reused)
    # (the extraction wrote the street only: the line it came from tells)
    only = prepared(worker, lines, fields={"receiver": {**rec, "province": "", "city": "", "district": ""}},
                    ours_=ours(worker))
    assert only["action"] is None and t.OURS_RECEIVER_NOTE in only["notes"]
    # (her own receiver is hers, our address known or not)
    mine = prepared(worker, [{"at": 1, "who": "her", "text": "收件人 王小美 〈手机1〉 广东省 佛山市 南海区 某某路100号1栋101"}],
                    fields={"receiver": REC}, ours_=ours(worker))
    assert mine["action"]["receiver"]["address"] == REC["address"] and t.OURS_RECEIVER_NOTE not in mine["notes"]


# ── the bot (src/prm/plan.py) ─────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def clock():
    return Clock(T0)


def make(clock, tmp_path, mode="on", **prm):
    prm.setdefault("prm_holding_min", 0)
    b = Bot(clock, tmp_path, prm_plan=mode, **prm)
    b.prm.register(CREATOR, "小美", "测试达人")
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def tick(b, secs=SETTLE_SEC + 2):
    b.clock.now += secs
    b.relay.note_worker(None, kinds=("prm",), ops=("plan",))
    b.prm.plan._last = 0.0
    b.prm.tasks._last = 0.0
    b.prm.tick()


def test_the_street_goes_with_its_line_to_the_worker_only(clock, tmp_path):
    b = make(clock, tmp_path, mode="shadow")
    try:
        b.prm.handle(b.msg("老师样品寄回去"))
        b.clock.now += 2
        b.prm.handle(b.msg(OURS_LINE))
        state = b.prm.store.meta_value(pl.STATE)
        assert "样品路" not in state and OURS_PHONE not in state                         # (prm_meta: masked as ever)
        tick(b)
        [job] = [j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == pl.PLAN_OP]
        request = job_meta(job)["plan"]
        first, second = request["lines"]
        assert pl.ADDR_KEY not in first and second[pl.ADDR_KEY] == [OURS_ADDRESS]
        assert "样品路" not in second["text"] and OURS_PHONE not in json.dumps(request, ensure_ascii=False)
        [row] = b.prm.store.plan_rows()
        assert "样品路" not in json.dumps(row, ensure_ascii=False)                       # (the row: never)
        assert b.prm.plan._addr == {}                                                   # (asked once, then gone)
        assert retention.address_spans("老师收到了") == []
    finally:
        stop(b)


def test_the_real_case_end_to_end_a_return_no_sample_task(clock, tmp_path, worker):  # noqa: F811
    """The burst of the real case through the bot (on, 「做事」 on) and the worker's own deciding step (the model
    stands in with the wrong answer of that day): no sample task, the draft job carries the return_order with her
    waybill, the admin's line says it is a return."""
    b = make(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    try:
        b.prm.handle(b.msg("[图片]", msg_type=3))
        b.clock.now += 60
        b.prm.handle(b.msg(OURS_LINE))
        b.clock.now += 1
        b.prm.handle(b.msg(WAYBILL))
        tick(b)
        plan_job = b.relay.next_job(0, ("prm",))
        assert plan_job["meta"]["op"] == "plan"
        answer = decide(worker, plan_job["meta"]["plan"], WRONG, ours(worker))
        b.finish(plan_job["id"], text=json.dumps(answer, ensure_ascii=False))
        held = b.relay.next_job(0, ("prm",))
        assert held["meta"]["plan"]["actions"][0] == {"tool": "return_order", "args": {"waybills": [WAYBILL]},
                                                      "why": worker.plan_stage.OURS_WHY}
        assert held["meta"]["plan"]["sure"] == "high" and held["meta"]["plan"]["ask_admin"] == ""
        assert not any(a["tool"] == "sample_order" for a in held["meta"]["plan"]["actions"])
        assert b.prm.store.tasks() == []                                                 # (no sample task)
        b.finish(held["id"], draft(reply_draft="收到老师～", message_kind="greeting", slots={}, stage_proposal=""))
        for _ in range(3):
            tick(b, 30)
        assert b.prm.store.tasks() == []
        [row] = b.prm.store.plan_rows()
        assert row["plan"]["read"] == worker.plan_stage.OURS_READ and row["done"]["task"] is None
        assert "样品路" not in json.dumps(row, ensure_ascii=False)
    finally:
        stop(b)


def test_the_workers_plan_job_marks_the_line_and_answers_the_return(worker, tmp_path, monkeypatch, caplog):  # noqa: F811
    """Through the worker's own dispatch (test_prm_plan_worker's fake DeepSeek): the kb of the workspace is read, the
    prompt marks the line, the answer is the return; the log says so without the address."""
    from test_prm_plan_worker import PLAN_KEY, mac, run_plan
    fake = FakeDeepSeek()
    monkeypatch.setattr(worker.task_stage, "ASK_URL", fake.url)
    monkeypatch.setitem(FakeDeepSeek.KEYS, "plan", PLAN_KEY)
    monkeypatch.setattr(worker.plan_stage, "PLAN_TIMEOUT_SEC", 1.0)
    try:
        ws = tmp_path / "biz"
        (ws / "kb").mkdir(parents=True)
        (ws / "kb" / "合作政策.md").write_text(KB, encoding="utf-8")
        fake.answers["plan"] = WRONG
        with caplog.at_level("INFO"):
            out, answer = run_plan(worker, mac(tmp_path, ws), {"op": "plan", "party_id": 3, "plan": request()})
        assert out["ok"] and answer["plan"]["actions"][0]["args"] == {"waybills": [WAYBILL]}
        [req] = fake.of("plan")
        assert worker.plan_stage.OURS_NOTE in req["text"] and "样品路" not in req["text"]
        assert "our return address in her lines" in caplog.text and "样品路" not in caplog.text
    finally:
        fake.stop()


def test_the_new_steps_run_on_the_system_python(tmp_path):
    import os
    import subprocess
    from test_prm_worker import ROOT
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        "def load(name):\n"
        f"    spec = importlib.util.spec_from_file_location(name, {str(ROOT / 'tools/claude_relay')!r} + '/' + name + '.py')\n"
        "    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m\n"
        "t, p = load('task_stage'), load('plan_stage')\n"
        f"kb = {KB!a}\n"
        "ours = t.our_return_address([kb])\n"
        f"assert ours and t.carries_ours({OURS_LINE!a}, ours) and not t.carries_ours('x', ours)\n"
        f"req = json.loads({json.dumps(request(), ensure_ascii=True)!r})\n"
        f"wrong = {json.dumps(json.dumps(WRONG, ensure_ascii=True))}\n"
        "got = p.decide({'host': 'h', 'model': 'm', 'key': 'k'}, req, 'r', ask=lambda *a: (wrong, ''), ours=ours)\n"
        "assert got['plan']['actions'][0]['tool'] == 'return_order', got\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run_ = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run_.returncode == 0, run_.stderr
    assert run_.stdout.startswith("ok")


# ── the rules the brain reads (plan_rules.md) ───────────────────────────────────────────────────────────────────

def test_the_rules_say_the_return_case_and_the_marks_the_bot_puts(worker):  # noqa: F811
    p = worker.plan_stage
    rules = worker.PLAN_RULES_FILE.read_text(encoding="utf-8")
    note = p.OURS_NOTE.strip("（）")
    assert f"「（{note}）」" in rules and "「这一句是我们自己的退样地址」" in rules
    assert "[图片]（看着是：…）" in rules and p.CAPTION_NOTE.format(kind="…") in rules
    for words in ("她已经收到过样品", "提 return_order", "不是在选款", "我们自己的退样地址从来不是她的收件人",
                  "不提 sample_order", "一行我们自己的退样地址", "不算收件人"):
        assert words in rules, words
    case = rules.split("她已经收到过样品", 1)[1].split("\n- ", 1)[0]
    assert "出过的事" in case and "顺丰单号" in case                                      # (told with no name)
    text = p.plan_prompt(request(), rules)
    assert "【规则】\n" + p.rules_for(rules, request()["tools"]).strip() in text


def test_the_drafts_task_vote_is_no_sample_order_on_our_address(worker, tmp_path):  # noqa: F811
    ws = tmp_path / "biz"
    (ws / "kb").mkdir(parents=True)
    s = {"prm_workspace": str(ws)}
    vote = {"kind": "sample_order", "who": "她那边", "asked": "寄样", "quote": "收件人"}
    job = {"id": 3, "text": f"[12-08 15:44] 〔她那边的人〕{OURS_LINE.replace(OURS_PHONE, '〈手机1〉')}", "meta": {}}
    draft = {"task": dict(vote)}
    assert worker.ours_vote(draft, job, [], s) is False and draft["task"] == vote       # (no address known)
    (ws / "kb" / "合作政策.md").write_text(KB, encoding="utf-8")
    assert worker.ours_vote(draft, job, [], s) is True and "task" not in draft
    other = {"task": {**vote, "kind": "return_order"}}
    assert worker.ours_vote(other, job, [], s) is False and other["task"]["kind"] == "return_order"
    plain = {"task": dict(vote)}
    assert worker.ours_vote(plain, {"id": 4, "text": "[12-08 15:44] 老师再寄一顶", "meta": {}}, [], s) is False
    assert plain["task"] == vote
