"""P10: the door's own scheduling and its races.  The ERP and the picking site are polled on a thread of their own, and the
looks they bring run on a pool of their own (``agent.concurrency.bg_workers``): a slow ERP never stops the loop, a parcel
never takes a chat's place.  A look that ends after its chat moved on: the operator answered her by hand meanwhile (gate A:
its replies to her are void, nothing is said), or she wrote again (gate B, ``agent.suppress_stale_on_again``: nothing of it
is shown, the next look answers everything; twice in a row at most).  And where a look's time went before the model
(``metrics.py``'s three waits).  Every name, number and ref is invented; all I/O is local/fake."""

import json
import threading

import pytest

from agent_wechat_support import GROUP, HER
from test_agent_autonomy import AutoDoor
from test_agent_concurrency import wait_until
from test_agent_loop import rep
from test_agent_ships import printed
from test_agent_watch import Door, OK_TEXT, T0
from test_agent_watch_ships import NO1, NO2, out, waiting

from src.agent import metrics as X
from src.agent import settings as agent_settings
from src.agent import ships as S
from src.agent import watch
from src.agent.base import READ, Tool, ToolResult

NO3 = "YP2612010000003"
NOW = 1_800_000_000.0
NEWER = "老师，两句都看到啦，样品已安排"


@pytest.fixture(autouse=True)
def _each_test_prunes_afresh(monkeypatch):
    monkeypatch.setattr(X, "_pruned", {})


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    probes(door)
    yield door
    door.stop()


def probes(door):
    """Two tools a scripted model calls in the middle of its turn: what the door's main thread does meanwhile when the
    operator answers her by hand (``_hand``), or when she writes again (``_schedule`` of a chat in flight: with one chat
    worker the look runs in the loop itself, so the chat is put in flight here as a worker's thread has it)."""
    obj = {"type": "object", "properties": {}}

    def again(ctx, args):
        with door.w._state_lock:
            door.w._in_flight.add(HER)
            try:
                door.w._schedule(HER, "private", door.clock())
            finally:
                door.w._in_flight.discard(HER)
        return ToolResult("ok")

    door.registry.add(Tool("probe_hand", "店主亲手回了她", obj, READ, lambda ctx, a: door.w._hand(HER, door.clock()) or ToolResult("ok")))
    door.registry.add(Tool("probe_again", "她又发了一句", obj, READ, again))


def lines(settings):
    path = X.path_of(settings)
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()] if path.is_file() else []


def items(door):
    return [door.proposals._item(row) for row in door.proposals._q("SELECT * FROM items ORDER BY id")]


# ── gate A: the operator answered her by hand while the look ran ──

def test_a_hand_reply_while_the_look_ran_voids_its_reply_to_her_and_nothing_is_said(d):
    d.client.replies += [rep("", ("probe_hand", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("回好了")]
    d.look(HER)
    assert d.told() == [] and d.relay.sends_to(HER) == []                               # (no card, no summary, no word of the void)
    [it] = items(d)
    assert it["state"] == "stale" and it["result"] == watch.HAND_WHY
    assert any("店主亲手回了" in line for line in d.logs)


def test_a_reply_filed_before_his_hand_reply_is_void_in_silence_too_its_card_never_came(d):
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("", ("probe_hand", {})), rep("回好了")]
    d.look(HER)
    assert d.told() == [] and items(d)[0]["state"] == "stale" and any("没出过卡" in line for line in d.logs)
    assert d.w._live_sessions == set()                                                   # (the look is over: none is running)


def test_a_hand_reply_after_the_card_was_shown_still_says_what_it_voided(d):
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("回好了")]
    d.look(HER)
    assert OK_TEXT in d.told()[0]
    d.w._hand(HER, d.clock())
    d.step()
    assert "你刚才亲手回了这个聊天，下面这几项我作废了" in d.told()[-1] and "#5001 第 1 项" in d.told()[-1]


def test_what_is_not_a_reply_to_her_stays_open_on_the_card_and_the_summary_is_not_sent(tmp_path, monkeypatch):
    door = AutoDoor(tmp_path, monkeypatch)
    try:
        probes(door)
        door.client.replies += [rep("", ("propose_sample_order", {}), ("propose_wechat_send", {"chat": HER, "text": OK_TEXT}),
                                    ("propose_wechat_send", {"chat": GROUP, "text": "群里的老师好，样品明天安排"})),
                                rep("", ("probe_hand", {})), rep("列好了，三件事")]
        door.now_look()
        [card] = door.told()                                                             # (and no summary after it)
        assert "建寄样单 · 测试达人" in card and "群里的老师好" in card and "三件事" not in card
        assert f"结果：{watch.HAND_WHY}" in card.split(OK_TEXT)[1].split("3. ")[0]           # (her reply: closed, not to execute)
        assert [it["state"] for it in items(door)] == ["proposed", "stale", "proposed"]
    finally:
        door.stop()


def test_a_hand_reply_before_the_look_began_is_no_race_the_look_is_told_and_decides(d):
    d.relay.event(HER, "other", at=T0)
    d.step()
    d.w._hand(HER, T0 + 1)                                                               # (during her quiet time)
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("回好了")]
    d.step(25)
    assert OK_TEXT in d.told()[0] and items(d)[0]["state"] == "proposed"


# ── gate B: she wrote again while the look ran ──

def test_she_wrote_again_so_nothing_of_the_look_is_shown_and_the_next_look_answers_everything(d):
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("", ("probe_again", {})), rep("回好了")]
    d.look(HER)
    assert d.told() == []
    [it] = items(d)
    assert it["state"] == "stale" and it["result"] == watch.AGAIN_WHY
    p = d.w.state["pending"][HER]
    assert p["suppressed"] == 1 and "again" not in p and any("她又发了新消息" in line for line in d.logs)
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": NEWER})), rep("回好了")]
    d.step(watch.SETTLE_SEC["private"])
    assert NEWER in d.told()[0] and OK_TEXT not in d.told()[0] and HER not in d.w.state["pending"]


class HoldsHerFirstLook:
    """The model: the first look at her waits until the test lets it go (she writes again meanwhile), then proposes a reply;
    the next look proposes the newer one."""

    def __init__(self):
        self.entered, self.release, self.lock = threading.Event(), threading.Event(), threading.Lock()
        self.calls = 0

    def chat(self, system, messages, tools, tool_choice="auto"):
        with self.lock:
            self.calls += 1
            n = self.calls
        if n == 1:
            self.entered.set()
            assert self.release.wait(timeout=10)
        return [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("回好了"),
                rep("", ("propose_wechat_send", {"chat": HER, "text": NEWER})), rep("回好了")][min(n, 4) - 1]


def test_on_a_worker_s_thread_her_newer_line_holds_the_old_look_back_and_the_next_look_answers(tmp_path, monkeypatch):
    client = HoldsHerFirstLook()
    door = threaded(tmp_path, monkeypatch, SlowERP(printed()), client)
    try:
        door.relay.event(HER, "other", at=door.clock())
        door.step()
        door.step(25)
        assert client.entered.wait(timeout=2)
        door.relay.event(HER, "other", at=door.clock())                                  # (she writes again while it runs)
        door.step()
        assert door.w.state["pending"][HER]["again"] is True
        client.release.set()
        wait_until(lambda: not door.w._in_flight and not door.w._futures)
        door.step()
        assert door.told() == [] and items(door)[0]["state"] == "stale" and door.w.state["pending"][HER]["suppressed"] == 1
        door.step(watch.SETTLE_SEC["private"])
        wait_until(lambda: not door.w._in_flight and not door.w._futures)
        door.step()
        assert NEWER in door.told()[0] and client.calls == 4 and HER not in door.w.state["pending"]
    finally:
        client.release.set()
        door.w.shutdown()
        door.stop()


def test_a_notice_of_an_overtaken_look_is_held_back_too(d):
    d.client.replies += [rep("", ("notify_operator", {"text": "她问的款我查不到，请你看一下"})), rep("", ("probe_again", {})),
                         rep("问了店主")]
    d.look(HER)
    assert d.told() == [] and d.w.state["pending"][HER]["suppressed"] == 1


def test_two_looks_in_a_row_are_held_back_at_most_then_the_result_is_shown(d):
    for _ in range(3):
        d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("", ("probe_again", {})),
                             rep("回好了")]
    d.look(HER)
    d.step(watch.SETTLE_SEC["private"])
    assert d.told() == [] and d.w.state["pending"][HER]["suppressed"] == 2
    d.step(watch.SETTLE_SEC["private"])
    assert OK_TEXT in d.told()[0] and "suppressed" not in d.w.state["pending"][HER]       # (shown; her newest line waits its look)
    assert any(f"连着 {watch.MAX_STALE_SUPPRESS} 轮" in line for line in d.logs)


def test_with_the_switch_off_an_overtaken_look_is_shown_as_before(d):
    d.settings.suppress_stale_on_again = False
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("", ("probe_again", {})), rep("回好了")]
    d.look(HER)
    assert OK_TEXT in d.told()[0] and items(d)[0]["state"] == "proposed"


def test_an_order_is_never_held_back(tmp_path, monkeypatch):
    door = AutoDoor(tmp_path, monkeypatch)
    try:
        probes(door)
        door.client.replies += [rep("", ("propose_sample_order", {}), ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})),
                                rep("", ("probe_again", {})), rep("列好了")]
        door.now_look()
        assert "建寄样单 · 测试达人" in door.told()[0] and OK_TEXT in door.told()[0]
    finally:
        door.stop()


# ── the ERP on a thread of its own, the parcels on a pool of their own ──

class SlowERP:
    """The ERP's ``run`` (what ``assist.py orders --json`` prints): at once, until ``hold`` is set; then it waits for
    ``release``.  The last answer repeats."""

    def __init__(self, *answers):
        self.answers, self.calls = list(answers), 0
        self.hold, self.entered, self.release = threading.Event(), threading.Event(), threading.Event()

    def __call__(self, settings, workspace, argv, timeout=300.0):
        self.calls += 1
        if self.hold.is_set():
            self.entered.set()
            assert self.release.wait(timeout=10)
        return 0, self.answers.pop(0) if len(self.answers) > 1 else self.answers[0], ""


class ParcelsWait:
    """The model: a look at a parcel waits for ``release`` (how many wait at once is counted); any other look ends at once."""

    def __init__(self):
        self.release, self.lock = threading.Event(), threading.Lock()
        self.parcels_now = self.parcels_most = self.others = 0

    def chat(self, system, messages, tools, tool_choice="auto"):
        if not messages[0]["content"][0]["text"].startswith("【寄样有动静】"):
            with self.lock:
                self.others += 1
            return rep("不用做什么")
        with self.lock:
            self.parcels_now += 1
            self.parcels_most = max(self.parcels_most, self.parcels_now)
        try:
            assert self.release.wait(timeout=10)
            return rep("不用做什么")
        finally:
            with self.lock:
                self.parcels_now -= 1


def threaded(tmp_path, monkeypatch, erp, client=None, **concurrency):
    door = Door(tmp_path, monkeypatch, begin=False)
    door.settings.config["agent"]["concurrency"] = {"chat_workers": 3, "tool_workers": 4, "enable_async_operator": True,
                                                     **concurrency}
    if client is not None:
        door.client = client
    door.w = door.watcher(ships=S.Ships(door.settings, run=erp, clock=door.clock))
    door.w.start()
    return door


def test_a_slow_erp_never_stops_the_loop_and_what_it_brings_is_handed_out_next(tmp_path, monkeypatch):
    erp = SlowERP(printed(waiting()), printed(out()))
    door = threaded(tmp_path, monkeypatch, erp)
    try:
        assert door.w._poll_executor is not None and door.w._bg_executor is not None
        door.step()                                                                      # (the first poll, on the poll thread)
        wait_until(lambda: not door.w._polls)
        assert erp.calls == 1 and door.w.ships.state["polled_at"] == door.clock()
        erp.hold.set()
        door.step(20 * 60)
        assert erp.entered.wait(timeout=2) and "ships" in door.w._polls                   # (the ERP thinks: the loop goes on)
        door.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("回好了")]
        door.relay.event(HER, "other", at=door.clock())
        door.step()
        door.step(25)
        wait_until(lambda: not door.w._in_flight and not door.w._futures)
        door.step()
        assert OK_TEXT in door.told()[0] and "ships" in door.w._polls                    # (her card came while it still thought)
        door.step()                                                                      # (no second poll while one is out)
        assert erp.calls == 2
        erp.release.set()
        wait_until(lambda: not door.w._polls)
        assert door.w._wait() == 0.0                                                     # (it brought news: the next round is now)
        door.step()
        wait_until(lambda: not door.w._futures and not door.w.state["ships_pending"])
        door.step()
        assert door.told()[-1].startswith("【寄样没对上】寄样单 …0001")                    # (looked at on the background pool)
    finally:
        erp.release.set()
        door.w.shutdown()
        door.stop()


def test_the_parcels_wait_on_their_own_pool_and_never_take_a_chat_s_place(tmp_path, monkeypatch):
    erp = SlowERP(printed(waiting(), waiting(NO2, wb="ZT0000000012"), waiting(NO3, wb="ZT0000000013")),
                  printed(out(), out(NO2, wb="ZT0000000012"), out(NO3, wb="ZT0000000013")))
    client = ParcelsWait()
    door = threaded(tmp_path, monkeypatch, erp, client, chat_workers=2, bg_workers=1)
    door.settings.ships_fast_path = False                                                # (the model looks at each parcel)
    try:
        door.step()
        wait_until(lambda: not door.w._polls)
        door.step(20 * 60)
        wait_until(lambda: not door.w._polls)
        door.step()                                                                      # (three looks handed to the pool of one)
        wait_until(lambda: client.parcels_now == 1)
        door.relay.event(HER, "other", at=door.clock())
        door.step()
        door.step(25)
        wait_until(lambda: client.others == 1 and not door.w._in_flight)                  # (her look ran while the parcels waited)
        assert client.parcels_now == 1 and len(door.w._in_flight_ships) == 3
        client.release.set()
        wait_until(lambda: not door.w._futures and not door.w.state["ships_pending"])
        assert client.parcels_most == 1
    finally:
        client.release.set()
        door.w.shutdown()
        door.stop()


def test_with_one_chat_worker_everything_runs_in_the_loop_as_before(d):
    assert d.w._chat_executor is None and d.w._bg_executor is None and d.w._poll_executor is None


def test_the_background_pool_and_the_two_switches_are_settings_with_safe_defaults(tmp_path):
    path = tmp_path / "config.json"
    path.write_text("{}", encoding="utf-8")
    loaded = agent_settings.load(path)
    assert loaded.ships_fast_path is True and loaded.suppress_stale_on_again is True
    assert agent_settings.concurrency_of(loaded)["bg_workers"] == 1
    path.write_text(json.dumps({"agent": {"ships_fast_path": False, "suppress_stale_on_again": False,
                                          "concurrency": {"bg_workers": agent_settings.BG_WORKERS_MAX}}}), encoding="utf-8")
    loaded = agent_settings.load(path)
    assert loaded.ships_fast_path is False and loaded.suppress_stale_on_again is False
    assert agent_settings.concurrency_of(loaded)["bg_workers"] == 4
    for bad in ({"ships_fast_path": "yes"}, {"suppress_stale_on_again": 1}, {"concurrency": {"bg_workers": 0}},
                {"concurrency": {"bg_workers": 5}}, {"concurrency": {"bg_workers": True}}, {"concurrency": {"bg_workers": "2"}}):
        path.write_text(json.dumps({"agent": bad}), encoding="utf-8")
        with pytest.raises(agent_settings.SettingsError):
            agent_settings.load(path)


# ── where a look's time went before the model ──

def legacy(ts, **more):
    """A line as metrics.jsonl had it before P10: twelve fields, no wait."""
    full = X._row({"ts": ts, "source": "look", "outcome": "noop", "steps": 2, "seconds": 3.5, **more})
    return X._dump({name: full[name] for name in X.LEGACY_FIELDS})


def env(tmp_path):
    home = tmp_path / "home" / "agent"
    home.mkdir(parents=True, exist_ok=True)
    import types
    return types.SimpleNamespace(agent_home=home, keep_days=14)


def test_a_line_of_before_is_read_as_waiting_nothing_and_left_as_it_was(tmp_path):
    settings = env(tmp_path)
    path = X.path_of(settings)
    old = legacy(NOW - 60)
    path.write_bytes(old)
    assert X.prune(settings, NOW) == 0 and path.read_bytes() == old                     # (not foreign: not rewritten)
    [got] = X.read(settings)
    assert (got["settle_wait_sec"], got["queue_wait_sec"], got["prefetch_sec"], got["seconds"]) == (0.0, 0.0, 0.0, 3.5)
    X.record(settings, "look", "card", steps=2, seconds=9.0, settle_wait_sec=8.0, queue_wait_sec=0.4, prefetch_sec=0.25, now=NOW)
    assert X.prune(settings, NOW) == 0 and path.read_bytes().startswith(old)
    summary = X.summarize(X.read(settings))                                              # (the line of before is no wait of 0)
    assert summary["total"] == 2 and (summary["p50_settle_wait"], summary["p50_queue_wait"], summary["p50_prefetch"]) == (8.0, 0.4, 0.25)
    path.write_bytes(old[:-2] + b',"chat":"x"}\n')                                       # (anything more is foreign, as ever)
    assert X.prune(settings, NOW) == 1 and path.read_bytes() == X._dump(X._row(json.loads(old)))


def test_the_waits_are_numbers_within_bounds_whatever_they_are_given(tmp_path):
    settings = env(tmp_path)
    got = X.record(settings, "look", "noop", settle_wait_sec=-3, queue_wait_sec=float("nan"), prefetch_sec=10 ** 9, now=NOW)
    assert (got["settle_wait_sec"], got["queue_wait_sec"], got["prefetch_sec"]) == (0.0, 0.0, X.SECONDS_MAX)
    got = X.record(settings, "look", "noop", settle_wait_sec="8", queue_wait_sec=True, prefetch_sec=1.234, now=NOW)
    assert (got["settle_wait_sec"], got["queue_wait_sec"], got["prefetch_sec"]) == (0.0, 0.0, 1.23)


def test_the_status_line_adds_the_queue_s_p50_only_when_a_look_measured_it():
    plain = X.summarize([X._row({"ts": NOW, "source": "look", "outcome": "noop", "seconds": 2.0}),
                         X._row({"ts": NOW, "source": "ships", "outcome": "noop", "seconds": 2.0, "queue_wait_sec": 9.0})])
    assert plain["p50_queue_wait"] is None and "排队" not in X.status_line(plain)
    timed = X.summarize([X._row({"ts": NOW, "source": "look", "outcome": "noop", "seconds": 2.0, "settle_wait_sec": 8.0,
                                 "queue_wait_sec": 1.5})])
    assert X.status_line(timed).endswith("｜待发定时 0 条｜排队P50 1.5 秒")


def test_a_look_s_line_tells_its_quiet_time_its_queue_and_the_reading_before_the_model_apart(d, monkeypatch):
    real = watch.prefetch_mod.hydrate

    def slow(session, focus):
        d.clock.advance(1.5)
        return real(session, focus)

    monkeypatch.setattr(watch.prefetch_mod, "hydrate", slow)
    d.client.replies += [rep("不用做什么")]
    d.look(HER)
    [line] = lines(d.settings)
    assert (line["settle_wait_sec"], line["queue_wait_sec"], line["prefetch_sec"]) == (8.0, 17.0, 1.5)
    assert line["seconds"] >= 1.5 and line["source"] == "look"
