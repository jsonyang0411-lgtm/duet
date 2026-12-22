"""How many looks the WeChat door may start in an hour (a look is a model run, and a model run costs money).

Two rolling windows of one hour, kept as the wall-clock times of the looks that STARTED (saved with ``watch.json``, so a restart
does not give a fresh allowance):

* ``LOOKS_PER_HOUR`` looks in all: first looks, normal looks and the looks for a parcel that left (``ships``) together; the
  operator's own turns are not counted.  Both limits are configurable under ``agent``.
* ``FIRST_LOOKS_PER_HOUR`` of them may be first looks (a chat nobody has looked at before).

A chat that is due while there is no room waits (the oldest first, a first look of a private chat before one of a group: the door
asks in that order) and is looked at when a place falls out of the window; ``wait`` says how long that is, and which allowance.  A time in the future (the clock was set back) counts
as now, so a wrong clock holds the door back for an hour at most.
"""

from __future__ import annotations

from typing import List, Tuple

from .settings import DEFAULTS

LOOKS_PER_HOUR = DEFAULTS["looks_per_hour"]
FIRST_LOOKS_PER_HOUR = DEFAULTS["first_looks_per_hour"]
WINDOW_SEC = 3600.0
TOLD_EVERY_SEC = 3600.0
ALL, FIRSTS = "all", "first"        # which allowance is used up


class Pace:
    def __init__(self, state: dict, settings=None) -> None:
        self.limit = getattr(settings, "looks_per_hour", LOOKS_PER_HOUR)
        self.first_limit = getattr(settings, "first_looks_per_hour", FIRST_LOOKS_PER_HOUR)
        self.state = state
        self.told_at: dict = {}                     # (memory only) when the operator was last told that an allowance (``ALL`` / ``FIRSTS``) is used up

    def _live(self, key: str, now: float) -> List[float]:
        kept = [min(float(t), now) for t in self.state[key] if now - float(t) < WINDOW_SEC]
        self.state[key] = kept
        return kept

    def wait(self, first: bool, now: float) -> Tuple[float, str]:
        """``(0.0, "")`` when a look (a first look when ``first``) may start now; else ``(seconds until it may, which allowance)``."""
        looks, firsts = self._live("looks", now), self._live("firsts", now)
        free, why = 0.0, ""
        if len(looks) >= self.limit:
            free, why = looks[-self.limit] + WINDOW_SEC - now, ALL
        if first and len(firsts) >= self.first_limit:
            slot = firsts[-self.first_limit] + WINDOW_SEC - now
            if slot > free:
                free, why = slot, why or FIRSTS
        return (max(free, 1.0), why) if why else (0.0, "")

    def note(self, first: bool, now: float) -> None:
        """A look starts now."""
        self._live("looks", now).append(now)
        if first:
            self._live("firsts", now).append(now)

    def tell_due(self, now: float, which: str = ALL) -> bool:
        """Is the operator to be told (once an hour) that an allowance (the looks in all, or the first looks) is used up?  Asking is
        taking the turn."""
        told = self.told_at.get(which)
        if told is not None and now - min(told, now) < TOLD_EVERY_SEC:
            return False
        self.told_at[which] = now
        return True
