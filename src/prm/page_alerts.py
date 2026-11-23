"""掉线提醒 (PRM_WECHAT_ALERTS, default off; 2026-11-19, the user: 「能不能再加个功能，就是那个网页一掉线就发个微信通知我」).

The drafts worker reads the platforms through CLIs that drive a logged-in debug Chrome on the PC nobody sits at; when a
login lapses, a risk check comes up, the 私信 tab is closed or the debug Chrome is gone, the console's 「待审批」 page
says so (``hand_samples_problem``, ``buyin_status``, the 选款网站's ``site_status``), and now, with this switch on, the
admin's private WeChat chat is told too.

Sources: the rounds the bot runs already, never a platform call of its own (``note``, told by the round's answer):

- ``jst``: the 聚水潭 sample-status round (PRM_SAMPLE_SYNC_MIN; its asked orders and ours made by hand);
- ``dy``: the 百应私信 round (PRM_BUYIN_SYNC_MIN);
- ``site``: the 选款网站's pull round (PRM_SAMPLE_SITE_MIN);
- ``fxg`` / ``xhs``: 抖店 and 千帆, which have no round of their own: with the switch on, once an hour (LOGIN_SEC) one
  job of its own (``sweep_login``, ``meta.op`` LOGIN_OP, like the sample-status round: no model, one at a time, when
  it last went kept in prm_meta) asks the worker to read one row of each one's on-sale list under its platform CLI
  lock (``platforms.login_check``: the catalogue's read commands, read-only); a platform the worker has no CLI for is
  not in the answer and says nothing, nor does a worker too old for the job;
- ``worker``: the drafts worker itself (the worst case on a PC nobody sits at: no round reports anything then).  Each
  sweep reads when a worker taking prm jobs was last heard from (``ClaudeRelay.kind_seen("prm")``: the time the relay
  keeps per job kind for the console's ``worker_kinds`` / 「Mac 还没表示能写草稿」: it asked for prm jobs, or sent a
  heartbeat or the result of one).  Not heard for WORKER_ABSENT_SEC (never heard counts too): ``absent``, told at
  once; never judged absent in the first WORKER_ABSENT_SEC after the bot's start (the worker gets that long to show
  up); heard again: recovered.  While it is absent no round runs, so no platform line comes of the missing rounds (a
  round queued and never taken stays queued: no answer, nothing noted; a job a dying worker left running becomes
  ``lost``, which says nothing either).

Each answer is one reason (``jst_reason`` / ``dy_reason`` / ``site_reason``; None: the round went through; "": it says
nothing, a cancel or the CLI lock busy).  A login lapsed, a risk check, another account, a CLI or worker too old, the
site refusing our key: an episode at once; anything else (the browser not reachable, the 私信 tab closed, its
connection down, its page changed, the site not reachable, any other failure): after ROUNDS rounds in a row with that
reason.  The debug Chrome not reachable is one episode (``CHROME``) for 聚水潭 and 百应 together: when one of them is
due, the other's round that failed for that reason too joins it, and one that fails so later joins it silently.

An episode is told once (``alert_text``), then reminded every REMIND_SEC (``还没恢复：`` first) but never between
QUIET_FROM and QUIET_TO Beijing time (a reminder due then goes at QUIET_TO); when its sources' rounds go through again,
one short line (``RECOVERED``).  An episode whose source now fails for another reason ends without a word (the new
reason is an episode of its own).  The state (each failing source, each episode, when told) is in prm_meta (STATE), so
a restart neither tells an episode again nor forgets one; a reminder overdue at a restart waits RESTART_GRACE_SEC (the
first rounds say whether it is still down).  A source whose round is switched off is forgotten without a word.

The lines go through the queue of the bot's own lines for the admin's chat (BossGroups ``owe``, ALERT_TAG: AUTO_TELL_MAX
a round, a line WeChat did not take tried again, kept across a restart while this switch is on).  Like those lines,
an alert is something the bot said there that is no draft notification (wechat_review ``note_sent``: the sent hook
hears every line), so a bare 「1」 after one answers nothing.

Nothing at all with the switch off, on the Mac's edge side, or while there is no admin's own chat to tell
(``PrmService.admin_chat_ok``): no state is kept, nothing is sent.  The texts never carry what a CLI said (an account,
a shop, a URL); the log says sources and reasons only.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Callable, Optional

logger = logging.getLogger(__name__)

STATE = "page_alerts"                # prm_meta: {"src": {source: {...}}, "ep": {key: {...}}}
ALERT_TAG = "page_alert"             # BossGroups ``owe``: the lines of this feature (kept while it is on)
ROUNDS = 2                               # rounds in a row a hiccup reason fails before it is told
REMIND_SEC = 4 * 3600                    # an episode still open is told again this often
QUIET_FROM, QUIET_TO = 23, 8             # Beijing hours without reminders (one due then goes at QUIET_TO:00)
RESTART_GRACE_SEC = 600                  # a reminder overdue at a restart waits this long (the first rounds come)
ROUND_SEC = 30                           # the reminders are looked at this often
BEIJING = timezone(timedelta(hours=8))

SOURCES = ("jst", "dy", "site", "fxg", "xhs", "worker")
WORKER = "worker"                        # the drafts worker not heard from (``_judge_worker``)
WORKER_KIND = "prm"                      # the relay's job kind of the drafts worker
WORKER_ABSENT_SEC = 600                  # not heard from this long: absent (and never judged so this soon after a start)
CHROME = "chrome"                        # the debug Chrome not reachable: one episode for these sources
CHROME_SOURCES = ("jst", "dy", "fxg", "xhs")
LOGIN_OP = "login_check"                 # 抖店 / 千帆's hourly check (``sweep_login``; platforms.LOGIN_OP)
LOGIN_CHAT = "prm:login-check"           # its relay job's chat id: no WeChat chat, no creator, never a draft
LOGIN_SEC = 3600                         # at most once an hour
LOGIN_FIRST_SEC = 300                    # a bot that never asked: the first check this long after its start
LOGIN_AT = "login_check_at"              # prm_meta: when the last check was asked for
LOGIN_SOURCES = {"dy": "fxg", "xhs": "xhs"}   # the CLI's platform -> the source
AT_ONCE = ("login", "wall", "wrong_account", "old", "token", "absent")
REMINDER = "还没恢复："

NAMES = {"jst": "聚水潭", "dy": "百应私信", "site": "选款网站", "fxg": "抖店", "xhs": "千帆", WORKER: "写草稿的 worker",
         CHROME: "调试 Chrome"}
STOPS = {"jst": "寄样单状态读不了", "dy": "达人在百应的私信读不了", "site": "达人在选款网站上选的款取不回来",
         "fxg": "抖店的商品、专属链接做不了", "xhs": "千帆的商品、渠道品做不了", WORKER: "草稿不写了，平台也读不了"}
SHORT = {"jst": "聚水潭", "dy": "百应", "fxg": "抖店", "xhs": "千帆"}
TEXTS = {
    ("jst", "login"): ("聚水潭掉线了（登录失效）", "到那台电脑的调试 Chrome 里重新登录聚水潭"),
    ("jst", "wall"): ("聚水潭要验证（滑块 / 短信）", "到调试 Chrome 里点一下"),
    ("jst", "wrong_account"): ("聚水潭登录的不是我们的子账号", "到调试 Chrome 里换回我们的账号"),
    ("jst", "old"): ("聚水潭读不了（worker 或聚水潭命令行太旧、没装好）", "更新那台电脑上的代码，再重启 worker"),
    ("jst", "error"): ("聚水潭连着几轮没读成", "到调试 Chrome 里看一眼聚水潭的页面"),
    ("dy", "login"): ("百应掉线了（登录失效）", "到调试 Chrome 里重新登录巨量百应"),
    ("dy", "wall"): ("百应要验证（滑块 / 短信）", "到调试 Chrome 里点一下"),
    ("dy", "wrong_account"): ("百应登录的不是我们的店铺", "到调试 Chrome 里换回我们的店铺"),
    ("dy", "no_tab"): ("百应私信页没开着", "到调试 Chrome 里打开「精选联盟私信」页"),
    ("dy", "offline"): ("百应私信页断线了", "到调试 Chrome 里刷新「精选联盟私信」页"),
    ("dy", "changed"): ("百应私信页改版了", "读私信的命令要更新；在那之前直接到百应里看"),
    ("dy", "old"): ("百应私信读不了（worker 或抖音命令行太旧、没装好）", "更新那台电脑上的代码，再重启 worker"),
    ("dy", "error"): ("百应私信连着几轮没读成", "到调试 Chrome 里看一眼「精选联盟私信」页"),
    ("site", "token"): ("选款网站不认我们的管理密钥", "问老板要新的密钥，换进 worker 的设置里"),
    ("site", "unreachable"): ("选款网站连不上", "看一下网站开着没有、那台电脑能不能上网"),
    ("site", "old"): ("选款网站取不了（worker 太旧）", "更新那台电脑上的代码，再重启 worker"),
    ("site", "error"): ("选款网站连着几轮没取成", "看一下网站和 worker 的选款网站设置"),
    ("fxg", "login"): ("抖店掉线了（登录失效）", "到调试 Chrome 里重新登录抖店"),
    ("fxg", "wall"): ("抖店要验证（滑块 / 短信）", "到调试 Chrome 里点一下"),
    ("fxg", "wrong_account"): ("抖店登录的不是我们的店铺", "到调试 Chrome 里换回我们的店铺"),
    ("fxg", "old"): ("抖店读不了（抖音命令行太旧、没装好）", "更新那台电脑上的代码，再重启 worker"),
    ("fxg", "error"): ("抖店连着几轮没读成", "到调试 Chrome 里看一眼抖店的页面"),
    ("xhs", "login"): ("千帆掉线了（登录失效）", "到调试 Chrome 里重新登录小红书千帆"),
    ("xhs", "wall"): ("千帆要验证（滑块 / 短信）", "到调试 Chrome 里点一下"),
    ("xhs", "wrong_account"): ("千帆登录的不是我们的店铺", "到调试 Chrome 里换回我们的店铺"),
    ("xhs", "old"): ("千帆读不了（小红书命令行太旧、没装好）", "更新那台电脑上的代码，再重启 worker"),
    ("xhs", "error"): ("千帆连着几轮没读成", "到调试 Chrome 里看一眼千帆的页面"),
    (WORKER, "absent"): ("写草稿的 worker 没在线", "到那台电脑上看一下 worker 的窗口；关了就双击「启动PRM-Worker」"),
}
CHROME_HEAD = "调试 Chrome 连不上"
CHROME_TODO = "在那台电脑上双击「启动调试Chrome」"
RECOVERED = {"jst": "聚水潭恢复了", "dy": "百应私信恢复了", "site": "选款网站恢复了", "fxg": "抖店恢复了", "xhs": "千帆恢复了",
             WORKER: "写草稿的 worker 恢复了", CHROME: "调试 Chrome 恢复了"}

# the CLIs' own codes for a debug Chrome they cannot reach (jushuitan-engineering NO_BROWSER, douyin-engineering
# CDP_UNREACHABLE), as the stop's message carries them (platforms._exit_problem: the first [CODE] line of stderr)
_BROWSER = re.compile(r"\[(NO_BROWSER|CDP_UNREACHABLE)\]")
_OLD = ("old_worker", "invalid", "unavailable")
_SKIP = ("cancelled", "busy")


def switch_on(config) -> bool:
    """PRM_WECHAT_ALERTS on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, "prm_wechat_alerts", "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def _stop(stopped) -> tuple:
    stopped = stopped if isinstance(stopped, dict) else {}
    return str(stopped.get("verdict") or "error"), str(stopped.get("message") or "")


def jst_reason(stopped: Optional[dict]) -> Optional[str]:
    """The 聚水潭 round's reason (None: through; "": says nothing); 抖店 / 千帆's login check reads the same way."""
    if stopped is None:
        return None
    verdict, message = _stop(stopped)
    if verdict in _SKIP:
        return ""
    if verdict in ("login", "wall", "wrong_account"):
        return verdict
    if verdict in _OLD:
        return "old"
    return "browser" if _BROWSER.search(message) else "error"


def dy_reason(stopped: Optional[dict]) -> Optional[str]:
    """The 百应私信 round's reason (None: through; "": says nothing).  The command's own codes by their words
    (platforms.IM_PROBLEMS: the bot gets the message, not the code)."""
    if stopped is None:
        return None
    from .platforms import IM_PROBLEMS
    verdict, message = _stop(stopped)
    if verdict in _SKIP:
        return ""
    if verdict in ("login", "wall", "wrong_account"):
        return verdict
    own = {IM_PROBLEMS[code][1]: reason for code, reason in
           (("NO_CHAT_TAB", "no_tab"), ("CHAT_OFFLINE", "offline"), ("PAGE_CHANGED", "changed"))}
    if message in own:
        return own[message]
    if verdict in _OLD:
        return "old"
    return "browser" if _BROWSER.search(message) else "error"


def site_reason(stopped: Optional[dict]) -> Optional[str]:
    """The 选款网站 round's reason (None: through; "": says nothing)."""
    if stopped is None:
        return None
    verdict, _ = _stop(stopped)
    if verdict in _SKIP:
        return ""
    return {"unauthorized": "token", "unreachable": "unreachable", "old_worker": "old"}.get(verdict, "error")


def quiet_shift(at: float) -> float:
    """``at``, or QUIET_TO:00 Beijing time when ``at`` falls in the quiet hours."""
    when = datetime.fromtimestamp(at, BEIJING)
    if QUIET_TO <= when.hour < QUIET_FROM:
        return at
    day = when if when.hour < QUIET_TO else when + timedelta(days=1)
    return day.replace(hour=QUIET_TO, minute=0, second=0, microsecond=0).timestamp()


def alert_text(key: str, reason: str, members=()) -> str:
    """What dropped and what it stops, then what to do (two lines)."""
    if key == CHROME:
        names = [SHORT[s] for s in CHROME_SOURCES if s in members] or [SHORT["jst"]]
        stops = f"{'、'.join(names)}都读不了" if len(names) > 1 else f"{names[0]}读不了"
        return f"{CHROME_HEAD}：{stops}\n{CHROME_TODO}"
    head, todo = TEXTS.get((key, reason)) or TEXTS[(key, "error")]
    return f"{head}：{STOPS[key]}\n{todo}"


class PageAlerts:
    """掉线提醒 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, ``admin_chat_ok``,
    ``boss_groups`` for the queue); ``sources_on()``: the sources whose rounds run (the others are forgotten)."""

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time,
                 sources_on: Optional[Callable[[], set]] = None):
        self._service = service
        self._clock = clock
        self._sources_on = sources_on or (lambda: set(SOURCES))
        self.on = switch_on(config)
        self._lock = threading.Lock()
        self._state: Optional[dict] = None
        self._swept = 0.0
        store = service.store
        if not self.on and store.meta_value(STATE):
            store.set_meta_value(STATE, "")            # (switched off: what an earlier run kept is not kept)

    def _active(self) -> bool:
        return self.on and self._service.admin_chat_ok()

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        """The state, read once a run: sources whose rounds are off forgotten, an overdue reminder put off a little."""
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        on = self._sources_on()
        src = {s: v for s, v in (raw.get("src") or {}).items()
               if s in SOURCES and s in on and isinstance(v, dict) and v.get("reason")}
        now = self._clock()
        eps = {}
        for key, ep in (raw.get("ep") or {}).items():
            if not isinstance(ep, dict):
                continue
            members = [m for m in ep.get("members") or [] if m in src]
            if not members:
                continue                               # (its rounds are off now: forgotten without a word)
            ep = {**ep, "members": members}
            if float(ep.get("remind_at") or 0) < now:
                ep["remind_at"] = quiet_shift(now + RESTART_GRACE_SEC)
            eps[key] = ep
        self._state = {"src": src, "ep": eps}
        self._save()
        return self._state

    def _save(self) -> None:
        self._service.store.set_meta_value(STATE, json.dumps(self._state, ensure_ascii=False, sort_keys=True))

    # ── the rounds' answers ───────────────────────────────────────────────

    def note(self, source: str, reason: Optional[str]) -> None:
        """A round of ``source`` ended: ``reason`` None (through), "" (nothing to say) or why it failed.  Never
        raises."""
        if reason == "" or source not in SOURCES or not self.on:
            return
        try:
            if not self._active():
                return
            with self._lock:
                state = self._load()
                now = self._clock()
                if reason is None:
                    state["src"].pop(source, None)
                else:
                    prev = state["src"].get(source)
                    same = prev is not None and prev.get("reason") == reason
                    state["src"][source] = {"reason": reason, "since": prev["since"] if prev else now,
                                            "fails": int(prev.get("fails") or 0) + 1 if same else 1}
                self._settle(state, now)
                self._save()
        except Exception:
            logger.exception("PRM: 掉线提醒: the round of %s could not be looked at", source)

    def _due(self, state: dict, source: str) -> bool:
        v = state["src"][source]
        return v["reason"] in AT_ONCE or int(v.get("fails") or 0) >= ROUNDS

    def _wanted(self, state: dict) -> dict:
        """The episodes the sources make now: key -> (reason, members)."""
        src, eps = state["src"], state["ep"]
        wanted = {}
        browser = sorted(s for s in CHROME_SOURCES if src.get(s, {}).get("reason") == "browser")
        if browser and (CHROME in eps or any(self._due(state, s) for s in browser)):
            wanted[CHROME] = ("browser", browser)
        for source, v in src.items():
            if v["reason"] == "browser":
                continue
            ep = eps.get(source)
            if (ep is not None and ep.get("reason") == v["reason"]) or self._due(state, source):
                wanted[source] = (v["reason"], [source])
        return wanted

    def _settle(self, state: dict, now: float) -> None:
        """Episodes ended (told 恢复了 when nothing of theirs fails now), changed, begun (told)."""
        wanted, eps = self._wanted(state), state["ep"]
        for key in list(eps):
            ep = eps[key]
            if key in wanted and wanted[key][0] == ep.get("reason"):
                ep["members"] = wanted[key][1]
                continue
            del eps[key]
            back = all(m not in state["src"] for m in ep.get("members") or []) or key == CHROME
            if back:
                logger.info("PRM: 掉线提醒: %s works again (%s)", key, ep.get("reason"))
                self._owe(key, RECOVERED[key])
            else:
                logger.info("PRM: 掉线提醒: %s now fails for another reason (was %s)", key, ep.get("reason"))
        for key, (reason, members) in wanted.items():
            if key in eps:
                continue
            since = min(float(state["src"][m]["since"]) for m in members)
            eps[key] = {"reason": reason, "members": members, "since": since, "told_at": now,
                        "remind_at": quiet_shift(now + REMIND_SEC)}
            logger.warning("PRM: 掉线提醒: %s is down (%s); the admin's chat is told", key, reason)
            self._owe(key, alert_text(key, reason, members))

    def _owe(self, key: str, text: str) -> None:
        self._service.boss_groups.owe(f"alert:{key}", text, ALERT_TAG)

    # ── the reminders (PrmService.tick) ───────────────────────────────────

    def sweep(self, now: Optional[float] = None) -> int:
        """Is the drafts worker there (``_judge_worker``)?  Then each episode whose reminder is due is told again
        (``REMINDER``), the next one REMIND_SEC on (out of the quiet hours).  Returns how many reminders.  Never
        raises."""
        if not self.on:
            return 0
        now = self._clock() if now is None else now
        if self._swept and now - self._swept < ROUND_SEC:
            return 0
        self._swept = now
        try:
            if not self._active():
                return 0
            self._judge_worker(now)
            told = 0
            with self._lock:
                state = self._load()
                for key, ep in state["ep"].items():
                    if float(ep.get("remind_at") or 0) > now:
                        continue
                    ep["remind_at"] = quiet_shift(now + REMIND_SEC)
                    self._owe(key, REMINDER + alert_text(key, ep["reason"], ep["members"]))
                    told += 1
                if told:
                    self._save()
                    logger.info("PRM: 掉线提醒: %d reminder(s) for the admin's chat", told)
            return told
        except Exception:
            logger.exception("PRM: 掉线提醒: the reminders could not be looked at")
            return 0

    def _judge_worker(self, now: float) -> None:
        """The drafts worker: heard from within WORKER_ABSENT_SEC (``ClaudeRelay.kind_seen(WORKER_KIND)``) → there
        (its episode, if any, recovers); not heard so long, or never, and the bot has run that long → ``absent``.  Only
        a change is noted (the state is not written every sweep).  A relay that keeps no such time: nothing."""
        seen_of = getattr(self._service._relay, "kind_seen", None)
        if not callable(seen_of):
            return
        seen = seen_of(WORKER_KIND)
        there = seen is not None and now - float(seen) < WORKER_ABSENT_SEC
        if not there and now - float(self._service._started) < WORKER_ABSENT_SEC:
            return                                     # (the worker gets that long after a start to show up)
        with self._lock:
            down = WORKER in self._load()["src"]
        if there and down:
            self.note(WORKER, None)
        elif not there and not down:
            self.note(WORKER, "absent")

    # ── 抖店 / 千帆: the hourly login check (PrmService.tick, on_result) ──

    def sweep_login(self) -> Optional[int]:
        """Once an hour (LOGIN_SEC; the first LOGIN_FIRST_SEC after a start of a bot that never asked), one job asks the
        worker whether 抖店 and 千帆 still answer (``meta.op`` LOGIN_OP): one at a time (the last one still queued or
        running: none), when it was last asked kept in prm_meta.  Returns the job id when one was queued.  Never
        raises."""
        if not self.on:
            return None
        svc = self._service
        try:
            if not self._active():
                return None
            now = self._clock()
            store, relay = svc.store, svc._relay
            try:
                last = float(store.meta_value(LOGIN_AT) or "")
            except ValueError:
                last = None
            due = (min(last, now) + LOGIN_SEC) if last is not None else svc._started + LOGIN_FIRST_SEC
            if now < due or relay.store.latest_open(LOGIN_CHAT) is not None:
                return None
            store.set_meta_value(LOGIN_AT, now)
            from ..relay.store import PRM
            _, job_id = relay.submit(LOGIN_CHAT, LOGIN_CHAT, "看一眼抖店和千帆还登录着没有", kind=PRM,
                                     meta={"op": LOGIN_OP}, fresh=True, input_closed=True)
        except Exception:
            logger.exception("PRM: 掉线提醒: the 抖店 / 千帆 login check could not be asked for")
            return None
        logger.info("PRM: job #%d asks whether 抖店 and 千帆 still answer (掉线提醒)", job_id)
        return job_id

    def on_login(self, job: dict, meta: dict) -> bool:
        """The worker's answer to a login check (``platforms.check_login_result``): each platform it has a CLI for is a
        round of its source (``jst_reason``); the job as a whole stopped (the lock, a cancel), failed (a worker too old
        for it: 「任务里没有达人编号」, or anything else), lost: nothing.  The job then keeps only the verdicts."""
        from . import platforms
        status = job["status"]
        if status in ("pending", "running"):
            return True
        found: dict = {}
        if status == "done":
            try:
                answer = platforms.check_login_result(json.loads(job.get("result_text") or ""))
            except (ValueError, platforms.ActionError):
                answer = None
                logger.warning("PRM: 掉线提醒: the login check's answer could not be read")
            if answer is not None and answer["stopped"] is None:
                found = answer["platforms"]
        elif status == "failed":
            logger.info("PRM: 掉线提醒: login check #%d failed on the worker (an older worker?); nothing said", job["id"])
        for platform, stopped in found.items():
            self.note(LOGIN_SOURCES[platform], jst_reason(stopped))
        try:
            self._service._relay.store.replace_result(job["id"], json.dumps(
                {"op": LOGIN_OP, "platforms": {p: (s or {}).get("verdict") or "ok" for p, s in found.items()}},
                ensure_ascii=False))
        except Exception:
            logger.exception("PRM: 掉线提醒: login check #%d: its answer could not be cut to a summary", job["id"])
        return True

    # ── the console (/api/prm) ────────────────────────────────────────────

    def status(self) -> dict:
        """``{"down": [{"source", "name", "reason", "since", "rounds", "told_at"}]}``: each source that fails now, and
        when the admin's chat was told of it (None: not yet)."""
        with self._lock:
            state = self._load() if self.on else {"src": {}, "ep": {}}
            down = []
            for source in SOURCES:
                v = state["src"].get(source)
                if v is None:
                    continue
                told = next((ep.get("told_at") for ep in state["ep"].values() if source in ep.get("members") or []),
                            None)
                down.append({"source": source, "name": NAMES[source], "reason": v["reason"], "since": v["since"],
                             "rounds": v.get("fails", 1), "told_at": told})
        return {"down": down}
