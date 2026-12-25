"""模型计时用可控的单调时钟和本地响应流测试，不向外部发请求。"""

from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from src.agent import llm
from test_agent_llm import make_settings, oa
from test_agent_llm_stream import Answer, an_events, ask, as_json, block, delta, ending, oa_events, piece, start, stop


@pytest.fixture
def scripted(tmp_path, monkeypatch):
    elapsed = 0

    def advance(seconds):
        nonlocal elapsed
        elapsed += seconds

    def client(*responses, protocol="openai"):
        queue = iter(responses)

        def open_response(request, timeout):
            advance(0.025)
            response = next(queue)
            chunks = iter(response.chunks)

            def read_one(limit):
                advance(0.1)
                return next(chunks, b"")

            return nullcontext(SimpleNamespace(status=200, headers=SimpleNamespace(get_content_type=lambda: response.ctype),
                                               read1=read_one, read=lambda limit: b"".join(chunks)))

        monkeypatch.setattr(llm.urllib.request, "build_opener", lambda *a: SimpleNamespace(open=open_response))
        return llm.Client(make_settings(tmp_path, 1, protocol, keepalive=False), sleep=advance)

    monkeypatch.setattr(llm, "time", SimpleNamespace(monotonic=lambda: elapsed))
    return client


def test_stream_times_only_nonempty_content_and_keeps_no_text(scripted):
    calls = [{"function": {"name": "lookup", "arguments": "{}"}}]
    events = oa_events(delta(content="", reasoning_content=""), delta(reasoning_content="甲"),
                       delta(reasoning_content="乙"), delta(content="答"), delta(tool_calls=calls),
                       delta(finish="tool_calls"))
    reply = ask(scripted(Answer([": heartbeat\n\n", *events])))
    assert reply.text == "答" and reply.tool_calls[0]["name"] == "lookup"
    assert reply.timing == {"total_ms": 825, "attempts": 1, "attempt_start_ms": 0, "retry_wait_ms": 0,
                            "gate_wait_ms": 0, "first_chunk_ms": 125, "first_reasoning_ms": 325,
                            "reasoning_ms": 100, "first_text_ms": 525, "first_tool_ms": 625}
    assert "timing" not in reply.message


def test_anthropic_separates_reasoning_blocks_and_ignores_signatures(scripted):
    events = an_events(start(), block(0, "thinking"), piece(0, "thinking_delta", "甲"), piece(0, "thinking_delta", "乙"),
                       piece(0, "signature_delta", "签名"), stop(0), block(1, "thinking", thinking="丙"),
                       piece(1, "thinking_delta", "丁"), stop(1), block(2, "text"), piece(2, "text_delta", "答"),
                       stop(2), block(3, "tool_use", id="a", name="lookup"), stop(3), *ending("tool_use"))
    t = ask(scripted(Answer(events), protocol="anthropic")).timing
    assert (t["first_reasoning_ms"], t["reasoning_ms"], t["first_text_ms"], t["first_tool_ms"]) == (325, 200, 1125, 1325)


@pytest.mark.parametrize("response", [
    as_json(oa("答", reasoning="甲")),
    Answer(oa_events(delta(reasoning_content="甲"), delta(content="答")), ctype="application/json"),
])
def test_buffered_answers_have_no_invented_stream_measurements(scripted, response):
    assert ask(scripted(response)).timing == {"total_ms": 25, "attempts": 1, "attempt_start_ms": 0,
                                              "retry_wait_ms": 0, "gate_wait_ms": 0}


def test_retry_includes_wait_and_replaces_partial_stream(scripted, monkeypatch):
    cut = Answer(oa_events(delta(reasoning_content="甲"), done=False))
    client = scripted(cut, Answer(oa_events(delta(content="答"))))
    monkeypatch.setattr(client._gate, "pause", lambda: 0.5)
    t = ask(client).timing
    assert t == {"total_ms": 2950, "attempts": 2, "attempt_start_ms": 2725, "retry_wait_ms": 2000,
                 "gate_wait_ms": 500, "first_chunk_ms": 2850, "first_text_ms": 2850}


def test_failure_reports_only_observed_stream_events(scripted):
    pair = oa_events(delta(reasoning_content="甲"), delta(reasoning_content="乙"), done=False)
    client = scripted(Answer(["".join(pair), "data: 无效\n\n"]))
    with pytest.raises(llm.ModelError) as error:
        ask(client)
    assert error.value.kind == "bad_answer"
    assert error.value.timing == {"total_ms": 225, "attempts": 1, "attempt_start_ms": 0, "retry_wait_ms": 0,
                                  "gate_wait_ms": 0, "first_chunk_ms": 125, "first_reasoning_ms": 125}
    assert llm._CHAT_TIMING.get() is None
