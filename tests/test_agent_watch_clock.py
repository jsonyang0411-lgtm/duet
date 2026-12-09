"""S3: how old is a line of the operator's when this computer's clock and WeChat's may not agree (``skew.py``).  The door's own clock is
the fake ``Clock`` of the test; WeChat's times (the ``at`` of events and lines) are TRUE time.  A poll that "really waited" is made by a
relay whose ``events`` takes some seconds of the fake clock.  All data is invented."""

import json

import pytest

from agent_wechat_support import ADMIN, HER
from test_agent_loop import rep
from test_agent_watch import Door, M, OK_TEXT, T0, proposing_run

from src.agent import skew as K
from src.agent import watch

HOUR = 3600.0
MISSED = "这几句是我没在看的时候收到的，没有照办：还要的话请再发一次"


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def wait_in_polls(d, seconds=7.0):
    """From now on the door's long polls take ``seconds`` of the fake clock to answer (the event came during the wait)."""
    real = d.w.relay.events

    def events(after, wait=0.0, limit=100):
        if wait > 0:
            d.clock.advance(seconds)
        return real(after, 0.0, limit)

    d.w.relay.events = events


def with_skew(d, skew):
    """The door's computer is ``skew`` seconds ahead of WeChat (negative: behind), restarted so that it began at that time."""
    d.clock.t = T0 + skew
    d.begin()
    wait_in_polls(d)


def says(d, text, true_at, **more):
    """The operator types ``text`` at WeChat's time ``true_at`` (his chat's line and the event of it)."""
    d.relay.say(ADMIN, text, who="店主", at=true_at, **more)
    d.relay.event(ADMIN, "other", at=true_at)


def poll(d, wait=25):
    d.w.step(wait)


# ── a fresh approval is carried out whatever the computer's clock says ──

@pytest.mark.parametrize("skew", [0.0, 3 * HOUR, -3 * HOUR, 20 * HOUR, -9 * HOUR + 17])
def test_a_fresh_approval_is_carried_out_when_this_clock_is_hours_ahead_or_behind(d, skew):
    proposing_run(d)
    d.look()                                                                  # (#5001, on the clock of before)
    with_skew(d, skew)
    d.clock.t = T0 + skew + 100
    says(d, "执行 5001", T0 + 100)                                            # (typed 100 seconds after: WeChat says T0 + 100)
    poll(d)
    assert d.relay.sends_to(HER) == [OK_TEXT] and "已发出去：1 条" in d.told()[-1]
    assert MISSED not in "\n".join(d.told())
    assert d.w.skew.offset() == pytest.approx(skew + 7.0)


@pytest.mark.parametrize("skew", [3 * HOUR, -3 * HOUR])
def test_plain_talk_is_answered_with_the_clocks_apart_too(d, skew):
    with_skew(d, skew)
    d.client.replies += [rep("看到了")]
    d.clock.t = T0 + skew + 100
    says(d, "帮我看看小美的寄样单", T0 + 100)
    poll(d)
    assert d.told() == [M + "看到了"]


def test_the_age_is_the_age_by_the_measured_offset_not_by_the_two_clocks(d):
    with_skew(d, 3 * HOUR)
    d.clock.t = T0 + 3 * HOUR + 100
    says(d, "第一句", T0 + 100)
    d.client.replies += [rep("一")]
    poll(d)
    assert len(d.told()) == 1
    d.clock.advance(700)                                                      # (typed 700 seconds ago by now: older than ten minutes)
    d.relay.say(ADMIN, "迟了的一句", who="店主", at=T0 + 100 + 20)
    d.relay.event(ADMIN, "other", at=T0 + 100 + 20)
    d.w.step(0)                                                               # (read by a poll that did not wait: a backlog)
    assert d.told()[-1] == MISSED + "\n· 「迟了的一句」" and len(d.client.calls) == 1
    d.relay.say(ADMIN, "刚说的一句", who="店主", at=T0 + 100 + 700 - 30)
    d.client.replies += [rep("二")]
    d.relay.event(ADMIN, "other", at=T0 + 100 + 700 - 30)
    d.w.step(0)
    assert d.told()[-1] == M + "二"                                           # (30 seconds old by the measured offset: answered)


# ── a line typed while the door was away is not carried out ──

@pytest.mark.parametrize("skew", [0.0, 3 * HOUR, -3 * HOUR])
def test_a_line_typed_during_a_20_hour_downtime_is_not_carried_out_whatever_the_clock_says(d, skew):
    proposing_run(d)
    d.look()
    says(d, "执行 5001", T0 + 30)                                             # (typed, the door is not running)
    d.clock.t = T0 + skew + 20 * HOUR
    d.begin()
    wait_in_polls(d)
    d.step()
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed"
    assert d.told()[-1] == MISSED + "\n· 「执行 5001」"
    d.clock.advance(5)
    says(d, "执行 5001", T0 + 20 * HOUR + 5)                                   # (asked again, now: a fresh poll measures the offset: it runs)
    poll(d)
    assert d.relay.sends_to(HER) == [OK_TEXT]


def test_a_line_typed_while_the_door_slept_is_old_by_the_offset_it_had_measured(d):
    proposing_run(d)
    d.look()
    with_skew(d, 3 * HOUR)
    d.clock.t = T0 + 3 * HOUR + 50
    says(d, "你好", T0 + 50)
    d.client.replies += [rep("你好")]
    poll(d)
    says(d, "执行 5001", T0 + 60)
    d.clock.advance(20 * HOUR)                                                 # (the computer slept: its next poll answers at once)
    d.w.step(0)
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed" and MISSED in d.told()[-1]


# ── no sample yet ──

def test_with_no_sample_and_clocks_that_agree_a_fresh_line_is_carried_out_as_before(d):
    proposing_run(d)
    d.look()
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == [OK_TEXT] and d.w.skew.offset() is None


def test_with_no_sample_and_a_clock_hours_ahead_nothing_is_carried_out_and_he_is_told_to_send_it_again(d):
    proposing_run(d)
    d.look()
    d.clock.t = T0 + 3 * HOUR
    d.begin()
    says(d, "执行 5001", T0 + 100)
    d.clock.advance(100)
    d.w.step(0)                                                               # (a poll that did not wait: no sample, the read is no fresh one)
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed" and MISSED in d.told()[-1]


def test_with_no_sample_and_a_clock_hours_behind_an_approval_is_in_doubt_and_not_carried_out_but_talk_is_answered(d):
    proposing_run(d)
    d.look()
    d.clock.t = T0 - 3 * HOUR
    d.begin()
    d.client.replies += [rep("看到了")]
    says(d, "执行 5001", T0 + 40)
    says(d, "帮我看看小美的寄样单", T0 + 41)
    d.w.step(0)
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed"
    told = d.told()
    assert told[-2] == MISSED + "\n· 「执行 5001」" and told[-1] == M + "看到了" and "帮我看看小美的寄样单" in json.dumps(d.client.calls[-1]["messages"], ensure_ascii=False)
    d.clock.t = T0 - 3 * HOUR + 60
    wait_in_polls(d)
    says(d, "执行 5001", T0 + 60)                                              # (and asked again after a fresh poll: carried out)
    poll(d)
    assert d.relay.sends_to(HER) == [OK_TEXT]


def test_with_no_sample_every_kind_of_approval_is_in_doubt_not_only_the_one_that_executes(d):
    d.propose(HER)
    d.clock.t = T0 - 3 * HOUR
    d.begin()
    for n, text in enumerate(["看 5001", "取消 5001", "已处理 5001 的 1", "执行 5001 的 1"]):
        says(d, text, T0 + n)
    d.w.step(0)
    assert d.item()["state"] == "proposed" and d.relay.sends_to(HER) == [] and d.client.calls == []
    assert MISSED in d.told()[-1] and "还有 1 句" in d.told()[-1]


def test_the_newest_line_gives_the_offset_when_a_fresh_event_of_his_chat_has_no_time_of_its_own(d):
    proposing_run(d)
    d.look()
    with_skew(d, 3 * HOUR)
    d.clock.t = T0 + 3 * HOUR + 100
    says(d, "执行 5001", T0 + 100)
    del d.relay.events[-1]["at"]                                                # (the event carries no time: no sample from it)
    poll(d)
    assert d.relay.sends_to(HER) == [OK_TEXT] and d.w.skew.offset() == pytest.approx(3 * HOUR + 7)


def test_no_sample_comes_from_a_poll_that_did_not_wait_or_from_a_feed_that_was_reset_or_pruned(d):
    wait_in_polls(d)
    d.relay.event(HER, "other", at=T0)
    d.w.step(0)                                                               # (asked not to wait)
    assert d.w.skew.samples == []
    d.relay.event(HER, "other", at=T0)
    real = d.w.relay.events
    d.w.relay.events = lambda after, wait=0.0, limit=100: real(after, 0.0, limit)           # (asked to wait, answered at once: a backlog)
    d.w.step(25)
    assert d.w.skew.samples == []
    d.w.relay.events = real
    d.relay.flags["dropped"], d.relay.first = True, d.relay.last
    d.relay.event(HER, "other", at=T0)
    d.w.step(25)
    assert d.w.skew.samples == []
    d.relay.flags["dropped"] = False
    d.relay.event(HER, "other", at=T0)
    d.w.step(25)
    assert len(d.w.skew.samples) == 1


# ── the offset: the minimum of the last 20 ──

def test_the_offset_is_the_minimum_of_the_last_20_samples_and_nothing_of_it_is_saved(d):
    wait_in_polls(d, seconds=5)
    for delay in [9, 8, 7, 6, 1, 6, 7, 8, 9]:                                  # (events seen 1 to 9 seconds after they happened: the 1 is the truth)
        d.relay.event(HER, "other", at=int(d.clock()) + 5 - delay)
        poll(d)
    assert d.w.skew.offset() == pytest.approx(1.0) and len(d.w.skew.samples) == 9
    for _ in range(20):                                                       # (twenty later ones push the 1 out)
        d.relay.event(HER, "other", at=int(d.clock()) + 5 - 4)
        poll(d)
    assert len(d.w.skew.samples) == K.KEEP and d.w.skew.offset() == pytest.approx(4.0)
    assert "samples" not in json.dumps(json.loads((d.settings.agent_home / "watch.json").read_text(encoding="utf-8")))


def test_the_verdicts_of_the_rule():
    k = K.Skew(started=10_000.0)
    assert k.verdict(10_000.0, 10_000.0) == K.FRESH and k.verdict(9_500.0, 10_000.0) == K.FRESH and k.verdict(9_400.0, 10_000.0) == K.FRESH
    assert k.verdict(9_399.0, 10_000.0) == K.OLD and k.verdict(8_000.0, 10_100.0) == K.OLD         # (older than ten minutes and than the start)
    assert k.verdict(9_500.0, 11_000.0) == K.DOUBT and k.verdict(9_400.0, 11_000.0) == K.DOUBT      # (looks old, but not older than the start)
    assert k.verdict(10_100.0, 10_000.0) == K.FRESH and k.verdict(10_130.0, 10_000.0) == K.DOUBT    # (dated ahead of this clock: a little is jitter)
    assert k.verdict("x", 10_000.0) == K.OLD and k.verdict(None, 10_000.0) == K.OLD
    k.add(3 * HOUR)
    assert k.verdict(10_000.0 - 3 * HOUR, 10_000.0) == K.FRESH and k.verdict(10_000.0 - 3 * HOUR - 601, 10_000.0) == K.OLD
    k.add(float("nan"))
    k.add(float("inf"))
    k.add(True)
    assert k.samples == [3 * HOUR]


def test_the_rule_is_written_down_in_one_docstring():
    assert "THE RULE" in K.__doc__ and "MINIMUM" in K.__doc__ and "IN DOUBT" in K.__doc__ and "never execute" in K.__doc__
    assert watch.STALE_LINE_SEC == K.STALE_SEC
