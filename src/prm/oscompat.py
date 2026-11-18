"""What differs between macOS / Linux and Windows for the worker side (tools/claude_relay/worker.py and what it loads).

One small module so the rest of the code asks it instead of testing the system itself: on POSIX every function does
exactly what the code did before it (the old path stays as it was); on Windows (``IS_WINDOWS``) it does the nearest
plain equivalent, and where there is none it says so (a lock this system cannot take raises ``LockUnavailable``,
never a silent no-op).

Standard library only, Python 3.9 (macOS's /usr/bin/python3): the Mac worker loads this file by its path (with
src/prm/platforms.py and src/prm/handcards.py, which use it too); the bot imports it as src.prm.oscompat through
platforms.py, and runs none of it.
"""

from __future__ import annotations

import os
import stat

IS_WINDOWS = os.name == "nt"


# ── a file only this user may read (a key file) ─────────────────────────────

def private_file_problem(path) -> str:
    """Why ``path`` (a key file) is not private enough to be read ("" = it is): on POSIX group or others may read or
    write it (it must be 0600 or stricter, as ssh asks of its keys).  On Windows the POSIX mode says nothing (a file
    in the user's profile is the user's own): never a problem there.  A file that cannot be looked at is left to the
    read that follows (its error says why)."""
    if IS_WINDOWS:
        return ""
    try:
        mode = os.stat(str(path)).st_mode
    except OSError:
        return ""
    if mode & (stat.S_IRWXG | stat.S_IRWXO):
        return f"别人也能读写（权限 {stat.S_IMODE(mode):04o}，要 0600：chmod 600 {path}）"
    return ""
