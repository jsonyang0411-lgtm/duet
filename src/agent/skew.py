"""How old is a line of the operator's, when this computer's clock and WeChat's may not agree?  (S3; the rule of H5, made safe.)

The door refuses to carry out a line of the operator's that is more than ``STALE_SEC`` (10 minutes) old, so a 「执行」 typed
yesterday is not run when the door comes back.  A line's own time (``at``) is WeChat's; "now" is this computer's, which can be
hours off (a PC three hours ahead has been seen).  So the difference between the two clocks is MEASURED, not assumed.

THE RULE.  (1) Every event a long poll returned after it had really waited (it was asked to wait, and it answered only after at
least ``FRESH_WAIT_SEC``: the event happened during the wait) gives a sample ``local_now - event.at``; the last ``KEEP`` samples
are kept (in memory only: a restart starts without) and the OFFSET between the two clocks is their MINIMUM (the sample with the
least delay); when there is no sample yet, a read of the operator's chat that a fresh event of that chat triggered takes it from
the newest line it found; a line's age is ``(local_now - offset) - line.at`` and a line older than ``STALE_SEC`` is refused.
(2) While there is no offset (the door has just started and only a backlog was read) the plain comparison ``local_now - line.at``
stands, but only what is clearly in order is carried out: a line at most ``STALE_SEC`` old (and not dated more than
``FUTURE_SLOP_SEC`` ahead of this clock) counts as fresh; a line older than that AND older than the door's own start (by this
clock) is refused as too old (nothing of it is carried out); a line that looks old but is not older than the door's own start (the
two clocks disagree, or the door was away for a moment) or is dated ahead of this clock is IN DOUBT: an approval among them
(``Proposals``' grammar: 执行 / 取消 / 看 / 已处理 with a number) is NOT carried out and the operator is told to send it again,
plain talk is answered.  In doubt, never execute.

The offset can only be too big (a delay is never negative), by the delay of the freshest of the last 20 events: seconds, against
ten minutes of slack.  Nothing is saved, nothing is logged but counts.
"""

from __future__ import annotations

from typing import Any, List, Optional

KEEP = 20
FRESH_WAIT_SEC = 1.0
STALE_SEC = 600.0
FUTURE_SLOP_SEC = 120.0
FRESH, DOUBT, OLD = "fresh", "doubt", "old"


def _num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and abs(value) != float("inf")


class Skew:
    def __init__(self, started: float) -> None:
        self.started = started                      # this clock's time when the door started
        self.samples: List[float] = []

    def begin(self, started: float) -> None:
        self.started = started

    def add(self, value: float) -> None:
        if _num(value):
            self.samples = (self.samples + [float(value)])[-KEEP:]

    def sample(self, events: Any, now: float) -> int:
        """Samples from the events of a poll that really waited; how many were taken."""
        before = len(self.samples)
        for e in events or ():
            if isinstance(e, dict) and _num(e.get("at")):
                self.add(now - float(e["at"]))
        return len(self.samples) - before

    def offset(self) -> Optional[float]:
        return min(self.samples) if self.samples else None

    def verdict(self, at: Any, now: float) -> str:
        """``FRESH`` (carry it out), ``DOUBT`` (talk is answered, an approval is not) or ``OLD`` (nothing is carried out)."""
        if not _num(at):
            return OLD
        offset = self.offset()
        if offset is not None:
            return OLD if (now - offset) - float(at) > STALE_SEC else FRESH
        plain = now - float(at)
        if -FUTURE_SLOP_SEC <= plain <= STALE_SEC:
            return FRESH
        if plain > STALE_SEC and float(at) < self.started - STALE_SEC:
            return OLD
        return DOUBT
