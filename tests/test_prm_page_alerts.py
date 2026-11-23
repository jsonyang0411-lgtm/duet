"""掉线提醒 (PRM_WECHAT_ALERTS, 2026-11-19, src/prm/page_alerts.py): a platform round the bot runs already (聚水潭
sample status, 百应私信, 选款网站) that could not read its page is told once to the admin's chat, reminded every 4 hours
outside 23:00-08:00 Beijing time, and told when it works again; the debug Chrome not reachable is one line for both
pages.  The relay, the PRM service and the router as Bot.run wires them (test_prm_wechat_review's ``Desk``), the
worker's answers written by hand; the queue of the bot's own lines for the admin's chat is BossGroups'.  Names,
accounts and addresses are made up."""

import json
from datetime import datetime
from types import SimpleNamespace

import pytest

from test_prm import ADMIN, CREATOR, Clock
from test_prm_wechat_review import Desk, waiting

from src.prm import platforms
from src.prm import page_alerts as pa
from src.prm.boss_groups import AUTO_STATE
from src.prm.page_alerts import BEIJING, REMIND_SEC, RESTART_GRACE_SEC, STATE
from src.prm.store import PrmStore
from src.relay.store import RelayStore

HOUR = 3600
ON = {"prm_wechat_alerts": "on", "prm_sample_sync_min": 60, "prm_buyin_sync_min": 10, "prm_sample_site_min": 10}


def bj(day, hour, minute=0, second=0) -> float:
    """A Beijing time on 2027-01-<day> (the test clock starts at 2027-01-15 16:00 there)."""
    return datetime(2027, 1, day, hour, minute, second, tzinfo=BEIJING).timestamp()


def stop(verdict, message="", code=None):
    return {"verdict": verdict, "exit_code": code, "message": message}


SHOP = "test_shop_0001"           # an account a CLI names in its message: never in a line for the admin
JST = {
    "login": stop("login", f"退出码 77（登录失效：回调试 Chrome 重新登录）：[NOT_LOGGED_IN] 聚水潭登录失效（{SHOP}）", 77),
    "wall": stop("wall", "退出码 76（验证码或限流）：[RISK] 请求太频繁", 76),
    "wrong_account": stop("wrong_account", f"退出码 79：[WRONG_ACCOUNT] 登录的是 {SHOP}", 79),
    "old": stop("unavailable", "这台 Mac 的聚水潭命令行太旧，没有 samples --mine（要更新 jushuitan-engineering）", 2),
    "browser": stop("error", "退出码 1（失败或结果未知）：[NO_BROWSER] 连不上调试版 Chrome（http://127.0.0.1:9333）：先启动它", 1),
    "error": stop("error", "退出码 1（失败或结果未知）：[FAILED] fetch failed", 1),
    "busy": stop("busy", "平台命令行的锁一直没等到"),
}
DY = {
    "login": stop("login", "退出码 77：[NOT_LOGGED_IN] 百应没登录", 77),
    "wall": stop("wall", "退出码 76：[RISK_CONTROL] 验证", 76),
    "wrong_account": stop("wrong_account", f"退出码 79：[WRONG_SHOP] {SHOP}", 79),
    "no_tab": stop("unavailable", platforms.IM_PROBLEMS["NO_CHAT_TAB"][1], 1),
    "offline": stop("error", platforms.IM_PROBLEMS["CHAT_OFFLINE"][1], 1),
    "changed": stop("unavailable", platforms.IM_PROBLEMS["PAGE_CHANGED"][1], 1),
    "old": stop("unavailable", "Mac 上的抖音命令行还没有读百应私信的命令（buyin im-inbox）", 2),
    "browser": stop("error", "退出码 1（失败或结果未知）：[CDP_UNREACHABLE] cannot reach the Chrome debugging endpoint "
                             "http://127.0.0.1:9222 (fetch failed)", 1),
    "error": stop("error", "退出码 1（失败或结果未知）：[INTERNAL] boom", 1),
}
SITE = {
    "token": stop("unauthorized", "选款网站不认这台 Mac 的管理密钥（换过密钥？问老板要新的）"),
    "unreachable": stop("unreachable", "连不上选款网站（ConnectionRefusedError）"),
    "error": stop("refused", "选款网站答 404"),
}


@pytest.fixture
def clock():
    return Clock(1_800_000_000.0)                    # 2027-01-15 16:00 Beijing time


def make(clock, tmp_path, *, review="off", store=None, relay_store=None, live_worker=True, **prm):
    """The Desk with these switches; ``live_worker``: a drafts worker is always heard from (the relay's last-seen time
    of the prm kind is now), so only the platform sources speak; False: the relay's own record of it."""
    settings = {**ON, **prm}
    d = Desk(clock, tmp_path, review=review, store=store or PrmStore(":memory:"),
             relay_store=relay_store or RelayStore(":memory:"), **settings)
    if live_worker:
        d.relay.kind_seen = lambda kind: d.clock.now if kind == "prm" else None
    return d


@pytest.fixture
def desk(clock, tmp_path):
    d = make(clock, tmp_path)
    yield d
    d.stop()


def answer(d, op, result=None, *, ok=True, error=""):
    """The worker takes the round's job and hands back ``result`` (or fails with ``error``)."""
    job = d.relay.next_job(0, ("prm",))
    assert job is not None and job["meta"]["op"] == op
    body = {"ok": ok, "text": json.dumps(result, ensure_ascii=False) if ok else "", "duration_s": 1,
            **({"error": error} if error else {})}
    assert d.relay.finish(job["id"], body)
    d.relay.tick()


def jst_round(d, reason=None, *, asked_stop=False, ok=True, error=""):
    """A 聚水潭 round (no order of the bot's own: only ours made by hand, ``mine``, as on a bot that made none);
    ``reason``: JST's stop, in ``mine_stopped`` (or in ``stopped``: ``asked_stop``); None: it went through."""
    d.clock.now += 2 * HOUR + 1                      # (past a risk wall's pause too)
    assert d.prm.sweep_sample_status() is not None
    why = JST[reason] if reason else None
    if why is None:
        result = platforms.sample_result([], mine={}, mine_stopped=None)
    elif asked_stop:
        result = platforms.sample_result([], stopped=why, mine=None, mine_stopped=dict(why))
    else:
        result = platforms.sample_result([], mine=None, mine_stopped=why)
    answer(d, "sample_status", result, ok=ok, error=error)


def dy_round(d, reason=None, *, ok=True, error=""):
    d.clock.now += HOUR + 1
    assert d.prm.sweep_buyin() is not None
    answer(d, "buyin_inbox", platforms.im_result(stopped=DY[reason] if reason else None), ok=ok, error=error)


def site_round(d, reason=None, *, ok=True, error=""):
    d.clock.now += HOUR + 1
    assert d.prm.sample_site.sweep() is not None
    answer(d, "site_pull", {"op": "site_pull", "acked": [], "submissions": [], "stopped": SITE[reason] if reason else None},
           ok=ok, error=error)


def told(d) -> list:
    """The sender thread's round (the reminders, then the queue of lines for the admin's chat): what the admin's chat
    got so far (only what WeChat took)."""
    d.prm.alerts.sweep()
    d.prm.boss_groups.sweep()
    return [text for kind, chat, text in d.order if kind == "text" and chat == ADMIN]


def new(d, before: list) -> list:
    return told(d)[len(before):]


# ── each source and reason ───────────────────────────────────────────────

AT_ONCE = [
    ("jst", "login", "聚水潭掉线了（登录失效）：寄样单状态读不了\n到那台电脑的调试 Chrome 里重新登录聚水潭"),
    ("jst", "wall", "聚水潭要验证（滑块 / 短信）：寄样单状态读不了\n到调试 Chrome 里点一下"),
    ("jst", "wrong_account", "聚水潭登录的不是我们的子账号：寄样单状态读不了\n到调试 Chrome 里换回我们的账号"),
    ("jst", "old", "聚水潭读不了（worker 或聚水潭命令行太旧、没装好）：寄样单状态读不了\n更新那台电脑上的代码，再重启 worker"),
    ("dy", "login", "百应掉线了（登录失效）：达人在百应的私信读不了\n到调试 Chrome 里重新登录巨量百应"),
    ("dy", "wall", "百应要验证（滑块 / 短信）：达人在百应的私信读不了\n到调试 Chrome 里点一下"),
    ("dy", "wrong_account", "百应登录的不是我们的店铺：达人在百应的私信读不了\n到调试 Chrome 里换回我们的店铺"),
    ("dy", "old", "百应私信读不了（worker 或抖音命令行太旧、没装好）：达人在百应的私信读不了\n更新那台电脑上的代码，再重启 worker"),
    ("site", "token", "选款网站不认我们的管理密钥：达人在选款网站上选的款取不回来\n问老板要新的密钥，换进 worker 的设置里"),
]
AFTER_TWO = [
    ("jst", "browser", "调试 Chrome 连不上：聚水潭读不了\n在那台电脑上双击「启动调试Chrome」"),
    ("jst", "error", "聚水潭连着几轮没读成：寄样单状态读不了\n到调试 Chrome 里看一眼聚水潭的页面"),
    ("dy", "no_tab", "百应私信页没开着：达人在百应的私信读不了\n到调试 Chrome 里打开「精选联盟私信」页"),
    ("dy", "offline", "百应私信页断线了：达人在百应的私信读不了\n到调试 Chrome 里刷新「精选联盟私信」页"),
    ("dy", "changed", "百应私信页改版了：达人在百应的私信读不了\n读私信的命令要更新；在那之前直接到百应里看"),
    ("dy", "browser", "调试 Chrome 连不上：百应读不了\n在那台电脑上双击「启动调试Chrome」"),
    ("dy", "error", "百应私信连着几轮没读成：达人在百应的私信读不了\n到调试 Chrome 里看一眼「精选联盟私信」页"),
    ("site", "unreachable", "选款网站连不上：达人在选款网站上选的款取不回来\n看一下网站开着没有、那台电脑能不能上网"),
    ("site", "error", "选款网站连着几轮没取成：达人在选款网站上选的款取不回来\n看一下网站和 worker 的选款网站设置"),
]
ROUND = {"jst": jst_round, "dy": dy_round, "site": site_round}


@pytest.mark.parametrize("source, reason, text", AT_ONCE)
def test_a_login_a_check_another_account_or_an_old_tool_is_told_at_the_first_round(desk, source, reason, text):
    ROUND[source](desk, reason)
    assert told(desk) == [text]
    ROUND[source](desk, reason)
    assert told(desk) == [text]                                  # (one message per episode)
    assert SHOP not in json.dumps(desk.sent, ensure_ascii=False) and "！" not in text


@pytest.mark.parametrize("source, reason, text", AFTER_TWO)
def test_the_browser_a_tab_and_other_failures_are_told_after_two_rounds_in_a_row(desk, source, reason, text):
    ROUND[source](desk, reason)
    assert told(desk) == []
    ROUND[source](desk, reason)
    assert told(desk) == [text]
    ROUND[source](desk, reason)
    assert told(desk) == [text]


def test_a_hiccup_of_one_round_says_nothing_and_a_new_reason_counts_afresh(desk):
    jst_round(desk, "browser")
    jst_round(desk)
    jst_round(desk, "browser")
    jst_round(desk, "error")
    assert told(desk) == []
    jst_round(desk, "error")
    assert told(desk) == ["聚水潭连着几轮没读成：寄样单状态读不了\n到调试 Chrome 里看一眼聚水潭的页面"]


def test_the_stop_of_the_asked_orders_and_a_failed_job_count_too(desk):
    jst_round(desk, "login", asked_stop=True)
    assert told(desk)[-1].startswith("聚水潭掉线了（登录失效）")
    jst_round(desk)
    jst_round(desk, ok=False, error="任务里没有达人编号")       # (an older worker)
    assert told(desk)[-1].startswith("聚水潭读不了（worker 或聚水潭命令行太旧")


def test_the_lock_busy_a_cancel_and_a_conversation_not_taken_in_say_nothing(desk):
    jst_round(desk, "busy")
    jst_round(desk, "busy")
    assert pa.jst_reason(stop("cancelled")) == "" and pa.dy_reason(stop("busy")) == "" == pa.site_reason(stop("busy"))
    assert told(desk) == [] and desk.prm.alerts.status() == {"down": []}


def test_old_worker_answers_without_mine_are_an_old_tool(desk):
    desk.clock.now += 2 * HOUR + 1
    desk.prm.sweep_sample_status()
    answer(desk, "sample_status", platforms.sample_result([]))          # (no ``mine`` at all: a worker before it)
    assert told(desk)[-1].startswith("聚水潭读不了（worker 或聚水潭命令行太旧")


# ── reminders, quiet hours, recovery ────────────────────────────────────

def test_a_reminder_every_four_hours_none_at_night_and_one_line_when_it_works_again(desk, clock):
    jst_round(desk, "login")                                    # told at 18:00:01
    first = told(desk)
    assert len(first) == 1 and abs(clock.now - bj(15, 18, 0, 1)) < 1
    clock.now = bj(15, 22, 0, 0)
    assert told(desk) == first
    clock.now = bj(15, 22, 0, 31)                               # (the reminders are looked at every 30 s)
    assert told(desk) == first + ["还没恢复：" + first[0]]
    clock.now = bj(16, 7, 59, 59)                               # 02:00 is in the quiet hours: at 08:00
    assert len(told(desk)) == 2
    clock.now = bj(16, 8, 0, 30)
    assert told(desk)[-1] == "还没恢复：" + first[0] and len(told(desk)) == 3
    clock.now = bj(16, 12, 0, 29)
    assert len(told(desk)) == 3
    clock.now = bj(16, 12, 1, 0)
    assert len(told(desk)) == 4
    before = told(desk)
    jst_round(desk)                                             # through
    assert new(desk, before) == ["聚水潭恢复了"]
    jst_round(desk)
    clock.now += 5 * HOUR
    assert new(desk, before) == ["聚水潭恢复了"]


def test_quiet_shift():
    assert pa.quiet_shift(bj(15, 22, 59)) == bj(15, 22, 59)
    assert pa.quiet_shift(bj(15, 23, 0)) == bj(16, 8)
    assert pa.quiet_shift(bj(16, 3, 30)) == bj(16, 8)
    assert pa.quiet_shift(bj(16, 8)) == bj(16, 8)


def test_the_first_line_and_the_recovery_are_not_held_by_the_quiet_hours(desk, clock):
    clock.now = bj(16, 0, 30) - 2 * HOUR - 1
    jst_round(desk, "login")                                    # 00:30
    assert len(told(desk)) == 1
    remind = desk.prm.alerts._load()["ep"]["jst"]["remind_at"]
    assert remind == bj(16, 8)
    jst_round(desk)                                             # 02:30: back
    assert told(desk)[-1] == "聚水潭恢复了"


# ── the debug Chrome: one line for both pages ───────────────────────────

def test_one_chrome_line_when_both_rounds_fail_for_it_and_one_when_it_is_back(desk, clock):
    jst_round(desk, "browser")
    dy_round(desk, "browser")
    assert told(desk) == []
    jst_round(desk, "browser")
    line = "调试 Chrome 连不上：聚水潭、百应都读不了\n在那台电脑上双击「启动调试Chrome」"
    assert told(desk) == [line]
    dy_round(desk, "browser")
    dy_round(desk, "browser")
    jst_round(desk, "browser")
    assert told(desk) == [line]
    clock.now = desk.prm.alerts._load()["ep"]["chrome"]["remind_at"] + 31    # (21:00 + 4 h is night: 08:00)
    assert clock.now == bj(16, 8, 0, 31)
    assert told(desk) == [line, "还没恢复：" + line]
    jst_round(desk)                                             # 聚水潭 reads again, 百应 not yet asked
    assert len(told(desk)) == 2
    dy_round(desk)
    assert told(desk) == [line, "还没恢复：" + line, "调试 Chrome 恢复了"]


def test_a_page_that_fails_for_the_browser_later_joins_the_chrome_line_without_a_word(desk):
    jst_round(desk, "browser")
    jst_round(desk, "browser")
    assert told(desk) == ["调试 Chrome 连不上：聚水潭读不了\n在那台电脑上双击「启动调试Chrome」"]
    dy_round(desk, "browser")
    dy_round(desk, "browser")
    assert len(told(desk)) == 1
    assert {d["source"] for d in desk.prm.alerts.status()["down"]} == {"jst", "dy"}


def test_a_page_that_fails_for_another_reason_gets_its_own_line(desk):
    jst_round(desk, "login")
    jst_round(desk, "browser")                                  # (the login line ends without a word)
    assert len(told(desk)) == 1
    jst_round(desk, "browser")
    assert told(desk)[-1].startswith("调试 Chrome 连不上：聚水潭读不了")
    jst_round(desk, "login")                                    # Chrome is back, the login is not
    assert told(desk)[-2:] == ["调试 Chrome 恢复了", JST_LINE]


JST_LINE = AT_ONCE[0][2]


# ── restarts, the queue ──────────────────────────────────────────────────

def test_a_restart_neither_tells_an_episode_again_nor_forgets_it(clock, tmp_path):
    store, relay_store = PrmStore(":memory:"), RelayStore(":memory:")
    clock.now = bj(16, 9)
    d = make(clock, tmp_path, store=store, relay_store=relay_store)
    jst_round(d, "login")                                       # told at 11:00
    assert told(d) == [JST_LINE]
    d.stop()
    clock.now = bj(16, 15, 30)                                  # (its reminder, 15:00:01, came due while stopped)
    d = make(clock, tmp_path, store=store, relay_store=relay_store)
    assert told(d) == []                                        # (overdue: waits for the first rounds)
    clock.now += RESTART_GRACE_SEC - 1
    assert told(d) == []
    clock.now += 31
    assert told(d) == ["还没恢复：" + JST_LINE]
    jst_round(d, "login")                                       # still down: no new line
    assert told(d) == ["还没恢复：" + JST_LINE]
    jst_round(d)
    assert told(d)[-1] == "聚水潭恢复了"
    d.stop()


def test_a_line_wechat_refuses_is_tried_again_and_kept_across_a_restart(clock, tmp_path):
    store, relay_store = PrmStore(":memory:"), RelayStore(":memory:")
    d = make(clock, tmp_path, store=store, relay_store=relay_store)
    d.refuse.add(ADMIN)
    jst_round(d, "login")
    assert told(d) == [] and [t for c, t in d.sent if c == ADMIN] == [JST_LINE]
    clock.now += 61
    assert told(d) == [] and len(d.sent) == 2                   # (tried again a scan later)
    d.stop()
    d = make(clock, tmp_path, store=store, relay_store=relay_store)
    clock.now += 61
    assert told(d) == [JST_LINE]
    clock.now += 61
    assert told(d) == [JST_LINE]
    d.stop()


def test_a_restart_with_the_switch_off_drops_its_lines_and_its_state(clock, tmp_path):
    store, relay_store = PrmStore(":memory:"), RelayStore(":memory:")
    d = make(clock, tmp_path, store=store, relay_store=relay_store)
    d.refuse.add(ADMIN)
    jst_round(d, "login")
    told(d)
    assert json.loads(store.meta_value(AUTO_STATE))["owed"] and store.meta_value(STATE)
    d.stop()
    d = make(clock, tmp_path, store=store, relay_store=relay_store, prm_wechat_alerts="off")
    assert not json.loads(store.meta_value(AUTO_STATE))["owed"] and not store.meta_value(STATE)
    jst_round(d, "login")
    clock.now += 61
    assert told(d) == []
    d.stop()


def test_a_source_switched_off_is_forgotten_without_a_word(clock, tmp_path):
    store, relay_store = PrmStore(":memory:"), RelayStore(":memory:")
    d = make(clock, tmp_path, store=store, relay_store=relay_store)
    dy_round(d, "login")
    assert len(told(d)) == 1
    d.stop()
    d = make(clock, tmp_path, store=store, relay_store=relay_store, prm_buyin_sync_min=0)
    clock.now += 2 * REMIND_SEC
    assert told(d) == [] and d.prm.alerts.status() == {"down": []}
    d.stop()


# ── nothing of it: off, no admin's chat, the Mac's edge side ─────────────

def test_with_the_switch_off_nothing_is_kept_or_sent(clock, tmp_path):
    d = make(clock, tmp_path, prm_wechat_alerts="off")
    for _ in range(3):
        jst_round(d, "login")
        dy_round(d, "no_tab")
    clock.now += 2 * REMIND_SEC
    assert told(d) == [] and d.prm.store.meta_value(STATE) is None
    assert "page_alerts" not in d.prm.snapshot()
    assert not json.loads(d.prm.store.meta_value(AUTO_STATE) or '{"owed": []}').get("owed")
    d.stop()


@pytest.mark.parametrize("admin", ["", "123456789@chatroom", CREATOR])
def test_without_an_admins_own_chat_nothing_is_kept_or_sent(clock, tmp_path, admin):
    store = PrmStore(":memory:")
    store.add_party(CREATOR, "小美", now=1)                       # (ADMIN_WXID a registered creator's: her own chat)
    d = Desk(clock, tmp_path, review="off", admin=admin, store=store, relay_store=RelayStore(":memory:"), **ON)
    jst_round(d, "login")
    clock.now += 61
    d.prm.alerts.sweep()
    d.prm.boss_groups.sweep()
    assert not [t for k, c, t in d.order if k == "text"] and store.meta_value(STATE) is None
    d.stop()


def test_never_on_the_macs_edge_side():
    assert pa.switch_on(SimpleNamespace(prm_wechat_alerts="on")) is True
    assert pa.switch_on(SimpleNamespace(prm_wechat_alerts="on", wechat_backend="edge")) is False
    assert pa.switch_on(SimpleNamespace()) is False


# ── never a draft notice ─────────────────────────────────────────────────

@pytest.mark.parametrize("alert", [False, True])
def test_a_bare_1_right_after_an_alert_sends_no_draft(clock, tmp_path, alert):
    d = make(clock, tmp_path, review="on")
    d.prm.register(CREATOR, "小美", "测试达人")
    packet = waiting(d)                                          # her draft, told to the admin's chat
    assert any(t.startswith(f"#{packet['id']} 草稿") for t in d.told())
    if alert:
        jst_round(d, "login")
        told(d)
        assert d.told()[-1] == JST_LINE                         # (the last thing the bot said there)
    d.admin("1")
    d.prm.send_approved()
    sent = d.to(CREATOR)
    if alert:
        assert sent == [] and d.prm.store.packet(packet["id"])["status"] == "pending"
    else:
        assert sent and d.prm.store.packet(packet["id"])["status"] == "sent"
    d.stop()


# ── the console ──────────────────────────────────────────────────────────

def test_the_console_says_what_is_down_since_when_and_whether_the_admin_was_told(desk, clock):
    jst_round(desk, "login")
    since = clock.now
    told(desk)
    dy_round(desk, "no_tab")
    down = desk.prm.snapshot()["page_alerts"]["down"]
    assert down == [{"source": "jst", "name": "聚水潭", "reason": "login", "since": since, "rounds": 1, "told_at": since},
                    {"source": "dy", "name": "百应私信", "reason": "no_tab", "since": clock.now, "rounds": 1,
                     "told_at": None}]


# ── 抖店 / 千帆: the hourly login check (second step) ────────────────────

from platform_fakes import rule  # noqa: E402
from test_prm_platform_worker import fake_claude, mac, node  # noqa: E402,F401  (fixtures)
from test_prm_worker import bot, run_one, worker, workspace  # noqa: E402,F401  (fixtures)


def login_round(d, answers=None, *, ok=True, error="", stopped=None):
    """The hourly check is due, the worker answers ``answers`` {platform: reason or None} (one missing: no CLI there)."""
    d.clock.now += HOUR + 1
    assert d.prm.alerts.sweep_login() is not None
    stops = {None: None, **JST, "browser": stop("error", "退出码 1（失败或结果未知）：[CDP_UNREACHABLE] cannot reach the Chrome "
                                                         "debugging endpoint http://127.0.0.1:9222 (fetch failed)", 1)}
    found = {p: {"stopped": stops[r]} for p, r in (answers or {}).items()}
    answer(d, "login_check", platforms.login_result(platforms=found, stopped=stopped), ok=ok, error=error)


def test_the_check_runs_once_an_hour_one_job_at_a_time_and_only_with_the_switch_on(desk, clock, tmp_path):
    assert desk.prm.alerts.sweep_login() is None                  # (the first one 5 minutes after the start)
    clock.now += pa.LOGIN_FIRST_SEC
    job = desk.prm.alerts.sweep_login()
    assert job is not None and desk.prm.alerts.sweep_login() is None
    assert json.loads(desk.relay.store.get(job)["meta"]) == {"op": "login_check"}     # (no model, no creator)
    clock.now += 2 * HOUR
    assert desk.prm.alerts.sweep_login() is None                  # (the last one still open: none)
    answer(desk, "login_check", platforms.login_result(platforms={"dy": {"stopped": None}}))
    assert desk.prm.alerts.sweep_login() is not None              # (an hour since it was asked)
    off = make(clock, tmp_path / "off", prm_wechat_alerts="off")
    clock.now += 2 * HOUR
    assert off.prm.alerts.sweep_login() is None
    off.prm.tick()
    assert not [j for j in off.relay.store.list_jobs(limit=20) if j["chat_id"] == pa.LOGIN_CHAT]
    off.stop()


def test_a_shop_logged_out_is_told_at_once_and_its_recovery_after(desk):
    login_round(desk, {"dy": "login", "xhs": None})
    assert told(desk) == ["抖店掉线了（登录失效）：抖店的商品、专属链接做不了\n到调试 Chrome 里重新登录抖店"]
    login_round(desk, {"dy": None, "xhs": "wall"})
    assert told(desk)[1:] == ["抖店恢复了", "千帆要验证（滑块 / 短信）：千帆的商品、渠道品做不了\n到调试 Chrome 里点一下"]
    login_round(desk, {"dy": None, "xhs": "wrong_account"})
    assert told(desk)[-1] == "千帆登录的不是我们的店铺：千帆的商品、渠道品做不了\n到调试 Chrome 里换回我们的店铺"
    job = [j for j in desk.relay.store.list_jobs(limit=20) if j["chat_id"] == pa.LOGIN_CHAT][0]
    assert json.loads(desk.relay.store.get(job["id"])["result_text"]) == {
        "op": "login_check", "platforms": {"dy": "ok", "xhs": "wrong_account"}}      # (only the verdicts kept)


def test_the_debug_chrome_gone_is_still_one_line_with_the_shops_in_it(desk):
    jst_round(desk, "browser")
    login_round(desk, {"dy": "browser", "xhs": "browser"})
    jst_round(desk, "browser")
    assert told(desk) == ["调试 Chrome 连不上：聚水潭、抖店、千帆都读不了\n在那台电脑上双击「启动调试Chrome」"]
    login_round(desk, {"dy": "browser", "xhs": "browser"})
    assert len(told(desk)) == 1


def test_no_cli_there_a_worker_too_old_the_lock_busy_or_a_cancel_say_nothing(desk):
    login_round(desk, {})                                          # (no 抖店 / 千帆 CLI on that computer)
    login_round(desk, ok=False, error="任务里没有达人编号")          # (a worker from before the check)
    login_round(desk, ok=False, error="任务里没有达人编号")
    login_round(desk, {}, stopped=stop("busy", "平台命令行的锁一直没等到"))
    login_round(desk, {"dy": "busy"})
    login_round(desk, {"dy": "busy"})
    assert told(desk) == [] and desk.prm.alerts.status() == {"down": []}


def test_the_worker_reads_one_row_of_each_on_sale_list(node):  # noqa: F811
    node.rules([rule(["fxg", "products"], {"rows": [{"productId": "1"}], "complete": False}),
                rule(["items"], {"items": [], "complete": False})])
    cfg = platforms.config(node.settings(dy_expect_shop_id="1000001"))
    slept = []
    out = platforms.login_check(cfg, sleep=slept.append)
    argv = [c["argv"] for c in node.calls()]
    assert argv == [["bin/dy.mjs", "fxg", "products", "--page-size=1", "--max-pages=1", "--expect-shop-id=1000001"],
                    ["bin/xhs.mjs", "items", "--tab=shelf", "--page-size=1"]]
    assert slept == [platforms.LOGIN_GAP_SEC] and not any("--execute" in a for a in argv)
    assert out["platforms"] == {"dy": {"stopped": None}, "xhs": {"stopped": None}}


@pytest.mark.parametrize("exit_code, stderr, verdict", [
    (77, "[NOT_LOGGED_IN] 抖店没登录\n", "login"), (76, "[RISK_CONTROL] 验证\n", "wall"), (79, "[WRONG_SHOP] 不对\n", "wrong_account"),
    (2, "[USAGE] 不认识的参数\n", "invalid"), (1, "[CDP_UNREACHABLE] cannot reach the Chrome debugging endpoint\n", "error")])
def test_the_checks_failures_and_how_the_bot_reads_them(node, exit_code, stderr, verdict):
    node.rules([rule(["fxg", "products"], stderr=stderr, exit=exit_code)])
    cfg = platforms.config(node.settings(xhs=""))
    out = platforms.login_check(cfg, sleep=lambda s: None)
    assert list(out["platforms"]) == ["dy"] and len(node.calls()) == 1
    checked = platforms.check_login_result(json.loads(json.dumps(out)))
    assert checked["platforms"]["dy"]["verdict"] == verdict and checked["stopped"] is None
    want = {"login": "login", "wall": "wall", "wrong_account": "wrong_account", "invalid": "old", "error": "browser"}
    assert pa.jst_reason(checked["platforms"]["dy"]) == want[verdict]
    odd = platforms.check_login_result({"op": "login_check", "platforms": {"dy": {"stopped": {"verdict": "boom"}},
                                                                         "tb": {"stopped": None}, "xhs": "x"}})
    assert odd == {"platforms": {"dy": {"verdict": "error", "exit_code": None, "message": ""}}, "stopped": None}
    with pytest.raises(platforms.ActionError):
        platforms.check_login_result({"op": "sample_status"})


def test_end_to_end_the_real_worker_answers_the_check_without_the_model(worker, bot, mac):  # noqa: F811
    bot.prm.alerts.on = True                                       # (PRM_WECHAT_ALERTS=on)
    bot.prm.store.set_meta_value(pa.LOGIN_AT, 1.0)                 # (the last check long ago: one is due)
    mac.node.rules([rule(["fxg", "products"], stderr="[NOT_LOGGED_IN] 抖店没登录\n", exit=77),
                    rule(["items"], {"items": [], "complete": False})])
    assert bot.prm.alerts.sweep_login() is not None
    run_one(worker, bot, mac.settings)
    assert mac.claude.calls() == []                                # no model
    assert [c["argv"][1:3] for c in mac.node.calls()] == [["fxg", "products"], ["items", "--tab=shelf"]]
    assert (mac.home / "platform" / "cli.lock").exists()           # under the platform CLI lock
    down = bot.prm.alerts.status()["down"]
    assert [(d["source"], d["reason"]) for d in down] == [("fxg", "login")] and down[0]["told_at"]


# ── the drafts worker itself (third step) ────────────────────────────────

WORKER_LINE = "写草稿的 worker 没在线：草稿不写了，平台也读不了\n到那台电脑上看一下 worker 的窗口；关了就双击「启动PRM-Worker」"


def worker_asks(d, kinds=("prm",)):
    """The worker asks the relay for jobs of ``kinds`` (what GET /relay/next tells it: X-Relay-Kinds)."""
    d.relay.note_worker(None, kinds=kinds)


def test_a_worker_never_heard_is_told_once_ten_minutes_after_the_start_and_its_return_too(clock, tmp_path):
    d = make(clock, tmp_path, live_worker=False)
    clock.now += pa.WORKER_ABSENT_SEC - 1
    assert told(d) == []                                         # (the worker gets 10 minutes after a start)
    clock.now += 31
    assert told(d) == [WORKER_LINE]
    clock.now += 2 * HOUR
    assert told(d) == [WORKER_LINE]                              # (one message per episode)
    assert [(x["source"], x["reason"]) for x in d.prm.alerts.status()["down"]] == [("worker", "absent")]
    clock.now = d.prm.alerts._load()["ep"]["worker"]["remind_at"] + 31
    assert told(d)[-1] == "还没恢复：" + WORKER_LINE
    worker_asks(d, ("admin",))                                    # (a cc worker alone writes no draft)
    clock.now += 31
    assert len(told(d)) == 2
    worker_asks(d)
    clock.now += 31
    assert told(d)[-1] == "写草稿的 worker 恢复了" and d.prm.alerts.status() == {"down": []}
    d.stop()


def test_a_worker_gone_quiet_for_ten_minutes_is_told_and_its_heartbeats_keep_it_there(clock, tmp_path):
    d = make(clock, tmp_path, live_worker=False)
    worker_asks(d)
    clock.now += pa.WORKER_ABSENT_SEC - 31
    assert told(d) == []
    worker_asks(d)                                               # (it asks again: there)
    clock.now += pa.WORKER_ABSENT_SEC - 1
    assert told(d) == []
    clock.now += 31
    assert told(d) == [WORKER_LINE]
    d.stop()


def test_while_the_worker_is_away_the_rounds_queued_and_never_taken_raise_no_platform_line(clock, tmp_path):
    d = make(clock, tmp_path, live_worker=False)
    for _ in range(6):                                           # (hours: each round is queued, nobody takes it)
        clock.now += HOUR + 1
        d.prm.sweep_sample_status()
        d.prm.sweep_buyin()
        d.prm.sample_site.sweep()
        d.prm.alerts.sweep_login()
        told(d)
    assert told(d)[0] == WORKER_LINE and set(told(d)) <= {WORKER_LINE, "还没恢复：" + WORKER_LINE}
    assert [x["source"] for x in d.prm.alerts.status()["down"]] == ["worker"]
    pending = [j for j in d.relay.store.list_jobs(limit=50) if j["status"] == "pending"]
    assert len(pending) == 4                                     # (one round of each, waiting: never a second)
    d.stop()


def test_a_told_worker_episode_survives_a_restart_and_its_recovery_is_told(clock, tmp_path):
    store, relay_store = PrmStore(":memory:"), RelayStore(":memory:")
    d = make(clock, tmp_path, live_worker=False, store=store, relay_store=relay_store)
    clock.now += pa.WORKER_ABSENT_SEC + 1
    assert told(d) == [WORKER_LINE]
    d.stop()
    clock.now += HOUR
    d = make(clock, tmp_path, live_worker=False, store=store, relay_store=relay_store)
    clock.now += pa.WORKER_ABSENT_SEC + 1                         # (still away after the new start's 10 minutes)
    assert told(d) == []                                         # (told already: not again)
    worker_asks(d)
    clock.now += 31
    assert told(d) == ["写草稿的 worker 恢复了"]
    d.stop()
