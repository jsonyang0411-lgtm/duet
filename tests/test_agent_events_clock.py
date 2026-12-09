"""K1 (bot side): the feed says WHEN the bot heard each line, on the bot's own clock (``created``), and what time it is for the bot
when it answers (``now``): the agent judges how old an operator's line is by ``now - created`` alone, never by WeChat's ``at``.
The folded event keeps the time of its LAST line; an old ``agent_events.db`` without the column gets one.  Every name is invented."""

import sqlite3

from test_agent_events import Feed, f, make  # noqa: F401  (fixtures)
from test_agent_send_gate import HER, HER_NAME

from src.relay import agent_events as feed_module


def test_every_event_carries_the_bots_clock_of_its_hearing_and_every_answer_the_bots_clock_of_its_answering(f):
    f.clock.now = 5_000.0
    f.say(HER, HER_NAME, at=1_760_000_100)                       # (WeChat's time of the line: hours away from the bot's own clock)
    f.clock.now = 5_030.0
    f.say(HER, HER_NAME, who="me", at=1_760_000_100)
    f.clock.now = 5_050.5
    status, body = f.get()
    assert status == 200 and body["now"] == 5_050.5
    assert [(e["at"], e["created"]) for e in body["events"]] == [(1_760_000_100, 5_000.0), (1_760_000_100, 5_030.0)]


def test_a_folded_event_keeps_the_time_of_its_last_line(f):
    f.clock.now = 7_000.0
    assert f.say(HER, HER_NAME, at=1_760_000_100) == 1
    f.clock.now = 7_002.0
    assert f.say(HER, HER_NAME, at=1_760_000_101) == 1            # (a second line within three seconds: the same event)
    event = f.get()[1]["events"][0]
    assert event["n"] == 2 and event["created"] == 7_002.0 and event["at"] == 1_760_000_101


def test_a_cursor_from_another_database_still_gets_the_bots_clock(f):
    f.clock.now = 9_000.0
    f.say(HER, HER_NAME)
    status, body = f.get(after=50)
    assert status == 200 and body == {"events": [], "last": 1, "reset": True, "now": 9_000.0}


def test_the_age_of_an_event_is_the_same_whatever_the_feed_is_asked_when(f):
    f.clock.now = 100.0
    f.say(HER, HER_NAME)
    f.clock.now = 100.0 + 13 * 3600
    body = f.get()[1]
    assert body["now"] - body["events"][0]["created"] == 13 * 3600


def test_an_old_feed_file_without_the_column_gets_it_from_the_lines_own_time(tmp_path):
    db = tmp_path / "agent_events.db"
    conn = sqlite3.connect(str(db))
    conn.executescript("CREATE TABLE agent_events (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL, kind TEXT NOT NULL, "
                       "who TEXT NOT NULL, at INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 1);")
    conn.execute("INSERT INTO agent_events (ref, kind, who, at, n) VALUES ('aaaaaaaaaaaa', 'private', 'other', 4000, 1)")
    conn.commit()
    conn.close()
    from types import SimpleNamespace
    config = SimpleNamespace(admin_wxid="", claude_relay="on", claude_relay_read_chats="*")
    feed = feed_module.AgentEvents(config, "tok", db=str(db), clock=lambda: 4100.0)
    try:
        status, body = feed.answer({"after": ["0"]})
        assert status == 200 and body["events"][0]["created"] == 4000.0 and body["now"] == 4100.0
    finally:
        feed.close()
