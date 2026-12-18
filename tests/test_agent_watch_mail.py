"""Regression tests of the adversarial review of the WeChat door: the operator's mail.  H2 (one undeliverable message must not stop
everything), H4a/b (a card nobody receives: kept across a restart, retried, remembered when it never got through), H10 (an
upload is made once and reused), the 50-message cap, at most three questions a look, H8 (no busy loop).  Each scenario is one of
the reviewer's probes.  All data is invented."""

import json
import os
import stat

import pytest

from agent_wechat_support import ADMIN, GROUP, HER, OTHER, PNG
from test_agent_loop import rep
from test_agent_watch import C, Door, M, OK_TEXT, T0, proposing_run

from src.agent import outbox as outbox_mod
from src.agent import watch
from src.agent.wechat import RelayError

from portable_fs import FILE_MODE


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def polls(d):
    return len([1 for m, p in d.relay.log if p == "/relay/events"])


def posts_to_operator(d):
    return len([1 for m, p in d.relay.log if m == "POST" and p == "/relay/send"])


def refuse_operator_sends(d, monkeypatch, status, body, until=None):
    """The bot answers ``status`` to every POST /relay/send into the operator's chat (a send to anybody else goes on)."""
    real = d.relay.route

    def route(method, path, query, raw):
        if method == "POST" and path == "/relay/send" and json.loads(raw.decode("utf-8")).get("ref") == ADMIN and (until is None or not until()):
            return status, body, None, ()
        return real(method, path, query, raw)

    monkeypatch.setattr(d.relay, "route", route)


def saved(d):
    return json.loads((d.settings.agent_home / "watch.json").read_text(encoding="utf-8"))


# ── H2: a delivery that cannot be made does not end the step ──

def test_a_rate_limited_mail_waits_while_the_watcher_goes_on_with_events_approvals_and_looks(d, monkeypatch):
    stop = {"now": False}
    refuse_operator_sends(d, monkeypatch, 429, {"error": "too many", "retry_after": 3000}, until=lambda: stop["now"])
    d.propose(HER)                                   # a real card waits for him: 5001
    d.w.tell("一条要给店主的话")                      # something stuck in the outbox
    before = polls(d)
    d.operator_says("执行 5001")                      # his approval is read although the mail is stuck ...
    assert d.relay.sends_to(HER) == [OK_TEXT] and d.item()["state"] == "done"
    for _ in range(5):
        assert d.w.step_safely() is True             # ... the steps do not fail ...
    assert polls(d) - before >= 6
    first_posts = posts_to_operator(d)
    d.step(60)
    d.step(60)
    assert posts_to_operator(d) == first_posts       # ... and the bot is not asked again before "not before T"
    assert len(d.w.outbox) == 2 and d.told() == []
    d.client.replies += [rep("不用做什么")]
    d.look(GROUP, wait=50)                           # a chat is looked at meanwhile
    assert len(d.client.calls) == 1
    stop["now"] = True
    d.step(3100)                                     # 3000 seconds later it all goes, in order
    told = d.told()
    assert told[0] == "一条要给店主的话" and told[1].startswith("执行 #5001：") and len(told) == 2 and d.w.outbox == []


def test_the_bot_answering_503_or_not_at_all_to_a_send_keeps_the_mail_and_the_door_goes_on(d, monkeypatch):
    refuse_operator_sends(d, monkeypatch, 503, {"error": "unreadable", "why": "现在查不了聊天列表"})
    d.w.tell("一句话")
    for _ in range(3):
        assert d.w.step_safely() is True
        d.clock.advance(100)
    assert len(d.w.outbox) == 1 and d.w.outbox[0]["tries"] == 0         # (a "not now" is not a failed try)


# ── H4a: the outbox is in watch.json ──

def test_a_card_in_the_outbox_goes_out_after_a_restart_and_is_gone_from_the_file_once_delivered(d):
    d.settings.card_style = "verbose"                 # (the summary behind the card: compact sends the card alone)
    proposing_run(d)
    real = d.w.relay.deliver

    def down(*a, **k):
        raise RelayError("连不上机器人", 0)
    d.w.relay.deliver = down
    d.relay.event(HER, "other", at=T0)
    d.step()
    d.step(25)                                        # the look runs; the bot is away when its card should go
    assert d.w.outbox and d.w.state["pending"] == {} and d.told() == []
    on_disk = saved(d)
    assert [m["text"].startswith(C) for m in on_disk["outbox"]] == [True, False] and stat.S_IMODE(os.stat(d.settings.agent_home / "watch.json").st_mode) == FILE_MODE
    w2 = d.restart()                                  # the process ends here (Ctrl+C twice, a crash, a reboot)
    assert [m["text"][:6] for m in w2.outbox] == [m["text"][:6] for m in on_disk["outbox"]]
    d.step(60)
    told = d.told()
    assert told[0].startswith(C + "确认卡 #5001") and told[1].startswith(M)
    assert saved(d)["outbox"] == []                   # (a delivered message is dropped from the file at once)


def test_a_second_ctrl_c_in_the_middle_of_a_look_still_gives_the_operator_the_card(d):
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), KeyboardInterrupt()]
    d.relay.event(HER, "other", at=T0)
    d.step()
    d.clock.advance(25)
    assert d.w.step_safely() is False and d.w.stopping
    assert d.item()["state"] == "proposed" and d.told() == []           # (the proposal is on the books; the card is in the file)
    assert saved(d)["outbox"][0]["text"].startswith(C + "确认卡 #5001")
    d.restart()
    d.step(30)
    assert d.told()[0].startswith(C + "确认卡 #5001")


# ── H4b: a message that ends failed / expired / is refused is not dropped silently ──

@pytest.mark.parametrize("outcome", ["failed:send_error", "expired:ttl_sec", "indeterminate:restart"])
def test_a_card_that_the_bot_could_not_send_is_sent_again_under_a_new_id(d, outcome):
    d.settings.card_style = "verbose"                 # (the summary behind the card: compact sends the card alone)
    d.relay.outcomes = [outcome]                      # the first send (the card) ends so
    proposing_run(d)
    d.look()
    assert d.told() == [] and d.w.outbox[0]["tries"] == 1 and len(d.relay.sends) == 1
    first = list(d.relay.sends)[0]
    d.step(10)
    assert d.told() == []                             # (a growing wait: not at once)
    d.step(30)
    told = d.told()
    assert len(told) == 2 and told[0].startswith(C + "确认卡 #5001") and told[1].startswith(M)
    assert first not in list(d.relay.sends)[1:] and len(d.relay.sends) == 3      # (the bot never sends one id twice: the card went under a new one)


def test_a_card_that_cannot_be_delivered_after_all_its_tries_is_remembered_and_the_operator_is_told_when_a_message_gets_through(d):
    d.settings.card_style = "verbose"                 # (the summary behind the card: compact sends the card alone)
    d.relay.outcomes = ["failed:send_error"] * outbox_mod.MAX_TRIES
    proposing_run(d)
    d.look()
    for _ in range(12):
        d.step(100)
    assert any("确认卡 #5001" in line and "放弃" in line for line in d.logs)
    told = d.told()                                   # (the summary behind the card waited for it, then came; then the notice)
    assert told == [M + "提议了一条回复", "确认卡 #5001 之前没发到你这里，回「看 5001」可以再看一遍"]
    assert saved(d)["lost"] == [] and d.w.mail.lost == [] and d.item()["state"] == "proposed"
    d.operator_says("看 5001")                         # and he can read it again
    assert d.told()[-1].startswith(C + "确认卡 #5001（1 项；") and "回「执行 5001」全部执行" in d.told()[-1]      # (S5: behind the same marker line)


def test_a_refusal_of_the_operators_chat_is_tried_five_times_and_then_remembered_not_dropped_silently(d, monkeypatch):
    d.settings.card_style = "verbose"                 # (the summary behind the card: compact sends the card alone)
    proposing_run(d)
    refuse_operator_sends(d, monkeypatch, 404, {"error": "not found", "why": "这个号的聊天列表里没有这个 ref"}, until=lambda: d.clock() > T0 + 2000)
    d.look()
    assert d.w.outbox[0]["tries"] == 1 and d.w.mail.lost == []
    for _ in range(10):
        d.step(100)
    assert d.w.mail.lost == [5001] and saved(d)["lost"] == [5001] and d.relay.sends_to(ADMIN) == []
    d.step(2000)                                      # the way to him opens again: he is told what he missed (and the summary is still his)
    assert d.told() == [M + "提议了一条回复", "确认卡 #5001 之前没发到你这里，回「看 5001」可以再看一遍"]


# ── H10: an upload is made once ──

def test_the_pictures_of_a_card_are_uploaded_once_however_many_times_the_delivery_is_retried(d, monkeypatch):
    pic = d.settings.workspace / "outbox" / "说明.png"
    pic.write_bytes(PNG)
    flag = {"open": False}
    real = d.relay.route

    def route(method, path, query, body):
        if method == "POST" and path == "/relay/send" and not flag["open"]:
            return 503, {"error": "unreadable", "why": "现在查不了聊天列表"}, None, ()
        return real(method, path, query, body)

    monkeypatch.setattr(d.relay, "route", route)
    d.w.tell("给店主看的图", [pic])
    for _ in range(6):
        d.w.step_safely()
        d.clock.advance(400)
    assert len(d.relay.uploads) == 1 and posts_to_operator(d) >= 5
    assert d.relay.sends == {}                                           # (no send was ever accepted)
    flag["open"] = True
    d.step()
    assert d.relay.went == [(ADMIN, "给店主看的图", ["说明.png"])] and len(d.relay.uploads) == 1 and d.w.outbox == []


def test_an_upload_the_bot_no_longer_knows_is_made_again_under_a_new_send_id_only_when_the_old_id_never_went(d, monkeypatch):
    pic = d.settings.workspace / "outbox" / "说明.png"
    pic.write_bytes(PNG)
    flag = {"open": False}
    real = d.relay.route

    def route(method, path, query, body):
        if method == "POST" and path == "/relay/send" and not flag["open"]:
            return 503, {"error": "unreadable"}, None, ()
        return real(method, path, query, body)

    monkeypatch.setattr(d.relay, "route", route)
    d.w.tell("图", [pic])
    d.step()
    old_id, old_upload = d.w.outbox[0]["id"], d.w.outbox[0]["uploads"][0]
    flag["open"] = True
    d.relay.uploads.clear()                                              # the bot forgot it (a day has gone by, a restart ...)
    d.clock.advance(400)
    d.step()
    assert d.w.outbox[0]["id"] != old_id and d.w.outbox[0]["tries"] == 1 and d.w.outbox[0]["uploads"] == []   # (400: the old id never went: new id)
    d.step(30)
    assert d.relay.went == [(ADMIN, "图", ["说明.png"])] and old_id not in d.relay.sends and len(d.relay.uploads) == 1 and d.w.outbox == []


def test_a_send_the_bot_has_heard_of_is_asked_again_under_the_same_id_never_a_new_one(d):
    pic = d.settings.workspace / "outbox" / "说明.png"
    pic.write_bytes(PNG)
    d.w.tell("图", [pic])
    d.relay.lose_next_post = True                                        # the bot queued it, the answer was lost (twice: deliver asks again)
    real = d.relay.route
    calls = {"n": 0}

    def route(method, path, query, body):
        if method == "POST" and path == "/relay/send":
            calls["n"] += 1
            if calls["n"] == 2:
                d.relay.lose_next_post = True
        return real(method, path, query, body)

    d.relay.route = route
    d.w.step_safely()
    sent_id = d.w.outbox[0]["id"]
    assert list(d.relay.sends) == [sent_id]
    d.clock.advance(100)
    d.w.step_safely()
    assert d.relay.went == [(ADMIN, "图", ["说明.png"])] and list(d.relay.sends) == [sent_id] and len(d.relay.uploads) == 1


# ── the cap, and at most three questions a look ──

def test_the_outbox_holds_fifty_messages_the_oldest_that_are_not_cards_go_first_with_one_log_line(d):
    d.relay.admin_ref = ""
    d.step(400)                                       # (no operator chat: nothing can go)
    d.w.mail.add(watch.CARD_MARK + "\n确认卡 #5001（1 项）", [], card=5001)
    for i in range(59):
        d.w.tell(f"第 {i} 句")
    assert len(d.w.outbox) == 50 and d.w.outbox[0]["card"] == 5001 and d.w.outbox[1]["text"] == "第 10 句" and d.w.outbox[-1]["text"] == "第 58 句"
    assert len([line for line in d.logs if "积压了 50 条以上" in line]) == 1
    assert d.w.mail.lost == []                        # (only plain messages went)


def test_at_most_three_questions_a_look_the_rest_are_joined_to_the_third(d):
    d.client.replies += [rep("", *[("notify_operator", {"text": f"问题 {i}"}) for i in range(1, 6)]), rep("好")]
    d.look()
    told = d.told()
    assert len(told) == 3 and told[0] == M + "关于「小美测试」：问题 1" and told[1] == M + "关于「小美测试」：问题 2"
    assert told[2] == M + "关于「小美测试」：问题 3\n\n问题 4\n\n问题 5"


# ── H8: no busy loop ──

def test_an_unknown_operator_chat_with_mail_waiting_does_not_make_the_poll_wait_zero(d):
    d.relay.admin_ref = ""
    d.step(400)                                       # the 5-minute re-ask of /relay/health: the bot can say no admin chat now
    assert d.w.admin_ref == ""
    d.w.tell("一句话")
    assert d.w._wait() == watch.POLL_WAIT_SEC
    waits = []
    real = d.w.relay.events
    d.w.relay.events = lambda after, wait=0.0, limit=100: waits.append(wait) or real(after, wait, limit)
    for _ in range(5):
        assert d.w.step_safely() is True
    assert waits == [watch.POLL_WAIT_SEC] * 5


def test_the_poll_wait_is_zero_only_when_the_mail_can_really_go_and_never_longer_than_what_is_due(d, monkeypatch):
    assert d.w._wait() == watch.POLL_WAIT_SEC
    d.w.tell("一句话")
    assert d.w._wait() == 0.0                                            # (an operator chat is known, nothing says "not before")
    refuse_operator_sends(d, monkeypatch, 429, {"error": "too many", "retry_after": 100})
    d.step()
    wait = d.w._wait()
    assert 0.0 < wait <= watch.POLL_WAIT_SEC and d.w.outbox                # (it waits: the long poll is the normal one)
    d.clock.advance(200)
    d.relay.event(HER, "other", at=T0)
    d.step()
    assert d.w._wait() <= watch.POLL_WAIT_SEC


def test_an_interrupt_in_the_middle_of_the_operators_own_turn_still_gives_him_the_card_it_had_filed(d):
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": GROUP, "text": "各位老师好"})), KeyboardInterrupt()]
    d.relay.say(ADMIN, "再给群里说一句各位老师好", who="店主", at=int(d.clock()))
    d.relay.event(ADMIN, "other")
    assert d.w.step_safely() is False and d.w.stopping
    assert d.item()["state"] == "proposed" and d.w.outbox[0]["text"].startswith(C + "确认卡 #5001")
    d.restart()
    d.step()
    assert d.told()[0].startswith(C + "确认卡 #5001")
