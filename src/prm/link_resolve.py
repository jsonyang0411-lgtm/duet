"""主页短链接认号 (PRM_LINK_RESOLVE, default off, 2026-12-02; part of 达人的平台号自己找, PRM_ACCOUNT_FIND: works only with
it on, on the WCDB backend, never on the Mac's edge side).

Why: an agency shares a creator's 小红书 profile, and 聚水潭's search by the NAME in its title found five same-name
accounts; the owner had to open the profile by hand to tell which.  A full profile address carries the creator's user id
(src/edge/profile_links.py ``classify``) and 聚水潭's ``uid`` of a 小红书 row is that id: src/prm/account_find.py picks
the candidate by it.  The app's share, though, is mostly a short link (``xhslink.com/…``): a link card, a link item of a
forwarded 聊天记录, or an address pasted in a line of words.  This module asks the short link where it goes, to learn
whether it is a profile and its user id.

How (``Resolver``): standard library only (``urllib``), never on the message path nor on the sender thread: what to look
at is queued (``ask``) and ONE short-lived daemon thread (``pump``) works the queue and ends when it is empty: one
resolve at a time, at most HOURLY an hour (the rest waits for a later ``pump``: each round of the sweep), each address
once (an in-memory memo, MEMO_KEPT; nothing about an address is persisted or logged: a log line carries only the host
and the outcome class).  Redirects are never followed automatically: one request, its ``Location`` read, at most HOPS
hops, TIMEOUT_SEC a hop, only HOSTS, https only (an http address of these hosts is asked over https); it stops as soon
as an address ``classify`` recognises as a full profile appears, itself or as a redirect value of 小红书's own hosts
(``profile_links.page_profile_id``: a captcha page's ``redirectPath``…), and never fetches the profile page itself (the
id is in the address).  A generic browser User-Agent, no cookies, no proxy, no other header of ours.  A note, anything
else, an error, a timeout: no id (``""``), the look-up as before.  ``on_found(token, id)`` hands an id to whoever asked.

Not resolved: 抖音's short links (``v.douyin.com``): their target carries a sec id 聚水潭 does not know.

Tests reach a local ``http.server`` instead of the short-link host through ``base`` (the scheme and host every request
really goes to; the address checks are the same): a constructor argument only, never read from the configuration.
"""

from __future__ import annotations

import http.client
import logging
import socket
import ssl
import threading
import time
import urllib.error
import urllib.request
from collections import OrderedDict, deque
from typing import Callable, Optional
from urllib.parse import urljoin, urlsplit, urlunsplit

from ..edge import profile_links

logger = logging.getLogger(__name__)

SWITCH = "prm_link_resolve"          # the config's field (PRM_LINK_RESOLVE)
HOSTS = ("xhslink.com", "www.xhslink.com", "xiaohongshu.com", "www.xiaohongshu.com", "m.xiaohongshu.com")
HOPS = 3
TIMEOUT_SEC = 5.0
HOURLY = 12
HOUR = 3600.0
MEMO_KEPT = 500                      # addresses remembered (their outcome), the oldest dropped
QUEUE_MAX = 50                       # addresses waiting at most (the oldest dropped)
WAITERS_MAX = 20                     # who waits for one address at most
REDIRECTS = (301, 302, 303, 307, 308)
USER_AGENT = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 "
              "Safari/537.36")
# the outcome classes a log line may say
PROFILE, NO_ID, NOT_PROFILE, ELSEWHERE, ERROR, TIMEOUT, TOO_MANY = (
    "a profile", "a profile without an id", "not a profile", "a host not allowed", "an error", "a timeout",
    "too many redirects")


def switch_on(config) -> bool:
    """PRM_LINK_RESOLVE on, on the WCDB backend (never the Mac's edge side).  Only counts with PRM_ACCOUNT_FIND on
    (src/prm/account_find.py asks both).  A config object without it: off."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "wcdb") or "wcdb").strip().lower() == "wcdb")


def _key(url) -> str:
    """An address as the memo knows it: no white space, https, the host in lower case; "" for none of HOSTS."""
    text = "".join(str(url or "").split())
    try:
        parts = urlsplit(text)
    except ValueError:
        return ""
    host = (parts.hostname or "").lower()
    if parts.scheme.lower() not in ("http", "https") or not host:
        return ""
    return urlunsplit(("https", host, parts.path or "/", parts.query, ""))


class Resolver:
    """The short links of 小红书 asked where they go (see the module's doc).  ``on_found(token, id)``: called from the
    thread for every token that waited for an address whose answer is an id.  ``hosts``, ``base``, ``timeout``,
    ``hourly``: the tests'."""

    def __init__(self, on_found: Callable, *, clock: Callable[[], float] = time.time, hosts=HOSTS,
                 base: Optional[str] = None, timeout: float = TIMEOUT_SEC, hourly: int = HOURLY):
        self._on_found = on_found
        self._clock = clock
        self._hosts = tuple(h.lower() for h in hosts)
        self._base = urlsplit(base) if base else None
        self._timeout = float(timeout)
        self._hourly = int(hourly)
        self._lock = threading.Lock()
        self._memo: "OrderedDict[str, str]" = OrderedDict()
        self._queue: deque = deque()
        self._waiting: dict = {}
        self._starts: deque = deque()
        self._thread: Optional[threading.Thread] = None
        self._started: Optional[threading.Thread] = None
        self._capped = 0.0
        self.requests = 0                # (tests: how many requests went out)

    # ── what the bot asks ────────────────────────────────────────────────

    def ask(self, url, token) -> Optional[str]:
        """The answer for a short link when it is known: its id, or "" (no id); None when it is queued (``token`` is
        handed to ``on_found`` when it is an id) or it is no address of HOSTS."""
        key = _key(url)
        if not key or urlsplit(key).hostname not in self._hosts:
            return None
        with self._lock:
            if key in self._memo:
                return self._memo[key]
            waiting = self._waiting.setdefault(key, [])
            if token not in waiting and len(waiting) < WAITERS_MAX:
                waiting.append(token)
            if key not in self._queue:
                self._queue.append(key)
                while len(self._queue) > QUEUE_MAX:
                    self._waiting.pop(self._queue.popleft(), None)
        return None

    def pump(self) -> bool:
        """Start the thread when there is something queued, none runs and the hour allows one more (cheap: no request
        here).  True when one was started."""
        with self._lock:
            if not self._queue or self._thread is not None or not self._room():
                return False
            self._thread = threading.Thread(target=self._run, name="prm-link-resolve", daemon=True)
            thread = self._started = self._thread
        thread.start()
        return True

    def join(self, timeout: float = 10.0) -> bool:
        """Wait for the thread to end (tests).  True when none runs (nor is still ending)."""
        end = time.monotonic() + timeout
        while True:
            with self._lock:
                thread = self._thread or self._started
            if thread is not None:
                thread.join(max(0.01, end - time.monotonic()))
            with self._lock:
                if self._thread is None and (self._started is None or not self._started.is_alive()):
                    return True
            if time.monotonic() >= end:
                return False

    def waiting(self) -> int:
        with self._lock:
            return len(self._queue)

    # ── the thread ───────────────────────────────────────────────────────

    def _room(self) -> bool:
        now = self._clock()
        while self._starts and now - self._starts[0] >= HOUR:
            self._starts.popleft()
        return len(self._starts) < self._hourly

    def _run(self) -> None:
        try:
            while True:
                with self._lock:
                    if not self._queue:
                        self._thread = None              # (in the lock: an ``ask`` + ``pump`` now starts another)
                        return
                    if not self._room():
                        now = self._clock()
                        if now - self._capped >= HOUR:
                            self._capped = now
                            logger.info("PRM: 找平台号: %d short link(s) asked this hour: %d wait for the next",
                                        self._hourly, len(self._queue))
                        self._thread = None
                        return
                    key = self._queue.popleft()
                    if key in self._memo:
                        self._waiting.pop(key, None)
                        continue
                    self._starts.append(self._clock())
                found, outcome = self.resolve(key)
                with self._lock:
                    self._memo.pop(key, None)
                    self._memo[key] = found
                    while len(self._memo) > MEMO_KEPT:
                        self._memo.popitem(last=False)
                    tokens = self._waiting.pop(key, [])
                logger.info("PRM: 找平台号: a short link (%s) was asked where it goes: %s", urlsplit(key).hostname,
                            outcome)
                for token in tokens if found else []:
                    try:
                        self._on_found(token, found)
                    except Exception:
                        logger.exception("PRM: 找平台号: a short link's id could not be kept")
        except Exception:
            logger.exception("PRM: 找平台号: the short-link thread failed")
        finally:
            with self._lock:
                if self._thread is threading.current_thread():
                    self._thread = None

    def _open(self, url: str):
        """One request to ``url`` (``base`` in its place for tests), its redirects not followed: the response."""
        parts = urlsplit(url)
        if self._base is not None:
            parts = parts._replace(scheme=self._base.scheme, netloc=self._base.netloc)
        opener = urllib.request.OpenerDirector()
        opener.addheaders = []                       # (no header of ours but the User-Agent)
        if parts.scheme == "https":
            opener.add_handler(urllib.request.HTTPSHandler(context=ssl.create_default_context()))
        else:                                         # (only a test's ``base``)
            opener.add_handler(urllib.request.HTTPHandler())
        request = urllib.request.Request(urlunsplit(parts), headers={"User-Agent": USER_AGENT}, method="GET")
        self.requests += 1
        return opener.open(request, timeout=self._timeout)

    def resolve(self, url: str) -> tuple:
        """``(id, outcome)`` of one short link: its id ("" for none) and the outcome class (a log line's words)."""
        current = _key(url)
        for _ in range(HOPS):
            if not current or urlsplit(current).hostname not in self._hosts:
                return "", ELSEWHERE
            try:
                response = self._open(current)
            except (socket.timeout, TimeoutError):
                return "", TIMEOUT
            except urllib.error.URLError as e:
                return "", TIMEOUT if isinstance(e.reason, (socket.timeout, TimeoutError)) else ERROR
            except (OSError, ValueError, http.client.HTTPException):
                return "", ERROR
            try:
                status = int(getattr(response, "status", 0) or response.getcode() or 0)
                location = str(response.headers.get("Location") or "").strip()
            finally:
                try:
                    response.close()
                except Exception:
                    pass
            if status not in REDIRECTS or not location:
                return "", NOT_PROFILE
            target = urljoin(current, location)
            profile = profile_links.classify(target)
            if profile is not None and profile["platform"] == profile_links.XHS and not profile["short"]:
                return (profile["id"], PROFILE) if profile.get("id") else ("", NO_ID)
            nested = profile_links.page_profile_id(target)
            if nested:
                return nested, PROFILE
            current = _key(target)
        return "", TOO_MANY
