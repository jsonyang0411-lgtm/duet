"""Regression tests of the adversarial review of the WeChat door: the looks and the operator's lines.  H3 (one chat that cannot be read
holds back the others), H4c/d (a card older than its day is not "waiting"; a look that did not get to the end says so), H5 (an
approval typed while the watcher was down is not run hours later), H12 (one line that raises does not lose the next), H13a/b/e
(a monotonic clock, a state file that is not what it should be, ``--chat`` and the lock).  Each scenario is one of the reviewer's
probes.  All data is invented."""

import json

import pytest

from agent_wechat_support import ADMIN, GROUP, HER, OTHER, Clock
from test_agent_loop import rep
from test_agent_watch import C, Door, M, OK_TEXT, T0, proposing_run

from src.agent import proposals as P
from src.agent import watch
from src.agent.sendkind import SendKind
from src.agent.watch import Watcher
from src.agent.wechat import Relay, RelayError


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def unreadable(d, monkeypatch, ref=HER):
    real = d.relay.route

    def route(method, path, query, body):
        if method == "GET" and path == "/relay/chat" and (query.get("ref") or [""])[0] == ref and query.get("last") == ["30"]:
            return 503, {"error": "unreadable", "why": "读不了"}, None, ()
        return real(method, path, query, body)

    monkeypatch.setattr(d.relay, "route", route)


# ── H3: one chat that cannot be read does not block the others ──

def test_one_chat_that_cannot_be_resolved_does_not_hold_the_other_looks_back_and_is_dropped_after_five_tries(d, monkeypatch):
    unreadable(d, monkeypatch)
    d.client.replies += [rep("不用做什么")]
    d.relay.event(HER, "other", at=T0)
    d.step()
    d.relay.event(GROUP, "other", at=T0 + 1)
    for _ in range(14):
        d.clock.advance(50)
        assert d.w.step_safely() is True
        if HER not in d.w.state["pending"]:
            break
    assert len(d.client.calls) == 1 and "群聊，ref " + GROUP in d.first_text()          # (the group was looked at, on time)
    assert HER not in d.w.state["pending"] and GROUP not in d.w.state["pending"]
    assert d.told() == ["「小美测试」的新消息我读不了（读不了），试了 5 次：请你看一下"]
    d.step(500)
    assert len(d.told()) == 1                                         # (and once)


def test_a_chat_that_fails_is_counted_and_put_off_not_tried_in_every_step(d, monkeypatch):
    unreadable(d, monkeypatch)
    d.relay.event(HER, "other", at=T0)
    d.step()
    d.step(25)
    p = d.w.state["pending"][HER]
    assert p["tries"] == 1
    resolves = len([1 for m, path in d.relay.log if path == "/relay/chat"])
    d.step(2)
    d.step(2)
    assert len([1 for m, path in d.relay.log if path == "/relay/chat"]) == resolves and d.w.state["pending"][HER]["tries"] == 1


def test_a_chat_that_comes_back_is_looked_at_on_a_later_try_and_nobody_is_told(d, monkeypatch):
    real = d.relay.route
    state = {"bad": True}

    def route(method, path, query, body):
        if state["bad"] and method == "GET" and path == "/relay/chat" and query.get("last") == ["30"]:
            return 503, {"error": "unreadable", "why": "读不了"}, None, ()
        return real(method, path, query, body)

    monkeypatch.setattr(d.relay, "route", route)
    d.client.replies += [rep("不用做什么")]
    d.relay.event(HER, "other", at=T0)
    d.step()
    d.step(25)
    assert d.client.calls == [] and d.w.state["pending"][HER]["tries"] == 1
    state["bad"] = False
    d.step(30)
    assert len(d.client.calls) == 1 and d.w.state["pending"] == {} and d.told() == []


def test_a_look_that_fails_with_a_relay_error_is_counted_like_a_chat_that_cannot_be_read(d):
    d.client.replies += [RelayError("读不了", 503), rep("不用做什么")]
    d.relay.event(HER, "other", at=T0)
    d.step()
    d.step(25)
    assert d.told() == [] and d.w.state["pending"][HER]["tries"] == 1
    d.step(30)
    assert len(d.client.calls) == 2 and d.w.state["pending"] == {} and d.told() == []


def test_a_chat_the_bot_does_not_know_any_more_is_dropped_without_a_word(d):
    del d.relay.chats[HER]
    d.relay.event(HER, "other", at=T0)
    d.step()
    d.step(25)
    assert d.w.state["pending"] == {} and d.told() == []


# ── H4c / H4d ──

def test_a_card_older_than_its_day_is_not_waiting_for_the_next_look(d):
    d.propose(HER)
    assert d.proposals.waiting() == [(5001, 1, "发微信 · 「小美测试」私聊")]
    d.clock.advance(25 * 3600)
    assert d.proposals.waiting() == []
    d.client.replies += [rep("不用做什么")]
    d.look()
    assert "#5001" not in d.first_text(len(d.client.calls) - 1) and "已经在确认卡上等店主回的" not in d.first_text(len(d.client.calls) - 1)
    d.operator_says("执行 5001")                                       # (the approval itself says it is too old)
    assert d.item()["state"] == "stale"


def test_a_look_that_runs_out_of_steps_tells_the_operator_one_line_even_when_it_filed_nothing(d):
    object.__setattr__(d.settings, "max_steps", 3)
    d.client.replies += [rep("", ("chat_read", {"target": HER})), rep("", ("chat_read", {"target": HER})), rep("还没查完，不知道她要什么")]
    d.look()
    assert d.told() == ["「小美测试」这次没看完（步数用完了）：请你看一下"] and d.w.state["pending"] == {}


def test_a_look_whose_final_text_is_empty_tells_the_operator_too(d):
    d.client.replies += [rep("", ("chat_read", {"target": HER})), rep("")]
    d.look()
    assert d.told() == ["「小美测试」这次没看完（没有写出结论）：请你看一下"]


def test_a_look_that_ends_by_itself_with_words_says_nothing_extra(d):
    d.client.replies += [rep("", ("chat_read", {"target": HER})), rep("不用做什么")]
    d.look()
    assert d.told() == []


# ── H5: an approval typed while the watcher was down is not run hours later (the age: the bot's own clock, tests/test_agent_watch_clock.py) ──

MISSED = watch.MISSED


def typed_ago(d, text, seconds, **more):
    """A line of his that the bot heard ``seconds`` ago (the event is as old; WeChat's own time of the line is not looked at)."""
    line = d.relay.say(ADMIN, text, who="店主", at=int(d.clock()) - seconds, **more)
    d.relay.event(ADMIN, "other", created=d.relay.bot_now() - seconds)
    return line


def test_an_approval_typed_during_a_20_hour_downtime_is_not_run_after_the_restart_and_the_operator_is_told(d):
    d.settings.config["agent"]["auto_expire_send_hours"] = 0                 # this case is about event age, not P5 send expiry
    proposing_run(d)
    d.look()                                                          # #5001 delivered, the watcher then stops
    d.relay.say(ADMIN, "执行 5001", who="店主", at=int(d.clock()))        # he typed it ... (the watcher is not running)
    d.relay.event(ADMIN, "other")
    d.clock.advance(20 * 3600)                                        # ... and the watcher comes back 20 hours later
    d.restart()
    d.step()
    assert d.relay.sends_to(HER) == [] and d.item()["state"] == "proposed"
    assert d.told()[-1] == MISSED + "\n· 「执行 5001」\n" + watch.AGAIN
    d.operator_says("执行 5001")                                       # asked again, now: it runs
    assert d.relay.sends_to(HER) == [OK_TEXT]
    d.step(60)
    assert len([t for t in d.told() if "没有照办" in t]) == 1


def test_plain_talk_that_is_too_old_is_answered_with_a_note_of_its_age_and_a_line_inside_the_ten_minutes_without(d):
    d.client.replies += [rep("看过了"), rep("看到了")]
    typed_ago(d, "帮我看看小美的寄样单", 601)
    d.step()
    asked = json.dumps(d.client.calls[0]["messages"], ensure_ascii=False)
    assert d.told() == [M + "看过了"] and "帮我看看小美的寄样单" in asked                   # (P11: a question is never dropped)
    assert watch.AGE_NOTE.format(when="约 10 分钟前") in asked and MISSED not in "\n".join(d.told())
    typed_ago(d, "再看看她的运单", 599)
    d.step()
    again = json.dumps(d.client.calls[1]["messages"][-1], ensure_ascii=False)
    assert d.told()[1:] == [M + "看到了"] and "再看看她的运单" in again and "我现在才收到" not in again


def test_the_missed_lines_are_listed_three_at_most_each_cut_to_twenty_characters(d):
    for i in range(5):
        d.relay.say(ADMIN, f"执行 500{i} 的 1、2、3、4、5、6、7、8、9", who="店主", at=int(d.clock()) - 3600)
    d.relay.event(ADMIN, "other", created=d.relay.bot_now() - 3600)
    d.step()
    told = d.told()
    assert len(told) == 1 and told[0].splitlines()[0] == MISSED
    rows = [row for row in told[0].splitlines() if row.startswith("· ")]
    assert len(rows) == 3 and all(len(row) <= 2 + 2 + 20 for row in rows) and rows[0] == "· 「执行 5000 的 1、2、3、4、5、」"
    assert "还有 2 句" in told[0] and d.client.calls == []
    d.step(100)
    assert len(d.told()) == 1                                         # (they are marked seen: not told again)


def test_a_picture_that_is_too_old_is_still_looked_at_with_a_note_of_its_age(d):
    from agent_wechat_support import PNG
    line = d.relay.say(ADMIN, "[图片]", who="店主", kind="image", at=int(d.clock()) - 3600)
    d.relay.images[(ADMIN, line["id"])] = (PNG, "image/png", "original")
    d.relay.event(ADMIN, "other", created=d.relay.bot_now() - 3600)
    d.client.replies += [rep("图看到了")]
    d.step()                                                          # (P11: a picture is no approval: looked at, its age told)
    assert d.told() == [M + "图看到了"] and len(list((d.settings.workspace / "图片").glob("店主-*"))) == 1
    assert watch.AGE_NOTE.format(when="约 60 分钟前") in json.dumps(d.client.calls[0]["messages"], ensure_ascii=False)


# ── H12: one line that raises does not lose the following ones ──

def test_an_exception_in_one_operator_line_does_not_lose_the_lines_behind_it(d, monkeypatch):
    d.propose(HER)
    d.propose(GROUP, session="x2")
    d.relay.say(ADMIN, "帮我查一下", who="店主", at=int(d.clock()))
    d.relay.say(ADMIN, "执行 5002", who="店主", at=int(d.clock()))
    d.relay.event(ADMIN, "other")
    calls = {"n": 0}
    real = d.w._operator_turn

    def boom(line):
        calls["n"] += 1
        if calls["n"] == 1:
            raise OSError("disk")
        return real(line)

    monkeypatch.setattr(d.w, "_operator_turn", boom)
    assert d.w.step_safely() is True
    assert d.relay.sends_to(GROUP) == [OK_TEXT] and d.w.admin_dirty is False        # (the approval behind the failing line ran)
    assert any("店主的这一句没有处理成（OSError）：请再发一次" == t for t in d.told())
    d.step(100)
    assert len(d.relay.sends_to(GROUP)) == 1


def test_the_flag_that_says_the_operator_wrote_is_cleared_only_after_the_whole_batch(d, monkeypatch):
    d.relay.say(ADMIN, "一", who="店主", at=int(d.clock()))
    d.relay.say(ADMIN, "二", who="店主", at=int(d.clock()))
    d.relay.event(ADMIN, "other")
    seen_dirty = []
    real = d.w._operator_turn

    def watch_flag(line):
        seen_dirty.append(d.w.admin_dirty)
        return real(line)

    monkeypatch.setattr(d.w, "_operator_turn", watch_flag)
    d.client.replies += [rep("甲"), rep("乙")]
    d.step()
    assert seen_dirty == [True, True] and d.w.admin_dirty is False


# ── H13a: the monotonic clock ──

def test_a_wall_clock_that_is_set_back_does_not_hold_a_due_look_up_and_one_set_forward_does_not_bring_it_early(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, begin=False)
    try:
        wall, mono = Clock(T0), Clock(5000.0)
        relay = Relay(door.settings, sleep=mono.sleep, monotonic=mono)
        proposals = P.Proposals(door.settings, clock=wall, kinds={"send": SendKind(door.settings, relay=relay)})
        w = Watcher(door.settings, relay, door.registry, door.client, proposals, clock=wall, sleep=mono.sleep, log=door.logs.append, mono=mono)
        w.start()
        door.client.replies += [rep("不用做什么"), rep("不用做什么")]
        door.relay.event(HER, "other", at=T0)
        w.step(0)
        mono.advance(25)
        wall.advance(-3600)                                           # NTP / a wake-up: one hour back
        w.step(0)
        assert len(door.client.calls) == 1                            # (the look was due by the monotonic clock)
        door.relay.event(GROUP, "other", at=T0)
        w.step(0)
        wall.advance(10 * 3600)                                       # ... and ten hours forward
        w.step(0)
        assert len(door.client.calls) == 1
        mono.advance(50)
        w.step(0)
        assert len(door.client.calls) == 2
    finally:
        door.stop()


# ── H13b: a state file that is not what it should be ──

@pytest.mark.parametrize("bad", ['{"cursor": "0"}', "{not json", "[]", '{"pending": {"c0c0c0c0c0c0": {"kind": "private"}}}', '{"outbox": [{"id": 5}]}',
                                 '{"admin": {"ref": 5}}', '{"marks": []}', '{"recent": "no"}', '{"lost": ["a"]}', '{"alive_at": "x"}',
                                 '{"pending": {"c0c0c0c0c0c0": {"kind": "elsewhere", "since": 1, "n": 1}}}'])
def test_a_state_file_with_a_wrong_type_starts_clean_keeps_the_old_one_aside_and_does_not_stop_the_watcher(d, bad):
    d.w._save()
    (d.settings.agent_home / "watch.json").write_text(bad, encoding="utf-8")
    w2 = d.restart()
    assert (d.settings.agent_home / "watch.json.bad").read_text(encoding="utf-8") == bad
    assert w2.state["cursor"] == 0 and w2.state["pending"] == {} and w2.outbox == []
    assert len([line for line in d.logs if "watch.json 读不懂" in line]) == 1
    d.relay.event(HER, "other", at=T0)
    assert w2.step_safely() is True and HER in w2.state["pending"]


def test_a_good_state_file_is_loaded_with_no_bad_copy_and_an_older_one_without_the_mail_too(d):
    d.w.tell("一句话")
    d.w._save()
    saved = json.loads((d.settings.agent_home / "watch.json").read_text(encoding="utf-8"))
    assert saved["outbox"][0]["text"] == "一句话"
    w2 = d.restart()
    assert not (d.settings.agent_home / "watch.json.bad").exists() and w2.state["cursor"] == saved["cursor"]
    del saved["outbox"], saved["lost"]                                 # (the file of an older version)
    saved["unknown_key"] = 1
    (d.settings.agent_home / "watch.json").write_text(json.dumps(saved), encoding="utf-8")
    w3 = d.restart()
    assert not (d.settings.agent_home / "watch.json.bad").exists() and w3.outbox == [] and "unknown_key" not in w3.state


# ── H13e: --chat takes the lock too ──

def test_a_look_at_one_chat_by_hand_keeps_out_of_the_way_of_the_running_watcher_unless_forced(d, monkeypatch, capsys):
    from src.agent.filelock import TryLock
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(d.tmp))
    config = str(d.tmp / "config.json")
    monkeypatch.setattr(watch, "Client", lambda settings: d.client)
    held = TryLock(d.settings.agent_home / "watch.lock")
    assert held.acquire()
    try:
        assert watch.main(["--config", config, "--chat", "小美测试"]) == 1
        err = capsys.readouterr().err
        assert "另一个窗口已经在看微信了" in err and "--force" in err and d.client.calls == []
        d.client.replies += [rep("不用做什么")]
        assert watch.main(["--config", config, "--chat", "小美测试", "--force"]) == 0 and len(d.client.calls) == 1
        with pytest.raises(SystemExit):
            watch.main(["--config", config, "--force"])                 # (--force goes with --chat only)
    finally:
        held.release()
    d.client.replies += [rep("不用做什么")]
    assert watch.main(["--config", config, "--chat", "小美测试"]) == 0                      # (nobody holds it: no --force needed)
    assert not (d.settings.agent_home / "watch.lock").is_dir()


def test_a_look_by_hand_does_not_deliver_or_touch_the_mail_the_real_watcher_saved(d, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(d.tmp))
    config = str(d.tmp / "config.json")
    monkeypatch.setattr(watch, "Client", lambda settings: d.client)
    d.w.tell("真的 watcher 还没发出去的一句")
    before = (d.settings.agent_home / "watch.json").read_text(encoding="utf-8")
    d.w.mail.items.clear()                                            # (in memory only: the file still has it)
    d.client.replies += [rep("", ("notify_operator", {"text": "请看"})), rep("好")]
    assert watch.main(["--config", config, "--chat", "小美测试"]) == 0
    assert d.told() == [M + "关于「小美测试」：请看"]
    after = (d.settings.agent_home / "watch.json").read_text(encoding="utf-8")        # (the look may save its marks, never the mail or the "alive" time)
    assert json.loads(after)["outbox"] == json.loads(before)["outbox"] != [] and json.loads(after)["alive_at"] == json.loads(before)["alive_at"]
