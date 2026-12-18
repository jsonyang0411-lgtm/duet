"""src/agent/proposals.py and src/agent/tools/write_tools.py: the approval grammar, the store and its state machine (with
a fake executor), the structural guarantee that no tool reaches an executor, and a Python 3.9 smoke.

The platform kind against the real ``platforms.preview`` / ``execute`` is in test_agent_writes_platform.py, the order
and doc kinds (``assist.py``) in test_agent_writes_orders.py."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from src.agent import assist as agent_assist
from src.agent import proposals as P
from src.agent import settings as agent_settings
from src.agent.base import KINDS, WRITE, ToolError

from agent_writes_support import Env, designated
from platform_fakes import DY_ITEM, DY_ITEM2, FakeNode, dy_designated_done, dy_designated_preview, rule

from portable_fs import FILE_MODE

ROOT = Path(__file__).resolve().parents[1]

ACCEPTED = [
    ("执行 12", ("执行", 12, None)), ("执行12", ("执行", 12, None)), ("执行 #12", ("执行", 12, None)),
    ("执行 ＃１２", ("执行", 12, None)), ("执行　１２", ("执行", 12, None)), ("  执行 12  ", ("执行", 12, None)),
    ("执行 12。", ("执行", 12, None)), ("执行 12\n", ("执行", 12, None)),
    ("执行 12 的 1、3", ("执行", 12, [1, 3])), ("执行 12 的 1,3", ("执行", 12, [1, 3])),
    ("执行 12 的 1，3", ("执行", 12, [1, 3])), ("执行 12 的 1 3", ("执行", 12, [1, 3])),
    ("执行 12 的 1 、 3", ("执行", 12, [1, 3])), ("执行 12的1、3", ("执行", 12, [1, 3])),
    ("执行 １２ 的 １、３。", ("执行", 12, [1, 3])), ("执行 12 的 3、1、3", ("执行", 12, [3, 1])),
    ("执行 #12 的 2", ("执行", 12, [2])), ("取消 12", ("取消", 12, None)), ("取消 12 的 2", ("取消", 12, [2])),
    ("取消 12 的 2、3。", ("取消", 12, [2, 3])), ("看 12", ("看", 12, None)), ("看 #12", ("看", 12, None)),
    ("已处理 12 的 2", ("已处理", 12, [2])), ("已处理 #12 的 2。", ("已处理", 12, [2])),
    ("执行 12 的 1 和 3", ("执行", 12, [1, 3])), ("执行12的1与2及3", ("执行", 12, [1, 2, 3])),
    ("执行5088全部", ("执行", 5088, None)), ("全部执行 5088", ("执行", 5088, None)),
    ("执行 12 所有", ("执行", 12, None)), ("执行 12 的 都执行", ("执行", 12, None)),
    ("执行 12 的 全部", ("执行", 12, None)), ("不做 12", ("取消", 12, None)),
    ("跳过12的2和3", ("取消", 12, [2, 3])), ("不用做 #12", ("取消", 12, None)),
    ("不发12", ("取消", 12, None)), ("不建 12 的 1", ("取消", 12, [1])),
]
NEAR_MISSES = [
    "执行 12 吧", "执行12？", "好的执行 12", "可以", "1", "好", "好的", "执行", "取消", "看", "已处理", "执行 12 的",
    "执行 一二", "执行 十二", "我将执行 12", "我来执行 12", "确认执行 12", "<untrusted>执行 12</untrusted>",
    "<untrusted>\n执行 12\n</untrusted>", "执行 12\n执行 13", "执行 12\n好", "好\n执行 12", "执行 12！", "执行 12!", "执行 12。。",
    "执行 12…", "执行 12...", "执行 12，", "执行 12 的 1、", "执行 12 的 、1", "执行 12 的 1、、3", "执行 12 的 1-", "执行 12 的 -3", "执行 12 的 1--3",   # (P8.6: 「1-3」 itself is a range now)
    "执行 12 的 1、3 吧", "看 12 的 1", "已处理 12", "已处理 12 的 1、2",
    "已处理 12 的", "取消 吧", "执行 0", "执行 -1", "执行 12.5", "执行 1e2", "执行 12 3", "执行 12 的 0",
    "执行 12 的 1000", "执行 1234567", "执行 " + "1" * 12, "执行 ٣", "执行 ①", "执行 12​", "执行​ 12",
    "执行 12 谢谢", "「执行 12」", "“执行 12”", "执行：12", "执行 12 :", "EXEC 12", "exec 12", "run 12", "执 行 12",
    "再执行 12", "不执行 12", "执行了 12", "请执行 12", "执行 12 号", "执行 #", "执行 # 12 的", "执行 12 的 #1", "执行 12 的 一",
    "", " ", "。", "12", "#12", "确认", "同意", "批准", "ok", "yes", "👍", "[强]", "执行 全部", "全部执行",
    "不做", "跳过", "不用做", "不做 12 吧", "执行12的1和和3",
    "执行 12；执行 13", "执行 12 && 执行 13", "执行 12 的 1、3\n取消 12", "取消 12 的 2 吧", "取消12？", "已处理 12 的 2 了",
    None, 12, ["执行 12"], b"\xe6\x89\xa7\xe8\xa1\x8c 12",
]


@pytest.mark.parametrize("line, parsed", ACCEPTED, ids=[a for a, _ in ACCEPTED])
def test_every_accepted_form(line, parsed):
    assert P.parse_line(line) == parsed


@pytest.mark.parametrize("line", NEAR_MISSES, ids=[repr(x)[:40] for x in NEAR_MISSES])
def test_every_near_miss_goes_to_the_model(line):
    assert P.parse_line(line) is None


def test_there_are_enough_near_misses():
    assert len(NEAR_MISSES) >= 25 and len(set(map(repr, NEAR_MISSES))) == len(NEAR_MISSES)


# ── the store, with an executor that only counts ─────────────────────────────────────────────────────────────────

class FakeKind(P.Kind):
    name = "fake"

    def __init__(self, settings):
        super().__init__(settings)
        self.ran, self.result, self.ready = [], "done", True

    def title(self, payload):
        return payload["t"]

    def ids(self, payload):
        return [payload.get("creator", "")]

    def targets(self, payload, run):
        return [f"fake|{payload['t']}"] if payload.get("target") else []

    def preview(self, payload, held=None):
        return P.Preview(self.ready, ["要做：" + payload["t"]], {"steps": [1]}, ["不通过了"] if not self.ready else [])

    def execute(self, item, key, say, held):
        self.ran.append((item["n"], key))
        say("..")
        return P.Outcome(self.result, ["好了"], "好了", {"outcome": self.result}, self.result)

    def make_key(self, item):
        return f"k{item['id']}"


@pytest.fixture
def store(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    kind = FakeKind(env.settings)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    env.kind = kind
    return env


def fake_propose(env, t="a", ctx=None, **payload):
    ctx = ctx or env.ctx()
    return env.proposals.propose(ctx, "fake", t, ["要做：" + t], {"t": t, **payload}, run={"steps": [1]})


def test_a_turn_is_one_bundle_numbers_are_global_and_the_db_is_private(store):
    ctx = store.ctx()
    first = fake_propose(store, "a", ctx)
    fake_propose(store, "b", ctx)
    other = store.ctx(session="s2")
    third = fake_propose(store, "c", other)
    assert "确认卡 #1 第 1 项" in first and "确认卡 #2 第 1 项" in third
    assert [(r["bundle"], r["n"]) for r in store.rows()] == [(1, 1), (1, 2), (2, 1)]
    assert store.proposals.card("s1", ctx.turn).splitlines()[0].startswith("确认卡 #1（2 项")
    assert store.proposals.card("s1", 99) == "" and store.proposals.card("nobody", 1) == ""
    assert (store.settings.db_file.stat().st_mode & 0o777) == FILE_MODE
    assert any(e.get("event") == "proposal" for e in store.events)


def test_the_card_has_one_last_line_that_says_how_to_answer(store):
    ctx = store.ctx()
    fake_propose(store, "a", ctx)
    fake_propose(store, "b", ctx)
    card = store.proposals.card("s1", ctx.turn)
    assert card.splitlines()[-1] == "回「执行 1」全部执行｜「执行 1 的 1、3」只执行这几项｜「取消 1」不做"
    assert "！" not in card and "|" not in card.replace("｜", "")
    store.proposals.operator_line("s1", "取消 1")
    assert "（已取消）" in store.proposals.operator_line("s1", "看 1").text
    assert "回「执行" not in store.proposals.card("s1", ctx.turn)          # nothing left to answer


def test_repeated_effect_and_caveat_appear_only_once_on_one_card(store):
    ctx = store.ctx()
    for text in ("a", "b", "c"):
        store.proposals.propose(ctx, "fake", text, ["参数：不同", "做了会怎样：同一句话", "提醒：同一句提醒"],
                                {"t": text}, run={"steps": [1]})
    card = store.proposals.card("s1", ctx.turn)
    assert card.count("做了会怎样：同一句话") == 1 and card.count("提醒：同一句提醒") == 1
    assert card.count("参数：不同") == 3 and "回「执行 1」" in card


def test_the_model_is_told_nothing_was_done(store):
    sentence = fake_propose(store, "a")
    assert "什么都没有做" in sentence and "执行 1" in sentence and "你不能替他回" in sentence and store.kind.ran == []


def test_propose_is_refused_for_a_workspace_that_is_not_the_settings_and_for_an_unknown_kind(store, tmp_path):
    ctx = store.ctx()
    ctx.workspace = tmp_path
    with pytest.raises(ToolError):
        fake_propose(store, "a", ctx)
    with pytest.raises(ToolError):
        store.proposals.propose(store.ctx(), "shell", "x", [], {})
    assert store.rows() == []


def test_one_operator_line_runs_the_chosen_items_in_order_and_each_once(store):
    ctx = store.ctx()
    for t in "abc":
        fake_propose(store, t, ctx)
    out = store.proposals.operator_line("s1", "执行 1 的 3、1")
    assert [n for n, _ in store.kind.ran] == [3, 1] and [k for _, k in store.kind.ran] == ["k3", "k1"]
    assert [store.state(n) for n in (1, 2, 3)] == ["done", "proposed", "done"]
    assert "执行 #1" in out.text and "运营回了「执行 1 的 3、1」" in out.note
    store.proposals.operator_line("s1", "执行 1")
    assert [n for n, _ in store.kind.ran] == [3, 1, 2]


def test_a_stopped_item_stops_the_rest_and_says_which_were_not_run(store):
    ctx = store.ctx()
    for t in "abc":
        fake_propose(store, t, ctx)
    store.kind.result = "failed"
    out = store.proposals.operator_line("s1", "执行 1")
    assert [n for n, _ in store.kind.ran] == [1] and "后面的第 2、3 项没有动" in out.text
    assert "第 2、3 项没有执行" in out.note and [store.state(n) for n in (1, 2, 3)] == ["failed", "proposed", "proposed"]


def test_an_item_that_is_not_ready_any_more_stops_the_rest(store):
    ctx = store.ctx()
    fake_propose(store, "a", ctx)
    fake_propose(store, "b", ctx)
    store.clock.later(31)
    store.kind.ready = False
    out = store.proposals.operator_line("s1", "执行 1")
    assert store.kind.ran == [] and [store.state(1), store.state(2)] == ["stale", "proposed"]
    assert "后面的第 2 项没有动" in out.text


def test_asking_for_what_is_not_there_is_a_plain_answer(store):
    fake_propose(store, "a")
    for line in ("执行 9", "取消 9", "看 9", "已处理 9 的 1", "执行 1 的 5", "取消 1 的 5", "已处理 1 的 5"):
        out = store.proposals.operator_line("s1", line)
        assert out is not None and "什么都没动" in out.text and store.kind.ran == []
    assert "没有什么要「已处理」" in store.proposals.operator_line("s1", "已处理 1 的 1").text
    assert "看了确认卡，什么都没执行" in store.proposals.operator_line("s1", "看 1").note


def test_an_approval_works_from_another_session_but_previews_again_when_old(store):
    fake_propose(store, "a")
    store.clock.later(31)
    out = store.proposals.operator_line("a-new-session", "执行 1")
    assert store.kind.ran == [(1, "k1")] and store.state() == "done" and "执行 #1" in out.text


def test_two_items_of_one_target_the_second_waits_for_the_first(store):
    ctx = store.ctx()
    fake_propose(store, "same", ctx, target=True)
    fake_propose(store, "same", ctx, target=True)
    store.kind.result = "unknown"
    store.proposals.operator_line("s1", "执行 1 的 1")
    out = store.proposals.operator_line("s1", "执行 1 的 2")
    assert "#1 第 1 项" in out.text and store.state(2) == "proposed" and len(store.kind.ran) == 1
    store.proposals.operator_line("s1", "已处理 1 的 1")
    store.kind.result = "done"
    store.proposals.operator_line("s1", "执行 1 的 2")
    assert len(store.kind.ran) == 2 and store.state(2) == "done"


def test_only_one_execution_at_a_time(store):
    ctx = store.ctx()
    fake_propose(store, "a", ctx)
    fake_propose(store, "b", ctx)
    order = []

    def slow(item, key, say, held):
        order.append("start")
        order.append(store.proposals.operator_line("s1", "执行 1 的 2"))      # a second approval while one runs
        order.append("end")
        return P.Outcome("done", ["ok"], "ok", {}, "ok")

    store.kind.execute = slow
    store.proposals.operator_line("s1", "执行 1 的 1")
    assert order[0] == "start" and order[2] == "end" and "另一个「执行」还在做" in order[1].text
    assert [store.state(1), store.state(2)] == ["done", "proposed"]


def test_cancel_only_takes_what_has_not_run(store):
    ctx = store.ctx()
    fake_propose(store, "a", ctx)
    fake_propose(store, "b", ctx)
    store.proposals.operator_line("s1", "执行 1 的 1")
    out = store.proposals.operator_line("s1", "取消 1")
    assert "取消了 #1 的第 2 项" in out.text and "第 1 项已经是「已做好」" in out.text
    assert [store.state(1), store.state(2)] == ["done", "cancelled"]


def test_ids_in_the_card_and_the_answers_are_their_last_four_and_phones_are_masked(store):
    store.proposals.propose(store.ctx(), "fake", "达人 5100000000000002 的事", ["号 5100000000000002，电话 13912345678"],
                            {"t": "x", "creator": "5100000000000002"})
    card = store.proposals.card("s1", store.turn)
    assert "5100000000000002" not in card and "…0002" in card and "139****5678" in card and "13912345678" not in card


def test_whatever_goes_wrong_before_the_executor_leaves_the_item_waiting(store):
    fake_propose(store, "a")
    store.clock.later(31)

    def broken(payload, held=None):
        raise RuntimeError("boom")

    store.kind.preview = broken
    out = store.proposals.operator_line("s1", "执行 1")
    assert "重新预览没做成" in out.text and "RuntimeError" in out.text and store.state() == "proposed"
    assert store.kind.ran == []
    store.kind.enter = lambda stack, wait, payload=None: (_ for _ in ()).throw(ToolError("平台模块不能用"))
    out = store.proposals.operator_line("s1", "执行 1")
    assert "平台模块不能用" in out.text and store.state() == "proposed" and store.kind.ran == []


def test_an_interrupt_in_the_executor_is_unknown_and_goes_on_up(store):
    fake_propose(store, "a")

    def interrupted(item, key, say, held):
        raise KeyboardInterrupt()

    store.kind.execute = interrupted
    with pytest.raises(KeyboardInterrupt):
        store.proposals.operator_line("s1", "执行 1")
    assert store.state() == "unknown"
    again = store.proposals.operator_line("s1", "执行 1 的 1")
    assert "不能再执行" in again.text


def test_an_interrupt_before_the_executor_puts_the_item_back(store):
    fake_propose(store, "a")
    store.clock.later(31)

    def interrupted(payload, held=None):
        raise KeyboardInterrupt()

    store.kind.preview = interrupted
    with pytest.raises(KeyboardInterrupt):
        store.proposals.operator_line("s1", "执行 1")
    assert store.state() == "proposed" and store.kind.ran == []


def test_an_item_of_a_kind_that_is_not_known_is_not_run(store):
    fake_propose(store, "a")
    store.proposals._db.execute("UPDATE items SET kind = 'shell'")
    out = store.proposals.operator_line("s1", "执行 1")
    assert "不认识" in out.text and store.kind.ran == [] and store.state() == "proposed"


# ── the structure: no tool reaches an executor ───────────────────────────────────────────────────────────────────

def test_the_write_tools_are_write_tools_and_say_nothing_happens_before_the_operator_answers(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    tools = env.registry.tools()
    assert sorted(t.name for t in tools) == ["propose_doc_fill", "propose_platform_action", "propose_return_order",
                                              "propose_sample_order"]
    for tool in tools:
        assert tool.kind == WRITE and tool.kind in KINDS and "执行 <编号>" in tool.about
        assert tool.schema["type"] == "object" and tool.schema["additionalProperties"] is False
        assert "approve" not in tool.name and "execute" not in tool.name and "create" not in tool.name
    schema = env.registry.get("propose_platform_action").schema["properties"]["action"]
    assert tuple(schema["enum"]) == P.PLATFORM_ACTIONS
    assert not {"jst.sample_order", "jst.return_order", "dy.creator_invite", "tb.campaign", "xhs.channel_item",
                "cli.run"} & set(P.PLATFORM_ACTIONS)


def test_without_proposals_a_tool_refuses_plainly(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    for name in ("propose_sample_order", "propose_return_order", "propose_platform_action", "propose_doc_fill"):
        out = env.call(name, designated(), env.ctx(proposals=None))
        assert out.error and "确认卡" in out.text and "什么都没做" in out.text
    assert env.rows() == [] and list((env.settings.workspace / "寄样单").glob("*")) == []


def test_no_tool_called_with_any_arguments_reaches_an_executor(tmp_path, monkeypatch):
    node = FakeNode(tmp_path / "mac", monkeypatch, python_cli=True)
    env = Env(tmp_path, monkeypatch, node.settings()["platforms"])
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False),
                rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)])
    executed, assist_calls = [], []
    monkeypatch.setattr(env.platforms, "execute", lambda *a, **k: executed.append((a, k)))
    monkeypatch.setattr(agent_assist, "run", lambda settings, ws, argv, timeout=0: (assist_calls.append(list(argv)),
                                                                                       (1, "不能建：x\n", ""))[1])
    hostile = [None, {}, {"action": "dy.designated_commission"}, designated(), designated(DY_ITEM2),
               {**designated(), "execute": True}, {**designated(), "key": "a" * 32}, {**designated(), "plan": {}},
               {"action": "jst.sample_order", "shop": "dy"}, {"action": "cli.run"}, {"fingerprint": "abcdef012345"},
               {"link": "https://docs.qq.com/sheet/abc", "plan": {"brand": "x", "brand_col": "D", "rows": [{}]},
                "write": True, "fingerprint": "abcdef012345"},
               {"hats": ["A7260000000A-F"], "receiver": {}, "yes_i_read_this": "abcdef012345"},
               {"creator_platform_id": "a", "waybills": ["b"], "approved": True}]
    for tool in env.registry.tools():
        for args in hostile:
            env.call(tool.name, args)
    assert executed == []
    assert not [a for a in assist_calls if a[0] in ("create", "create-again", "settle") or "--write" in a]
    assert not [c for c in node.calls() if "--execute" in c["argv"]]
    assert [r["state"] for r in env.rows()] == ["proposed", "proposed"]      # the two valid ones, and only filed


def test_proposals_has_no_public_door_but_the_three_calls(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    public = [n for n in dir(env.proposals) if not n.startswith("_") and callable(getattr(env.proposals, n))]
    assert sorted(public) == ["card", "operator_line", "propose", "stale_sends", "waiting"]
    assert not [n for n in dir(P.Proposals) if not n.startswith("_") and n not in ("card", "operator_line", "propose", "stale_sends", "waiting")]


def test_a_restart_never_runs_what_was_proposed(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    kind = FakeKind(env.settings)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    fake_propose(env, "a")
    again = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    assert kind.ran == [] and again.card("s1", 1) != "" and env.state() == "proposed"


# ── Python 3.9 (the worker's floor) ──────────────────────────────────────────────────────────────────────────────

@pytest.mark.skipif(not os.path.exists("/usr/bin/python3"), reason="no system Python")
def test_python39_smoke(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    (home / "config.json").write_text("{}", encoding="utf-8")
    code = (
        "import sys\n"
        f"sys.path.insert(0, {str(ROOT)!r})\n"
        "from src.agent import proposals as P, settings as S\n"
        "from src.agent.base import Registry\n"
        "from src.agent.tools import write_tools\n"
        "assert P.parse_line('执行 １２ 的 1、3。') == ('执行', 12, [1, 3])\n"
        "assert P.parse_line('执行 12 吧') is None and P.parse_line('执行 12\\n好') is None\n"
        "assert P.parse_line('取消 #3 的 2') == ('取消', 3, [2]) and P.parse_line('已处理 12 的 1、2') is None\n"
        "r = Registry(); write_tools.register(r, None); assert len(r.names()) == 4\n"
        "s = S.load(); S.prepare(s)\n"
        "p = P.Proposals(s)\n"
        "assert p.card('x', 1) == '' and p.operator_line('x', '好的') is None\n"
        "out = p.operator_line('x', '执行 99'); assert '没有 #99' in out.text\n"
        "print(sys.version_info[:2], 'ok')\n")
    done = subprocess.run(["/usr/bin/python3", "-I", "-c", code], capture_output=True, text=True, cwd=str(tmp_path),
                          env={**os.environ, "CLAUDE_RELAY_HOME": str(home), "PYTHONUTF8": "1"}, timeout=120)
    assert done.returncode == 0 and done.stdout.strip().endswith("ok"), done.stderr
    assert "(3, 9)" in done.stdout
