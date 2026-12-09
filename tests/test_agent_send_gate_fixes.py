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
