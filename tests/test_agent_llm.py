"""src/agent/llm.py against a scripted fake model server on 127.0.0.1 (both protocols).  All data is invented."""

import base64
import json
import struct
import sys
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.agent import llm, settings as agent_settings  # noqa: E402
from src.agent.base import READ, Tool, ToolResult  # noqa: E402
from src.agent.llm import Client, ModelError  # noqa: E402

KEY = "sk-test-0123456789-SECRET"


# ── a scripted fake model server ────────────────────────────────────────────────────────────────────────────────

class Step:
    """One scripted HTTP answer: a JSON body, raw bytes, a delay before answering, or a body cut short.  ``events``: a
    server-sent event stream instead, each item ``(pause before it, a JSON-able event or a raw line string)``."""

    def __init__(self, body=None, status=200, raw=None, delay=0.0, cut=False, headers=None, events=None):
        self.body, self.status, self.raw, self.delay, self.cut, self.headers = body, status, raw, delay, cut, headers or {}
        self.events = events


class FakeServer:
    def __init__(self):
        self.script, self.requests = [], []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                size = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(size).decode("utf-8")) if size else None
                outer.requests.append({"path": self.path, "headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})
                step = outer.script.pop(0) if outer.script else Step({"error": {"message": "script ran out"}}, 500)
                try:
                    if step.delay:
                        time.sleep(step.delay)
                    if step.events is not None:
                        self.send_response(step.status)
                        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                        self.send_header("Cache-Control", "no-cache")
                        self.end_headers()
                        for pause, event in step.events:
                            if pause:
                                time.sleep(pause)
                            line = event if isinstance(event, str) else "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
                            self.wfile.write(line.encode("utf-8"))
                            self.wfile.flush()
                        self.close_connection = True
                        return
                    raw = step.raw if step.raw is not None else json.dumps(step.body, ensure_ascii=False).encode("utf-8")
                    self.send_response(step.status)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw) + (60 if step.cut else 0)))
                    for k, v in step.headers.items():
                        self.send_header(k, v)
                    self.end_headers()
                    self.wfile.write(raw[: len(raw) // 2] if step.cut else raw)
                    self.wfile.flush()
                    self.close_connection = True
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.url = f"http://127.0.0.1:{self.port}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def add(self, *steps):
        self.script.extend(steps)

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def server():
    s = FakeServer()
    yield s
    s.close()


def make_settings(tmp_path, port, protocol="openai", key=KEY, **provider):
    key_file = tmp_path / "key.txt"
    if key is not None:
        key_file.write_text(key + "\n", encoding="utf-8")
    prov = {**agent_settings.DEFAULT_PROVIDER, "protocol": protocol, "base_url": f"http://127.0.0.1:{port}",
            "key_file": str(key_file), "model": "model-x", "timeout_sec": 5, "thinking": "off", **provider}
    return agent_settings.Settings(home=tmp_path, config={}, config_file=tmp_path / "config.json", provider=prov, max_steps=40,
                                   preview_minutes=30, keep_days=14, workspace=tmp_path / "ws")


def oa(text=None, calls=(), finish=None, reasoning=None, tokens=(5, 7)):
    """An OpenAI-style answer; ``calls`` is [(name, arguments dict or raw string)]."""
    msg = {"role": "assistant", "content": text}
    if calls:
        msg["tool_calls"] = [{"id": f"call_{i}", "type": "function", "function": {
            "name": n, "arguments": a if isinstance(a, str) else json.dumps(a)}} for i, (n, a) in enumerate(calls, 1)]
    if reasoning:
        msg["reasoning_content"] = reasoning
    return {"choices": [{"index": 0, "message": msg, "finish_reason": finish or ("tool_calls" if calls else "stop")}],
            "usage": {"prompt_tokens": tokens[0], "completion_tokens": tokens[1]}}


def an(text=None, calls=(), stop=None, thinking=None, tokens=(5, 7)):
    content = [{"type": "thinking", "thinking": thinking, "signature": "sig"}] if thinking else []
    if text:
        content.append({"type": "text", "text": text})
    content += [{"type": "tool_use", "id": f"toolu_{i}", "name": n, "input": a} for i, (n, a) in enumerate(calls, 1)]
    return {"id": "msg_1", "type": "message", "role": "assistant", "content": content,
            "stop_reason": stop or ("tool_use" if calls else "end_turn"), "usage": {"input_tokens": tokens[0], "output_tokens": tokens[1]}}


def tool(name="lookup"):
    return Tool(name=name, about="查一个东西", kind=READ, run=lambda ctx, args: ToolResult("x"),
                schema={"type": "object", "properties": {"q": {"type": "string"}}, "required": ["q"]})


def png_bytes(w=2, h=2, rgb=(255, 0, 0)):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    rows = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def user(*blocks):
    return {"role": "user", "content": list(blocks)}


def text(t):
    return {"type": "text", "text": t}


def client_for(tmp_path, server, protocol="openai", slept=None, **provider):
    return Client(make_settings(tmp_path, server.port, protocol, **provider), sleep=(slept.append if slept is not None else (lambda s: None)))


# ── openai protocol ─────────────────────────────────────────────────────────────────────────────────────────────

def test_openai_request_shape_and_text_reply(tmp_path, server):
    server.add(Step(oa("你好，我在。", tokens=(11, 3))))
    reply = client_for(tmp_path, server).chat("系统话", [user(text("在吗"))], [tool()])
    req = server.requests[0]
    assert req["path"] == "/chat/completions"
    assert req["headers"]["authorization"] == "Bearer " + KEY
    body = req["body"]
    assert body["model"] == "model-x" and body["max_tokens"] == 16000 and body["temperature"] == 0
    assert body["thinking"] == {"type": "disabled"}
    assert body["messages"] == [{"role": "system", "content": "系统话"}, {"role": "user", "content": "在吗"}]
    assert body["tools"] == [{"type": "function", "function": {
        "name": "lookup", "description": "查一个东西", "parameters": tool().schema}}]
    assert "tool_choice" not in body
    assert reply.text == "你好，我在。" and reply.stop == "end" and reply.tool_calls == []
    assert reply.usage == {"in": 11, "out": 3}
    assert reply.message == {"role": "assistant", "content": [{"type": "text", "text": "你好，我在。"}]}


def test_the_settings_default_leaves_thinking_to_the_model(tmp_path, server):
    """settings.py's default is ``thinking: "default"``: the request names no ``thinking`` at all (the server decides)."""
    assert agent_settings.DEFAULT_PROVIDER["thinking"] == "default"
    server.add(Step(oa("好")))
    client_for(tmp_path, server, thinking="default").chat("s", [user(text("在吗"))], [tool()])
    assert "thinking" not in server.requests[0]["body"]


def test_openai_one_and_several_tool_calls(tmp_path, server):
    server.add(Step(oa("我查一下", [("lookup", {"q": "甲"})])), Step(oa(None, [("lookup", {"q": "乙"}), ("other", {})])))
    c = client_for(tmp_path, server)
    one = c.chat("s", [user(text("查甲"))], [tool()])
    assert one.stop == "tools" and one.text == "我查一下"
    assert one.tool_calls == [{"id": "call_1", "name": "lookup", "args": {"q": "甲"}}]
    assert one.message["content"] == [{"type": "text", "text": "我查一下"},
                                      {"type": "tool_use", "id": "call_1", "name": "lookup", "args": {"q": "甲"}}]
    many = c.chat("s", [user(text("查"))], [tool()])
    assert [t["name"] for t in many.tool_calls] == ["lookup", "other"] and many.text == ""
    assert [b["type"] for b in many.message["content"]] == ["tool_use", "tool_use"]


def test_openai_history_with_tool_use_and_results(tmp_path, server):
    server.add(Step(oa("好的")))
    png = tmp_path / "a.png"
    png.write_bytes(png_bytes())
    history = [user(text("查甲和乙")),
               {"role": "assistant", "content": [text("我查"), {"type": "tool_use", "id": "t1", "name": "lookup", "args": {"q": "甲"}},
                                                  {"type": "tool_use", "id": "t2", "name": "lookup", "args": {"q": "乙"}}]},
               user({"type": "tool_result", "id": "t1", "text": "甲的结果", "error": False, "images": [str(png)]},
                    {"type": "tool_result", "id": "t2", "text": "", "error": True, "images": []})]
    client_for(tmp_path, server).chat("s", history, [tool()])
    msgs = server.requests[0]["body"]["messages"]
    assert msgs[2] == {"role": "assistant", "content": "我查", "tool_calls": [
        {"id": "t1", "type": "function", "function": {"name": "lookup", "arguments": '{"q": "甲"}'}},
        {"id": "t2", "type": "function", "function": {"name": "lookup", "arguments": '{"q": "乙"}'}}]}
    # both tool messages first, the pictures (a tool message cannot hold them) in ONE user message right after
    assert msgs[3] == {"role": "tool", "tool_call_id": "t1", "content": "甲的结果"}
    assert msgs[4] == {"role": "tool", "tool_call_id": "t2", "content": "（空）"}
    assert msgs[5]["role"] == "user" and len(msgs) == 6
    parts = msgs[5]["content"]
    assert parts[0]["type"] == "text" and parts[1]["type"] == "image_url"
    url = parts[1]["image_url"]["url"]
    assert url.startswith("data:image/") and base64.b64decode(url.split(",", 1)[1])[:2] in (b"\xff\xd8", b"\x89P")


def test_openai_assistant_with_only_calls_has_null_content(tmp_path, server):
    server.add(Step(oa("ok")))
    history = [user(text("q")), {"role": "assistant", "content": [{"type": "tool_use", "id": "t1", "name": "lookup", "args": {}}]},
               user({"type": "tool_result", "id": "t1", "text": "r", "error": False, "images": []})]
    client_for(tmp_path, server).chat("s", history, [tool()])
    assert server.requests[0]["body"]["messages"][2]["content"] is None


def test_openai_user_image_and_vision_off(tmp_path, server):
    server.add(Step(oa("红色")), Step(oa("看不了")))
    png = tmp_path / "red.png"
    png.write_bytes(png_bytes())
    history = [user(text("什么颜色"), {"type": "image", "path": str(png)})]
    client_for(tmp_path, server).chat("s", history, [])
    content = server.requests[0]["body"]["messages"][1]["content"]
    assert content[0] == {"type": "text", "text": "什么颜色"} and content[1]["type"] == "image_url"
    assert "tools" not in server.requests[0]["body"]
    client_for(tmp_path, server, vision=False).chat("s", history, [])
    flat = server.requests[1]["body"]["messages"][1]["content"]
    assert isinstance(flat, str) and "没有发给模型" in flat and "看不了图片" in flat and "red.png" in flat


def test_openai_consecutive_user_messages_are_merged(tmp_path, server):
    server.add(Step(oa("ok")))
    history = [user(text("第一")), {"role": "assistant", "content": [text("答")]}, user(text("[系统记录] 卡")), user(text("第二"))]
    client_for(tmp_path, server).chat("s", history, [])
    msgs = server.requests[0]["body"]["messages"]
    assert [m["role"] for m in msgs] == ["system", "user", "assistant", "user"]
    assert msgs[3]["content"] == "[系统记录] 卡\n\n第二"


def test_openai_bad_json_arguments_become_raw_and_round_trip_valid(tmp_path, server):
    server.add(Step(oa(None, [("lookup", '{"q": "甲"')])), Step(oa("ok")))
    c = client_for(tmp_path, server)
    reply = c.chat("s", [user(text("q"))], [tool()])
    assert reply.tool_calls[0]["args"] == {"_raw": '{"q": "甲"'}
    c.chat("s", [user(text("q")), reply.message, user({"type": "tool_result", "id": "call_1", "text": "参数不对", "error": True, "images": []})], [tool()])
    sent = server.requests[1]["body"]["messages"][2]["tool_calls"][0]["function"]["arguments"]
    assert json.loads(sent) == {"_raw": '{"q": "甲"'}   # valid JSON again for the next request
    # arguments that are JSON but not an object, and empty arguments
    server.add(Step(oa(None, [("lookup", "[1, 2]")])), Step(oa(None, [("lookup", "")])))
    assert c.chat("s", [user(text("q"))], []).tool_calls[0]["args"] == {"_raw": "[1, 2]"}
    assert c.chat("s", [user(text("q"))], []).tool_calls[0]["args"] == {}


def test_openai_reasoning_content_round_trips_in_extra(tmp_path, server):
    server.add(Step(oa(None, [("lookup", {"q": "x"})], reasoning="先查再说")), Step(oa("好了")))
    c = client_for(tmp_path, server, thinking="default")
    reply = c.chat("s", [user(text("q"))], [tool()])
    assert reply.message["extra"] == {"reasoning_content": "先查再说"}
    assert "thinking" not in server.requests[0]["body"]   # provider["thinking"] == "default": left to the server
    c.chat("s", [user(text("q")), reply.message, user({"type": "tool_result", "id": "call_1", "text": "r", "error": False, "images": []})], [tool()])
    assistant = server.requests[1]["body"]["messages"][2]
    assert assistant["reasoning_content"] == "先查再说" and assistant["tool_calls"][0]["id"] == "call_1"


def test_openai_tool_choice_none_keeps_the_tools(tmp_path, server):
    server.add(Step(oa("总结")))
    client_for(tmp_path, server).chat("s", [user(text("q"))], [tool()], tool_choice="none")
    body = server.requests[0]["body"]
    assert body["tool_choice"] == "none" and len(body["tools"]) == 1


def test_openai_length_and_content_filter_and_empty(tmp_path, server):
    server.add(Step(oa("写到一半", finish="length")), Step(oa(None, finish="length")), Step(oa("x", finish="content_filter")),
               Step(oa("")), Step({"choices": []}), Step({"nothing": 1}))
    c = client_for(tmp_path, server)
    assert c.chat("s", [user(text("q"))], []).stop == "length"
    with pytest.raises(ModelError) as e:
        c.chat("s", [user(text("q"))], [])
    assert e.value.kind == "bad_answer" and "max_tokens" in e.value.text
    with pytest.raises(ModelError) as e:
        c.chat("s", [user(text("q"))], [])
    assert e.value.kind == "refused"
    for _ in range(3):
        with pytest.raises(ModelError) as e:
            c.chat("s", [user(text("q"))], [])
        assert e.value.kind == "bad_answer"


# ── errors and retries ──────────────────────────────────────────────────────────────────────────────────────────

def test_http_401_is_auth_without_retry_and_never_shows_the_key(tmp_path, server):
    server.add(Step({"error": {"message": f"bad key {KEY}"}}, 401))
    slept = []
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server, slept=slept).chat("s", [user(text("q"))], [])
    assert e.value.kind == "auth" and len(server.requests) == 1 and slept == []
    assert KEY not in e.value.text and KEY not in str(e.value) and KEY not in e.value.detail


def test_http_402_403_are_auth(tmp_path, server):
    server.add(Step({"error": {"message": "Insufficient Balance"}}, 402), Step({"error": {"message": "no"}}, 403))
    c = client_for(tmp_path, server)
    for _ in range(2):
        with pytest.raises(ModelError) as e:
            c.chat("s", [user(text("q"))], [])
        assert e.value.kind == "auth"


def test_http_429_is_retried_once_after_a_pause(tmp_path, server):
    server.add(Step({"error": {"message": "slow down"}}, 429, headers={"Retry-After": "3"}), Step(oa("过了")))
    slept = []
    assert client_for(tmp_path, server, slept=slept).chat("s", [user(text("q"))], []).text == "过了"
    assert len(server.requests) == 2 and slept == [3.0]


def test_http_429_twice_is_rate(tmp_path, server):
    server.add(Step({"error": {"message": "slow"}}, 429), Step({"error": {"message": "slow"}}, 429), Step(oa("不该读到")))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind == "rate" and len(server.requests) == 2


def test_http_500_is_network_retried_once(tmp_path, server):
    server.add(Step({"error": {"message": "boom"}}, 500), Step({"error": {"message": "boom"}}, 503))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind == "network" and len(server.requests) == 2 and "HTTP 503" in e.value.text
    server.add(Step({"error": {"message": "boom"}}, 502), Step(oa("好了")))
    assert client_for(tmp_path, server).chat("s", [user(text("q"))], []).text == "好了"


def test_http_400_is_refused_without_retry_and_says_why(tmp_path, server):
    server.add(Step({"error": {"message": "messages: too many images"}}, 400))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind == "refused" and "too many images" in e.value.text and len(server.requests) == 1


def test_hang_is_timeout_retried_once(tmp_path, server):
    server.add(Step(oa("太晚"), delay=1.6), Step(oa("第二次")))
    c = client_for(tmp_path, server, timeout_sec=1)
    assert c.chat("s", [user(text("q"))], []).text == "第二次" and len(server.requests) == 2
    server.add(Step(oa("太晚"), delay=1.6), Step(oa("太晚"), delay=1.6))
    with pytest.raises(ModelError) as e:
        c.chat("s", [user(text("q"))], [])
    assert e.value.kind == "timeout" and "1 秒" in e.value.text


def test_truncated_body_is_an_error_not_a_crash(tmp_path, server):
    server.add(Step(oa("一段很长的答复" * 5), cut=True), Step(oa("一段很长的答复" * 5), cut=True))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind in ("network", "bad_answer")
    server.add(Step(raw=b'{"choices": [{"mess'))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind == "bad_answer"


def test_connection_refused_is_network(tmp_path):
    s = FakeServer()
    s.close()   # nothing listens on this port any more
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, s).chat("s", [user(text("q"))], [])
    assert e.value.kind == "network"


def test_a_huge_answer_is_not_read(tmp_path, server, monkeypatch):
    monkeypatch.setattr(llm, "ANSWER_MAX", 200)
    server.add(Step(oa("长" * 500)))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    assert e.value.kind == "bad_answer"


def test_an_optional_field_the_server_does_not_know_is_dropped_and_remembered(tmp_path, server):
    server.add(Step({"error": {"message": "Unrecognized request argument supplied: thinking"}}, 400), Step(oa("好")), Step(oa("又好")))
    c = client_for(tmp_path, server)
    assert c.chat("s", [user(text("q"))], []).text == "好"
    assert "thinking" in server.requests[0]["body"] and "thinking" not in server.requests[1]["body"]
    assert c.chat("s", [user(text("q"))], []).text == "又好"
    assert "thinking" not in server.requests[2]["body"] and "temperature" in server.requests[2]["body"]


def test_two_unknown_optional_fields_are_dropped_one_after_the_other(tmp_path, server):
    server.add(Step({"error": {"message": "unknown field thinking"}}, 400), Step({"error": {"message": "temperature must be 0.6"}}, 400),
               Step(oa("好")), Step({"error": {"message": "something else is wrong"}}, 400))
    c = client_for(tmp_path, server)
    assert c.chat("s", [user(text("q"))], []).text == "好"
    assert "thinking" not in server.requests[2]["body"] and "temperature" not in server.requests[2]["body"]
    with pytest.raises(ModelError) as e:   # a 400 that names neither is the caller's problem, not retried
        c.chat("s", [user(text("q"))], [])
    assert e.value.kind == "refused" and len(server.requests) == 4


# ── the key ─────────────────────────────────────────────────────────────────────────────────────────────────────

def test_key_is_the_first_line_with_a_bom_tolerated_and_read_per_request(tmp_path, server):
    server.add(Step(oa("a")), Step(oa("b")))
    s = make_settings(tmp_path, server.port, key=None)
    key_file = Path(s.provider["key_file"])
    key_file.write_bytes(b"\xef\xbb\xbf  sk-first-line \r\nsecond line\n")
    c = Client(s, sleep=lambda x: None)
    c.chat("s", [user(text("q"))], [])
    key_file.write_text("sk-rotated\n", encoding="utf-8")
    c.chat("s", [user(text("q"))], [])
    assert [r["headers"]["authorization"] for r in server.requests] == ["Bearer sk-first-line", "Bearer sk-rotated"]
    assert not any("sk-first-line" in repr(v) or "sk-rotated" in repr(v) for v in vars(c).values())   # the key is on no object


def test_missing_or_empty_key_file_is_auth_in_plain_chinese(tmp_path, server):
    for provider in ({"key_file": ""}, {"key_file": str(tmp_path / "nope.txt")}):
        with pytest.raises(ModelError) as e:
            Client(make_settings(tmp_path, server.port, key=None, **provider)).chat("s", [user(text("q"))], [])
        assert e.value.kind == "auth" and "密钥" in e.value.text
    (tmp_path / "empty.txt").write_text("\n", encoding="utf-8")
    with pytest.raises(ModelError) as e:
        Client(make_settings(tmp_path, server.port, key=None, key_file=str(tmp_path / "empty.txt"))).chat("s", [user(text("q"))], [])
    assert e.value.kind == "auth" and "空" in e.value.text and server.requests == []


def test_proxy_none_ignores_the_environment_proxy(tmp_path, server, monkeypatch):
    monkeypatch.setenv("http_proxy", "http://127.0.0.1:9")
    monkeypatch.setenv("HTTP_PROXY", "http://127.0.0.1:9")
    monkeypatch.delenv("no_proxy", raising=False)
    monkeypatch.delenv("NO_PROXY", raising=False)
    server.add(Step(oa("直连")))
    assert client_for(tmp_path, server, proxy="none").chat("s", [user(text("q"))], []).text == "直连"


# ── anthropic protocol ──────────────────────────────────────────────────────────────────────────────────────────

def test_anthropic_request_shape_and_replies(tmp_path, server):
    server.add(Step(an("好的", tokens=(9, 2))), Step(an("我查", [("lookup", {"q": "甲"})])))
    c = client_for(tmp_path, server, "anthropic", base_url=f"http://127.0.0.1:{server.port}/")
    reply = c.chat("系统话", [user(text("在吗"))], [tool()])
    req = server.requests[0]
    assert req["path"] == "/v1/messages"
    assert req["headers"]["x-api-key"] == KEY and req["headers"]["anthropic-version"] == "2023-06-01"
    assert "authorization" not in req["headers"]
    body = req["body"]
    assert body["system"] == "系统话" and body["max_tokens"] == 16000 and body["model"] == "model-x"
    assert "temperature" not in body and "thinking" not in body
    assert body["messages"] == [{"role": "user", "content": [{"type": "text", "text": "在吗"}]}]
    assert body["tools"] == [{"name": "lookup", "description": "查一个东西", "input_schema": tool().schema}]
    assert reply.text == "好的" and reply.usage == {"in": 9, "out": 2} and reply.stop == "end"
    call = c.chat("s", [user(text("查甲"))], [tool()])
    assert call.stop == "tools" and call.tool_calls == [{"id": "toolu_1", "name": "lookup", "args": {"q": "甲"}}]


def test_anthropic_tool_results_come_first_with_images_and_errors(tmp_path, server):
    server.add(Step(an("好")))
    png = tmp_path / "a.png"
    png.write_bytes(png_bytes())
    history = [user(text("查")),
               {"role": "assistant", "content": [{"type": "tool_use", "id": "t1", "name": "lookup", "args": {"q": "甲"}},
                                                  {"type": "tool_use", "id": "t2", "name": "lookup", "args": {}}]},
               user(text("[系统记录] 现在 10:00"), {"type": "tool_result", "id": "t1", "text": "结果", "error": False, "images": [str(png)]},
                    {"type": "tool_result", "id": "t2", "text": "出错了", "error": True, "images": []})]
    client_for(tmp_path, server, "anthropic").chat("s", history, [tool()])
    msgs = server.requests[0]["body"]["messages"]
    assert msgs[1]["content"][0] == {"type": "tool_use", "id": "t1", "name": "lookup", "input": {"q": "甲"}}
    results = msgs[2]["content"]
    assert [b["type"] for b in results] == ["tool_result", "tool_result", "text"]
    assert results[0]["tool_use_id"] == "t1" and "is_error" not in results[0]
    assert results[0]["content"][0] == {"type": "text", "text": "结果"}
    image = results[0]["content"][1]
    assert image["type"] == "image" and image["source"]["type"] == "base64" and image["source"]["media_type"] in ("image/png", "image/jpeg")
    assert results[1] == {"type": "tool_result", "tool_use_id": "t2", "content": "出错了", "is_error": True}


def test_anthropic_user_image_and_thinking_blocks_round_trip(tmp_path, server):
    server.add(Step(an("好", [("lookup", {"q": "x"})], thinking="想一想")), Step(an("完")))
    png = tmp_path / "a.png"
    png.write_bytes(png_bytes())
    c = client_for(tmp_path, server, "anthropic")
    first = c.chat("s", [user(text("看"), {"type": "image", "path": str(png)})], [tool()])
    assert server.requests[0]["body"]["messages"][0]["content"][1]["type"] == "image"
    assert first.message["extra"]["anthropic_content"][0]["type"] == "thinking"
    c.chat("s", [user(text("看")), first.message, user({"type": "tool_result", "id": "toolu_1", "text": "r", "error": False, "images": []})], [tool()])
    sent = server.requests[1]["body"]["messages"][1]["content"]
    assert sent[0] == {"type": "thinking", "thinking": "想一想", "signature": "sig"} and sent[-1]["type"] == "tool_use"


def test_anthropic_stop_reasons_and_errors(tmp_path, server):
    server.add(Step(an("半句", stop="max_tokens")), Step(an("x", stop="refusal")), Step({"error": {"message": "Overloaded"}}, 529),
               Step({"error": {"message": "Overloaded"}}, 529), Step({"error": {"message": "invalid x-api-key"}}, 401),
               Step({"type": "error", "error": {"type": "invalid_request_error", "message": "max_tokens: too large"}}, 400))
    c = client_for(tmp_path, server, "anthropic")
    assert c.chat("s", [user(text("q"))], []).stop == "length"
    for kind in ("refused", "rate", "auth", "refused"):
        with pytest.raises(ModelError) as e:
            c.chat("s", [user(text("q"))], [])
        assert e.value.kind == kind
    assert "too large" in e.value.text
    assert len(server.requests) == 6   # the 529 was retried once, the 401 and 400 were not


def test_anthropic_tool_choice_none(tmp_path, server):
    server.add(Step(an("总结")))
    client_for(tmp_path, server, "anthropic").chat("s", [user(text("q"))], [tool()], tool_choice="none")
    assert server.requests[0]["body"]["tool_choice"] == {"type": "none"} and server.requests[0]["body"]["tools"]


# ── pictures ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_encode_image_detects_the_type_by_magic_bytes(tmp_path, monkeypatch):
    monkeypatch.setattr(llm, "_pillow", lambda: None)   # as it is: the type must come from the bytes, not the name
    samples = {"a.dat": (b"\xff\xd8\xff\xe0" + b"0" * 20, "image/jpeg"), "b.dat": (png_bytes(), "image/png"),
               "c.dat": (b"RIFF\x00\x00\x00\x00WEBPVP8 ", "image/webp"), "d.dat": (b"GIF89a" + b"0" * 10, "image/gif")}
    for name, (data, mime) in samples.items():
        (tmp_path / name).write_bytes(data)
        got = llm.encode_image(tmp_path / name)
        assert got[0] == mime and base64.b64decode(got[1]) == data
    (tmp_path / "e.png").write_bytes(b"%PDF-1.4 not a picture")
    assert "不是常见的图片格式" in llm.encode_image(tmp_path / "e.png")
    assert "文件打不开" in llm.encode_image(tmp_path / "missing.png")
    assert "看不了图片" in llm.encode_image(tmp_path / "b.dat", vision=False)


def test_encode_image_too_big_without_pillow_is_a_sentence(tmp_path, monkeypatch):
    monkeypatch.setattr(llm, "_pillow", lambda: None)
    monkeypatch.setattr(llm, "IMAGE_MAX_BYTES", 100)
    (tmp_path / "big.png").write_bytes(png_bytes(40, 40))
    got = llm.encode_image(tmp_path / "big.png")
    assert isinstance(got, str) and "超过 5 MB" in got and "big.png" in got
    monkeypatch.setattr(llm, "IMAGE_READ_MAX", 10)
    assert "文件太大" in llm.encode_image(tmp_path / "big.png")


def test_encode_image_downscales_with_pillow(tmp_path):
    Image = pytest.importorskip("PIL.Image")
    import io
    Image.new("RGB", (3200, 800), (200, 30, 30)).save(tmp_path / "wide.png")
    mime, data = llm.encode_image(tmp_path / "wide.png")
    img = Image.open(io.BytesIO(base64.b64decode(data)))
    assert mime == "image/jpeg" and img.format == "JPEG" and max(img.size) == 1568 and img.size == (1568, 392)
    Image.new("RGBA", (40, 40), (0, 0, 255, 90)).save(tmp_path / "alpha.png")   # transparency: stays a PNG
    mime, data = llm.encode_image(tmp_path / "alpha.png")
    assert mime == "image/png" and Image.open(io.BytesIO(base64.b64decode(data))).mode == "RGBA"
    (tmp_path / "broken.png").write_bytes(b"\x89PNG\r\n\x1a\n" + b"junk" * 10)   # Pillow cannot read it: sent as it is
    assert llm.encode_image(tmp_path / "broken.png")[0] == "image/png"


def test_an_unreadable_picture_becomes_a_sentence_in_the_request(tmp_path, server):
    server.add(Step(oa("好")))
    client_for(tmp_path, server).chat("s", [user(text("看"), {"type": "image", "path": str(tmp_path / "gone.png")})], [])
    content = server.requests[0]["body"]["messages"][1]["content"]
    assert isinstance(content, str) and "gone.png" in content and "没有发给模型" in content


# ── timing (2026-12-14: where a slow answer's time went) ──────────────────────────────────────────────────────────

def test_timing_of_a_retried_request_says_what_the_retry_cost(tmp_path, server):
    server.add(Step({"error": {"message": "slow down"}}, 429, headers={"Retry-After": "3"}), Step(oa("过了")))
    reply = client_for(tmp_path, server, slept=[]).chat("s", [user(text("q"))], [])
    t = reply.timing
    assert t["attempts"] == 2 and t["retry_wait"] == 3.0
    assert [(f["kind"], f["status"]) for f in t["failed"]] == [("rate", 429)]
    assert t["messages"] == 1 and t["bytes"] == len(json.dumps(server.requests[1]["body"], ensure_ascii=False).encode())


def test_timing_rides_on_the_error_when_both_attempts_fail(tmp_path, server):
    server.add(Step({"error": {"message": "boom"}}, 500), Step({"error": {"message": "boom"}}, 503))
    with pytest.raises(ModelError) as e:
        client_for(tmp_path, server).chat("s", [user(text("q"))], [])
    t = e.value.timing
    assert t["attempts"] == 2 and [f["status"] for f in t["failed"]] == [500, 503] and t["total"] >= 0


def test_timing_wait_holds_the_server_time_and_the_output_rate_follows(tmp_path, server):
    server.add(Step(oa("慢", tokens=(5, 40)), delay=0.4))
    t = client_for(tmp_path, server).chat("s", [user(text("q"))], []).timing
    assert t["wait"] >= 0.35 and t["attempts"] == 1 and "failed" not in t
    assert t["out_per_sec"] == round(40 / t["wait"], 1)


def test_timing_counts_the_pictures_sent_again_with_the_history(tmp_path, server):
    server.add(Step(oa("看到了")))
    png = tmp_path / "red.png"
    png.write_bytes(png_bytes())
    history = [user(text("看"), {"type": "image", "path": str(png)}),
               {"role": "assistant", "content": [{"type": "tool_use", "id": "c1", "name": "lookup", "args": {}}]},
               user({"type": "tool_result", "id": "c1", "text": "图", "images": [str(png), str(png)]})]
    t = client_for(tmp_path, server).chat("s", history, [tool()]).timing
    assert t["images"] == 3 and t["messages"] == 3 and t["build"] >= 0
