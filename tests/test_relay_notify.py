"""管理员通知 (CLAUDE_RELAY_NOTIFY, POST /relay/notify, 2026-11-19): a worker-side tool makes the bot send one short text
to ADMIN_WXID's own private chat (src/relay/service.py ``ClaudeRelay.notify``), and the batch invite tool's day report
and follow alert use it (tools/creator_invite/invite.py ``tell_admin``).

A real relay HTTP server on 127.0.0.1 with a fake WeChat send; the invite tool against it.  Every name, wxid and number
is made up.
"""

import json
import logging
import urllib.error
import urllib.request
from datetime import timedelta
from types import SimpleNamespace

import pytest

from src.config import BotConfig, _validate_config
from src.prm.service import PrmService
from src.prm.store import PrmStore
from src.relay.service import (NOTIFY_FEATURE, NOTIFY_KEEP_SEC, NOTIFY_MAX_CHARS, NOTIFY_PER_HOUR, NOTIFY_RETRY_SEC,
                               ClaudeRelay)
from src.relay.store import RelayStore

from test_creator_invite import NOW, env, scenario, sent_cards, tool  # noqa: F401

ADMIN = "wxid_admin_test"
TOKEN = "t" * 32


class Clock:
    def __init__(self, now=1_000_000.0):
        self.now = now

    def __call__(self):
        return self.now


def config(**overrides):
    values = dict(claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
                  claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:", claude_relay_max_chars=1500,
                  admin_wxid=ADMIN, claude_relay_notify="on")
    values.update(overrides)
    return SimpleNamespace(**values)


class Bot:
    def __init__(self, ok=True, **over):
        self.clock, self.sent, self.ok = Clock(), [], ok
        self.relay = ClaudeRelay(config(**over), store=RelayStore(":memory:"), send=self.send, clock=self.clock)
        self.relay.start()
        host, port = self.relay.address
        self.url = f"http://{host}:{port}"

    def send(self, chat, text):
        self.sent.append((chat, text))
        return self.ok

    def call(self, path, body=None, token=TOKEN, raw=None):
        data = raw if raw is not None else (None if body is None else json.dumps(body, ensure_ascii=False).encode())
        req = urllib.request.Request(self.url + path, data=data, method="GET" if data is None else "POST")
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req, timeout=10) as resp:
                text = resp.read()
                return resp.status, json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"null")


@pytest.fixture
def bot():
    made = []

    def make(**over):
        made.append(Bot(**over))
        return made[-1]
    yield make
    for b in made:
        b.relay.stop()


def test_off_by_default_the_path_is_unknown_and_nothing_is_announced(bot):
    b = bot(claude_relay_notify="off")
    assert b.call("/relay/health")[1]["features"] == []
    assert b.call("/relay/notify", {"text": "你好"}) == (404, {"error": "not found"})
    b.relay.tick()
    assert b.sent == []
    assert BotConfig().claude_relay_notify == "off"


def test_on_one_text_goes_to_the_admins_own_chat_masked_and_nowhere_else(bot):
    b = bot()
    assert NOTIFY_FEATURE in b.call("/relay/health")[1]["features"]
    text = "邀约卡日报 11-19\n· 小美（…a1b2）回了：微信 abc_test_9 手机 13812345678"
    assert b.call("/relay/notify", {"text": text, "source": "invite-day"}) == (202, {"queued": True})
    b.relay.tick()
    [(chat, said)] = b.sent
    assert chat == ADMIN and said.startswith("邀约卡日报 11-19\n· 小美（…a1b2）回了：")
    assert "13812345678" not in said and "abc_test_9" not in said and "138****5678" in said, "the PRM's masking"
    b.relay.tick()
    assert len(b.sent) == 1, "sent once"
    assert b.call("/relay/notify", {"text": "x"}, token="wrong")[0] == 401
    for bad in ({"text": "x", "to": "wxid_creator"}, {"text": ""}, {"text": 5}, {"text": "x", "source": "Bad Name!"}, {}):
        assert b.call("/relay/notify", bad)[0] == 400, bad
    assert b.call("/relay/notify", raw=b"not json")[0] == 400
    assert b.call("/relay/notify", {"text": "长" * (NOTIFY_MAX_CHARS + 1)}) == (413, {"error": "too long", "max_chars": NOTIFY_MAX_CHARS})


def test_an_hour_takes_at_most_twenty_texts(bot):
    b = bot()
    for _ in range(NOTIFY_PER_HOUR):
        assert b.call("/relay/notify", {"text": "一条"})[0] == 202
    status, answer = b.call("/relay/notify", {"text": "再一条"})
    assert status == 429 and 0 < answer["retry_after"] <= 3601
    b.clock.now += 3601
    assert b.call("/relay/notify", {"text": "一小时以后"})[0] == 202


@pytest.mark.parametrize("over, why", [
    ({"admin_wxid": ""}, "没填管理员 wxid"),
    ({"admin_wxid": "12345@chatroom"}, "是一个群的 id"),
])
def test_no_admin_chat_no_text(bot, over, why):
    b = bot(**over)
    status, answer = b.call("/relay/notify", {"text": "你好"})
    assert status == 409 and why in answer["why"]
    b.relay.tick()
    assert b.sent == []


def test_never_into_a_creators_chat_even_when_admin_wxid_is_hers(bot):
    b = bot(admin_wxid="wxid_creator_test")                   # (ADMIN_WXID set to a registered creator's wxid)
    prm = PrmService(SimpleNamespace(**{**vars(config()), "prm_copilot": "on", "prm_db": ":memory:"}), b.relay,
                     store=PrmStore(":memory:"), clock=b.clock, send=lambda c, t: True)
    assert b.relay.creator_check is not None, "the PRM service tells the relay who is a creator"
    prm.register("wxid_creator_test", "测试达人")
    status, answer = b.call("/relay/notify", {"text": "你好"})
    assert status == 409 and "达人" in answer["why"]
    b.relay.tick()
    assert b.sent == []
    b.relay._notices.append({"text": "排着的", "source": "tool", "tries": 0, "next_at": 0})   # (queued before she was)
    b.relay.tick()
    assert b.sent == [] and b.relay._notices == [], "dropped at its send too"


def test_the_edge_side_never_offers_it(bot):
    b = bot(wechat_backend="edge")
    assert NOTIFY_FEATURE not in b.call("/relay/health")[1]["features"]
    assert b.call("/relay/notify", {"text": "你好"})[0] == 404


def notify_lines(caplog, level=None):
    return [r.getMessage() for r in caplog.records if r.name == "src.relay.service" and "CLAUDE_RELAY_NOTIFY" in
            r.getMessage() and (level is None or r.levelno == level)]


def test_a_text_wechat_did_not_take_is_tried_every_minute_for_two_hours_then_dropped(bot, caplog):
    """2026-11-20: a daily report queued at 18:35 (the tool had its 202) was dropped after 3 tries 30 s apart; whatever
    kept WeChat from taking it lasted longer.  Now: again after NOTIFY_RETRY_SEC (60 s), still after an hour, dropped
    two hours after it was queued; one WARNING at the first failed try, one when it is dropped, none in between."""
    assert (NOTIFY_RETRY_SEC, NOTIFY_KEEP_SEC) == (60, 7200)
    caplog.set_level(logging.DEBUG, logger="src.relay.service")
    b = bot(ok=False)
    queued = b.clock.now
    assert b.call("/relay/notify", {"text": "你好", "source": "weekly"})[0] == 202
    b.relay.tick()
    b.clock.now += NOTIFY_RETRY_SEC - 1
    b.relay.tick()                                            # (not yet)
    assert len(b.sent) == 1
    b.clock.now += 1
    b.relay.tick()                                            # (60 s after: again)
    assert len(b.sent) == 2
    while b.clock.now < queued + 3600:
        b.clock.now += NOTIFY_RETRY_SEC
        b.relay.tick()
    assert len(b.sent) == 61 and len(b.relay._notices) == 1, "still tried after an hour"
    while b.clock.now < queued + NOTIFY_KEEP_SEC:
        b.clock.now += NOTIFY_RETRY_SEC
        b.relay.tick()
    assert len(b.sent) == 121 and b.relay._notices == [], "dropped two hours after it was queued"
    b.clock.now += NOTIFY_RETRY_SEC
    b.relay.tick()
    assert len(b.sent) == 121
    warned = notify_lines(caplog, logging.WARNING)
    assert warned == ["CLAUDE_RELAY_NOTIFY: a text from weekly not sent yet (WeChat did not take it); trying again "
                      "every 60 s for up to 120 min",
                      "CLAUDE_RELAY_NOTIFY: a text from weekly not sent after 121 tries in 120 min; dropped"]
    assert len(notify_lines(caplog, logging.INFO)) == 1, "the queued line only: no line a try"


def test_a_text_that_goes_out_ten_minutes_late_says_so_in_its_first_line(bot, caplog):
    caplog.set_level(logging.INFO, logger="src.relay.service")
    b = bot(ok=False)
    b.relay.notify({"text": "周报 11-16 到 11-22\n· 邀约卡 30 张", "source": "weekly"})
    b.relay.tick()
    for _ in range(8):
        b.clock.now += NOTIFY_RETRY_SEC
        b.relay.tick()
    b.ok = True
    b.clock.now += NOTIFY_RETRY_SEC                           # (9 minutes after it was queued: no prefix)
    b.relay.tick()
    assert b.sent[-1] == (ADMIN, "周报 11-16 到 11-22\n· 邀约卡 30 张") and b.relay._notices == []
    b.ok = False
    b.relay.notify({"text": "第二条", "source": "invite-day"})
    b.relay.tick()
    for _ in range(9):
        b.clock.now += NOTIFY_RETRY_SEC
        b.relay.tick()
    assert b.sent[-1] == (ADMIN, "第二条")                    # (9 minutes: still as it was)
    b.ok = True
    b.clock.now += NOTIFY_RETRY_SEC                           # (10 minutes after it was queued)
    b.relay.tick()
    assert b.sent[-1] == (ADMIN, "（晚了 10 分钟才发出来）\n第二条") and b.relay._notices == []
    sent = [line for line in notify_lines(caplog, logging.INFO) if "sent to the admin's chat" in line]
    assert sent == ["CLAUDE_RELAY_NOTIFY: a text from weekly sent to the admin's chat (try 10, 9 min after it was queued)",
                    "CLAUDE_RELAY_NOTIFY: a text from invite-day sent to the admin's chat (try 11, 10 min after it was "
                    "queued)"]
    assert len(notify_lines(caplog, logging.WARNING)) == 2, "one at each text's first failed try"


def test_a_text_sent_at_once_has_no_prefix_and_the_ones_after_a_text_not_taken_wait_their_turn(bot):
    b = bot()
    b.relay.notify({"text": "马上发的"})
    b.relay.tick()
    assert b.sent == [(ADMIN, "马上发的")]
    b.ok = False
    b.relay.notify({"text": "第一条"})
    b.relay.notify({"text": "第二条"})
    b.relay.tick()
    assert b.sent[1:] == [(ADMIN, "第一条")], "the second waits behind the first"
    b.relay.tick()
    assert len(b.sent) == 2
    b.ok = True
    b.clock.now += NOTIFY_RETRY_SEC
    b.relay.tick()
    assert b.sent[1:] == [(ADMIN, "第一条"), (ADMIN, "第一条"), (ADMIN, "第二条")], "in order"
    assert b.relay._notices == []


def test_a_send_that_raises_is_tried_again_and_logged_once(bot, caplog):
    caplog.set_level(logging.DEBUG, logger="src.relay.service")
    b = bot()

    def boom(chat, text):
        b.sent.append((chat, text))
        raise RuntimeError("the window is gone")
    b.relay._send = boom
    b.relay.notify({"text": "你好"})
    for _ in range(3):
        b.relay.tick()
        b.clock.now += NOTIFY_RETRY_SEC
    assert len(b.sent) == 3 and len(b.relay._notices) == 1
    warned = [r for r in caplog.records if r.levelno >= logging.WARNING and r.name == "src.relay.service"]
    assert len(warned) == 1 and "sending it failed" in warned[0].getMessage() and warned[0].exc_info


def test_the_switch_is_checked():
    base = {"claude_relay": "on", "claude_relay_token": TOKEN, "admin_wxid": ADMIN, "claude_relay_prefix": "cc"}
    _validate_config({**base, "claude_relay_notify": "on"})
    _validate_config({**base, "claude_relay_notify": "off"})
    with pytest.raises(RuntimeError) as e:
        _validate_config({**base, "claude_relay": "off", "claude_relay_notify": "on"})
    assert "CLAUDE_RELAY_NOTIFY=on needs CLAUDE_RELAY=on" in str(e.value)
    with pytest.raises(RuntimeError) as e:
        _validate_config({**base, "claude_relay_notify": "maybe"})
    assert "CLAUDE_RELAY_NOTIFY must be off or on" in str(e.value)


# ── the invite tool's side ──────────────────────────────────────────────────

def worker_config(tmp_path, url, token=TOKEN, file=False):
    path = tmp_path / "worker-config.json"
    if file:
        (tmp_path / "token").write_text(token + "\n", encoding="utf-8")
        path.write_text(json.dumps({"relay_url": url + "/", "token_file": str(tmp_path / "token")}), encoding="utf-8")
    else:
        path.write_text(json.dumps({"relay_url": url, "token": token}), encoding="utf-8")
    return str(path)


def test_the_tool_tells_the_admin_when_the_bot_offers_it_and_says_why_not(bot, tmp_path, monkeypatch):
    monkeypatch.delenv("RELAY_URL", raising=False)
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    b = bot()
    tell = tool.admin_teller(worker_config(tmp_path, b.url, file=True), "invite-day")
    assert tell("邀约卡日报") == (True, "")
    b.relay.tick()
    assert b.sent == [(ADMIN, "邀约卡日报")]
    off = bot(claude_relay_notify="off")
    told, why = tool.admin_teller(worker_config(tmp_path, off.url), "invite-day")("x")
    assert not told and "CLAUDE_RELAY_NOTIFY=on" in why
    told, why = tool.admin_teller(worker_config(tmp_path, b.url, token="w" * 32), "invite-day")("x")
    assert not told and "HTTP 401" in why
    told, why = tool.admin_teller(worker_config(tmp_path, "http://127.0.0.1:9"), "invite-day")("x")
    assert not told and "连不上机器人" in why
    told, why = tool.admin_teller(str(tmp_path / "nothing.json"), "invite-day")("x")
    assert not told and "读不了 worker 的 config.json" in why
    assert tool.admin_teller("", "invite-day") is None


def test_the_day_report_reaches_the_admins_wechat_with_only_the_tail_of_each_douyin_id(bot, env, tmp_path):  # noqa: F811
    from test_invite_day import Clock as DayClock, DAY, day_config, day_now, day_scenario, ids
    b = bot()
    names = ids(3)
    env.scenario(day_scenario(names, unknown=[names[2]], exits={f"{names[1]}:preview": 77}))
    clock = DayClock(DAY.replace(hour=10))
    code, out = day_now(env, clock, "--relay-config", worker_config(tmp_path, b.url), config=day_config(env, send=True))
    assert code == 77 and out["told"] is True
    b.relay.tick()
    [(chat, said)] = b.sent
    assert chat == ADMIN and said.startswith("邀约卡日报 11-19\n")
    assert "等人定：广场002" not in said and "测试达人002（…d002）品牌集中度不知道" in said, "nickname yes, 抖音号 by its tail"
    assert "停在：预览 …d001：登录失效（退出码 77）" in said
    assert not any(a in said for a in names), "no whole 抖音号"
    # the same ending again: no second message
    code, out = day_now(env, clock, "--relay-config", worker_config(tmp_path, b.url), config=day_config(env, send=True))
    b.relay.tick()
    assert len(b.sent) == 1 and out["told"] is False


def test_follow_on_a_computer_without_mac_notifications_tells_the_admin(bot, env, tmp_path, monkeypatch):  # noqa: F811
    b = bot()
    monkeypatch.setattr(tool, "MAC_NOTIFY", False)
    sent_cards(env, ("dy_fa_0001", NOW - timedelta(hours=1)))
    env.scenario(scenario(status={"dy_fa_0001": 4}))
    code, out, _ = env.main(["follow", "--config", env.write_config(relay_config=worker_config(tmp_path, b.url)),
                             "--ledger-dir", str(env.tmp / "ledger")])
    assert code == 0 and "not_shown" not in out, "told in WeChat: not missed"
    b.relay.tick()
    [(chat, said)] = b.sent
    assert said == "百应：达人回复了邀约：达人001（…0001） 回复了：去百应「合作消息」看她说什么，要加微信就加"
    alerts = [json.loads(l) for l in (env.tmp / "ledger" / "follow-alerts.jsonl").read_text(encoding="utf-8").splitlines()]
    assert alerts[-1]["wechat"] is True and "dy_fa_0001" in alerts[-1]["text"], "the file keeps the whole line"
    # the bot offers no such thing: as before (stderr, the file, exit 3)
    off = bot(claude_relay_notify="off")
    env.scenario(scenario(status={"dy_fb_0002": 3}))
    sent_cards(env, ("dy_fb_0002", NOW - timedelta(hours=1)), ledger="ledger2")
    code, out, _ = env.main(["follow", "--config", env.write_config(relay_config=worker_config(tmp_path, off.url)),
                             "--ledger-dir", str(env.tmp / "ledger2")])
    assert code == tool.EXIT_NOT_SHOWN and out["not_shown"] == 1
