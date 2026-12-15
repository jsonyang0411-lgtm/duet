"""How long a proposal lives, and how its number looks (review F6): old ones cannot be approved any more, the card says
what really happens, bundle numbers start at 5001."""

from pathlib import Path
import pytest

from src.agent import proposals as P

from agent_writes_support import Env
from test_agent_writes import FakeKind, fake_propose

OLD_SENTENCE = "放久了我会先重新预览：没变就照做，变了再问你；超过 24 小时作废"


@pytest.fixture
def store(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    env.kind = FakeKind(env.settings)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": env.kind})
    return env


def test_a_proposal_older_than_24_hours_cannot_be_approved_from_any_session(store):
    fake_propose(store, "老的寄样", store.ctx(session="monday"))
    store.clock.later(3 * 24 * 60)                                      # three days later, another session
    said = []
    out = store.proposals.operator_line("friday-session", "执行 1", say=said.append)
    assert store.kind.ran == [] and store.state() == "stale"
    assert "放太久了，请让我重新提议" in out.text and "超过 24 小时" in out.note and said == []
    assert "作废" in store.proposals.operator_line("s", "看 1").text
    assert "不能再执行" in store.proposals.operator_line("s", "执行 1 的 1").text


def test_a_proposal_of_23_hours_is_previewed_again_and_runs_when_nothing_changed(store):
    fake_propose(store, "昨天的寄样")
    store.clock.later(23 * 60)
    previews = []
    real = store.kind.preview
    store.kind.preview = lambda payload, held=None: (previews.append(1), real(payload, held))[1]
    said = []
    out = store.proposals.operator_line("s1", "执行 1", say=said.append)
    assert previews == [1] and store.kind.ran and store.state() == "done" and "执行 #1" in out.text
    assert any("预览放久了" in s for s in said)


def test_the_clock_that_counts_is_the_proposals_age_not_its_last_preview(store):
    fake_propose(store, "a")
    store.clock.later(20 * 60)
    store.kind.ready = True
    store.kind.preview = lambda payload, held=None: P.Preview(True, ["要做：a（换了说法）"], {"steps": [1]}, [])
    assert "预览变了" in store.proposals.operator_line("s1", "执行 1").text      # a new preview is shown, not run
    store.clock.later(5 * 60)                                                 # 25 h after the first filing
    out = store.proposals.operator_line("s1", "执行 1")
    assert store.kind.ran == [] and store.state() == "stale" and "放太久了，请让我重新提议" in out.text


def test_the_card_says_what_really_happens_to_an_old_proposal(store):
    fake_propose(store, "a")
    header = store.proposals.card("s1", store.turn).splitlines()[0]
    assert header == "确认卡 #1（1 项；24 小时内有效，放久了先重新预览）"         # (P12 compact: the same two facts, short)
    assert "分钟内回话有效" not in header
    store.settings.card_style = "verbose"
    header = store.proposals.card("s1", store.turn).splitlines()[0]
    assert header == f"确认卡 #1（1 项；{OLD_SENTENCE}）"
    assert "分钟内回话有效" not in header and "再问你" in header
    readme = Path(P.__file__).with_name("README.md")        # (removed by the 2026-12 audit: checked only where it still exists)
    if readme.is_file():
        text = readme.read_text(encoding="utf-8")
        assert "never executed silently" not in text and "24 hours" in text


def test_bundle_numbers_start_at_5001_and_a_real_database_is_moved_up(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    old = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})   # (counting from 1 here)
    env.proposals = old
    fake_propose(env, "a")
    fake_propose(env, "b", env.ctx())
    assert [r["bundle"] for r in env.rows()] == [1, 2]
    monkeypatch.setattr(P, "FIRST_BUNDLE", 5001)
    new = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    env.proposals = new
    sentence = fake_propose(env, "c", env.ctx())
    assert "确认卡 #5001 第 1 项" in sentence and "执行 5001" in sentence
    third = fake_propose(env, "d", env.ctx())
    assert "确认卡 #5002 第 1 项" in third
    assert new.operator_line("s1", "看 1") is not None and "看了确认卡" in new.operator_line("s1", "看 2").note   # old ones are still there
    assert "没有 #3 这张确认卡" in new.operator_line("s1", "执行 3").text                    # a small number is no bundle
    again = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    env.proposals = again
    assert "确认卡 #5003 第 1 项" in fake_propose(env, "e", env.ctx())                       # the counter is kept, never reset


def test_a_new_database_starts_at_5001(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    monkeypatch.setattr(P, "FIRST_BUNDLE", 5001)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    assert "确认卡 #5001 第 1 项" in fake_propose(env, "a")
    assert env.proposals.card("s1", env.turn).splitlines()[-1].startswith("回「执行 5001」")
    assert env.proposals.operator_line("s1", "取消 5001") is not None and env.state(1, 5001) == "cancelled"


class FakeSend(FakeKind):
    name = "send"


def test_pure_send_cards_expire_after_the_configured_hours_but_mixed_cards_do_not(store):
    send = FakeSend(store.settings)
    store.proposals.kinds["send"] = send
    store.proposals.propose(store.ctx(), "send", "旧回复", ["要做"], {"t": "旧回复"}, run={"steps": [1]})
    store.clock.later(239)
    assert store.proposals._open_bundles() and store.state() == "proposed"       # the default is four hours
    store.clock.later(2)
    assert store.proposals._open_bundles() == [] and store.state() == "stale"
    assert store.proposals._item(store.proposals._q("SELECT * FROM items WHERE bundle = 1")[0])["result"] == "超时未发自动清理"
    assert store.proposals.waiting() == []
    out = store.proposals.operator_line("s1", "执行 1")
    assert store.kind.ran == [] and send.ran == [] and "没有还能执行的项" in out.text

    ctx = store.ctx()
    store.proposals.propose(ctx, "send", "混合卡回复", ["要做"], {"t": "混合卡回复"}, run={"steps": [1]})
    fake_propose(store, "同卡还有建单", ctx)
    store.settings.config["agent"]["auto_expire_send_hours"] = 0.01
    store.clock.later(1)
    assert store.proposals._open_bundles() == [(2, store.clock() - 60)] and store.state(1, 2) == "proposed"


def test_send_auto_expiry_can_be_disabled(store):
    send = FakeSend(store.settings)
    store.proposals = P.Proposals(store.settings, clock=store.clock, kinds={"send": send})
    store.settings.config["agent"]["auto_expire_send_hours"] = 0
    store.proposals.propose(store.ctx(), "send", "保留回复", ["要做"], {"t": "保留回复"}, run={"steps": [1]})
    store.clock.later(10 * 60)
    assert store.proposals._open_bundles() and store.state() == "proposed"
