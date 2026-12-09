"""At most 12 proposals in one bundle (review F15)."""

import pytest

from src.agent import assist as agent_assist
from src.agent import proposals as P
from src.agent.base import ToolError

from agent_writes_support import Env
from test_agent_writes import FakeKind
from test_agent_writes_orders import SAMPLE, FakeAssist


@pytest.fixture
def env(tmp_path, monkeypatch):
    return Env(tmp_path, monkeypatch)


@pytest.fixture
def fake(monkeypatch):
    fake = FakeAssist()
    monkeypatch.setattr(agent_assist, "run", fake)
    return fake


def test_the_13th_proposal_of_a_turn_is_refused_with_a_sentence_and_the_twelve_stay(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    ctx = env.ctx()
    for i in range(12):
        assert "已列入确认卡 #1" in env.proposals.propose(ctx, "fake", f"项 {i}", ["要做"], {"t": f"项 {i}"}, run={"steps": [1]})
    with pytest.raises(ToolError) as e:
        env.proposals.propose(ctx, "fake", "项 13", ["要做"], {"t": "项 13"}, run={"steps": [1]})
    assert "12 项" in str(e.value) and "下一轮" in str(e.value)
    assert [r["n"] for r in env.rows()] == list(range(1, 13)) and len(env.proposals.card("s1", ctx.turn).splitlines()) > 12
    out = env.proposals.propose(env.ctx(), "fake", "下一轮的第一项", ["要做"], {"t": "x"}, run={"steps": [1]})   # a new turn, a new bundle
    assert "确认卡 #2 第 1 项" in out


def test_the_tool_that_is_refused_for_the_13th_removes_its_order_file(env, fake):
    ctx = env.ctx()
    for i in range(12):
        assert not env.call("propose_sample_order", {**SAMPLE, "creator_account": f"mei.test{i:02d}"}, ctx).error
    files = sorted((env.settings.workspace / "寄样单").glob("*"))
    out = env.call("propose_sample_order", {**SAMPLE, "creator_account": "mei.test99"}, ctx)
    assert out.error and "12 项" in out.text
    assert sorted((env.settings.workspace / "寄样单").glob("*")) == files and len(env.rows()) == 12
