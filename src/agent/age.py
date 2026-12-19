"""How old is a line of the operator's?  ONE clock decides: the bot's (K1; this replaces the old clock-offset estimate of ``skew.py``).

The door refuses to carry out a line of the operator's that is more than ``STALE_SEC`` (10 minutes) old, so a 「执行」 typed yesterday is
not run when the door comes back.  What the door knows about WHEN is only what the bot's event feed says: every event has ``created``,
the bot's own clock at the last line it stands for, and every answer has ``now``, the bot's clock when it answered (``GET /relay/events``,
``src/relay/agent_events.py``).  WeChat's own time of a line (``at``) and this computer's clock are never compared with each other: a
computer hours ahead or behind makes no difference.

THE RULE.  When the door fetches events, each event of the operator's chat with ``who: other`` is noted with ``age_at_fetch = now -
created`` and the moment of the fetch on this computer's MONOTONIC clock (and, as a second witness, its wall clock: a computer that
slept between the fetch and the reading must not make an old line look young).  When the operator's new lines are read, the batch is
as old as the OLDEST event not yet used: ``max(age_at_fetch + the time since that fetch)``.  Older than ``STALE_SEC``: the whole batch was
"received while I was not looking": no approval (switch, card command) is carried out, the operator is told once and sends it again;
his plain talk of the batch is still answered, the model told how old it is (P11: ``watch.AGE_NOTE``).  A batch with no event noted at
all (lines found at start-up that the feed does not say anything about) is such a batch too.
An answer without ``now``, an event without ``created`` (an older bot), or a ``created`` far in the bot's future (its clock went back)
leaves the age UNKNOWN: an approval is not carried out (he is told to update the bot or to answer in the terminal window), plain talk is
answered.  When in doubt, never execute.

LATE LINES.  ``created`` is when the BOT heard a line; WeChat on the bot's computer may have been offline for hours and synced back, so
an approval typed 13 hours ago is heard now.  The bot sees both stamps and marks such an event ``late: true`` (``agent_events.py``, "LATE
LINES": its ``created - at`` is more than ten minutes above the smallest of the last day).  A batch with a late event of the operator's
chat is treated exactly like one that is too old: no approval is carried out, he is told once, with the other wording ("it came
from WeChat long after it was typed"); plain talk is answered with a note.  An older bot has no ``late`` key ever: nothing changes for it.

Nothing is saved (a restart has no memory of ages, and needs none: the feed keeps what a stopped door did not fetch, with its ``created``).
"""

from __future__ import annotations

import threading
from typing import Any, Callable, Iterable

STALE_SEC = 600.0
FUTURE_SLOP_SEC = 120.0                  # a ``created`` this far ahead of the bot's ``now`` is jitter (age 0); further: the age is unknown
FRESH, OLD, NO_CLOCK, LATE = "fresh", "old", "noclock", "late"


def _num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and abs(value) != float("inf")


class Ages:
    def __init__(self, mono: Callable[[], float], wall: Callable[[], float]) -> None:
        self.mono, self.wall = mono, wall
        self._lock = threading.RLock()
        self.clear()

    def clear(self) -> None:
        """The noted events were used (the lines they stand for were read)."""
        with self._lock:
            self.private_at = None
            self.noted = False                   # an event of the operator's chat was fetched since
            self.unknown = False                 # ... one of them cannot say how old it is
            self.late = False                    # ... one of them is ``late``: WeChat gave it to the bot long after it was typed
            self._by_mono = self._by_wall = float("-inf")     # max(age_at_fetch - the clock at the fetch), for each of the two clocks

    def note(self, body: Any, events: Iterable[Any], admin_ref: str) -> None:
        """The events one answer of the feed brought (``body``: the whole answer, for its ``now``)."""
        now = body.get("now") if isinstance(body, dict) else None
        with self._lock:
            for e in events:
                if not (admin_ref and isinstance(e, dict) and e.get("ref") == admin_ref and e.get("who") == "other"):
                    continue
                self.noted = True
                self.private_at = e.get("at") if e.get("kind") == "private" else None
                self.late = self.late or e.get("late") is True
                created = e.get("created")
                if not (_num(now) and _num(created)) or now - created < -FUTURE_SLOP_SEC:
                    self.unknown = True
                    continue
                age = max(0.0, float(now) - float(created))
                self._by_mono = max(self._by_mono, age - self.mono())
                self._by_wall = max(self._by_wall, age - self.wall())

    def age(self) -> Any:
        """The batch's age in seconds now, or None when no event told one."""
        with self._lock:
            if self._by_mono == float("-inf"):
                return None
            return max(self._by_mono + self.mono(), self._by_wall + self.wall())

    def fresh_private(self, at, since):
        """An older unread switch cannot borrow a subsequent event or survive a restart."""
        with self._lock:
            elapsed = self.mono() - since
            age = self.age()
            return (self.verdict() == FRESH and age is not None and age <= elapsed
                    and _num(at) and at > 0 and at == self.private_at)

    def verdict(self) -> str:
        """``FRESH`` (carry it out), ``NO_CLOCK`` (talk is answered, an approval is not), ``OLD`` or ``LATE`` (nothing is carried out)."""
        with self._lock:
            if not self.noted:
                return OLD                       # (lines that no event of this run announced: found at start-up, or after a feed that lost events)
            age = self.age()
            if age is not None and age > STALE_SEC:
                return OLD
            if self.late:
                return LATE
            return NO_CLOCK if self.unknown else FRESH
