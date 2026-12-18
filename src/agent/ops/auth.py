"""Who may use the console (P14).

* Only from this machine, the home network or Tailscale (``peer_ok``): loopback, 10/8, 172.16/12, 192.168/16, 100.64.0.0/10,
  IPv6 loopback and fc00::/7.  Anything else gets a 403 before a byte of the page.
* A login is the console's token (``<agent home>/ops_token``, 0600, made on first use; ``python -X utf8 -m src.agent.ops
  --token`` prints it on this machine), or a one-time link the operator asks for in WeChat (「工作台」: valid ten minutes,
  once).  It gives a session cookie: ``v1.<expiry>.<session id>.<HMAC>`` signed with ``<agent home>/ops_secret`` (0600),
  HttpOnly, SameSite=Strict, Path=/ops/ (Secure when the page came over https).  ``rotate`` makes both files new: every
  session ends.
* Every form carries a CSRF token bound to the session (an HMAC of its id), and a POST whose ``Origin`` names another host
  is refused.
* Failed logins are limited (``FAIL_LIMIT`` in ``FAIL_WINDOW_SEC`` per address, ``FAIL_LIMIT_ALL`` for everyone together,
  because a reverse proxy makes every visitor one address).  Nothing about a token, a cookie or an address is logged.

Standard library only.
"""

from __future__ import annotations

import collections
import hashlib
import hmac
import os
import re
import secrets
import threading
import time
from pathlib import Path
from typing import Any, Callable, Deque, Dict, Optional, Tuple

from ..settings import ops_address_ok

TOKEN_FILE = "ops_token"
SECRET_FILE = "ops_secret"
COOKIE = "webot_ops"
ONCE_SEC = 600.0                     # a one-time login link lasts this long
ONCE_KEPT = 20
FAIL_LIMIT = 10                      # failed logins per address in the window
FAIL_LIMIT_ALL = 30                  # ... and for every address together
FAIL_WINDOW_SEC = 900.0
_SECRET_SHAPE = re.compile(r"^[A-Za-z0-9_-]{32,128}$")


def peer_ok(ip: Any) -> bool:
    """May a connection from ``ip`` see the console at all?  This machine, the home network, Tailscale; nothing else
    (``settings.OPS_NETWORKS``)."""
    return ops_address_ok(ip)


def _write_private(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".new")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as f:
        f.write(text + "\n")
    try:
        os.chmod(str(tmp), 0o600)
    except OSError:
        pass
    os.replace(str(tmp), str(path))


def load_or_make(path: Path, fresh: bool = False) -> str:
    """The secret in ``path`` (made, 0600, when it is missing, not one, or ``fresh``)."""
    if not fresh:
        try:
            value = path.read_text(encoding="ascii").strip()
            if _SECRET_SHAPE.match(value):
                return value
        except (OSError, UnicodeError):
            pass
    value = secrets.token_urlsafe(32)
    _write_private(path, value)
    return value


def _digest(text: str) -> bytes:
    return hashlib.sha256(text.encode("utf-8", "replace")).digest()


class Auth:
    def __init__(self, agent_home: Any, clock: Callable[[], float] = time.time) -> None:
        self.token_path = Path(agent_home) / TOKEN_FILE
        self.secret_path = Path(agent_home) / SECRET_FILE
        self._clock = clock
        self._lock = threading.Lock()
        self._once: Dict[str, float] = {}                       # one-time code -> when it ends
        self._revoked: Dict[str, float] = {}                    # session id -> when it would have ended
        self._fails: Dict[str, Deque[float]] = {}
        self._token = load_or_make(self.token_path)
        self._key = load_or_make(self.secret_path).encode("ascii")

    def token(self) -> str:
        """The token itself (the CLI prints it on this machine; never logged, never sent)."""
        return self._token

    def rotate(self) -> str:
        """A new token and a new secret: every session and every one-time link ends."""
        with self._lock:
            self._token = load_or_make(self.token_path, fresh=True)
            self._key = load_or_make(self.secret_path, fresh=True).encode("ascii")
            self._once.clear()
            self._revoked.clear()
            return self._token

    def _mac(self, text: str, n: int = 32) -> str:
        return hmac.new(self._key, text.encode("utf-8"), hashlib.sha256).hexdigest()[:n]

    # ── logging in ──
    def token_ok(self, presented: Any) -> bool:
        """Constant time, whatever is presented (also nothing)."""
        given = presented if isinstance(presented, str) else ""
        return hmac.compare_digest(_digest(given), _digest(self._token)) and bool(given)

    def new_once(self) -> str:
        """A one-time login code (for the link the operator asks for in WeChat)."""
        now = self._clock()
        code = secrets.token_urlsafe(24)
        with self._lock:
            self._once = {c: end for c, end in self._once.items() if end > now}
            while len(self._once) >= ONCE_KEPT:
                self._once.pop(next(iter(self._once)))
            self._once[code] = now + ONCE_SEC
        return code

    def use_once(self, code: Any) -> bool:
        """True (and the code is spent) when ``code`` is a live one-time code."""
        if not isinstance(code, str) or not code or len(code) > 64:
            return False
        with self._lock:
            end = self._once.pop(code, None)
        return end is not None and end > self._clock()

    def blocked(self, key: str) -> bool:
        """Too many failed logins lately (from ``key``, or from everyone)."""
        now = self._clock()
        with self._lock:
            mine = self._trim(key, now)
            every = self._trim("*", now)
            return len(mine) >= FAIL_LIMIT or len(every) >= FAIL_LIMIT_ALL

    def failed(self, key: str) -> None:
        now = self._clock()
        with self._lock:
            for k in (key, "*"):
                self._trim(k, now).append(now)
            if len(self._fails) > 2000:                           # (a flood of addresses: the oldest forgotten, never everyone at once)
                for k in list(self._fails)[:1000]:
                    if k != "*":
                        self._fails.pop(k, None)

    def _trim(self, key: str, now: float) -> Deque[float]:
        times = self._fails.setdefault(key, collections.deque())
        while times and times[0] <= now - FAIL_WINDOW_SEC:
            times.popleft()
        return times

    # ── sessions ──
    def new_session(self, hours: float) -> Tuple[str, str]:
        """``(cookie value, session id)`` of a new login lasting ``hours``."""
        expires = int(self._clock() + float(hours) * 3600.0)
        sid = secrets.token_hex(12)
        body = f"v1.{expires}.{sid}"
        return f"{body}.{self._mac('session:' + body)}", sid

    def session(self, value: Any) -> Optional[str]:
        """The session id of a cookie value that is ours, unexpired and not logged out; else None."""
        parts = value.split(".") if isinstance(value, str) and len(value) <= 200 else []
        if len(parts) != 4 or parts[0] != "v1" or not parts[1].isdigit() or len(parts[1]) > 12 \
                or not re.match(r"^[0-9a-f]{24}$", parts[2]):
            return None
        body = ".".join(parts[:3])
        if not hmac.compare_digest(parts[3], self._mac("session:" + body)):
            return None
        now = self._clock()
        if int(parts[1]) < now or int(parts[1]) > now + 8 * 86400:
            return None
        with self._lock:
            self._revoked = {s: end for s, end in self._revoked.items() if end > now}
            if parts[2] in self._revoked:
                return None
        return parts[2]

    def revoke(self, value: Any) -> None:
        sid = self.session(value)
        if sid is not None:
            with self._lock:
                self._revoked[sid] = float(value.split(".")[1])

    def csrf(self, sid: str) -> str:
        return self._mac("csrf:" + sid)

    def csrf_ok(self, sid: Optional[str], presented: Any) -> bool:
        return bool(sid) and isinstance(presented, str) and hmac.compare_digest(presented, self.csrf(sid))
