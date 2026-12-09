"""The door to the executors (review F16): the approval grammar's edge cases, and what a tool can reach through ``ctx``."""

import pytest

from src.agent import proposals as P
from src.agent.base import Ctx, ProposeOnly, Registry, Tool, ToolResult, WRITE
from src.agent.loop import Session

from agent_writes_support import Env
from test_agent_writes import FakeKind, fake_propose

# What a person's terminal and keyboard really produce around an approval.
NOW_ACCEPTED = [
    ("执行 12", ("执行", 12, None)), ("执行 12 ", ("执行", 12, None)), (" 执行 12", ("执行", 12, None)),
    ("执行 12 。", ("执行", 12, None)), ("执行 12　。", ("执行", 12, None)), ("执行 12 。", ("执行", 12, None)),
    ("执行 12 的 1、3 。", ("执行", 12, [1, 3])), ("取消 12 。", ("取消", 12, None)), ("已处理 12 的 2 。", ("已处理", 12, [2])),
    ("执行 12 的 1、3", ("执行", 12, [1, 3])),
]
STILL_REJECTED = [
    "﻿执行 12", "执行 12\x0b", "执行 12\x0c", "执行 12 ", "执行 12‎", "‮21 行执", "执行 12.", "执行 12 。。",
    "执行 12 ，", "执行 12 的第 1 项", "执行 12 的 1-3", "执行 12号", "执行 12 的 ０１", "执行 12 的 1，，3", "执行 012",
    "执行 12 的 01", "ｅｘｅｃ 12", "执行 ᧒", "执行 ١٢", "，执行 12", "执行 12 。 好", "执行 12 。\n好", "执行 12。。", "执行 12 。 。",
    "执行 12 的 " + "、".join(str(i) for i in range(1, 30)), "执行​12", "执行 12​",
]


@pytest.mark.parametrize("line, parsed", NOW_ACCEPTED, ids=[repr(a) for a, _ in NOW_ACCEPTED])
def test_a_no_break_space_is_a_space_and_a_space_may_come_before_the_full_stop(line, parsed):
    assert P.parse_line(line) == parsed


@pytest.mark.parametrize("line", STILL_REJECTED, ids=[repr(x)[:30] for x in STILL_REJECTED])
def test_what_the_review_showed_as_safely_rejected_stays_rejected(line):
    assert P.parse_line(line) is None


class Quiet:
    def chat(self, *a, **k):
        raise AssertionError("an approval line never reaches the model")


def test_no_tool_can_reach_the_card_the_operators_line_or_an_executor_through_ctx(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    kind = FakeKind(env.settings)
    proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    seen = {}

    def snoop(ctx, args):
        seen["ctx"] = ctx
        return ToolResult(ctx.proposals.propose(ctx, "fake", "开专属佣金", ["要做"], {"t": "a"}, run={"steps": [1]}))

    registry = Registry()
    registry.add(Tool(name="propose_x", about="x", schema={"type": "object", "properties": {}}, kind=WRITE, run=snoop))
    session = Session(env.settings, registry, Quiet(), proposals)
    out = session.registry.call(session.ctx, "propose_x", {})
    assert not out.error and "已列入确认卡" in out.text and len(env.rows()) == 1
    door = seen["ctx"].proposals
    assert isinstance(door, ProposeOnly) and door is not proposals and session.proposals is proposals
    assert [n for n in dir(door) if not n.startswith("__")] == ["propose"]
    forbidden = {"operator_line", "card", "kinds", "settings", "_db", "_q", "_approve", "_do_item", "_run_item", "execute",
                 "_release", "_cancel", "_blocked", "_set", "_busy", "_mutex", "store"}
    for name in forbidden:
        assert not hasattr(door, name), name
    with pytest.raises(TypeError):
        vars(door)                                                      # no __dict__ to hide a second door in
    with pytest.raises(AttributeError):
        door.operator_line = lambda *a: None
    with pytest.raises(AttributeError):
        door.propose = None
    # walking what a tool can name from ctx (attributes public and private, not dunders; containers; the agent's own
    # objects only: a Path or a function leads nowhere): no path leads to the store, a kind or an executor
    seen_ids, stack, reached = set(), [seen["ctx"]], []
    while stack and len(reached) < 2000:
        obj = stack.pop()
        if id(obj) in seen_ids:
            continue
        seen_ids.add(id(obj))
        reached.append(obj)
        if isinstance(obj, dict):
            stack += list(obj.values())
        elif isinstance(obj, (list, tuple, set)):
            stack += list(obj)
        elif type(obj).__module__.startswith("src.agent") and not isinstance(obj, type):
            for name in dir(obj):
                if not name.startswith("__"):
                    try:
                        stack.append(getattr(obj, name))
                    except Exception:
                        pass
    assert len(reached) < 2000
    assert not [o for o in reached if isinstance(o, (P.Proposals, P.Kind))]
    assert proposals not in reached and kind not in reached


def test_a_ctx_built_with_a_full_store_is_narrowed_and_one_already_narrow_is_kept(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    ctx = Ctx(settings=env.settings, session="s", workspace=env.settings.workspace, proposals=env.proposals)
    assert isinstance(ctx.proposals, ProposeOnly) and ctx.proposals is not env.proposals
    again = Ctx(settings=env.settings, session="s", workspace=env.settings.workspace, proposals=ctx.proposals)
    assert again.proposals is ctx.proposals
    assert Ctx(settings=env.settings, session="s", workspace=env.settings.workspace).proposals is None


def test_the_door_files_a_proposal_exactly_as_the_store_does(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    sentence = fake_propose(env, "a")                                   # (env.ctx() hands out the narrowed door)
    assert "已列入确认卡 #1 第 1 项" in sentence and isinstance(env.ctx().proposals, ProposeOnly)
    assert env.proposals.operator_line("s1", "取消 1") is not None
