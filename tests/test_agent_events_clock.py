"""K1 (bot side): the feed says WHEN the bot heard each line, on the bot's own clock (``created``), and what time it is for the bot
when it answers (``now``): the agent judges how old an operator's line is by ``now - created`` alone, never by WeChat's ``at``.
The folded event keeps the time of its LAST line; an old ``agent_events.db`` without the column gets one.  Every name is invented."""

import sqlite3

from test_agent_events import Feed, f, make  # noqa: F401  (fixtures)
from test_agent_send_gate import HER, HER_NAME, OTHER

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


# ── late lines: WeChat dated it long ago, the bot hears it now ──

import pytest  # noqa: E402

TRUE = 1_760_000_000                                    # WeChat's time of "now" in these tests; the bot's clock is TRUE + the computer's skew
HOUR = 3600


def hear(f, skew, typed, delay=2.0, ref_chat=HER, **more):
    """A line WeChat dated ``typed`` (seconds after TRUE) that the bot hears ``delay`` seconds after it was typed, on a computer ``skew`` seconds
    away from WeChat's clock.  ``more['heard']``: heard at this time (after TRUE) instead."""
    heard = more.pop("heard", None)
    f.clock.now = TRUE + skew + (typed + delay if heard is None else heard)
    return f.events.record(ref_chat, "private", "other", TRUE + typed, **more)


def events(f):
    return f.get()[1]["events"]


@pytest.mark.parametrize("skew", [0.0, 3 * HOUR, -3 * HOUR, 40 * HOUR])
def test_a_line_13_hours_late_is_late_and_a_fresh_one_is_not_whatever_the_computers_clock_says(f, skew):
    for i in range(4):
        hear(f, skew, i * 30)                                                # (fresh lines: the floor is their delay)
    assert all("late" not in e for e in events(f))                           # (the key is absent, never false)
    last = hear(f, skew, 1000, heard=1000 + 13 * HOUR)                       # (typed at 1000, WeChat on the PC was offline: heard 13 hours later)
    again = hear(f, skew, 1000 + 13 * HOUR + 60)                             # (a fresh one the same hour)
    by_id = {e["id"]: e for e in events(f)}
    assert by_id[last]["late"] is True and "late" not in by_id[again]
    assert by_id[last]["created"] - (TRUE + 1000) == pytest.approx(skew + 13 * HOUR)


def test_the_first_line_has_nothing_to_be_compared_with_and_is_not_late(f):
    hear(f, 0.0, 0, heard=13 * HOUR)
    assert "late" not in events(f)[0]


def test_the_floor_is_rebuilt_from_the_stored_rows_after_a_restart(make, tmp_path):
    f = make()
    for i in range(3):
        hear(f, 3 * HOUR, i * 10)
    f.restart()
    late = hear(f, 3 * HOUR, 500, heard=500 + 13 * HOUR)
    fresh = hear(f, 3 * HOUR, 500 + 13 * HOUR + 60)
    by_id = {e["id"]: e for e in events(f)}
    assert by_id[late].get("late") is True and "late" not in by_id[fresh]


def test_fifty_late_lines_in_a_row_do_not_move_the_floor(f):
    hear(f, 0.0, 0)
    floor = f.events._floor
    for i in range(50):
        hear(f, 0.0, 100 + i * 20, heard=100 + i * 20 + 13 * HOUR + i)       # (a backlog: every line typed in a different minute, heard hours later)
    assert f.events._floor == floor
    fresh = hear(f, 0.0, 13 * HOUR + 2000)
    late = hear(f, 0.0, 5000, heard=13 * HOUR + 2100)
    by_id = {e["id"]: e for e in events(f)}
    assert all(e.get("late") is True for e in events(f)[1:51]) and "late" not in by_id[fresh] and by_id[late]["late"] is True


def test_one_line_stamped_in_the_future_does_not_poison_the_floor_but_two_consistent_ones_do(f):
    for i in range(3):
        hear(f, 0.0, i * 30)
    floor = f.events._floor
    f.clock.now = TRUE + 200
    f.events.record(HER, "private", "other", TRUE + 3 * HOUR)                # (WeChat dated one line three hours AHEAD)
    assert f.events._floor == floor and f.events._candidate is not None
    nxt = [hear(f, 0.0, 300 + i * 60) for i in range(3)]                     # (the lines after it are not late)
    late = hear(f, 0.0, 1000, heard=1000 + 20 * 60)                          # (a really late one is still late: the floor stayed)
    by_id = {e["id"]: e for e in events(f)}
    assert not any("late" in by_id[i] for i in nxt) and by_id[late]["late"] is True
    # the computer's clock really changed (3 hours back): the first line after it is a candidate, a second one that agrees confirms it
    f.clock.now = TRUE + 5000 - 3 * HOUR
    f.events.record(HER, "private", "other", TRUE + 5000 - 2)
    f.clock.now += 30
    f.events.record(OTHER, "private", "other", TRUE + 5030 - 2)
    assert f.events._floor == pytest.approx(-3 * HOUR + 2) and f.events._candidate is None
    fresh = hear(f, -3 * HOUR, 6000)
    old = hear(f, -3 * HOUR, 7000, heard=7000 + 13 * HOUR)
    by_id = {e["id"]: e for e in events(f)}
    assert "late" not in by_id[fresh] and by_id[old]["late"] is True


def test_a_candidate_that_nobody_confirms_in_ten_minutes_is_forgotten_and_a_stored_candidate_survives_a_restart(make):
    f = make()
    for i in range(2):
        hear(f, 0.0, i * 30)
    f.clock.now = TRUE + 100
    f.events.record(HER, "private", "other", TRUE + 4000)                    # (a bad stamp)
    f.restart()
    assert f.events._candidate is not None                                   # (read back from the stored rows)
    f.clock.now = TRUE + 100 + 11 * 60
    f.events.record(OTHER, "private", "other", TRUE + 4000)                  # (the same bad gap, but 11 minutes later: no confirmation)
    assert f.events._floor == pytest.approx(2.0, abs=1.0)


def test_events_older_than_24_hours_do_not_count_for_the_floor(f):
    hear(f, 0.0, 0)                                                          # (the floor: 2 seconds)
    f.clock.now += 25 * HOUR                                                 # (a day and an hour on: the bot's computer was changed to another clock)
    a = f.events.record(HER, "private", "other", TRUE + 25 * HOUR - 3 * HOUR)       # (a gap of three hours: nothing in the last 24 h to compare with)
    b = f.events.record(OTHER, "private", "other", TRUE + 25 * HOUR - 3 * HOUR - 5)
    assert f.events._floor == pytest.approx(3 * HOUR + 2.0, abs=1.0)
    assert not any("late" in e for e in events(f))


def test_a_late_line_folds_into_an_event_and_makes_it_late_a_fresh_one_does_not_undo_it(f):
    hear(f, 0.0, 0)
    first = hear(f, 0.0, 100)
    f.clock.now = TRUE + 100 + 13 * HOUR
    assert f.events.record(HER, "private", "other", TRUE + 101) == first      # (typed a second later, heard 13 hours later: folds)
    f.clock.now = TRUE + 104
    assert f.events.record(HER, "private", "other", TRUE + 102) == first      # (a line with a small gap folds in too: it does not undo the late)
    event = [e for e in events(f) if e["id"] == first][0]
    assert event["late"] is True and event["n"] == 3
    assert f.events._floor == pytest.approx(2.0, abs=1.0)                    # (the late line did not move it)


def test_a_line_with_no_time_of_its_own_says_nothing_about_lateness_and_never_the_floor(f):
    hear(f, 0.0, 0)
    f.clock.now = TRUE + 100
    f.events.record(OTHER, "private", "other", None)
    row = f.events._conn.execute("SELECT gap, trusted, late FROM agent_events WHERE id = 2").fetchone()
    assert tuple(row) == (None, 0, 0) and f.events._floor == pytest.approx(2.0)


def test_an_old_feed_file_without_the_gap_columns_gets_them_from_created_minus_at(tmp_path):
    from types import SimpleNamespace
    db = tmp_path / "agent_events.db"
    conn = sqlite3.connect(str(db))
    conn.executescript("CREATE TABLE agent_events (id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT NOT NULL, kind TEXT NOT NULL, "
                       "who TEXT NOT NULL, at INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 1, created REAL NOT NULL);")
    conn.execute("INSERT INTO agent_events (ref, kind, who, at, n, created) VALUES ('aaaaaaaaaaaa', 'private', 'other', 4000, 1, 4007.0)")
    conn.commit()
    conn.close()
    feed = feed_module.AgentEvents(SimpleNamespace(admin_wxid="", claude_relay="on", claude_relay_read_chats="*"), "tok", db=str(db),
                                   clock=lambda: 4100.0)
    try:
        row = feed._conn.execute("SELECT gap, trusted, late FROM agent_events").fetchone()
        assert tuple(row) == (7.0, 1, 0) and feed._floor_now(4100.0) == 7.0
    finally:
        feed.close()
