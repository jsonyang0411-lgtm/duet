"""发送门 (AGENT_SEND) across a restart (G2 of the adversarial review of the doors).

PRM's note of a send (``PrmService._note_sent``) lives in memory.  A bot that restarted between a message going out and the poll
reading it back took the read-back for an operator's hand: the creator's deal went to 人工接管 and her waiting drafts were put out
of date.  The door now logs each message it sends (its words or file path) for 30 minutes in its own database and, at start-up
(``Bot._renote_agent_sends``), notes them for the PRM again and re-seeds the event feed's expectations for the ones younger
than 120 s.  Proved with the real PrmService: a restart is a new PrmService on the same PRM database and a new door on the same
door database.  Every name, wxid and word is made up.
"""

import sqlite3

import pytest

from test_agent_send_gate import Door, HER, HER_NAME, TOKEN, config, listen
from test_agent_send_gate_events import FeedDoor
from test_agent_send_gate_prm import World, clock, deal_of, kinds, row, untouched, worlds       # noqa: F401  (the fixtures)
from test_prm import CREATOR

from src.relay import agent_send as door


def agent_rows(w):
    db = sqlite3.connect(w.config.claude_relay_db.replace("claude_relay.db", "agent_send.db"))
    try:
        return db.execute("SELECT kind, value FROM agent_sent_messages ORDER BY id").fetchall()
    finally:
        db.close()


def test_g2_a_line_the_door_sent_and_the_poll_reads_back_after_a_restart_is_the_bots_not_an_operators(worlds, tmp_path):
    w = worlds(data=tmp_path / "bot")
    w.readback = False                                     # WeChat shows the line only later (the poll reads it a few seconds on)
    up = w.upload("样品图.png")
    assert w.post("t1", CREATOR, text="样品这周寄出哈", uploads=[up])[0] == 202
    w.settle()
    assert w.status("t1")["status"] == "sent"
    assert agent_rows(w)[0] == ("text", "样品这周寄出哈") and agent_rows(w)[1][0] == "file"
    assert w.restart() == 2                                # (the bot restarts: a new PrmService, the old one's memory gone)
    assert w.b.prm._sent_lines.get(CREATOR)                # (noted again: from the door's record, PRM's own memory is new)
    w.b.clock.now += 20
    w.b.prm.on_own_message(row(CREATOR, "样品这周寄出哈"))                      # the poll after the restart reads the line
    w.b.prm.on_own_message(row(CREATOR, "", "image", "样品图.png"))
    assert untouched(w.b) and deal_of(w.b)["mode"] == "copilot"                # the bot's own lines: no takeover


def test_g2_without_the_door_remembering_the_same_restart_takes_the_deal_over(worlds, tmp_path):
    """The bug itself (the reviewer's probe): a restart that does not note the door's messages again."""
    w = worlds(data=tmp_path / "bot")
    w.readback = False
    w.post("t1", CREATOR, text="样品这周寄出哈")
    w.settle()
    w.relay.stop()
    w.b.prm._sent_lines.clear()                            # (the restart: PRM's memory is gone, nobody noted anything again)
    w.b.clock.now += 20
    w.b.prm.on_own_message(row(CREATOR, "样品这周寄出哈"))
    assert deal_of(w.b)["mode"] == "human" and "takeover" in kinds(w.b)


def test_g2_the_same_words_typed_by_hand_after_the_windows_still_take_over_and_the_words_are_blanked(worlds, tmp_path):
    w = worlds(data=tmp_path / "bot")
    w.post("t1", CREATOR, text="样品这周寄出哈")                              # (read back at once, before the restart)
    w.settle()
    assert untouched(w.b) and agent_rows(w) == [("text", "样品这周寄出哈")]
    w.restart()
    w.b.clock.now += door.NOTE_KEEP_SEC + 60                                   # the note of the restart is a window old
    w.relay.tick()                                                             # (housekeeping: the words are gone from the log)
    assert agent_rows(w) == []
    w.b.prm.on_own_message(row(CREATOR, "样品这周寄出哈"))                      # an operator types the same words, later
    assert deal_of(w.b)["mode"] == "human" and "takeover" in kinds(w.b)


def test_g2_only_the_last_thirty_minutes_are_noted_again_and_a_message_that_did_not_go_is_not_logged(worlds, tmp_path):
    w = worlds(data=tmp_path / "bot")
    w.readback = False
    w.post("old", CREATOR, text="很久以前的一句")
    w.settle()
    w.b.clock.now += door.NOTE_KEEP_SEC + 1
    w.post("new", CREATOR, text="刚发的一句")
    w.settle(2)
    w.result = False
    w.post("no", CREATOR, text="没发出去的一句")
    w.settle()
    assert w.status("no")["status"] == "failed" and agent_rows(w) == [("text", "刚发的一句")]
    assert w.restart() == 1
    assert [item[0] for item in w.b.prm._sent_lines[CREATOR]] == ["刚发的一句"]
    w.b.prm.on_own_message(row(CREATOR, "很久以前的一句"))                       # (too old to be the bot's: a person's)
    assert deal_of(w.b)["mode"] == "human"


# ── the event feed's expectations (AGENT_MODE) ────────────────────────────

def test_g2_the_feed_is_told_again_what_the_door_sent_in_the_last_120_seconds(make):
    d = make()
    d.readback = False
    d.post("a", d.ref(HER), text="先发的一句")
    d.settle(1)
    d.tick(200)                                                                # (more than 120 s on)
    d.post("b", d.ref(HER), text="后发的一句")
    d.settle(1)
    d.restart()
    assert d.relay.agent_send.renote() == 2 and d.relay.agent_send._expecter is not None
    d.tick(10)
    d.line(HER, "先发的一句")                                                  # read back after the restart: older than 120 s
    d.line(HER, "后发的一句")                                                  # ... and the younger one
    assert d.whos() == ["me", "agent"]
    d.tick(130)
    d.line(HER, "后发的一句")                                                  # the expectation is used up (and out of date)
    assert d.whos() == ["me", "agent", "me"]


@pytest.fixture
def make(tmp_path):
    made = []

    def build(**kw):
        made.append(FeedDoor(tmp_path / f"d{len(made)}", **kw))
        return made[-1]
    yield build
    for d in made:
        d.stop()
