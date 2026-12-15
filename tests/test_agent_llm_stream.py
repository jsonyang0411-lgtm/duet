"""P9.1: src/agent/llm.py reading answers as server-sent events (both protocols), against a scripted fake model server on
127.0.0.1.  Every name, key and number is made up (``小美测试``, ``demo_01``, ``sk-test``)."""

import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.agent import llm, settings as agent_settings  # noqa: E402
from src.agent.llm import Client, ModelError, SSEParser  # noqa: E402

from test_agent_llm import an, make_settings, oa, text, tool, user  # noqa: E402

SSE = "text/event-stream"


# ── a fake model server that can stream ───────────────────────────────────────────────────────────────────────────

class Answer:
    """One scripted HTTP answer: ``chunks`` written one by one (``pause`` seconds before each after the first), as a
    close-delimited body or (``chunked``) in chunked transfer encoding; ``cut`` closes a chunked body without its end."""

    def __init__(self, chunks, status=200, ctype=SSE, pause=0.0, chunked=False, cut=False, stall=0.0):
        self.chunks = [c.encode("utf-8") if isinstance(c, str) else c for c in chunks]
        self.status, self.ctype, self.pause, self.chunked, self.cut, self.stall = status, ctype, pause, chunked, cut, stall


def as_json(body, status=200):
    return Answer([json.dumps(body, ensure_ascii=False)], status=status, ctype="application/json")


class StreamServer:
    def __init__(self):
        self.script, self.requests = [], []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_POST(self):
                size = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(size).decode("utf-8")) if size else None
                outer.requests.append({"path": self.path, "headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})
                step = outer.script.pop(0) if outer.script else as_json({"error": {"message": "script ran out"}}, 500)
                self.close_connection = True
                try:
                    self.send_response(step.status)
                    self.send_header("Content-Type", step.ctype + ("; charset=utf-8" if step.ctype == SSE else ""))
                    self.send_header("Connection", "close")
                    if step.chunked:
                        self.send_header("Transfer-Encoding", "chunked")
                    elif step.ctype != SSE:
                        self.send_header("Content-Length", str(sum(len(c) for c in step.chunks)))
                    self.end_headers()
                    for n, chunk in enumerate(step.chunks):
                        if n and step.pause:
                            time.sleep(step.pause)
                        self.wfile.write(b"%x\r\n%s\r\n" % (len(chunk), chunk) if step.chunked else chunk)
                        self.wfile.flush()
                    if step.stall:
                        time.sleep(step.stall)
                    if step.chunked and not step.cut:
                        self.wfile.write(b"0\r\n\r\n")
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def add(self, *answers):
        self.script.extend(answers)

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def server():
    s = StreamServer()
    yield s
    s.close()


def client(tmp_path, server, protocol="openai", slept=None, **provider):
    return Client(make_settings(tmp_path, server.port, protocol, **provider),
                  sleep=(slept.append if slept is not None else (lambda s: None)))


def ask(c, tools=()):
    return c.chat("系统话", [user(text("在吗"))], list(tools))


def same(a, b):
    """Two replies say the same thing (what loop.py and metrics.py read of them)."""
    return (a.text, a.tool_calls, a.message, a.usage, a.stop) == (b.text, b.tool_calls, b.message, b.usage, b.stop)


# ── the events of each protocol ───────────────────────────────────────────────────────────────────────────────────

def oa_events(*chunks, done=True):
    """``data:`` events of chat/completions chunks, ``[DONE]`` at the end."""
    out = ["data: " + json.dumps(c, ensure_ascii=False) + "\n\n" for c in chunks]
    return out + (["data: [DONE]\n\n"] if done else [])


def delta(finish=None, **d):
    return {"id": "chatcmpl-1", "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": d, "finish_reason": finish}]}


def usage_chunk(prompt, completion, cached=None):
    usage = {"prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": prompt + completion}
    if cached is not None:
        usage["prompt_tokens_details"] = {"cached_tokens": cached}
    return {"id": "chatcmpl-1", "object": "chat.completion.chunk", "choices": [], "usage": usage}


def an_events(*events):
    return ["event: " + e["type"] + "\ndata: " + json.dumps(e, ensure_ascii=False) + "\n\n" for e in events]


def start(input_tokens=5, read=0, write=0):
    usage = {"input_tokens": input_tokens, "output_tokens": 1}
    if read or write:
        usage.update(cache_read_input_tokens=read, cache_creation_input_tokens=write)
    return {"type": "message_start", "message": {"id": "msg_1", "type": "message", "role": "assistant", "model": "model-x",
                                                 "content": [], "stop_reason": None, "usage": usage}}


def block(at, kind, **fields):
    shapes = {"text": {"type": "text", "text": ""}, "thinking": {"type": "thinking", "thinking": "", "signature": ""},
              "tool_use": {"type": "tool_use", "input": {}}, "redacted_thinking": {"type": "redacted_thinking"}}
    return {"type": "content_block_start", "index": at, "content_block": {**shapes[kind], **fields}}


def piece(at, kind, value):
    name = {"text_delta": "text", "thinking_delta": "thinking", "signature_delta": "signature", "input_json_delta": "partial_json"}[kind]
    return {"type": "content_block_delta", "index": at, "delta": {"type": kind, name: value}}


def stop(at):
    return {"type": "content_block_stop", "index": at}


def ending(reason="end_turn", out=7):
    return [{"type": "message_delta", "delta": {"stop_reason": reason, "stop_sequence": None}, "usage": {"output_tokens": out}},
            {"type": "message_stop"}]


# ── openai protocol ───────────────────────────────────────────────────────────────────────────────────────────────

def test_openai_streams_text_and_the_request_says_so(tmp_path, server):
    server.add(Answer(oa_events(delta(role="assistant", content=""), delta(content="你好，"), delta(content="小美测试。"),
                                delta(finish="stop"), usage_chunk(11, 3))))
    reply = ask(client(tmp_path, server), [tool()])
    req = server.requests[0]
    assert req["headers"]["accept"] == SSE
    assert req["body"]["stream"] is True and req["body"]["stream_options"] == {"include_usage": True}
    assert reply.text == "你好，小美测试。" and reply.stop == "end" and reply.usage == {"in": 11, "out": 3}
    assert reply.message == {"role": "assistant", "content": [{"type": "text", "text": "你好，小美测试。"}]}


def test_openai_stream_off_asks_as_before(tmp_path, server):
    server.add(as_json(oa("好", tokens=(11, 3))))
    reply = ask(client(tmp_path, server, stream=False))
    req = server.requests[0]
    assert "stream" not in req["body"] and "stream_options" not in req["body"] and req["headers"]["accept"] == "application/json"
    assert reply.text == "好"


def test_openai_reasoning_and_several_tool_calls_in_pieces_equal_the_plain_answer(tmp_path, server):
    calls = [("lookup", {"q": "甲乙", "n": 2}), ("other", {})]
    server.add(Answer(oa_events(
        delta(role="assistant", reasoning_content="先查"), delta(reasoning_content="再说"), delta(content="我查一下"),
        delta(tool_calls=[{"index": 0, "id": "call_1", "type": "function", "function": {"name": "lookup", "arguments": ""}}]),
        delta(tool_calls=[{"index": 0, "function": {"arguments": '{"q": "甲'}}]),
        delta(tool_calls=[{"index": 1, "id": "call_2", "type": "function", "function": {"name": "other", "arguments": "{"}}]),
        delta(tool_calls=[{"index": 0, "function": {"arguments": '乙", "n": 2}'}}]),
        delta(tool_calls=[{"index": 1, "function": {"arguments": "}"}}]),
        delta(finish="tool_calls"), usage_chunk(5, 7))),
        as_json(oa("我查一下", calls, reasoning="先查再说")))
    streamed = ask(client(tmp_path, server, thinking="default"), [tool()])
    plain = ask(client(tmp_path, server, thinking="default", stream=False), [tool()])
    assert streamed.tool_calls == [{"id": "call_1", "name": "lookup", "args": {"q": "甲乙", "n": 2}},
                                   {"id": "call_2", "name": "other", "args": {}}]
    assert streamed.message["extra"] == {"reasoning_content": "先查再说"} and streamed.stop == "tools"
    assert same(streamed, plain)


def test_openai_a_gateway_that_repeats_the_id_and_name_in_every_chunk(tmp_path, server):
    server.add(Answer(oa_events(
        delta(tool_calls=[{"index": 0, "id": "call_9", "function": {"name": "lookup", "arguments": '{"q":'}}]),
        delta(tool_calls=[{"index": 0, "id": "call_9", "function": {"name": "lookup", "arguments": ' "demo_01"}'}}]),
        delta(finish="tool_calls"))))
    reply = ask(client(tmp_path, server), [tool()])
    assert reply.tool_calls == [{"id": "call_9", "name": "lookup", "args": {"q": "demo_01"}}]


def test_openai_usage_with_cached_tokens_on_both_ways(tmp_path, server):
    server.add(Answer(oa_events(delta(content="好"), delta(finish="stop"), usage_chunk(900, 4, cached=768))))
    assert ask(client(tmp_path, server)).usage == {"in": 900, "out": 4, "cache_read": 768}
    plain = oa("好", tokens=(900, 4))
    plain["usage"]["prompt_tokens_details"] = {"cached_tokens": 768}
    server.add(as_json(plain), Answer(oa_events(delta(content="好"), delta(finish="stop"), usage_chunk(900, 4, cached=0))))
    assert ask(client(tmp_path, server)).usage == {"in": 900, "out": 4, "cache_read": 768}
    assert ask(client(tmp_path, server)).usage == {"in": 900, "out": 4}   # (none read from the cache: no key)


def test_openai_a_400_about_stream_options_then_about_stream_falls_back_step_by_step(tmp_path, server):
    server.add(as_json({"error": {"message": "Unrecognized request argument supplied: stream_options"}}, 400),
               as_json({"error": {"message": "stream: streaming is not supported by this gateway"}}, 400),
               as_json(oa("不流也行")), as_json(oa("又好")))
    c = client(tmp_path, server)
    assert ask(c).text == "不流也行"
    first, second, third = (r["body"] for r in server.requests)
    assert first["stream"] is True and "stream_options" in first
    assert second["stream"] is True and "stream_options" not in second
    assert "stream" not in third and "stream_options" not in third
    assert server.requests[2]["headers"]["accept"] == "application/json"
    assert {"stream", "stream_options"} <= c._dropped
    assert ask(c).text == "又好" and "stream" not in server.requests[3]["body"] and len(server.requests) == 4


def test_openai_a_400_about_stream_options_alone_keeps_streaming(tmp_path, server):
    server.add(as_json({"error": {"message": "stream_options.include_usage is not allowed"}}, 400),
               Answer(oa_events(delta(content="好"), delta(finish="stop"))))
    c = client(tmp_path, server)
    reply = ask(c)
    assert reply.text == "好" and reply.usage == {"in": 0, "out": 0}
    assert server.requests[1]["body"]["stream"] is True and "stream_options" not in server.requests[1]["body"]
    assert c._dropped == {"stream_options"}


def test_a_400_about_something_else_is_still_the_callers(tmp_path, server):
    server.add(as_json({"error": {"message": "messages: too many images (upstream check)"}}, 400))
    c = client(tmp_path, server)
    with pytest.raises(ModelError) as e:
        ask(c)
    assert e.value.kind == "refused" and len(server.requests) == 1 and c._dropped == set()


def test_openai_an_error_inside_the_stream(tmp_path, server):
    server.add(Answer(oa_events(delta(content="写到"), {"error": {"message": "internal failure", "type": "server_error"}}, done=False)),
               Answer(oa_events(delta(content="第二次"), delta(finish="stop"))))
    assert ask(client(tmp_path, server)).text == "第二次" and len(server.requests) == 2   # (network: asked again once)


def test_openai_content_filter_and_length_read_from_the_stream(tmp_path, server):
    server.add(Answer(oa_events(delta(content="写到一半"), delta(finish="length"))),
               Answer(oa_events(delta(content="x"), delta(finish="content_filter"))))
    c = client(tmp_path, server)
    assert ask(c).stop == "length"
    with pytest.raises(ModelError) as e:
        ask(c)
    assert e.value.kind == "refused"


# ── anthropic protocol ────────────────────────────────────────────────────────────────────────────────────────────

def test_anthropic_streams_text_with_the_cache_counts(tmp_path, server):
    server.add(Answer(an_events(start(input_tokens=12, read=4000, write=300), {"type": "ping"}, block(0, "text"),
                                piece(0, "text_delta", "好的，"), piece(0, "text_delta", "小美测试"), stop(0), *ending(out=9))))
    reply = ask(client(tmp_path, server, "anthropic"), [tool()])
    req = server.requests[0]
    assert req["headers"]["accept"] == SSE and req["body"]["stream"] is True and "stream_options" not in req["body"]
    assert reply.text == "好的，小美测试" and reply.stop == "end"
    assert reply.usage == {"in": 12 + 4000 + 300, "out": 9, "cache_read": 4000, "cache_write": 300}
    assert "extra" not in reply.message


def test_anthropic_thinking_with_signature_and_several_tool_uses_round_trip(tmp_path, server):
    events = an_events(
        start(), block(0, "thinking"), piece(0, "thinking_delta", "先看"), piece(0, "thinking_delta", "订单"),
        piece(0, "signature_delta", "sig-demo-01"), stop(0),
        block(1, "redacted_thinking", data="opaque-demo"), stop(1),
        block(2, "text"), piece(2, "text_delta", "我查"), stop(2),
        block(3, "tool_use", id="toolu_1", name="lookup"), piece(3, "input_json_delta", ""),
        piece(3, "input_json_delta", '{"q": "甲'), piece(3, "input_json_delta", '乙"}'), stop(3),
        block(4, "tool_use", id="toolu_2", name="other"), stop(4), *ending("tool_use"))
    expected = [{"type": "thinking", "thinking": "先看订单", "signature": "sig-demo-01"},
                {"type": "redacted_thinking", "data": "opaque-demo"},
                {"type": "text", "text": "我查"},
                {"type": "tool_use", "id": "toolu_1", "name": "lookup", "input": {"q": "甲乙"}},
                {"type": "tool_use", "id": "toolu_2", "name": "other", "input": {}}]
    plain = an("我查", [("lookup", {"q": "甲乙"}), ("other", {})])
    plain["content"] = expected
    server.add(Answer(events), as_json(plain), as_json(an("完")))
    c = client(tmp_path, server, "anthropic", thinking="default")
    first = ask(c, [tool()])
    assert first.message["extra"]["anthropic_content"] == expected
    assert first.tool_calls == [{"id": "toolu_1", "name": "lookup", "args": {"q": "甲乙"}}, {"id": "toolu_2", "name": "other", "args": {}}]
    assert first.stop == "tools"
    assert same(first, ask(client(tmp_path, server, "anthropic", thinking="default", stream=False), [tool()]))
    results = user({"type": "tool_result", "id": "toolu_1", "text": "r", "error": False, "images": []},
                   {"type": "tool_result", "id": "toolu_2", "text": "r", "error": False, "images": []})
    c.chat("s", [user(text("查")), first.message, results], [tool()])
    sent = server.requests[2]["body"]["messages"][1]["content"]
    assert [{k: v for k, v in b.items() if k != "cache_control"} for b in sent] == expected   # the signature went back


def test_anthropic_an_error_event_is_read_by_its_type(tmp_path, server):
    overloaded = {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}
    server.add(Answer(an_events(start(), overloaded)), Answer(an_events(start(), block(0, "text"), piece(0, "text_delta", "好"),
                                                                        stop(0), *ending())))
    slept = []
    assert ask(client(tmp_path, server, "anthropic", slept=slept)).text == "好" and slept == [2.0]   # (as a 529: rate)
    server.add(Answer(an_events(start(), {"type": "error", "error": {"type": "invalid_request_error", "message": "prompt is too long"}})))
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server, "anthropic"))
    assert e.value.kind == "refused" and "too long" in e.value.text and len(server.requests) == 3


def test_anthropic_a_400_about_stream_falls_back_to_a_plain_request(tmp_path, server):
    server.add(as_json({"type": "error", "error": {"type": "invalid_request_error", "message": "stream: Extra inputs are not permitted"}}, 400),
               as_json(an("好")))
    c = client(tmp_path, server, "anthropic")
    assert ask(c).text == "好" and "stream" not in server.requests[1]["body"] and c._dropped == {"stream"}


def test_anthropic_cut_off_tool_input_and_max_tokens(tmp_path, server):
    server.add(Answer(an_events(start(), block(0, "tool_use", id="toolu_1", name="lookup"),
                                piece(0, "input_json_delta", '{"q": "半'), stop(0), *ending("max_tokens"))))
    reply = ask(client(tmp_path, server, "anthropic"), [tool()])
    assert reply.tool_calls[0]["args"] == {"_raw": json.dumps('{"q": "半')} and reply.stop == "tools"


# ── a server that does not stream, a stream that breaks ───────────────────────────────────────────────────────────

@pytest.mark.parametrize("protocol", ["openai", "anthropic"])
def test_a_server_that_ignores_stream_and_answers_json(tmp_path, server, protocol):
    server.add(as_json(oa("照旧", tokens=(3, 2)) if protocol == "openai" else an("照旧", tokens=(3, 2))))
    reply = ask(client(tmp_path, server, protocol))
    assert server.requests[0]["body"]["stream"] is True
    assert reply.text == "照旧" and reply.usage == {"in": 3, "out": 2}


def test_events_under_another_content_type_are_read_as_events(tmp_path, server):
    """A gateway that streams but labels the answer as something else: neither JSON nor a reason to fail."""
    server.add(Answer(oa_events(delta(content="照样"), delta(content="读到"), delta(finish="stop"), usage_chunk(4, 2)), ctype="text/plain"))
    reply = ask(client(tmp_path, server))
    assert reply.text == "照样读到" and reply.usage == {"in": 4, "out": 2}
    server.add(Answer(an_events(start(input_tokens=6), block(0, "text"), piece(0, "text_delta", "也读到"), stop(0), *ending(out=3)),
                      ctype="application/octet-stream"))
    reply = ask(client(tmp_path, server, "anthropic"))
    assert reply.text == "也读到" and reply.usage == {"in": 6, "out": 3}


def test_what_is_neither_json_nor_events_is_a_bad_answer_and_cut_events_are_network(tmp_path, server):
    server.add(Answer(["<html>网关出错了</html>"], ctype="text/html"))
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server))
    assert e.value.kind == "bad_answer" and len(server.requests) == 1
    cut = Answer(oa_events(delta(content="写到一半"), done=False), ctype="text/plain")
    server.add(cut, cut)
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server))
    assert e.value.kind == "network"
    server.add(Answer(["data: 不是事件\n\n"], ctype="text/plain"))       # stream off: nothing is guessed
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server, stream=False))
    assert e.value.kind == "bad_answer"


def test_a_stream_cut_short_is_network_and_asked_again(tmp_path, server):
    cut = oa_events(delta(content="写到一半"), done=False)
    server.add(Answer(cut), Answer(oa_events(delta(content="第二次"), delta(finish="stop"))))
    assert ask(client(tmp_path, server)).text == "第二次" and len(server.requests) == 2
    server.add(Answer(cut), Answer(cut))
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server))
    assert e.value.kind == "network" and "中途断了" in e.value.text


def test_a_chunked_stream_cut_without_its_end_is_network(tmp_path, server):
    events = an_events(start(), block(0, "text"), piece(0, "text_delta", "写到"))
    server.add(Answer(events, chunked=True, cut=True), Answer(events, chunked=True, cut=True))
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server, "anthropic"))
    assert e.value.kind == "network" and len(server.requests) == 2


def test_half_an_event_at_the_end_is_network_a_bad_one_inside_is_bad_answer(tmp_path, server):
    server.add(Answer(['data: {"choices": [{"delta": {"content": "半'], ), Answer(['data: {"choices": [{"delta": {"content": "半']))
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server))
    assert e.value.kind == "network" and len(server.requests) == 2
    server.add(Answer(["data: {not json}\n\n"] + oa_events(delta(content="好"), delta(finish="stop"))))
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server))
    assert e.value.kind == "bad_answer" and len(server.requests) == 3   # (not asked again)


def test_a_stall_inside_the_stream_is_a_timeout_after_stream_idle_sec(tmp_path, server):
    stalled = Answer(oa_events(delta(content="写到"), done=False), stall=2.0)
    server.add(stalled, Answer(oa_events(delta(content="第二次"), delta(finish="stop"))))
    c = client(tmp_path, server, timeout_sec=30, stream_idle_sec=0.5)
    began = time.monotonic()
    assert ask(c).text == "第二次" and len(server.requests) == 2
    assert time.monotonic() - began < 1.8          # (the 0.5 s of silence, not the 30 s of timeout_sec)
    server.add(Answer(oa_events(delta(content="a"), done=False), stall=2.0), Answer(oa_events(delta(content="b"), done=False), stall=2.0))
    with pytest.raises(ModelError) as e:
        ask(c)
    assert e.value.kind == "timeout" and "0.5 秒" in e.value.text


def test_a_slow_stream_whose_pieces_keep_coming_is_not_a_timeout(tmp_path, server):
    """The idle wait is for each piece: a stream that takes longer than it in all, piece by piece, is read whole."""
    server.add(Answer(oa_events(*[delta(content=str(n)) for n in range(5)], delta(finish="stop")), pause=0.25))
    assert ask(client(tmp_path, server, stream_idle_sec=0.6)).text == "01234"


def test_answer_max_still_holds_for_a_stream(tmp_path, server, monkeypatch):
    monkeypatch.setattr(llm, "ANSWER_MAX", 300)
    server.add(Answer(oa_events(*[delta(content="长" * 20) for _ in range(20)], delta(finish="stop"))))
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server))
    assert e.value.kind == "bad_answer" and "太长" in e.value.text and len(server.requests) == 1


# ── the edges of server-sent events ───────────────────────────────────────────────────────────────────────────────

def feed_all(data, cuts):
    """Feed ``data`` cut at every offset in ``cuts``; the events of all the pieces and the end."""
    parser, events, at = SSEParser(), [], 0
    for cut in list(cuts) + [len(data)]:
        events += parser.feed(data[at:cut])
        at = cut
    return events + parser.close()


def test_sse_crlf_comments_and_multi_line_data():
    data = ": keep-alive\r\n\r\nevent: ping\r\ndata: {}\r\n\r\n: another\r\ndata: first\r\ndata:second\r\ndata\r\n\r\nid: 7\nretry: 10\n\n".encode()
    assert feed_all(data, []) == [("ping", "{}"), ("message", "first\nsecond\n")]


def test_sse_any_cut_of_the_bytes_gives_the_same_events():
    """Every place a read may end: in the middle of a line, between CR and LF, inside one character's UTF-8 bytes."""
    data = ("data: {\"t\": \"小美测试😀\"}\r\n\r\n: ping\n\ndata: 二\r\n\r\n").encode("utf-8")
    whole = feed_all(data, [])
    assert whole == [("message", '{"t": "小美测试😀"}'), ("message", "二")]
    for cut in range(1, len(data)):
        assert feed_all(data, [cut]) == whole
    assert feed_all(data, range(1, len(data))) == whole   # (one byte at a time)


def test_sse_a_lone_cr_ends_a_line_and_the_end_gives_an_unfinished_event():
    assert feed_all(b"data: a\rdata: b\r\rdata: c", []) == [("message", "a\nb"), ("message", "c")]


def test_a_chunked_stream_cut_inside_lines_and_characters_end_to_end(tmp_path, server):
    raw = "".join(oa_events(delta(content="小美"), delta(content="测试😀"), delta(finish="stop"), usage_chunk(4, 2))).replace("\n", "\r\n")
    data = ": keep-alive\r\n\r\n".encode() + raw.encode("utf-8")
    cuts = [5, data.index("美".encode()) + 1, data.index("😀".encode()) + 2, data.index(b"[DONE]") - 3]
    chunks = [data[a:b] for a, b in zip([0] + cuts, cuts + [len(data)])]
    server.add(Answer(chunks, chunked=True, pause=0.05))
    reply = ask(client(tmp_path, server))
    assert reply.text == "小美测试😀" and reply.usage == {"in": 4, "out": 2}


# ── the two settings ─────────────────────────────────────────────────────────────────────────────────────────────

def provider(**section):
    return agent_settings.provider_of({"agent": {"provider": {"key_file": "k.txt", **section}}})


def test_stream_settings_default_and_take_good_values():
    plain = provider()
    assert plain["stream"] is True and plain["stream_idle_sec"] == 60
    assert agent_settings.DEFAULT_PROVIDER["stream"] is True and agent_settings.DEFAULT_PROVIDER["stream_idle_sec"] == 60
    assert provider(stream=False, stream_idle_sec=10)["stream"] is False
    assert provider(stream_idle_sec=300)["stream_idle_sec"] == 300
    assert provider(stream_idle_sec=45.5)["stream_idle_sec"] == 45.5


@pytest.mark.parametrize("section,word", [
    ({"stream": "yes"}, "stream"), ({"stream": 1}, "stream"), ({"stream": None}, "stream"),
    ({"stream_idle_sec": 9}, "stream_idle_sec"), ({"stream_idle_sec": 301}, "stream_idle_sec"),
    ({"stream_idle_sec": "60"}, "stream_idle_sec"), ({"stream_idle_sec": True}, "stream_idle_sec"),
    ({"stream_idle_sec": None}, "stream_idle_sec"), ({"stream_idle_sec": float("nan")}, "stream_idle_sec"),
    ({"stream_timeout": 60}, "不认识"),
], ids=lambda v: json.dumps(v) if isinstance(v, dict) else v)
def test_stream_settings_refuse_what_cannot_work(section, word):
    with pytest.raises(agent_settings.SettingsError) as e:
        provider(**section)
    assert word in str(e.value) and "config.json" in str(e.value)


def test_a_stream_that_never_ends_stops_at_the_total_limit(tmp_path, server, monkeypatch):
    """Pieces keep coming (a gateway's heartbeat, a model that never stops): each comes well inside ``stream_idle_sec``,
    but the whole answer may take only ``STREAM_TOTAL_FACTOR`` × ``timeout_sec``."""
    monkeypatch.setattr(llm, "STREAM_TOTAL_FACTOR", 0.2, raising=False)   # 5 s × 0.2 = 1 s in all
    endless = [delta(content=str(n)) for n in range(40)]
    server.add(Answer(oa_events(*endless, delta(finish="stop")), pause=0.1),
               Answer(oa_events(*endless, delta(finish="stop")), pause=0.1))
    began = time.monotonic()
    with pytest.raises(ModelError) as e:
        ask(client(tmp_path, server, stream_idle_sec=10))
    assert e.value.kind == "timeout" and "总时限" in e.value.text and len(server.requests) == 2
    assert time.monotonic() - began < 3.5
