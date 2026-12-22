"""K1: how old is a line of the operator's, judged on ONE clock, the bot's (``age.py``; this replaces the clock-offset estimate of ``skew.py``).

The fake relay serves ``created`` (the bot's clock at the line) and ``now`` (its clock at the answer) like the real feed; the door's own clock
is the fake ``Clock`` of the test and the bot's clock is that plus ``relay.bot_offset``, so a test can put the computer the door runs on hours
away from the bot's.  WeChat's own times (``at``) are never looked at.  The review's probes (P5a-e, P7) are among them.  All data is invented."""

import json

import pytest

from agent_wechat_support import ADMIN, GROUP, HER, OTHER
from test_agent_loop import rep
from test_agent_watch import Door, M, OK_TEXT, T0, proposing_run

from src import agent  # noqa: F401
from src.agent import age as A
from src.agent import watch

HOUR = 3600.0
MISSED = watch.MISSED
AGAIN = watch.AGAIN


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    door.settings.config["agent"]["auto_expire_send_hours"] = 0  # isolate the event-age rules from P5's separate send expiry
    yield door
    door.stop()


def apart(d, skew):
    """The computer the door runs on is ``skew`` seconds ahead of the bot's (negative: behind); the door starts again on it."""
    true = d.relay.bot_now()                                                  # (the bot's clock is the true time and goes on from here)
    d.relay.bot_offset = -skew
    d.clock.t = true + skew
    return d.begin()


def says(d, text, **more):
    """The operator types ``text`` now (on the bot's clock: the event is created now) and nobody has read it yet."""
    d.relay.say(ADMIN, text, who="店主", at=int(d.clock()), **more)
    d.relay.event(ADMIN, "other")


def typed_long_ago(d, text, seconds):
    """... he typed it ``seconds`` ago: the bot heard it then (``created``), whatever time WeChat gave the line."""
    d.relay.say(ADMIN, text, who="店主", at=T0)
    d.relay.event(ADMIN, "other", created=d.relay.bot_now() - seconds)


# ── a fresh approval is carried out whatever the computer's clock says ──

@pytest.mark.parametrize("skew", [0.0, 3 * HOUR, -3 * HOUR, 20 * HOUR, -9 * HOUR + 17])
def test_a_fresh_approval_is_carried_out_when_this_clock_is_hours_ahead_or_behind(d, skew):
    proposing_run(d)
    d.look()                                                                  # (#5001, on the clock of before)
    apart(d, skew)
    d.clock.advance(100)
    says(d, "执行 5001")
    d.w.step(0)
    assert d.relay.sends_to(HER) == [OK_TEXT] and "已发出去：1 条" in d.told()[-1]
    assert MISSED not in "\n".join(d.told())


@pytest.mark.parametrize("skew", [3 * HOUR, -3 * HOUR])
def test_plain_talk_is_answered_with_the_clocks_apart_too(d, skew):
    apart(d, skew)
    d.client.replies += [rep("看到了")]
    says(d, "帮我看看小美的寄样单")
    d.w.step(0)
    assert d.told() == [M + "看到了"]


def test_a_fresh_approval_is_carried_out_right_after_a_restart(d):
    proposing_run(d)
    d.look()
    says(d, "执行 5001")
    d.clock.advance(5)
    d.restart()                                                               # (typed just before the door was started: its event is fetched by the first round)
    d.step()
    assert d.relay.sends_to(HER) == [OK_TEXT] and MISSED not in "\n".join(d.told())


# ── a line the bot heard long ago is never carried out ──

@pytest.mark.parametrize("skew", [0.0, 3 * HOUR, -3 * HOUR])
def test_a_line_typed_during_a_20_hour_downtime_is_not_carried_out_whatever_the_clock_says(d, skew):
    proposing_run(d)
    d.look()
    says(d, "执行 5001")                                                      # (typed, the door is not running)
    d.clock.advance(20 * HOUR)
    apart(d, skew)
    d.step()
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed"
    assert d.told()[-1] == "\n".join([MISSED, "· 「执行 5001」", AGAIN])
    d.operator_says("执行 5001")                                              # (asked again, now: it runs)
    assert d.relay.sends_to(HER) == [OK_TEXT]


def test_old_events_delivered_late_by_a_poll_that_waited_do_not_make_an_old_approval_fresh(d):
    """The review's P5b: the door had been getting events; then 13 hours of silence on its side; then a poll that waited 7 seconds answers
    with the backlog, the approval last.  (The old estimate took the backlog for fresh events.)"""
    proposing_run(d)
    d.look()
    real = d.w.relay.events

    def waits(after, wait=0.0, limit=100):
        if wait > 0:
            d.clock.advance(7)
        return real(after, 0.0, limit)

    d.w.relay.events = waits
    for _ in range(3):
        d.clock.advance(30)
        d.relay.event(ADMIN, "agent")
        d.w.step(25)
    for i in range(24):
        d.relay.event(ADMIN, "agent", created=d.relay.bot_now() + i)
    typed_long_ago(d, "执行 5001", 13 * HOUR)
    d.clock.advance(13 * HOUR)
    d.w.step(25)
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed" and MISSED in d.told()[-1]


def test_an_old_approval_is_not_carried_out_through_a_429_back_off_either(d):
    """The review's P5d."""
    proposing_run(d)
    d.look()
    d.clock.advance(13 * HOUR)
    typed_long_ago(d, "执行 5001", 13 * HOUR - 300)
    d.relay.reject["/relay/events"] = (429, {"error": "too many", "retry_after": 3})
    d.w.step(25)
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed" and MISSED in d.told()[-1]


def test_the_age_grows_while_the_door_cannot_read_his_chat_so_an_approval_fetched_fresh_may_be_old_when_it_is_read(d):
    proposing_run(d)
    d.look()
    says(d, "执行 5001")
    real = d.relay.route
    state = {"down": True}

    def route(method, path, query, body):
        if state["down"] and path == "/relay/chat" and query.get("ref") == [ADMIN]:
            return 503, {"error": "unreadable", "why": "读不了"}, None, ()
        return real(method, path, query, body)

    d.relay.route = route
    assert d.w.step_safely() is False                                         # (the event was fetched; his chat cannot be read)
    d.clock.advance(11 * 60)
    state["down"] = False
    d.step()
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed" and MISSED in d.told()[-1]


def test_lines_the_feed_says_nothing_about_are_lines_found_while_not_looking(d):
    """Lines found at start-up with no event of this run at all (the backlog read)."""
    proposing_run(d)
    d.look()
    d.relay.say(ADMIN, "执行 5001", who="店主", at=int(d.clock()))            # (no event: the feed lost it, or it came before the cursor)
    d.restart()
    d.step()
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed" and d.told()[-1] == "\n".join([MISSED, "· 「执行 5001」", AGAIN])
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == [OK_TEXT]


def test_plain_talk_that_is_too_old_is_answered_with_its_age_and_the_batch_is_judged_by_its_oldest_line(d):
    d.settings.config["agent"]["operator_coalesce_sec"] = 2.0                  # (the two lines: one turn)
    d.client.replies += [rep("看到了")]
    typed_long_ago(d, "帮我看看小美的寄样单", 3600)
    d.relay.say(ADMIN, "再看看她的运单", who="店主", at=int(d.clock()))
    d.relay.event(ADMIN, "other")                                              # (a fresh one, in the same batch)
    d.step()
    asked = json.dumps(d.client.calls[0]["messages"], ensure_ascii=False)
    assert d.told() == [M + "看到了"] and len(d.client.calls) == 1 and MISSED not in "\n".join(d.told())
    assert watch.AGE_NOTE.format(when="约 60 分钟前") in asked and "帮我看看小美的寄样单" in asked and "再看看她的运单" in asked


# ── a busy door does not make a fresh approval old ──

def test_a_line_typed_during_a_look_is_handled_before_the_next_look_not_after_all_of_them(d):
    """The review's P7: three chats come due together and each look costs 400 seconds of model time; he types 「执行 5001」 during the first."""
    proposing_run(d)
    d.look()
    typed = {"done": False, "when": None}
    real = d.client.chat

    def slow_chat(system, messages, tools, tool_choice="auto"):
        if "ref " + HER not in messages[0]["content"][0]["text"] and typed["when"] is None:
            typed["when"] = len(d.client.calls)                               # (the call number at which the second look began)
        d.clock.advance(400)
        if not typed["done"]:
            typed["done"] = True
            says(d, "执行 5001")
        return real(system, messages, tools, tool_choice)

    d.client.chat = slow_chat
    d.client.replies += [rep("不用做什么")] * 3
    d.relay.say(HER, "早安")  # a verified greeting leaves the old requirement intact
    # Greetings do not queue a look. Use a third real task to keep the same 1200-second backlog.
    third = "f3" * 6
    d.relay.chats[third] = dict(d.relay.chats[OTHER], ref=third, name="测试丙")
    d.relay.lines[third] = []
    d.w.state["marks"][third] = dict(scope="ours", scope_at=T0)
    for ref in (GROUP, OTHER, third, HER):
        d.relay.event(ref, "other", at=T0)
    d.step()
    d.step(60)
    assert d.relay.sends_to(HER) == [OK_TEXT]                                  # (carried out, though the looks took 20 minutes in all)
    assert MISSED not in "\n".join(d.told())
    sent_before_calls = [i for i, (r, t, f) in enumerate(d.relay.went) if r == HER]
    assert sent_before_calls and len(d.client.calls) == 3 + 3                  # (three looks of one call each, after the first run's three)


def test_the_feed_is_polled_once_before_each_look_and_his_lines_are_handled_first(d):
    proposing_run(d)
    d.look()
    real = d.client.chat

    def takes_five_seconds(system, messages, tools, tool_choice="auto"):
        d.clock.advance(5)
        return real(system, messages, tools, tool_choice)

    d.client.chat = takes_five_seconds
    d.client.replies += [rep("不用做什么"), rep("不用做什么")]
    for ref in (GROUP, OTHER):
        d.relay.event(ref, "other", at=T0)
    d.step()
    d.clock.advance(60)
    says(d, "执行 5001")
    polls = len([1 for m, p in d.relay.log if p == "/relay/events"])
    d.w.step(0)                                                               # (his event comes with this round's poll)
    assert d.relay.sends_to(HER) == [OK_TEXT] and len(d.client.calls) == 3 + 2
    assert len([1 for m, p in d.relay.log if p == "/relay/events"]) == polls + 2          # (the round's own poll, and one before the second look: none right after the round's own)


# ── a line WeChat gave the bot long after it was typed (the bot marks the event ``late``) ──

SYNCED_WHY = watch.SYNCED_WHY


@pytest.mark.parametrize("skew", [0.0, 3 * HOUR, -3 * HOUR])
def test_a_late_synced_approval_is_not_carried_out_and_the_operator_is_told_why(d, skew):
    """WeChat on the PC was offline; the 「执行 5001」 typed 13 hours ago is heard by the bot just now, so its ``created`` is fresh."""
    proposing_run(d)
    d.look()
    apart(d, skew)
    d.relay.say(ADMIN, "执行 5001", who="店主", at=T0 + 300)
    d.relay.event(ADMIN, "other", late=True)
    d.w.step(0)
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed"
    assert d.told()[-1] == "\n".join([watch.SYNCED_LATE, "· 「执行 5001」", SYNCED_WHY]) and MISSED not in d.told()[-1] and AGAIN not in d.told()[-1]
    d.operator_says("执行 5001")                                              # (he sends it again, now: a fresh event, not late)
    assert d.relay.sends_to(HER) == [OK_TEXT]
    assert len([t for t in d.told() if SYNCED_WHY in t]) == 1


def test_a_late_batch_is_answered_with_a_note_and_a_fresh_line_in_the_same_hour_without(d):
    d.settings.config["agent"]["operator_coalesce_sec"] = 2.0                  # (the two lines: one turn)
    d.client.replies += [rep("看过了"), rep("看到了")]
    d.relay.say(ADMIN, "帮我看看小美的寄样单", who="店主", at=T0)
    d.relay.event(ADMIN, "other", late=True)
    d.relay.say(ADMIN, "再看看她的运单", who="店主", at=int(d.clock()))
    d.relay.event(ADMIN, "other")                                              # (in the same batch: judged by the late one)
    d.step()
    asked = json.dumps(d.client.calls[0]["messages"], ensure_ascii=False)
    assert d.told() == [M + "看过了"] and watch.AGE_NOTE.format(when="早些时候") in asked and SYNCED_WHY not in "\n".join(d.told())
    d.step(30)
    d.operator_says("再看看她的运单")                                          # (a fresh line of the same hour, a batch of its own)
    assert d.told()[-1] == M + "看到了" and len(d.client.calls) == 2
    assert "我现在才收到" not in json.dumps(d.client.calls[1]["messages"][-1], ensure_ascii=False)


def test_a_bot_that_never_says_late_is_judged_by_the_age_alone_as_before(d):
    """An older bot (or one with nothing to compare with yet): no ``late`` key; a line it heard just now is fresh."""
    proposing_run(d)
    d.look()
    d.relay.say(ADMIN, "执行 5001", who="店主", at=T0 + 300)
    d.relay.event(ADMIN, "other")
    d.w.step(0)
    assert d.relay.sends_to(HER) == [OK_TEXT] and MISSED not in "\n".join(d.told()) and watch.SYNCED_WHY not in "\n".join(d.told())


def test_a_late_event_of_another_chat_changes_nothing(d):
    d.client.replies += [rep("不用做什么")]
    d.relay.event(HER, "other", at=T0, late=True)
    d.look(HER)
    assert len(d.client.calls) == 1 and d.told() == []


def test_the_age_rule_knows_a_late_event_and_an_old_one_wins_over_it():
    ref = "r" * 12
    a = A.Ages(lambda: 0.0, lambda: 0.0)
    a.note({"now": 100.0}, [{"ref": ref, "who": "other", "created": 99.0, "late": True}, {"ref": "x" * 12, "who": "other", "created": 99.0, "late": True}], ref)
    assert a.verdict() == A.LATE
    a.clear()
    assert a.verdict() == A.OLD and not a.late
    a.note({"now": 100.0}, [{"ref": ref, "who": "other", "created": 99.0, "late": "yes"}], ref)           # (only a real ``true`` counts)
    assert a.verdict() == A.FRESH
    a.clear()
    a.note({"now": 10_000.0}, [{"ref": ref, "who": "other", "created": 1.0, "late": True}], ref)
    assert a.verdict() == A.OLD


# ── an older bot: no clock to judge by ──

def test_with_an_older_bot_an_approval_is_not_carried_out_but_talk_is_answered(d):
    proposing_run(d)
    d.look()
    d.relay.serves_clock = False
    d.client.replies += [rep("看到了")]
    says(d, "执行 5001")
    says(d, "帮我看看小美的寄样单")
    d.w.step(0)
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed"
    told = d.told()
    assert told[-2] == "\n".join([watch.OLD_BOT, "· 「执行 5001」"]) and told[-1] == M + "看到了"
    assert "帮我看看小美的寄样单" in json.dumps(d.client.calls[-1]["messages"], ensure_ascii=False)
    assert "更新机器人" in watch.OLD_BOT and "对话窗口" in watch.OLD_BOT


# ── the pieces ──

def test_the_age_of_a_batch_is_the_oldest_event_and_it_grows_with_the_monotonic_clock():
    mono, wall = [100.0], [5_000_000.0]
    a = A.Ages(lambda: mono[0], lambda: wall[0])
    assert a.verdict() == A.OLD                                              # (nothing noted: lines the feed never announced)
    body = {"now": 1000.0, "events": []}
    events = [{"ref": "r" * 12, "who": "other", "created": 1000.0 - 30}, {"ref": "r" * 12, "who": "other", "created": 1000.0 - 100},
              {"ref": "x" * 12, "who": "other", "created": 1.0}, {"ref": "r" * 12, "who": "agent", "created": 1.0}]
    a.note(body, events, "r" * 12)
    assert a.verdict() == A.FRESH and a.age() == pytest.approx(100.0)
    mono[0] += 499.0
    wall[0] += 499.0
    assert a.verdict() == A.FRESH
    mono[0] += 2.0
    wall[0] += 2.0
    assert a.verdict() == A.OLD and a.age() == pytest.approx(601.0)
    a.clear()
    assert a.verdict() == A.OLD and a.age() is None


def test_a_computer_that_slept_between_the_fetch_and_the_reading_does_not_make_an_old_line_young():
    mono, wall = [100.0], [5_000_000.0]
    a = A.Ages(lambda: mono[0], lambda: wall[0])
    a.note({"now": 1000.0}, [{"ref": "r" * 12, "who": "other", "created": 990.0}], "r" * 12)
    wall[0] += 3600                                                           # (the monotonic clock stood still while the machine slept)
    assert a.verdict() == A.OLD


def test_an_event_that_says_nothing_of_its_age_leaves_it_unknown_and_an_old_one_wins_over_that():
    a = A.Ages(lambda: 0.0, lambda: 0.0)
    ref = "r" * 12
    a.note({"events": []}, [{"ref": ref, "who": "other", "at": 5}], ref)                        # (no ``now``, no ``created``: an older bot)
    assert a.verdict() == A.NO_CLOCK
    a.clear()
    a.note({"now": 100.0}, [{"ref": ref, "who": "other", "created": "x"}, {"ref": ref, "who": "other", "created": float("nan")}], ref)
    assert a.verdict() == A.NO_CLOCK
    a.clear()
    a.note({"now": 100.0}, [{"ref": ref, "who": "other", "created": 5000.0}], ref)              # (heard in the bot's future: its clock went back)
    assert a.verdict() == A.NO_CLOCK
    a.clear()
    a.note({"now": 100.0}, [{"ref": ref, "who": "other", "created": 100.0 + 60}], ref)          # (a little ahead: jitter, age 0)
    assert a.verdict() == A.FRESH and a.age() == 0.0
    a.note({"now": 10_000.0}, [{"ref": ref, "who": "other", "created": 1.0}, {"ref": ref, "who": "other"}], ref)
    assert a.verdict() == A.OLD


def test_the_rule_is_written_down_in_one_docstring_and_the_old_estimate_is_gone():
    assert "THE RULE" in A.__doc__ and "MONOTONIC" in A.__doc__ and "never execute" in A.__doc__
    assert watch.STALE_LINE_SEC == A.STALE_SEC == 600.0
    with pytest.raises(ImportError):
        __import__("src.agent.skew")
