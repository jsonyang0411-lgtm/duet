"""Platform health: which of the outside platforms the agent works through has lost its login, told ONCE, and what waits for it.

The platforms: ``dy`` (抖音: 抖店 / 百应), ``xhs`` (小红书: 千帆), ``jst`` (聚水潭), ``site`` (the picking site).  When one of them
is logged out, every chat whose work needs it used to report the same outage to the operator, and nothing came back by itself
once he had logged in again.  ``PlatformHealth`` is the one state machine for that (kept in ``watch.json`` under
``platform_health``, every method under one re-entrant lock: the looks run in worker threads):

* ``note_down``: a platform was seen down.  True only when the operator has to be told NOW: once per platform inside
  ``agent.platform_alert_hours`` (2 hours; 0 = every time), a window that doubles with every alert of the same outage up to
  ``agent.platform_alert_max_hours`` (12; 2026-12-16), and never inside the quiet hours: an alert due then is owed and
  given once they are over (``take_owed``) if the platform is still down.  The chat that was being looked at is put on
  the platform's ``held`` list (what could not be finished because of it).
* ``note_up``: the platform reads again.  The held chats are handed back (once), for the door to queue again.
* ``probe_due`` / ``note_probe``: while a platform is down it is asked again every ``agent.platform_probe_minutes`` (a read
  that changes nothing: ``probe``).

``signals`` is how a tool's answer is read: a line that speaks of a lost login names the platform that is down; a plain answer
of a tool that is known to have asked a platform says that platform is up.  A captcha / rate limit (exit 76) is neither: the
platform is there, it just must be left alone for a while.  Standard library only.
"""

from __future__ import annotations

import re
import threading
from typing import Any, Callable, Dict, List, Optional, Tuple

PLATFORMS = {"dy": "抖音（抖店 / 百应）", "xhs": "小红书（千帆）", "jst": "聚水潭", "site": "选款网站"}
HELD_MAX = 50                                       # chats kept waiting for one platform (the oldest go first)
WHY_MAX = 80
CLOCK_SLACK_SEC = 300.0                             # two threads' readings of the clock may be this far out of order
ALERTS_KEPT = 99                                    # the alerts of one outage counted (for its doubling windows)
LOGIN = re.compile(r"登录失效|登录已失效|登录过期|登录已过期|没登录|没有登录|未登录|请重新登录|退出码 77|"
                   r"NOT_LOGGED_IN|SESSION_EXPIRED|AUTH_REQUIRED")
WALL = re.compile(r"退出码 76|验证码|限流")
OUTAGE_WORDS = re.compile(r"登录失效|登录过期|掉线|没登录|未登录|重新登录|登录不上|登录已")     # a model's own report of an outage
_UNREACHABLE = re.compile(r"连不上|连接不上|超时|拉取失败|timed? ?out|refused|unreachable", re.I)
_WORDS = (("jst", ("聚水潭",)), ("xhs", ("小红书", "千帆")), ("dy", ("抖店", "百应", "抖音")), ("site", ("选款网站",)))
_ACTION = re.compile(r"^(dy|xhs|jst)\.")
JST_TOOLS = ("orders", "order", "her_orders", "returns", "propose_sample_order", "propose_return_order")   # ask 聚水潭 and nothing else
# The tools whose answers are our own command lines' words about a platform.  Only these can say that a login is lost: a chat
# that somebody typed 「登录失效」 into (``chat_read``, a document, a file) is other people's text and decides nothing.
PLATFORM_TOOLS = JST_TOOLS + ("platform_read", "propose_platform_action", "doctor", "products", "shop_goods", "find_creator",
                              "creator_card")


def _num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value


def platform_of_tool(name: Any, args: Any) -> str:
    """The platform a tool call certainly asked ("" when the call does not say): a ``site_*`` tool, an ``action`` of
    ``dy.`` / ``xhs.`` / ``jst.``, one of the plain 聚水潭 reads."""
    name = str(name or "")
    if name.startswith("site_"):
        return "site"
    action = args.get("action") if isinstance(args, dict) else None
    if isinstance(action, dict):
        action = action.get("action")
    found = _ACTION.match(str(action or ""))
    if found:
        return found.group(1)
    return "jst" if name in JST_TOOLS else ""


def platform_in(line: str) -> str:
    """The platform a line of Chinese names ("" when none, or when it names two)."""
    hit = [p for p, words in _WORDS if any(w in line for w in words)]
    return hit[0] if len(hit) == 1 else ""


def signals(tool: Any, args: Any, text: Any, error: bool = False) -> Dict[str, str]:
    """What one tool answer says about the platforms: ``{platform: "" (it answered: up) | why (it is down)}``.  A line about
    a lost login decides by the platform it names, else by the one the call asked; the picking site is also down when it
    cannot be reached.  Nothing sure: ``{}``."""
    text, asked = str(text or ""), platform_of_tool(tool, args)
    if not asked and str(tool or "") not in PLATFORM_TOOLS:
        return {}
    # Tiering reads the ERP and a local dossier, not the selection site.
    # In particular, words from the appended dossier are not health signals.
    if tool == "site_tier_check":
        if error and (_UNREACHABLE.search(text) or LOGIN.search(text)):
            return {"jst": " ".join(text.split())[:WHY_MAX]}
        return {}
    out: Dict[str, str] = {}
    for line in text.splitlines():
        if LOGIN.search(line):
            platform = platform_in(line) or asked
            if platform and platform not in out:
                out[platform] = " ".join(line.split())[:WHY_MAX]
    if out:
        return out
    if asked == "site" and error and _UNREACHABLE.search(text):
        lines = [line for line in text.splitlines() if _UNREACHABLE.search(line)]
        platform = next((p for p in (platform_in(line) for line in lines) if p), "") or platform_in(text) or "site"
        return {platform: " ".join(text.split())[:WHY_MAX]}
    if asked and not error and not WALL.search(text):
        return {asked: ""}
    return {}


def fresh() -> dict:
    return {}


def clean(value: Any) -> dict:
    """``platform_health`` of a saved ``watch.json`` with every part that is not right dropped alone."""
    out: dict = {}
    for platform, entry in (value.items() if isinstance(value, dict) else ()):
        if platform not in PLATFORMS or not isinstance(entry, dict):
            continue
        held = [{"ref": str(h["ref"]), "kind": "group" if h.get("kind") == "group" else "private",
                 "since": float(h["since"]) if _num(h.get("since")) else 0.0,
                 "n": int(h["n"]) if isinstance(h.get("n"), int) and not isinstance(h.get("n"), bool) and h["n"] > 0 else 1}
                for h in (entry.get("held") if isinstance(entry.get("held"), list) else [])
                if isinstance(h, dict) and isinstance(h.get("ref"), str) and h["ref"]]
        out[platform] = {"down": entry.get("down") is True,
                         "since": float(entry["since"]) if _num(entry.get("since")) else 0.0,
                         "alerted_at": float(entry["alerted_at"]) if _num(entry.get("alerted_at")) else 0.0,
                         "probed_at": float(entry["probed_at"]) if _num(entry.get("probed_at")) else 0.0,
                         "told": entry.get("told") is True,
                         "why": str(entry.get("why") or "")[:WHY_MAX], "held": held[-HELD_MAX:]}
        alerts = entry.get("alerts")                 # (2026-12-16, only while there is something to keep)
        if isinstance(alerts, int) and not isinstance(alerts, bool) and 0 < alerts <= ALERTS_KEPT:
            out[platform]["alerts"] = alerts
        if entry.get("owed") is True:
            out[platform]["owed"] = True
    return out


class PlatformHealth:
    """The state machine over ``state`` (a dict the caller saves: ``watch.json``'s ``platform_health``).  Thread-safe: every
    method takes ``lock`` (the door's own re-entrant state lock, so a save sees one consistent picture)."""

    def __init__(self, state: dict, lock: Any = None, hours: float = 2.0, max_hours: Optional[float] = None) -> None:
        self.state = state
        self._lock = lock if lock is not None else threading.RLock()
        self.window = max(0.0, float(hours)) * 3600.0
        # (2026-12-16) the window doubles with every alert of one outage, up to ``cap`` (None / 0 / below the window: no
        # doubling, every window the same as before)
        self.cap = max(self.window, float(max_hours or 0.0) * 3600.0)

    def _gap(self, entry: dict) -> float:
        """How long after its last alert an outage that lasts is told again: the window after the first alert, twice that
        after the second, … never more than ``cap`` (0: every time)."""
        if self.window <= 0:
            return 0.0
        n = int(entry.get("alerts") or 1)
        return min(self.window * 2 ** min(max(n, 1) - 1, 16), self.cap)

    def next_gap(self, platform: str) -> float:
        """The seconds before this platform's outage is told again (what its last alert says)."""
        with self._lock:
            return self._gap(self.state.get(platform) or {})

    def _entry(self, platform: str) -> dict:
        if platform not in PLATFORMS:
            raise ValueError(f"unknown platform: {platform!r}")
        return self.state.setdefault(platform, {"down": False, "since": 0.0, "alerted_at": 0.0, "probed_at": 0.0,
                                                "told": False, "why": "", "held": []})

    def is_down(self, platform: str) -> bool:
        with self._lock:
            return bool((self.state.get(platform) or {}).get("down"))

    def down(self) -> List[str]:
        with self._lock:
            return [p for p in PLATFORMS if (self.state.get(p) or {}).get("down")]

    def held(self, platform: str) -> List[dict]:
        with self._lock:
            return [dict(h) for h in (self.state.get(platform) or {}).get("held") or []]

    def alerted(self, platform: str, now: float) -> bool:
        """Was this platform's outage told to the operator inside its window, or is its alert owed for when the quiet hours
        end (so nobody has to tell him again now)?"""
        with self._lock:
            entry = self.state.get(platform) or {}
            if self.owes(platform):
                return True
            at = float(entry.get("alerted_at") or 0.0)
            return bool(at) and self.window > 0 and 0 <= now - at < self._gap(entry)

    def owes(self, platform: str) -> bool:
        """Is an alert of this platform owed for when the quiet hours end (it is still down)?"""
        with self._lock:
            entry = self.state.get(platform) or {}
            return bool(entry.get("owed") and entry.get("down"))

    def note_down(self, platform: str, now: float, hold: Optional[dict] = None, why: str = "", quiet: bool = False,
                  night: bool = False) -> bool:
        """``platform`` was seen down at ``now``.  ``hold``: the chat that could not be finished because of it
        (``{"ref", "kind", "since", "n"}``), kept once.  True: tell the operator now (never inside the window of the last
        alert, ``_gap``; ``quiet``: the caller tells him some other way, the alert still counts as given).  ``night`` (the
        quiet hours, 2026-12-16): an alert that is due is not given but owed (``take_owed`` once they end)."""
        with self._lock:
            entry = self._entry(platform)
            if not entry["down"]:
                entry.update(down=True, since=float(now), told=False)
            if why:
                entry["why"] = " ".join(str(why).split())[:WHY_MAX]
            if hold and hold.get("ref") and all(h["ref"] != hold["ref"] for h in entry["held"]):
                entry["held"].append({"ref": str(hold["ref"]), "kind": "group" if hold.get("kind") == "group" else "private",
                                      "since": float(hold.get("since") or now), "n": int(hold.get("n") or 1)})
                del entry["held"][:-HELD_MAX]
            last = float(entry.get("alerted_at") or 0.0)
            # (``now`` is read before the lock is had: a look that read its clock a moment earlier than the one that
            # alerted is not a clock set back — only a real jump backwards starts the window again)
            due = not last or self.window <= 0 or now - last >= self._gap(entry) or now < last - CLOCK_SLACK_SEC
            if due and night and not quiet:
                entry["owed"] = True                   # (told once the quiet hours are over, if it is still down)
                return False
            if due:
                self._given(entry, now)
            return due and not quiet

    def _given(self, entry: dict, now: float) -> None:
        entry["alerted_at"] = float(now)
        entry["told"] = True
        entry["alerts"] = min(int(entry.get("alerts") or 0) + 1, ALERTS_KEPT)
        entry.pop("owed", None)

    def take_owed(self, now: float) -> List[Tuple[str, str]]:
        """The alerts owed since the quiet hours (``note_down`` with ``night``), for the caller to give now that they are over:
        ``[(platform, why)]`` of the platforms still down, each counted as told at ``now``."""
        out = []
        with self._lock:
            for platform in PLATFORMS:
                entry = self.state.get(platform)
                if entry and entry.get("owed"):
                    if entry.get("down"):
                        self._given(entry, now)
                        out.append((platform, str(entry.get("why") or "")))
                    else:
                        entry.pop("owed", None)
        return out

    def note_up(self, platform: str, now: float) -> Optional[dict]:
        """``platform`` answers again.  None when it was not down; else ``{"held": the chats that waited for it (handed
        back once), "since": when it went down, "told": the operator heard of this outage}``."""
        with self._lock:
            entry = self.state.get(platform)
            if not entry or not entry.get("down"):
                return None
            out = {"held": [dict(h) for h in entry.get("held") or []], "since": float(entry.get("since") or 0.0),
                   "told": bool(entry.get("told"))}
            entry.update(down=False, held=[], why="", told=False, probed_at=0.0)
            entry.pop("alerts", None)                   # (the next outage starts its windows again, and owes nothing)
            entry.pop("owed", None)
            return out

    def probe_due(self, platform: str, now: float, minutes: float) -> bool:
        with self._lock:
            entry = self.state.get(platform) or {}
            if not entry.get("down") or minutes <= 0:
                return False
            last = max(float(entry.get("probed_at") or 0.0), float(entry.get("since") or 0.0))
            return now - last >= minutes * 60 or now < last

    def note_probe(self, platform: str, now: float) -> None:
        with self._lock:
            self._entry(platform)["probed_at"] = float(now)

    def summary(self) -> str:
        """One line for a status report: which platforms are down and how many chats wait ("" when all are up)."""
        with self._lock:
            parts = [f"{PLATFORMS[p]}掉线（{len((self.state.get(p) or {}).get('held') or [])} 个聊天在等）" for p in self.down()]
        return "；".join(parts)


def alert_text(platform: str, why: str = "", label: str = "", hours: float = 2.0, cap: float = 0.0,
               quiet_hours: bool = False, overnight: bool = False, clean: bool = False) -> str:
    """The one line the operator gets when a platform went down (code's words).  ``hours``: until it is told again;
    ``cap`` (2026-12-16): the longest window while it lasts; ``quiet_hours``: nothing is said inside them; ``overnight``:
    the alert owed since the quiet hours (it went down in them and is still down)."""
    name = PLATFORMS.get(platform, platform)
    seen = "（静默时段里掉的，到现在还没恢复）" if overnight else f"（看{label}时发现的）" if label else ""
    lost = bool(LOGIN.search(why))                     # (what it said decides: a lost login, or no answer at all)
    unreachable = not lost and (platform == "site" or bool(_UNREACHABLE.search(why)))
    if clean:
        hint = "请检查网站和网络" if platform == "site" else "请重新登录" if lost else "请检查调试 Chrome 和网络"
        return f"⚠️ {name}掉线（{hint}），恢复后会自动续办"
    how = "连不上了" if unreachable else "登录掉了"
    fix = ("请看一下网站和网络；" if platform == "site" else "请看一下网络和调试 Chrome；" if unreachable
           else "请在调试 Chrome 里重新登录；")
    tail = f"{hours:g} 小时内不再重复提醒" if hours > 0 else "每次遇到都会提醒"
    more = ""
    if hours > 0 and cap > hours:
        more += f"一直没恢复的话，提醒间隔逐次拉长，最长 {cap:g} 小时。"
    if quiet_hours:
        more += "夜里静默时段不提醒，静默结束时还没恢复再提醒一次。"
    return (f"【平台掉线】{name}{how}{seen}" + (f"：{why}" if why else "") + "。" + fix
            + f"恢复以后，因为它没办完的聊天我会自己接着办。同一个平台 {tail}。" + more)


def recovered_text(platform: str, held: int) -> str:
    name = PLATFORMS.get(platform, platform)
    return (f"【平台恢复】{name}又读得到了" + (f"：掉线时没办完的 {held} 个聊天我重新排上了，接着办。" if held else "。"))


def probe(settings: Any, platform: str, run_assist: Optional[Callable] = None) -> Optional[bool]:
    """Ask ``platform`` once, read only: True it answers, False its login is still lost, None it could not be told (no CLI
    here, the command lock is busy, any other trouble: nothing is concluded).  ``dy`` / ``xhs``: the one-row catalogue read
    the bot's own login check uses (``platforms.login_check_argv``) under the platform's CLI lock; ``jst``: assist.py's
    ``orders`` read; ``site``: the site's status."""
    try:
        if platform == "jst":
            from . import assist
            code, out, err = (run_assist or assist.run)(settings, settings.workspace, ["orders", "--limit", "1", "--json"])
            if code == 0:
                return True
            return False if code == 77 or LOGIN.search(out + err) else None
        if platform == "site":
            from tools.claude_relay import sample_site
            try:
                sample_site.client_of(settings.config)[0].status()
            except sample_site.SiteError as e:
                return False if getattr(e, "verdict", "") in ("unreachable", "unauthorized") else None
            return True
        if platform in ("dy", "xhs"):
            from .settings import WORKER_FILE, load_module
            worker = load_module("webot_agent_worker", WORKER_FILE)
            platforms = getattr(worker, "platforms", None)
            if platforms is None:
                return None
            cfg = platforms.config({**worker.DEFAULTS, **settings.config})
            if platform not in cfg.get("dirs", {}) or not cfg.get("node"):
                return None
            with platforms.CliLock(platforms.cli_lock_path(settings.home, platform), wait=5.0):
                run = platforms.run_cli(platforms.login_check_argv(cfg, platform), cfg["dirs"][platform],
                                        timeout=min(120.0, float(cfg.get("preview_timeout_sec") or 120.0)),
                                        env=platforms.cli_env(cfg))
            if run.exit_code == 0 and not run.error and not run.stopped:
                return True
            return False if run.exit_code == 77 else None
    except Exception:                                   # (a busy lock, no CLI, no network: not a verdict)
        return None
    return None
