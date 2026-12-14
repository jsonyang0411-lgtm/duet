"""src/agent/llm.py streamed (P2, 2026-12-14): the request asks for server-sent events and the pieces become the same
Reply a plain answer gives; the timing says when the first token came.  Against the scripted fake server of
test_agent_llm.py (real HTTP on 127.0.0.1); every name and number is invented.
"""

import json
import time

import pytest

from src.agent import llm
from src.agent import settings as agent_settings
from src.agent.llm import ModelError
from test_agent_llm import KEY, Step, client_for, server, text, tool, user  # noqa: F401  (server: a fixture)


def chunk(delta=None, finish=None, usage=None, choice_usage=None):
    """One OpenAI-style streamed piece."""
    choice = {"index": 0, "delta": delta or {}, "finish_reason": finish}
    if choice_usage:
        choice["usage"] = choice_usage
    out = {"id": "x", "object": "chat.completion.chunk", "choices": [choice]}
    if usage is not None:
        out["usage"] = usage
    return out


DONE = "data: [DONE]\n\n"


def test_openai_pieces_become_one_answer_with_tool_calls_reasoning_and_kimi_style_usage(tmp_path, server):
    server.add(Step(events=[
        (0.15, chunk({"role": "assistant", "reasoning_content": "先想"})),
        (0.0, chunk({"reasoning_content": "一下"})),
        (0.25, chunk({"content": "我查"})),
        (0.0, chunk({"content": "一下"})),
        (0.0, chunk({"tool_calls": [{"index": 0, "id": "call_a", "type": "function",
                                     "function": {"name": "lookup", "arguments": "{\"q\": "}}]})),
        (0.0, chunk({"tool_calls": [{"index": 0, "function": {"arguments": "\"甲\"}"}}]})),
        (0.0, chunk({"tool_calls": [{"index": 1, "id": "call_b", "type": "function",
                                     "function": {"name": "lookup", "arguments": "{\"q\":\"乙\"}"}}]})),
        (0.2, chunk({}, "tool_calls", choice_usage={"prompt_tokens": 50, "completion_tokens": 40})),
        (0.0, ": keep-alive comment\n\n"),
        (0.0, DONE),
    ]))
    reply = client_for(tmp_path, server).chat("s", [user(text("查甲乙"))], [tool()])
    assert reply.text == "我查一下" and reply.stop == "tools"
    assert reply.tool_calls == [{"id": "call_a", "name": "lookup", "args": {"q": "甲"}},
                                {"id": "call_b", "name": "lookup", "args": {"q": "乙"}}]
    assert reply.message["extra"] == {"reasoning_content": "先想一下"}
    assert reply.usage == {"in": 50, "out": 40}
    t = reply.timing
    assert t["streamed"] is True and 0.1 <= t["first_token"] < t["first_answer"] and t["first_answer"] >= 0.35
    assert 0.2 <= t["generate"] < t["total"] and t["out_per_sec"] == round(40 / t["generate"], 1)
    sent = server.requests[0]
    assert sent["body"]["stream"] is True and sent["body"]["stream_options"] == {"include_usage": True}
    assert sent["headers"]["accept"] == "text/event-stream"


def test_openai_usage_in_a_last_piece_without_choices_is_read(tmp_path, server):
    server.add(Step(events=[(0, chunk({"content": "好"})), (0, chunk({}, "stop")),
                            (0, {"id": "x", "choices": [], "usage": {"prompt_tokens": 9, "completion_tokens": 1}}), (0, DONE)]))
    reply = client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert reply.text == "好" and reply.stop == "end" and reply.usage == {"in": 9, "out": 1}


def test_a_stream_ending_without_done_is_still_read(tmp_path, server):
    server.add(Step(events=[(0, chunk({"content": "到这"})), (0, chunk({}, "length"))]))
    reply = client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert reply.text == "到这" and reply.stop == "length"


def test_a_server_that_ignores_stream_is_read_as_a_plain_answer(tmp_path, server):
    from test_agent_llm import oa
    server.add(Step(oa("一次答完")))
    reply = client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert reply.text == "一次答完" and "streamed" not in reply.timing and server.requests[0]["body"]["stream"] is True


def test_stream_off_asks_for_one_plain_answer(tmp_path, server):
    from test_agent_llm import oa
    server.add(Step(oa("好")))
    client_for(tmp_path, server, stream=False).chat("s", [user(text("q"))], [])
    body = server.requests[0]["body"]
    assert "stream" not in body and "stream_options" not in body
    assert server.requests[0]["headers"]["accept"] == "application/json"


def test_a_server_that_does_not_know_stream_options_gets_it_dropped(tmp_path, server):
    server.add(Step({"error": {"message": "Unrecognized request argument supplied: stream_options"}}, 400),
               Step(events=[(0, chunk({"content": "好"}, "stop")), (0, DONE)]), Step(events=[(0, chunk({"content": "又好"}, "stop"))]))
    c = client_for(tmp_path, server)
    reply = c.chat("s", [user(text("q"))], [])
    assert reply.text == "好" and reply.timing["field_retries"] == 1
    assert "stream_options" in server.requests[0]["body"] and "stream_options" not in server.requests[1]["body"]
    assert server.requests[1]["body"]["stream"] is True
    c.chat("s", [user(text("q"))], [])
    assert "stream_options" not in server.requests[2]["body"]            # (remembered)


def test_an_error_inside_the_stream_is_a_model_error_and_is_retried_once(tmp_path, server):
    server.add(Step(events=[(0, chunk({"content": "说到"})), (0, {"error": {"message": f"server busy {KEY}", "type": "api_error"}})]),
               Step(events=[(0, chunk({"content": "第二次"}, "stop")), (0, DONE)]))
    reply = client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert reply.text == "第二次" and reply.timing["attempts"] == 2 and reply.timing["failed"][0]["kind"] == "network"
    server.add(Step(events=[(0, {"error": {"message": "slow down", "type": "rate_limit_error"}})]),
               Step(events=[(0, {"type": "error", "error": {"type": "overloaded_error", "message": "overloaded"}})]))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind == "rate" and KEY not in e.value.text and "流式输出中" in e.value.text


def test_a_silence_longer_than_the_timeout_inside_the_stream_is_a_timeout(tmp_path, server):
    stalled = [(0, chunk({"content": "开头"})), (1.6, chunk({"content": "太晚"}, "stop"))]
    server.add(Step(events=stalled), Step(events=stalled))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server, timeout_sec=1).chat("s", [user(text("q"))], [])
    assert e.value.kind == "timeout" and len(server.requests) == 2


def test_a_slow_but_steady_stream_may_outlast_the_timeout_but_not_the_total(tmp_path, server, monkeypatch):
    steady = [(0.3, chunk({"content": "字"})) for _ in range(6)] + [(0, chunk({}, "stop")), (0, DONE)]
    server.add(Step(events=steady))
    reply = client_for(tmp_path, server, timeout_sec=1).chat("s", [user(text("q"))], [])
    assert reply.text == "字" * 6 and reply.timing["total"] > 1.5                 # (longer than timeout_sec in all)
    monkeypatch.setattr(llm, "STREAM_TOTAL_FACTOR", 1)
    server.add(Step(events=steady), Step(events=steady))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server, timeout_sec=1).chat("s", [user(text("q"))], [])
    assert e.value.kind == "timeout" and "总时限" in e.value.text


@pytest.mark.parametrize("events, said", [
    ([(0, "data: {not json\n\n")], "不是 JSON"),
    ([(0, ": only a comment\n\n")], "是空的"),
    ([], "是空的"),
])
def test_a_stream_that_cannot_be_read_is_a_bad_answer(tmp_path, server, events, said):
    server.add(Step(events=events))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind == "bad_answer" and said in e.value.text and len(server.requests) == 1


def test_a_stream_bigger_than_the_cap_is_not_read(tmp_path, server, monkeypatch):
    monkeypatch.setattr(llm, "ANSWER_MAX", 200)
    server.add(Step(events=[(0, chunk({"content": "长" * 30})) for _ in range(5)]))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind == "bad_answer" and "太长" in e.value.text


def an_event(kind, **fields):
    return {"type": kind, **fields}


def test_anthropic_pieces_become_one_answer_and_the_thinking_goes_back_as_it_came(tmp_path, server):
    server.add(Step(events=[
        (0, "event: message_start\n" + "data: " + json.dumps(an_event("message_start", message={
            "id": "msg_1", "type": "message", "role": "assistant", "content": [],
            "usage": {"input_tokens": 30, "output_tokens": 1}})) + "\n\n"),
        (0.1, an_event("content_block_start", index=0, content_block={"type": "thinking", "thinking": ""})),
        (0, an_event("content_block_delta", index=0, delta={"type": "thinking_delta", "thinking": "想一"})),
        (0, an_event("content_block_delta", index=0, delta={"type": "thinking_delta", "thinking": "想"})),
        (0, an_event("content_block_delta", index=0, delta={"type": "signature_delta", "signature": "sig-x"})),
        (0, an_event("content_block_stop", index=0)),
        (0.2, an_event("content_block_start", index=1, content_block={"type": "text", "text": ""})),
        (0, an_event("content_block_delta", index=1, delta={"type": "text_delta", "text": "查一"})),
        (0, an_event("content_block_delta", index=1, delta={"type": "text_delta", "text": "下"})),
        (0, an_event("content_block_stop", index=1)),
        (0, an_event("content_block_start", index=2, content_block={"type": "tool_use", "id": "toolu_1", "name": "lookup", "input": {}})),
        (0, an_event("content_block_delta", index=2, delta={"type": "input_json_delta", "partial_json": "{\"q\": \"甲"})),
        (0, an_event("content_block_delta", index=2, delta={"type": "input_json_delta", "partial_json": "\"}"})),
        (0, an_event("content_block_stop", index=2)),
        (0, an_event("ping")),
        (0, an_event("message_delta", delta={"stop_reason": "tool_use"}, usage={"output_tokens": 25})),
        (0, an_event("message_stop")),
    ]), Step(events=[(0, an_event("message_start", message={"usage": {"input_tokens": 40}})),
                     (0, an_event("content_block_start", index=0, content_block={"type": "text", "text": ""})),
                     (0, an_event("content_block_delta", index=0, delta={"type": "text_delta", "text": "好了"})),
                     (0, an_event("message_delta", delta={"stop_reason": "end_turn"}, usage={"output_tokens": 2}))]))
    c = client_for(tmp_path, server, protocol="anthropic")
    reply = c.chat("s", [user(text("查甲"))], [tool()])
    assert reply.text == "查一下" and reply.stop == "tools" and reply.usage == {"in": 30, "out": 25}
    assert reply.tool_calls == [{"id": "toolu_1", "name": "lookup", "args": {"q": "甲"}}]
    t = reply.timing
    assert t["streamed"] and t["first_token"] < t["first_answer"] and t["first_answer"] >= 0.25
    assert server.requests[0]["body"]["stream"] is True and "stream_options" not in server.requests[0]["body"]
    history = [user(text("查甲")), reply.message,
               user({"type": "tool_result", "id": "toolu_1", "text": "甲在", "images": []})]
    assert c.chat("s", history, [tool()]).text == "好了"
    back = server.requests[1]["body"]["messages"][1]["content"]
    assert back[0] == {"type": "thinking", "thinking": "想一想", "signature": "sig-x"}
    assert back[2]["type"] == "tool_use" and back[2]["input"] == {"q": "甲"}


def test_anthropic_tool_input_that_is_not_json_round_trips_as_raw(tmp_path, server):
    server.add(Step(events=[
        (0, an_event("content_block_start", index=0, content_block={"type": "tool_use", "id": "t1", "name": "lookup", "input": {}})),
        (0, an_event("content_block_delta", index=0, delta={"type": "input_json_delta", "partial_json": "{\"q\": "})),
        (0, an_event("message_delta", delta={"stop_reason": "tool_use"}, usage={"output_tokens": 3}))]))
    reply = client_for(tmp_path, server, protocol="anthropic").chat("s", [user(text("q"))], [tool()])
    assert set(reply.tool_calls[0]["args"]) == {"_raw"}


def test_the_stream_setting_is_on_by_default_and_must_be_true_or_false():
    assert agent_settings.DEFAULT_PROVIDER["stream"] is True
    base = {"agent": {"provider": {"key_file": "/x"}}}
    assert agent_settings.provider_of(base)["stream"] is True
    assert agent_settings.provider_of({"agent": {"provider": {"key_file": "/x", "stream": False}}})["stream"] is False
    for bad in ("true", 1, None, "off"):
        with pytest.raises(agent_settings.SettingsError) as e:
            agent_settings.provider_of({"agent": {"provider": {"key_file": "/x", "stream": bad}}})
        assert "stream" in str(e.value)
