"""Fixes of the adversarial review of the send door (AGENT_SEND, src/relay/agent_send.py): G6 (the ids), G7 (a send that went in
part), G11 (uploads), and G2 (a restart between a send and its read-back) in tests/test_agent_send_gate_restart.py.  One
regression test per finding, each failing before its fix.  The real relay HTTP server with a fake WeChat
(tests/test_agent_send_gate.py's ``Door``).  Every name, wxid and word is made up."""

import pytest

from test_agent_send_gate import Door, HER, PNG, d, make    # noqa: F401  (the fixtures)

from src.relay import agent_send as door


# ── G6: ``fullmatch``, not ``match`` with ``$`` ────────────────────────────

def test_g6_a_send_id_or_ref_with_a_trailing_newline_is_no_id(d):
    """``re.match(r"^…$")`` lets "job-1\\n" through, and then "job-1\\n" and "job-1" were two sends of the same words."""
    status, body = d.post("job-1\n", d.ref(), text="你好")
    assert status == 400 and body["error"] == "bad request"
    status, body = d.call("/relay/send", {"send_id": "r1", "ref": d.ref() + "\n", "text": "x"})
    assert status == 400
    assert door.SENDS_PATH.fullmatch("/relay/sends/job-1\n") is None and door.SENDS_PATH.fullmatch("/relay/sends/job-1")
    assert d.post("job-1", d.ref(), text="你好")[0] == 202                    # the agent's trimmed retry is the first and only one
    assert d.post("job-1", d.ref(), text="你好") == (200, {"send_id": "job-1", "status": "queued"})
    d.settle()
    assert [(k, c, v) for k, c, v, _ in d.sent] == [("text", HER, "你好")]
    assert d.status("job-1")[1]["status"] == "sent"


# ── G7: a send that went in part ──────────────────────────────────────────

def test_g7_a_send_whose_first_message_went_and_a_later_one_failed_is_partial_with_its_counts(d):
    first = up = d.upload("a.png")[1]["upload_id"]
    assert d.post("p1", d.ref(), text="先发这句", uploads=[up])[0] == 202
    queued = d.status("p1")[1]
    assert (queued["status"], queued["sent"], queued["total"]) == ("queued", 0, 2)
    d.tick()                                                                    # the text goes
    going = d.status("p1")[1]
    assert (going["status"], going["sent"], going["total"]) == ("sending", 1, 2)
    d.result = False                                                            # the picture is refused
    d.settle()
    got = d.status("p1")[1]
    assert got["status"] == "partial" and got["error"].startswith("sent_so_far=1/2")
    assert (got["sent"], got["total"]) == (1, 2) and got["sent_at"] is not None
    assert "partial" in door.FINAL
    # nothing went: failed, 0 of 1
    d.post("p2", d.ref(), text="一句都没发出去")
    d.settle()
    none = d.status("p2")[1]
    assert (none["status"], none["sent"], none["total"], none["error"]) == ("failed", 0, 1, "not_sent")
    # everything went: sent, 2 of 2 (the numbers stay when the text is blanked and the upload is gone)
    d.result = True
    up = d.upload("b.png")[1]["upload_id"]
    d.post("p3", d.ref(), text="全发出去了", uploads=[up])
    d.settle()
    d.tick(door.SENT_FILES_KEEP_SEC + door.HOUSEKEEPING_SEC + 1)
    done = d.status("p3")[1]
    assert (done["status"], done["sent"], done["total"]) == ("sent", 2, 2)
    # a partial send is not sent again, and a retry of its send_id finds it as it is
    assert d.post("p1", d.ref(), text="先发这句", uploads=[first]) == (200, {"send_id": "p1", "status": "partial"})
    assert d.status("p1")[1]["status"] == "partial" and len(d.sent) == 5            # (the attempts: p1's two, p2's, p3's two)


def test_g7_a_backend_that_raises_after_the_first_message_stays_indeterminate_with_its_count(d):
    up = d.upload("a.png")[1]["upload_id"]
    d.post("p4", d.ref(), text="先发这句", uploads=[up])
    d.tick()
    d.result = RuntimeError("boom")
    d.settle()
    got = d.status("p4")[1]
    assert (got["status"], got["sent"], got["total"]) == ("indeterminate", 1, 2)


# ── G11: uploads ──────────────────────────────────────────────────────────

def test_g11_a_name_of_only_an_extension_keeps_it_and_a_windows_device_name_gets_an_underscore(d):
    names = {".png": "file.png", "CON": "_CON", "NUL.txt": "_NUL.txt", "com1.png": "_com1.png", "lpt9": "_lpt9",
             "con.tar.gz": "_con.tar.gz", "COM10.png": "COM10.png", "a.png": "a.png", "../../etc/passwd": "passwd",
             "  ..  ": "file", "a.png.": "a.png", "名字.png": "名字.png", "archive.tar.gz": "archive.tar.gz"}
    for given, kept in names.items():
        assert door._safe_name(given) == kept, given
    assert len(door._safe_name("x" * 500 + ".png")) <= 120 and door._safe_name("x" * 500 + ".png").endswith(".png")
    # and the folder holds exactly those names, one folder per upload
    for given in (".png", "NUL.txt"):
        assert d.call("/relay/send/uploads?name=" + __import__("urllib.parse").parse.quote(given), data=PNG)[0] == 200
    held = sorted(p.relative_to(d.relay.agent_send._files).parts[1] for p in d.relay.agent_send._files.rglob("*") if p.is_file())
    assert held == ["_NUL.txt", "file.png"]


def test_g11_uploads_still_being_read_count_against_the_pending_limits(d, monkeypatch):
    """Two uploads in flight at once each found the room, the limit was checked before either was in the database."""
    import threading
    monkeypatch.setattr(door, "PENDING_UPLOADS_MAX", 1)
    agent = d.relay.agent_send
    started, release = threading.Event(), threading.Event()
    result = []

    def slow(n):
        started.set()
        release.wait(10)
        raise OSError("the connection broke")

    def first(length=100):
        try:
            agent.upload("a.png", slow, length)
        except OSError:
            result.append("broke")

    thread = threading.Thread(target=first)
    thread.start()
    assert started.wait(10)
    chunks = iter([b"x" * 10, b""])
    assert agent.upload("b.png", lambda n: next(chunks), 10)[0] == 429                # (the first is in flight: no room)
    release.set()
    thread.join(10)
    assert result == ["broke"] and agent._reserved == [0, 0]                           # (its place is given back)
    assert not list(agent._files.iterdir())                                            # (and its folder removed)
    chunks = iter([b"x" * 10, b""])
    assert agent.upload("b.png", lambda n: next(chunks), 10)[0] == 200                # (so the next one fits)
    assert agent._reserved == [0, 0]
    # the byte limit counts the ones in flight too: 10 kept, 50 in flight, 50 more would make 110 of 100
    monkeypatch.setattr(door, "PENDING_UPLOADS_MAX", 60)
    monkeypatch.setattr(door, "PENDING_BYTES_MAX", 100)
    started.clear()
    release.clear()
    thread = threading.Thread(target=first, args=(50,))
    thread.start()
    assert started.wait(10)
    assert agent.upload("c.png", lambda n: b"", 50)[0] == 429
    release.set()
    thread.join(10)
    assert agent._reserved == [0, 0]


def test_g11_an_upload_body_that_stalls_is_dropped_with_408_and_its_part_removed(d, monkeypatch):
    import socket
    import time
    monkeypatch.setattr(door, "UPLOAD_IDLE_SEC", 0.5)
    host, port = d.server.server_address[:2]
    head = (f"POST /relay/send/uploads?name=a.png HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {'t' * 32}\r\n"
            f"Content-Length: 1000\r\n\r\n").encode()
    with socket.create_connection((host, port), timeout=10) as conn:
        conn.sendall(head + b"\x89PNG" * 5)                                           # 20 bytes of 1000, then nothing
        started = time.monotonic()
        answer = b""
        while b"\r\n\r\n" not in answer:
            chunk = conn.recv(4096)
            assert chunk, "the connection closed without an answer"
            answer += chunk
        assert answer.startswith(b"HTTP/1.0 408") or answer.startswith(b"HTTP/1.1 408")
        assert time.monotonic() - started < 5
    assert not [p for p in d.relay.agent_send._files.rglob("*")]                     # (the part that came is gone)
    assert d.relay.agent_send._reserved == [0, 0]
    assert d.upload("b.png")[0] == 200                                                 # (and the door is as it was)
