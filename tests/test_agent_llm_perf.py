"""Offline cache and connection regressions. Every HTTP request goes to a loopback fixture."""
import base64
import io
import json
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from src.agent import llm, settings
from test_agent_llm import KEY, make_settings, oa


@pytest.fixture
def shrink(monkeypatch):
    seen = []
    monkeypatch.setattr(llm, "_IMAGES", llm._ImageCache())
    monkeypatch.setattr(llm, "_pillow", lambda: True)
    monkeypatch.setattr(llm, "_shrink", lambda _, raw: seen.append(raw))
    return seen


def test_cache_rechecks_bytes_even_with_identical_timestamp_and_length(tmp_path, shrink):
    path = tmp_path / "a"
    path.write_bytes(b"GIF89a1")
    initial = path.stat()
    assert [base64.b64decode(llm.encode_image(path)[1]) for _ in range(10)] == [b"GIF89a1"] * 10
    assert len(shrink) == 1
    assert "看不了图片" in llm.encode_image(path, False)
    path.write_bytes(b"GIF89a2")
    os.utime(path, ns=(initial.st_atime_ns, initial.st_mtime_ns))
    assert base64.b64decode(llm.encode_image(path)[1]) == b"GIF89a2"
    path.write_bytes(b"GIF89a33")
    assert base64.b64decode(llm.encode_image(path)[1]) == b"GIF89a33"
    assert len(shrink) == 3
    before = len(llm._IMAGES.entries)
    path.write_bytes(b"not an image")
    assert "不是常见" in llm.encode_image(path)
    path.unlink()
    assert "文件打不开" in llm.encode_image(path)
    assert len(llm._IMAGES.entries) == before


def test_image_lru_by_count_and_bytes(tmp_path, shrink, monkeypatch):
    paths = [tmp_path / str(i) for i in range(65)]
    for path in paths:
        path.write_bytes(b"GIF89a")
    for path in paths[:64]:
        llm.encode_image(path)
    llm.encode_image(paths[0])
    llm.encode_image(paths[64])
    llm.encode_image(paths[0])
    assert len(shrink) == 65 and len(llm._IMAGES.entries) == 64
    llm.encode_image(paths[1])
    assert len(shrink) == 66

    assert llm.DEFAULT_PROVIDER["image_cache_bytes"] == 32 << 20
    monkeypatch.setitem(llm.DEFAULT_PROVIDER, "image_cache_bytes", llm._IMAGES.size // 32)  # two entries
    llm.encode_image(paths[2])
    assert len(llm._IMAGES.entries) == 2
    assert llm._IMAGES.size == llm.DEFAULT_PROVIDER["image_cache_bytes"]
    paths[3].write_bytes(b"GIF89a" + b"!" * 128)
    for _ in range(2):
        llm.encode_image(paths[3])
    assert len(shrink) == 69 and llm._IMAGES.size == llm.DEFAULT_PROVIDER["image_cache_bytes"]


def test_cache_parallel_reads_and_provider_opt_out(tmp_path, shrink):
    paths = [tmp_path / str(i) for i in range(10)]
    for i, path in enumerate(paths):
        path.write_bytes(b"GIF89a" + bytes([i]))
    with ThreadPoolExecutor(max_workers=8) as workers:
        results = list(workers.map(llm.encode_image, paths * 10))
    assert [base64.b64decode(r[1]) for r in results] == [path.read_bytes() for path in paths] * 10
    assert len(llm._IMAGES.entries) == 10
    assert llm._IMAGES.size == sum(entry[2] for entry in llm._IMAGES.entries.values())
    client = llm.Client(make_settings(tmp_path, 1, image_cache=False))
    history = [{"role": "user", "content": [{"type": "image", "path": paths[0]}]}]
    count = len(shrink)
    for body in (client._openai_body, client._anthropic_body):
        body("s", history, [], "")
    assert len(shrink) == count + 2


@pytest.mark.parametrize("switch", ["image_cache", "keepalive"])
def test_provider_options(switch):
    assert settings.provider_of({})[switch] is True
    assert settings.provider_of({"agent": {"provider": {switch: False}}})[switch] is False
    with pytest.raises(settings.SettingsError, match=switch):
        settings.provider_of({"agent": {"provider": {switch: 1}}})


@pytest.mark.parametrize("name", ["image_cache_max", "image_cache_bytes", "keepalive_max", "keepalive_idle_sec"])
def test_provider_caps_can_only_be_lowered(name):
    assert settings.provider_of({"agent": {"provider": {name: 1}}})[name] == 1
    for value in (0, settings.DEFAULT_PROVIDER[name] + 1, None, 1.1, True, "1"):
        with pytest.raises(settings.SettingsError, match=name):
            settings.provider_of({"agent": {"provider": {name: value}}})


@contextmanager
def loopback():
    """A scripted HTTP/1.1 server with a count of accepted TCP connections."""
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        disable_nagle_algorithm = True

        def log_message(self, *args):
            pass

        def setup(self):
            super().setup()
            self.server.accepts.append(self.client_address)

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            self.server.requests.append(self.path)
            mode = body.get("mode")
            if mode == "abort":
                self.close_connection = True
                return
            self.send_response(429 if mode == "rate" else 200)
            if mode == "rate":
                self.send_header("Retry-After", "2")
                data = json.dumps({"error": {"message": KEY}}).encode()
            elif mode == "malformed":
                data = b"{"
            elif body.get("stream"):
                self.send_header("Content-Type", "text/event-stream")
                data = b'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'
                if mode == "stream_error":
                    data += b'data: {"error":{"message":"' + KEY.encode() + b'"}}\n\n'
                if mode != "unfinished":
                    data += b'data: [DONE]\n\n'
            else:
                self.send_header("Content-Type", "application/json")
                data = json.dumps(oa("ok")).encode()
            if mode == "stall":
                self.send_header("Content-Length", str(len(data) + 2))
                self.end_headers()
                self.wfile.write(data)
                self.server.release.wait(3)
                self.close_connection = True
                return
            if mode in ("chunked", "missing_end"):
                self.send_header("Transfer-Encoding", "chunked")
                data = b"%x\r\n%s\r\n" % (len(data), data)
                if mode == "chunked":
                    data += b"0\r\n\r\n"
            else:
                self.send_header("Content-Length", str(len(data) + int(mode == "short")))
            self.end_headers()
            self.wfile.write(data)
            if mode in ("silent_close", "short", "missing_end"):
                self.close_connection = True

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        server.accepts, server.requests = [], []
        server.release = threading.Event()
        thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        try:
            yield server
        finally:
            server.release.set()
            server.shutdown()
            thread.join()


@pytest.fixture
def endpoint(tmp_path, monkeypatch):
    pool = llm._ConnectionPool()
    monkeypatch.setattr(llm, "_POOL", pool)
    with loopback() as server:
        client = llm.Client(make_settings(tmp_path, server.server_port))
        yield client, server
        with pool.lock:
            for group in pool.idle.values():
                for _, _, conn in group:
                    conn.close()
            pool.idle.clear()


def post(client, mode="", stream=False):
    return client._post(client.provider["base_url"] + "/path?q=1", {}, {"mode": mode, "stream": stream}, KEY)


def test_five_plain_and_five_streamed_share_one_tcp_connection(endpoint):
    client, server = endpoint
    for streaming in (False, True):
        client.provider["stream"] = streaming
        for _ in range(5):
            assert client.chat("s", [], []).text == "ok"
    for _ in range(2):
        assert post(client, "chunked", True)["choices"][0]["message"]["content"] == "ok"
    assert len(server.accepts) == 1 and len(server.requests) == 12
    assert server.requests[-1] == "/path?q=1"


def test_silent_idle_close_retries_once_only_on_reuse(endpoint):
    client, server = endpoint
    post(client, "silent_close")
    post(client)
    assert len(server.accepts) == len(server.requests) == 2
    # Same failure on a fresh connection is reported immediately.
    with pytest.raises(llm.ModelError):
        post(client, "abort")
    assert len(server.requests) == 4
    with pytest.raises(llm.ModelError):
        post(client, "abort")
    assert len(server.requests) == 5


@pytest.mark.parametrize("phase, warm, succeeds, attempts", [
    ("send", True, True, 2),
    ("status", True, True, 2),
    ("send", False, False, 1),
    ("send_twice", True, False, 2),
    ("headers", True, False, 1),
    ("continue", True, False, 1),
    ("body", True, False, 1),
])
def test_windows_connection_abort_retry_boundary(endpoint, monkeypatch, phase, warm, succeeds, attempts):
    """Exercise the real HTTP parser with a deterministic Winsock abort on every OS."""
    client, _ = endpoint
    sockets, sent = [], []
    faults = iter(([""] if warm else []) + (["send", "send"] if phase == "send_twice" else [phase]))
    status = b"HTTP/1.1 200 OK\r\n"
    interim = b"HTTP/1.1 100 Continue\r\n\r\n"
    headers = status + b"Content-Length: 2\r\n\r\n"

    def abort():
        raise ConnectionAbortedError(10053, "simulated WinError 10053")

    class Incoming(io.BytesIO):
        def readline(self, *args):
            if self.tell() == {"status": 0, "headers": len(status), "continue": len(interim)}.get(self.fault):
                abort()
            return super().readline(*args)

        def read(self, *args):
            if self.fault == "body":
                abort()
            return super().read(*args)

    class Socket:
        closed = False

        def settimeout(self, timeout):
            pass

        def sendall(self, data):
            if data.startswith(b"POST "):
                sent.append(self)
                self.fault = next(faults, "")
                if self.fault == "send":
                    abort()

        def makefile(self, mode):
            stream = Incoming((interim if self.fault == "continue" else b"") + headers + b"{}")
            stream.fault = self.fault
            return stream

        def close(self):
            self.closed = True

    def connect(conn):
        conn.sock = Socket()
        sockets.append(conn.sock)

    monkeypatch.setattr(llm.http.client.HTTPConnection, "connect", connect)
    if warm:
        assert post(client) == {}
        sent.clear()
    if succeeds:
        assert post(client) == {}
    else:
        with pytest.raises(llm.ModelError) as error:
            post(client)
        assert error.value.kind == "network"
    assert len(sent) == attempts and sent == sockets
    assert sockets[0].closed
    assert sockets[-1].closed is not succeeds


@pytest.mark.parametrize("mode", ["short", "malformed", "unfinished", "missing_end", "rate", "stream_error"])
def test_no_connection_reuse_after_http_or_body_error(endpoint, mode):
    client, server = endpoint
    post(client)
    with pytest.raises(llm.ModelError) as error:
        post(client, mode, stream=mode in ("unfinished", "missing_end", "stream_error"))
    assert KEY not in str(error.value) and KEY not in error.value.detail
    if mode == "rate":
        assert error.value.retry_after == 2 and KEY not in error.value.detail
    post(client)
    assert len(server.requests) == 3 and len(server.accepts) == 2


@pytest.mark.parametrize("config", [{"proxy": "env"}, {"keepalive": False}])
def test_urllib_path(endpoint, monkeypatch, config):
    client, server = endpoint
    client.provider.update(config)
    monkeypatch.setenv("no_proxy", "*")
    monkeypatch.setattr(llm, "_direct", lambda *a: pytest.fail("unexpected direct request"))
    for _ in range(2):
        post(client)
    with pytest.raises(llm.ModelError) as error:
        post(client, "rate")
    assert error.value.kind == "rate" and error.value.retry_after == 2
    assert len(server.accepts) == len(server.requests) == 3


def test_sse_done_with_incomplete_http_body_times_out_without_reuse(endpoint):
    client, server = endpoint
    client.provider["stream_idle_sec"] = 0.1
    post(client)
    with pytest.raises(llm.ModelError) as error:
        post(client, "stall", True)
    assert error.value.kind == "timeout"
    post(client)
    assert len(server.requests) == 3 and len(server.accepts) == 2


def test_concurrent_requests_share_only_idle_sockets(endpoint):
    client, server = endpoint
    client.provider["keepalive_max"] = 1
    with ThreadPoolExecutor(max_workers=4) as workers:
        results = list(workers.map(lambda i: post(client, stream=bool(i % 2)), range(20)))
    assert all(data["choices"][0]["message"]["content"] == "ok" for data in results)
    assert len(server.requests) == 20
    with llm._POOL.lock:
        assert sum(map(len, llm._POOL.idle.values())) == 1


def test_idle_cap_and_expiry():
    pool = llm._ConnectionPool()
    assert llm.DEFAULT_PROVIDER["keepalive_idle_sec"] == 45
    sockets = [threading.Event() for _ in range(5)]
    for conn in sockets:
        conn.close = conn.set
        pool.put(("https", "test.invalid", 443), conn, 0.1, llm.DEFAULT_PROVIDER["keepalive_max"])
    assert sockets[0].is_set() and not any(sock.is_set() for sock in sockets[1:])
    assert all(sock.wait(2) for sock in sockets)
    with pool.lock:
        assert not pool.idle
