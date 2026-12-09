"""src/agent/wechat.py: the client of the bot's relay (against a scriptable fake relay on 127.0.0.1).  All data is invented."""

import re
from pathlib import Path

import pytest

from src.agent import wechat
from src.agent.wechat import Relay, RelayError

from agent_wechat_support import ADMIN, GROUP, HER, PNG, TOKEN, FakeRelay, make_env


@pytest.fixture
def world(tmp_path):
    relay = FakeRelay().start()
    settings, clock = make_env(tmp_path, relay)
    client = Relay(settings, sleep=clock.sleep, monotonic=clock)
    yield relay, client, clock, tmp_path
    relay.stop()


def test_the_reads_come_back_as_the_bot_gave_them(world):
    relay, client, _, _ = world
    relay.say(HER, "你好，我想要贝雷帽", who="小美")
    assert client.health()["agent"]["admin_ref"] == ADMIN and "agent_send:1" in client.health()["features"]
    assert [c["ref"] for c in client.chats("小美", 10)] == [HER, GROUP]
    got = client.chat(HER, 5)
    assert got["chat"]["name"] == "小美测试" and got["lines"][0]["text"] == "你好，我想要贝雷帽"
    assert client.resolve(HER) == {"ref": HER, "name": "小美测试", "kind": "private"}
    relay.event(HER)
    assert client.events(0, 0, 100)["events"][0]["ref"] == HER and client.events(0)["last"] == 1


def test_every_request_carries_the_token_and_nothing_of_it_is_in_an_error(world):
    relay, client, _, _ = world
    client.health()
    assert relay.seen_auth == {"Bearer " + TOKEN}
    with pytest.raises(RelayError) as e:
        client.resolve("ff" * 6)
    assert e.value.status == 404 and "没有这个 ref" in str(e.value)
    assert TOKEN not in str(e.value) and TOKEN not in repr(e.value.body)


def test_the_picture_comes_with_its_type_and_its_version(world):
    relay, client, _, _ = world
    relay.images[(HER, "m1")] = (PNG, "image/png", "thumbnail")
    assert client.image(HER, "m1") == (PNG, "image/png", "thumbnail")
    relay.images[(HER, "m2")] = (PNG, "image/jpeg", "")
    assert client.image(HER, "m2")[2] == ""                          # (an older bot sends no version)
    with pytest.raises(RelayError) as e:
        client.image(HER, "none")
    assert e.value.status == 404


@pytest.mark.parametrize("status, body, words", [
    (401, {"error": "unauthorized"}, "token"),
    (404, {"error": "not found"}, "没有这个功能"),
    (409, {"error": "conflict", "why": "这个 send_id 已经用过了，内容不一样"}, "send_id"),
    (503, {"error": "unreadable"}, "数据库"),
    (500, {"error": "failed"}, "500"),
])
def test_a_no_is_one_exception_with_a_plain_sentence_and_the_status(world, status, body, words):
    relay, client, _, _ = world
    relay.reject["/relay/chats"] = (status, body)
    with pytest.raises(RelayError) as e:
        client.chats()
    assert e.value.status == status and words in str(e.value) and re.search("[一-鿿]", str(e.value))


def test_a_429_waits_what_the_bot_said_once_and_then_goes_through(world):
    relay, client, clock, _ = world
    relay.too_many = 1
    assert client.health()["ok"] is True
    assert clock.slept == [3.0]
    relay.too_many = 2                                               # twice in a row: the second one is the answer
    with pytest.raises(RelayError) as e:
        client.health()
    assert e.value.status == 429 and len(clock.slept) == 2


def test_a_bot_that_cannot_be_reached_is_status_zero(world):
    relay, client, _, _ = world
    relay.down = True
    with pytest.raises(RelayError) as e:
        client.health()
    assert e.value.status == 0 and "连不上" in str(e.value) and TOKEN not in str(e.value) and str(relay.url) not in str(e.value)


def test_a_missing_address_is_said_plainly(tmp_path):
    from agent_wechat_support import make_env as env
    relay = FakeRelay().start()
    try:
        settings, _ = env(tmp_path, relay)
        Path(settings.config_file).write_text("{}", encoding="utf-8")
        with pytest.raises(RelayError) as e:
            Relay(settings)
        assert "relay_url" in str(e.value)
    finally:
        relay.stop()


def test_an_upload_and_a_send_are_one_request_each_and_the_same_id_is_idempotent(world):
    relay, client, _, tmp = world
    pic = tmp / "对图.png"
    pic.write_bytes(PNG)
    upload = client.upload(pic)
    assert relay.uploads[upload] == ("对图.png", PNG)
    assert client.send("s-1", HER, "好的老师", [upload]) == "queued"
    assert client.send("s-1", HER, "好的老师", [upload]) == "queued"        # the same id, the same content: its status again
    assert len(relay.sends) == 1
    with pytest.raises(RelayError) as e:
        client.send("s-1", HER, "别的话", [upload])
    assert e.value.status == 409
    with pytest.raises(RelayError):
        client.upload(tmp / "没有这个文件.png")
    (tmp / "空.png").write_bytes(b"")
    with pytest.raises(RelayError):
        client.upload(tmp / "空.png")


def test_deliver_posts_then_polls_until_the_end(world):
    relay, client, clock, tmp = world
    relay.polls_before_final = 2
    pic = tmp / "图.png"
    pic.write_bytes(PNG)
    assert client.deliver("d-1", HER, "老师好", [pic], 60) == ("sent", "")
    assert relay.went == [(HER, "老师好", ["图.png"])] and len(clock.slept) >= 2
    assert client.deliver("d-2", HER, "老师好", [], 60)[0] == "sent"
    assert client.deliver("d-2", HER, "老师好", [], 60)[0] == "sent"           # the same id and words again: its status, no second message
    assert len(relay.went) == 2 and len(relay.sends) == 2


@pytest.mark.parametrize("outcome, expect", [
    ("failed:chat_gone: x", ("failed", "chat_gone: x")),
    ("expired:ttl_sec: late", ("expired", "ttl_sec: late")),
    ("indeterminate:send_error", ("indeterminate", "send_error")),
    ("partial:send_error", ("partial", "send_error")),                          # (a bot that has ``partial``)
    ("failed:sent_so_far=1/2; send_error", ("partial", "sent_so_far=1/2; send_error")),   # (an older bot: half sent is a failed one)
])
def test_the_final_statuses_and_the_half_sent_one_of_an_older_bot(world, outcome, expect):
    relay, client, _, _ = world
    relay.outcomes = [outcome]
    assert client.deliver("f-1", HER, "话", [], 60) == expect
    assert client.sent("f-1")["status"] == expect[0]


def test_a_send_that_is_still_queued_when_the_time_is_up_says_so(world):
    relay, client, clock, _ = world
    relay.outcomes = ["stuck"]
    assert client.deliver("q-1", HER, "话", [], 5) == ("queued", "")
    assert clock.t >= 1_800_000_000 + 5


def test_a_post_that_may_have_arrived_is_asked_again_with_the_same_id_and_a_dead_bot_is_unknown(world):
    relay, client, clock, _ = world
    relay.lose_next_post = True                                      # it arrived and is queued; the answer never came back
    assert client.deliver("r-1", HER, "话", [], 30)[0] == "sent"
    assert len(relay.sends) == 1 and relay.went == [(HER, "话", [])]  # the same id asked again: one send, one message
    relay.down = True
    assert client.deliver("r-2", HER, "话", [], 30) == ("unknown", "连不上机器人：不知道这一条它收到了没有")
    assert "r-2" not in relay.sends and len(relay.went) == 1


def test_a_definite_no_before_the_hand_over_raises_and_nothing_is_queued(world):
    relay, client, _, _ = world
    with pytest.raises(RelayError) as e:
        client.deliver("n-1", "ff" * 6, "话", [], 10)
    assert e.value.status == 404 and relay.sends == {}


def test_nothing_is_logged_or_printed_by_the_client():
    source = Path(wechat.__file__).read_text(encoding="utf-8")
    assert not re.search(r"\bprint\(|\blogging\b|\blogger\b|getLogger", source)
    assert len(source.splitlines()) <= 320                                  # (a small client: the read-only helpers for tools are in it too)
