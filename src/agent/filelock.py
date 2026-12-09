"""The lock file that lets ONE ``执行`` run at a time across processes (a terminal talk session and a WeChat watcher share
one ``agent.db``).

No locking primitive of its own: ``src/prm/oscompat.py``'s ``open_lock`` / ``try_lock`` (flock on POSIX, msvcrt on
Windows: the same ones ``platforms.CliLock`` uses), loaded by its path like the worker's other modules.  Taken without
waiting: a second ``执行`` is told so at once.  The lock goes with the process (a crash lets it go), which is how a later
start-up can tell an item some process is still carrying out from one whose process died.
"""

from __future__ import annotations

from pathlib import Path

from .settings import ROOT, load_module


def oscompat():
    return load_module("webot_oscompat", ROOT / "src" / "prm" / "oscompat.py")


class TryLock:
    """``acquire()``: True when the lock file is now held by this object, False when another open of it holds it (another
    process, or another ``TryLock`` of this one).  ``OSError`` (``oscompat.LockUnavailable``) when this system has no file
    lock: nothing may go on then.  ``release()`` is safe to call at any time."""

    def __init__(self, path) -> None:
        self.path, self.handle = Path(path), None

    def acquire(self) -> bool:
        mod = oscompat()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        handle = mod.open_lock(self.path)
        try:
            taken = mod.try_lock(handle)
        except BaseException:
            handle.close()
            raise
        if not taken:
            handle.close()
            return False
        self.handle = handle
        return True

    def release(self) -> None:
        if self.handle is not None:
            try:
                self.handle.close()                     # (closing the file lets the lock go on both systems)
            finally:
                self.handle = None
