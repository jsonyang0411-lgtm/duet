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
