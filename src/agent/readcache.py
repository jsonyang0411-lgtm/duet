"""A short memory for the read-only look-ups that cost a platform a page walk (P8.5.3).

Measured on the PC: ``her_orders`` / ``returns`` take 28–35 s each (聚水潭 is read page by page), and a turn, or two
chats looked at side by side, asked the very same thing again within seconds.  ``tools/assist_tools.py`` keeps what such
a command printed for ``agent.read_cache_sec`` (45 s by default, 0 = off) under the command's own argv (the tools build
it from checked, normalised arguments), and answers the same question from it.

Rules:

* Only an answer of a command that ended well (exit 0) is kept, and only as what it PRINTED: everything a tool makes of
  it (the JSON it hands the model, the ids it vouches for in ``ctx.known``) is worked out again for every caller.
* One question is asked once at a time (``flight``): a second thread with the same argv waits for the first one's
  answer instead of walking the same pages beside it.
* ``clear()`` forgets everything.  ``proposals.Proposals`` calls it after every executor it ran, whatever came of it
  (a created order, a registered return, a send: what was read before is not what is there now).  An answer that was on
  its way while something was carried out is not kept either (``epoch``).
* The memory is this process's own (the door and the operator's terminal are two processes: the few seconds are what
  bounds the other one's view), never on disk.

Standard library only; safe from several threads.
"""

from __future__ import annotations

import contextlib
import threading
import time
from typing import Any, Callable, Dict, Hashable, Iterator, List, Optional, Tuple

LIMIT = 256                     # answers kept at most (the oldest goes first)


class ReadCache:
    def __init__(self, clock: Callable[[], float] = time.monotonic, limit: int = LIMIT) -> None:
        self._clock, self._limit = clock, max(1, int(limit))
        self._lock = threading.Lock()
        self._kept: Dict[Hashable, Tuple[float, Any]] = {}           # key -> (when it was read, the answer)
        self._flights: Dict[Hashable, List[Any]] = {}                # key -> [its lock, how many hold or wait for it]
        self._epoch = 0
        self.hits = 0                                                # (for the tests and a curious log line)

    def epoch(self) -> int:
        """What ``put`` is handed back: taken before the question is asked, it shows whether anything was carried out
        (``clear``) while the answer was on its way."""
        with self._lock:
            return self._epoch

    def get(self, key: Hashable, ttl: float) -> Optional[Any]:
        """The answer kept for ``key`` when it is younger than ``ttl`` seconds, else None (and it is dropped)."""
        if not ttl or ttl <= 0:
            return None
        with self._lock:
            found = self._kept.get(key)
            if found is None:
                return None
            age = self._clock() - found[0]
            if age < 0 or age >= ttl:                                # (a clock that went back: not trusted either)
                del self._kept[key]
                return None
            self.hits += 1
            return found[1]

    def put(self, key: Hashable, answer: Any, epoch: int) -> bool:
        """Keep ``answer``; not when something was carried out since ``epoch`` was taken.  True when it was kept."""
        with self._lock:
            if epoch != self._epoch:
                return False
            self._kept.pop(key, None)
            while len(self._kept) >= self._limit:
                del self._kept[next(iter(self._kept))]
            self._kept[key] = (self._clock(), answer)
            return True

    def clear(self) -> None:
        with self._lock:
            self._kept.clear()
            self._epoch += 1

    def size(self) -> int:
        with self._lock:
            return len(self._kept)

    @contextlib.contextmanager
    def flight(self, key: Hashable) -> Iterator[None]:
        """Held while ``key`` is being asked: the same question from another thread waits here, then finds the answer."""
        with self._lock:
            entry = self._flights.setdefault(key, [threading.Lock(), 0])
            entry[1] += 1
        try:
            with entry[0]:
                yield
        finally:
            with self._lock:
                entry[1] -= 1
                if entry[1] <= 0 and self._flights.get(key) is entry:
                    del self._flights[key]


SHARED = ReadCache()            # the process's one memory (assist_tools reads through it, proposals clears it)


def clear() -> None:
    SHARED.clear()
