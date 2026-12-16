"""Run metrics of the agent (P9): one line of NUMBERS per finished session, and what a day of them adds up to.

``<agent_home>/metrics.jsonl`` (0600) gets one JSON line when a session of the WeChat door ends: a look at a chat, at a
parcel's news, at a submission of the picking site, or a turn of the operator's own session that went to the model.

What a line may hold is fixed by ``FIELDS`` and by the TYPE of each field, and by nothing a caller passes:

* ``ts``                 the wall clock, epoch seconds (a number);
* ``source``             one of ``SOURCES``; ``outcome`` one of ``OUTCOMES`` (anything else: the line is not written);
* ``steps``              round trips to the model in this turn;  ``seconds``: how long the whole unit took;
* ``tokens_in`` / ``tokens_out`` / ``cache_read`` / ``cache_write``   the provider's usage, summed over the turn
  (``tokens_in`` already contains the cached part, as ``llm.py`` reports it);
* ``quiet_deferred``     a reply of this session was put off by the quiet hours;
* ``scrub_fallback``     a line of the model's words looked like a card or an approval and was taken out (P11: among
  other words it just goes; when little or nothing is left, code's own list of the open cards stands in);
* ``concurrency_peak``   the most sessions that were in flight at once while this one ran;
* ``settle_wait_sec``    (P10, a look at a chat) from the first new event of the burst to the end of its quiet time;
* ``queue_wait_sec``     (P10, a look at a chat) from the end of the quiet time to the moment a worker started the look;
* ``prefetch_sec``       (P10, a look at a chat) how long the read-only prefetch of the chat and the dossiers took (it is
  part of ``seconds`` too);
* ``route``              (P13, a look at a chat) one of ``ROUTES``: ``fast`` (closed on the fast track), ``deep`` (routed deep),
  ``escalated`` (began fast, ended deep: ``router.py``), "" (not routed: another source, or the router off).

A line written before P10 has no wait fields, one written before P13 no ``route``: it is read with 0.0 / "" for them and is
still a line of ours (never "foreign").  So a line is numbers, two booleans and three words out of closed lists.  There is no free text in it and no way to put
one there: no chat line, no chat name, no creator, no order number, no file name, no reference of a chat.  ``record``
takes each value by keyword and coerces it (a string is never parsed: it becomes 0 / False); a count is capped below ten
digits, so even a number someone passed by mistake cannot be a phone number.  What is read back goes through the same
filter, and the pruning rewrites the file through it too.

Never in the way: every function here swallows its own failures (a full disk, a file somebody locked, a settings object
of a test without a home) and the caller's work goes on.  Thread safe: one lock around every append, read and rewrite;
an append is ONE ``os.write`` on a descriptor opened ``O_APPEND``.

Definitions the summaries use (``summarize``):

* ``total``         the sessions that finished: every line but ``rate_requeued`` (that look is made again and counted then);
* ``avg_steps``     mean of ``steps`` over those;
* ``p50_seconds`` / ``p95_seconds``   nearest rank over their ``seconds``: the value at position ``ceil(p / 100 * n)`` of the
  sorted list (so P50 of 1, 2, 3, 4 is 2, and P95 of twenty values is the nineteenth);
* ``auto_rate``     ``auto_done / (auto_done + card)``: of what needed a write, the share code closed without a card
  (None while there was neither);
* ``cache_hit``     ``cache_read / tokens_in`` over ALL lines (None while no token was counted);
* ``concurrency_peak``  the largest of the lines; ``quiet_deferred`` / ``scrub_fallback`` / ``rate_requeued`` / ``errors``: counts;
* ``p50_settle_wait`` / ``p50_queue_wait`` / ``p50_prefetch``   nearest-rank P50 of the three waits over the finished looks at a
  chat (``source == "look"``) written with the wait fields (None while there is none);
* ``routes``        (P13) how many finished looks were ``fast`` / ``deep`` / ``escalated``.
"""

from __future__ import annotations

import json
import math
import os
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from . import settings as settings_mod

FILE = "metrics.jsonl"
SOURCES = ("operator", "look", "ships", "sites")
AUTO_DONE, CARD, NOOP, ERROR, RATE_REQUEUED = "auto_done", "card", "noop", "error", "rate_requeued"
OUTCOMES = (AUTO_DONE, CARD, NOOP, ERROR, RATE_REQUEUED)
COUNTS = ("steps", "tokens_in", "tokens_out", "cache_read", "cache_write")
FLAGS = ("quiet_deferred", "scrub_fallback")
WAITS = ("settle_wait_sec", "queue_wait_sec", "prefetch_sec")                   # (P10: where a look's time went before the model)
LEGACY_FIELDS = ("ts", "source", "steps", "seconds", "tokens_in", "tokens_out", "cache_read", "cache_write", "outcome",
                 "quiet_deferred", "scrub_fallback", "concurrency_peak")        # (a line as written before P10)
P10_FIELDS = LEGACY_FIELDS + WAITS                                              # (a line as written from P10 to P12)
ROUTES = ("", "fast", "deep", "escalated")                                      # (P13: the track of a look, router.py)
FIELDS = P10_FIELDS + ("route",)
ERAS = (FIELDS, P10_FIELDS, LEGACY_FIELDS)                                       # (the shapes a line of ours has had, newest first)
COUNT_MAX = 10 ** 9 - 1                 # nine digits at most: no count can ever look like a phone number
SECONDS_MAX = 7 * 86400.0
PEAK_MAX = 10 ** 4
PRUNE_EVERY_SEC = 3600.0                # the file is looked through for old lines at most this often (per process)
USAGE_KEYS = (("in", "tokens_in"), ("out", "tokens_out"), ("cache_read", "cache_read"), ("cache_write", "cache_write"))

_LOCK = threading.Lock()
_pruned: Dict[str, float] = {}          # path -> the monotonic time it was last looked through


# ── one line: numbers only ──
def _real(value: Any) -> Optional[float]:
    """A finite number that IS a number (never a string, never a bool), else None."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def _count(value: Any, most: int = COUNT_MAX) -> int:
    number = _real(value)
    return 0 if number is None else int(min(max(number, 0.0), float(most)))


def _row(values: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The line these values make, field by field through its type; None when it names no known source or outcome or has
    no time.  Whatever else ``values`` holds is not looked at."""
    ts = _real(values.get("ts"))
    source, outcome = values.get("source"), values.get("outcome")
    if ts is None or ts <= 0 or not isinstance(source, str) or source not in SOURCES \
            or not isinstance(outcome, str) or outcome not in OUTCOMES:
        return None
    seconds = _real(values.get("seconds"))
    row: Dict[str, Any] = {"ts": round(ts, 3), "source": SOURCES[SOURCES.index(source)]}
    row["steps"] = _count(values.get("steps"))
    row["seconds"] = round(min(max(seconds or 0.0, 0.0), SECONDS_MAX), 2)
    for name in COUNTS[1:]:
        row[name] = _count(values.get(name))
    row["outcome"] = OUTCOMES[OUTCOMES.index(outcome)]
    for name in FLAGS:
        row[name] = values.get(name) is True
    row["concurrency_peak"] = max(1, _count(values.get("concurrency_peak"), PEAK_MAX))
    for name in WAITS:                                       # (P10: absent in a line of before: 0.0)
        row[name] = _seconds(values.get(name))
    route = values.get("route")                              # (P13: absent in a line of before, or not one of ours: "")
    row["route"] = ROUTES[ROUTES.index(route)] if isinstance(route, str) and route in ROUTES else ""
    return {name: row[name] for name in FIELDS}


def _seconds(value: Any) -> float:
    return round(min(max(_real(value) or 0.0, 0.0), SECONDS_MAX), 2)


def _legacy(obj: Dict[str, Any], row: Dict[str, Any]) -> bool:
    """Is ``obj`` a line as written before P10 (no wait field at all), whose own fields are exactly ``row``'s?"""
    return not any(name in obj for name in WAITS) and all(row[name] == 0.0 for name in WAITS) and _before_p13(obj, row)


def _before_p13(obj: Dict[str, Any], row: Dict[str, Any]) -> bool:
    """Is ``obj`` a line as written before P13 (no ``route``), read as not routed?"""
    return "route" not in obj and row["route"] == ""


def _as_written(obj: Dict[str, Any], row: Dict[str, Any], line: bytes) -> bool:
    """Is ``line`` exactly ``row`` in one of the shapes a line of ours has had (``ERAS``)?"""
    if _dump(row) == line:
        return True
    if _before_p13(obj, row) and _dump({k: row[k] for k in P10_FIELDS}) == line:
        return True
    return _legacy(obj, row) and _dump({k: row[k] for k in LEGACY_FIELDS}) == line


def blank() -> Dict[str, int]:
    """The counters of one turn (``loop.Session.stats``): all zero."""
    return {name: 0 for name in COUNTS}


def add_usage(stats: Dict[str, int], usage: Any) -> None:
    """One more round trip to the model, with the usage its reply carried (``llm.Reply.usage``)."""
    stats["steps"] = _count(stats.get("steps")) + 1
    if not isinstance(usage, dict):
        return
    for key, name in USAGE_KEYS:
        stats[name] = _count(_count(stats.get(name)) + _count(usage.get(key)))


# ── the file ──
def path_of(settings: Any) -> Optional[Path]:
    home = getattr(settings, "agent_home", None)
    if not isinstance(home, (str, Path)) or not str(home).strip():
        return None
    return Path(home) / FILE


def _keep_days(settings: Any) -> int:
    days = getattr(settings, "keep_days", None)
    if isinstance(days, bool) or not isinstance(days, int) or days < 1:
        return int(settings_mod.DEFAULTS["keep_days"])
    return days


def _scan(path: Path) -> Tuple[List[Dict[str, Any]], int]:
    """``(the lines of ours, how many lines are not exactly one of ours)``: every line goes through ``_row``; a broken line,
    a foreign one, or one that carries anything more than its fields counts in the second.  Lock held by the caller."""
    rows: List[Dict[str, Any]] = []
    foreign = 0
    try:
        with open(str(path), "rb") as f:
            for raw in f:
                if not raw.strip():
                    continue
                try:
                    obj = json.loads(raw.decode("utf-8"))
                except ValueError:
                    obj = None
                row = _row(obj) if isinstance(obj, dict) else None
                if row is None:
                    foreign += 1
                    continue
                rows.append(row)
                line = raw.rstrip(b"\r\n") + b"\n"
                if not _as_written(obj, row, line):
                    foreign += 1                                     # (kept, but only its own fields: the rewrite drops the rest)
    except OSError:
        return [], 0
    return rows, foreign


def _load(path: Path) -> List[Dict[str, Any]]:
    return _scan(path)[0]


def _dump(row: Dict[str, Any]) -> bytes:
    return (json.dumps(row, ensure_ascii=True, separators=(",", ":")) + "\n").encode("ascii")


def _prune(path: Path, cutoff: float) -> int:
    """Rewrite the file without the lines older than ``cutoff`` and without anything that is not a line of ours (a line
    somebody edited keeps its own fields only).  How many lines went or were cleaned; the file is left as it was when
    there is nothing to do.  Lock held by the caller."""
    rows, foreign = _scan(path)
    kept = [r for r in rows if r["ts"] >= cutoff]
    if len(kept) == len(rows) and not foreign:
        return 0
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            for row in kept:
                f.write(_dump(row))
        os.replace(str(tmp), str(path))
    except OSError:
        try:
            os.unlink(str(tmp))
        except OSError:
            pass
        raise
    _private(path)
    return len(rows) - len(kept) + foreign


def _private(path: Path) -> None:
    try:
        os.chmod(str(path), 0o600)
    except OSError:
        pass


def prune(settings: Any, now: Optional[float] = None) -> int:
    """Drop the lines older than ``settings.keep_days`` now (and whatever is not a line of ours).  How many went; 0 when
    there was nothing to do or it could not be done."""
    path = path_of(settings)
    if path is None:
        return 0
    cutoff = (time.time() if now is None else float(now)) - _keep_days(settings) * 86400
    try:
        with _LOCK:
            _pruned[str(path)] = time.monotonic()
            return _prune(path, cutoff) if path.is_file() else 0
    except Exception:
        return 0


def record(settings: Any, source: Any, outcome: Any, *, steps: Any = 0, seconds: Any = 0.0, tokens_in: Any = 0,
           tokens_out: Any = 0, cache_read: Any = 0, cache_write: Any = 0, quiet_deferred: Any = False,
           scrub_fallback: Any = False, concurrency_peak: Any = 1, settle_wait_sec: Any = 0.0, queue_wait_sec: Any = 0.0,
           prefetch_sec: Any = 0.0, route: Any = "", now: Optional[float] = None) -> Optional[Dict[str, Any]]:
    """Append the line of one finished session.  The line as written, or None when nothing was (an unknown source or
    outcome, no home to write to, a disk that refused).  Never raises."""
    try:
        row = _row({"ts": time.time() if now is None else now, "source": source, "outcome": outcome, "steps": steps,
                    "seconds": seconds, "tokens_in": tokens_in, "tokens_out": tokens_out, "cache_read": cache_read,
                    "cache_write": cache_write, "quiet_deferred": quiet_deferred, "scrub_fallback": scrub_fallback,
                    "concurrency_peak": concurrency_peak, "settle_wait_sec": settle_wait_sec,
                    "queue_wait_sec": queue_wait_sec, "prefetch_sec": prefetch_sec, "route": route})
        path = path_of(settings)
        if row is None or path is None:
            return None
        data = _dump(row)
        with _LOCK:
            path.parent.mkdir(parents=True, exist_ok=True)
            last = _pruned.get(str(path))
            if last is None or time.monotonic() - last >= PRUNE_EVERY_SEC:
                _pruned[str(path)] = time.monotonic()
                try:
                    if path.is_file():
                        _prune(path, row["ts"] - _keep_days(settings) * 86400)
                except Exception:
                    pass                                             # (old lines stay one more hour: the new one is still written)
            fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            try:
                os.write(fd, data)
            finally:
                os.close(fd)
            _private(path)
        return row
    except Exception:
        return None


def read(settings: Any, since: Optional[float] = None, until: Optional[float] = None) -> List[Dict[str, Any]]:
    """The lines with ``since <= ts < until`` (either may be None), oldest first as written.  Never raises."""
    path = path_of(settings)
    if path is None:
        return []
    try:
        with _LOCK:
            rows = _load(path)
    except Exception:
        return []
    return [r for r in rows if (since is None or r["ts"] >= since) and (until is None or r["ts"] < until)]


# ── what they add up to ──
def percentile(values: Iterable[float], p: float) -> Optional[float]:
    """Nearest rank: the value at position ``ceil(p / 100 * n)`` (from 1) of the sorted values; None for no values."""
    ordered = sorted(float(v) for v in values)
    if not ordered:
        return None
    rank = int(math.ceil(min(max(float(p), 0.0), 100.0) / 100.0 * len(ordered)))
    return ordered[min(max(rank, 1), len(ordered)) - 1]


def summarize(rows: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
    """The figures of these lines (the module's head says how each is counted)."""
    rows = [r for r in (_row(r) if isinstance(r, dict) else None for r in rows) if r is not None]
    done = [r for r in rows if r["outcome"] != RATE_REQUEUED]
    outcomes = {name: sum(1 for r in rows if r["outcome"] == name) for name in OUTCOMES}
    sums = {name: sum(r[name] for r in rows) for name in COUNTS[1:]}
    closed = outcomes[AUTO_DONE] + outcomes[CARD]
    seconds = [r["seconds"] for r in done]
    timed = [r for r in done if r["source"] == "look" and any(r[name] > 0 for name in WAITS)]   # (a line of before P10 has none)
    return {
        "total": len(done),
        "sources": {name: sum(1 for r in done if r["source"] == name) for name in SOURCES},
        "outcomes": outcomes,
        "avg_steps": round(sum(r["steps"] for r in done) / len(done), 2) if done else None,
        "p50_seconds": percentile(seconds, 50),
        "p95_seconds": percentile(seconds, 95),
        "concurrency_peak": max([r["concurrency_peak"] for r in rows], default=0),
        "auto_done": outcomes[AUTO_DONE],
        "cards": outcomes[CARD],
        "auto_rate": round(outcomes[AUTO_DONE] / closed, 4) if closed else None,
        "cache_hit": round(min(sums["cache_read"] / sums["tokens_in"], 1.0), 4) if sums["tokens_in"] else None,
        "quiet_deferred": sum(1 for r in rows if r["quiet_deferred"]),
        "rate_requeued": outcomes[RATE_REQUEUED],
        "scrub_fallback": sum(1 for r in rows if r["scrub_fallback"]),
        "errors": outcomes[ERROR],
        "p50_settle_wait": percentile([r["settle_wait_sec"] for r in timed], 50),
        "p50_queue_wait": percentile([r["queue_wait_sec"] for r in timed], 50),
        "p50_prefetch": percentile([r["prefetch_sec"] for r in timed], 50),
        "routes": {name: sum(1 for r in done if r["route"] == name) for name in ROUTES if name},
        **sums,
    }


def day_bounds(now: float) -> Tuple[float, float]:
    """``(start, end)`` of the local calendar day ``now`` is in (a day of 23 or 25 hours is still one day)."""
    t = time.localtime(now)
    start = time.mktime((t.tm_year, t.tm_mon, t.tm_mday, 0, 0, 0, 0, 0, -1))
    end = time.mktime((t.tm_year, t.tm_mon, t.tm_mday + 1, 0, 0, 0, 0, 0, -1))
    return start, end


def summarize_day(settings: Any, now: Optional[float] = None) -> Dict[str, Any]:
    """Today's figures (the local calendar day of ``now``)."""
    try:
        start, end = day_bounds(time.time() if now is None else float(now))
        return summarize(read(settings, start, end))
    except Exception:
        return summarize([])


def summarize_recent(settings: Any, hours: float = 24.0, now: Optional[float] = None) -> Dict[str, Any]:
    """The figures of the last ``hours`` hours up to ``now``."""
    try:
        end = time.time() if now is None else float(now)
        span = _real(hours)
        return summarize(read(settings, end - max(span or 0.0, 0.0) * 3600, None))
    except Exception:
        return summarize([])


def _pct(share: Optional[float]) -> str:
    return "—" if share is None else f"{round(share * 100)}%"


def _num(value: Optional[float]) -> str:
    return "—" if value is None else f"{value:.1f}"


def status_line(summary: Dict[str, Any], scheduled: int = 0) -> str:
    """The one line 「自动状态」 ends with.  ``scheduled``: the sends waiting for their time right now (the door counts them)."""
    queue = summary.get("p50_queue_wait")
    routes = summary.get("routes") if isinstance(summary.get("routes"), dict) else {}
    fast, up = _count(routes.get("fast")), _count(routes.get("escalated"))
    return (f"今日指标：处理 {summary['total']} 次｜均 {_num(summary['avg_steps'])} 步｜P50 {_num(summary['p50_seconds'])} 秒"
            f"｜自动闭环 {_pct(summary['auto_rate'])}｜缓存命中 {_pct(summary['cache_hit'])}"
            f"｜静默顺延 {summary['quiet_deferred']} 次｜待发定时 {_count(scheduled)} 条"
            + (f"｜排队P50 {_num(queue)} 秒" if _real(queue) is not None else "")
            + (f"｜快速处理 {fast} 次" + (f"（转完整 {up} 次）" if up else "") if fast or up else ""))


# ── while a session runs ──
class Gauge:
    """How many sessions are in flight, and for each the most that were at once while it was (``enter`` / ``leave``)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._live: Dict[int, int] = {}
        self._next = 0

    def enter(self) -> int:
        with self._lock:
            self._next += 1
            self._live[self._next] = 0
            now = len(self._live)
            for token, peak in self._live.items():
                if peak < now:
                    self._live[token] = now
            return self._next

    def leave(self, token: int) -> int:
        with self._lock:
            return max(1, self._live.pop(token, 1))

    def active(self) -> int:
        with self._lock:
            return len(self._live)


class Meter:
    """What the door notes about ONE unit of its work while it runs (a look, a parcel, a submission, a turn of the
    operator's): the counters of the session's turn (``took``), how it ended (``outcome``) and two flags.  ``close``
    writes the line when a session really ran (a unit that ended before any model call leaves none).  The slots are all
    there is: nothing of a chat can be hung on it."""

    __slots__ = ("source", "outcome", "quiet_deferred", "scrub_fallback", "settle_wait_sec", "queue_wait_sec", "prefetch_sec",
                 "route", "ran", "stats", "_gauge", "_token", "_clock", "_started", "_closed")

    def __init__(self, source: str, gauge: Optional[Gauge] = None, clock: Callable[[], float] = time.monotonic) -> None:
        self.source, self.outcome = source, NOOP
        self.quiet_deferred = self.scrub_fallback = self.ran = self._closed = False
        self.settle_wait_sec = self.queue_wait_sec = self.prefetch_sec = 0.0
        self.route = ""
        self.stats: Dict[str, int] = blank()
        self._gauge, self._clock = gauge, clock
        self._token = gauge.enter() if gauge is not None else 0
        self._started = self._now()

    def _now(self) -> float:
        try:
            return float(self._clock())
        except Exception:
            return 0.0

    def took(self, stats: Any, add: bool = False) -> None:
        """A session's turn is over (however it ended): its counters are copied (the session may go on to another turn).
        ``add`` (P13: the deep session of an escalated look): added to what an earlier session of this unit took."""
        before = self.stats if add and self.ran else blank()
        self.ran = True
        now = {name: _count(stats.get(name)) for name in COUNTS} if isinstance(stats, dict) else blank()
        self.stats = {name: _count(before.get(name, 0) + now[name]) for name in COUNTS}

    def close(self, settings: Any, now: Optional[float] = None) -> Optional[Dict[str, Any]]:
        """Leave the gauge and write the line (once).  Never raises."""
        if self._closed:
            return None
        self._closed = True
        try:
            peak = self._gauge.leave(self._token) if self._gauge is not None else 1
            if not self.ran:
                return None
            return record(settings, self.source, self.outcome, seconds=self._now() - self._started,
                          quiet_deferred=self.quiet_deferred, scrub_fallback=self.scrub_fallback, concurrency_peak=peak,
                          settle_wait_sec=self.settle_wait_sec, queue_wait_sec=self.queue_wait_sec,
                          prefetch_sec=self.prefetch_sec, route=self.route, now=now, **self.stats)
        except Exception:
            return None
