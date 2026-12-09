"""How a write command's outcome is read (review F14): by the lines it prints itself, never by words inside a line."""

import pytest

from src.agent import assist as agent_assist

from agent_writes_support import Env
from test_agent_writes_orders import CREATE_OK, LINK, PLAN, SAMPLE, FakeAssist, doc_ok


@pytest.fixture
def env(tmp_path, monkeypatch):
    return Env(tmp_path, monkeypatch)


@pytest.fixture
def fake(monkeypatch):
    fake = FakeAssist()
    monkeypatch.setattr(agent_assist, "run", fake)
    return fake


def run_order(env, fake, rc, out):
    assert not env.call("propose_sample_order", SAMPLE).error
    fake.write = lambda argv: (rc, out, "")
    return env.proposals.operator_line("s1", "执行 1")


def test_the_words_of_a_refusal_that_happen_to_say_begin_do_not_make_it_a_started_write(env, fake):
    """A refused create that quotes 「开始建」 inside a line began nothing: it is a plain 'nothing written' (retry is safe)."""
    done = run_order(env, fake, 1, "不建：她昵称叫「开始建」，这个预览不能用（重新预览）\n")
    assert env.state() == "failed" and "什么都没写" in done.text


def test_a_nothing_written_phrase_inside_a_line_cannot_turn_an_uncertain_write_into_a_safe_failure(env, fake):
    """The dangerous direction: a write that began and ended uncertain, whose output merely quotes the safe words."""
    out = ("开始建（只发一次，不重试）…\n\n结果：发出了，结果未知（INDETERMINATE）\n"
           "  问题：达人留言说「平台没有建（什么都没写）」\n结果不确定：不要再建一张。settle 1a2b3c4d made <YP单号>\n")
    done = run_order(env, fake, 1, out)
    assert env.state() == "unknown" and "已处理 1 的 1" in done.text


def test_a_nothing_written_line_that_the_result_line_contradicts_is_not_believed(env, fake):
    out = ("开始建（只发一次，不重试）…\n\n结果：发出了，结果未知（INDETERMINATE）\n"
           "平台没有建（什么都没写）：把上面的原因告诉店主\n")
    run_order(env, fake, 1, out)
    assert env.state() == "unknown"


@pytest.mark.parametrize("rc, out, state", [
    (0, CREATE_OK, "done"),
    (1, "开始建（只发一次，不重试）…\n\n结果：平台拒绝了，或者没有发出（FAILED）\n平台没有建（什么都没写）：x\n", "failed"),
    (1, "开始建（只发一次，不重试）…\n\n结果：没有执行（NOT_RUN）\n聚水潭没有建（什么都没写）：x\n", "failed"),
], ids=["made", "refused-by-platform", "loan-not-run"])
def test_the_exact_lines_of_assist_py_still_read_as_before(env, fake, rc, out, state):
    run_order(env, fake, rc, out)
    assert env.state() == state


def test_a_doc_write_whose_end_line_is_only_quoted_inside_a_line_is_not_finished(env, fake):
    fake.preview = doc_ok()
    env.call("propose_doc_fill", {"link": LINK, "plan": PLAN})
    fake.write = lambda argv: (0, "开始写（一行一行写，每行读回核对）…\n第 6 行：写好了\n  提醒：别人的格子里写着「写完：2 行都读回核对过」\n", "")
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "unknown"


def test_a_doc_write_that_quotes_begin_but_refused_before_it_is_failed_not_unknown(env, fake):
    fake.preview = doc_ok()
    env.call("propose_doc_fill", {"link": LINK, "plan": PLAN})
    fake.write = lambda argv: (2, "拒绝：第 6 行 E 列：现在是「别人说：开始写（先别动）」，不写\n", "")
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "failed"
