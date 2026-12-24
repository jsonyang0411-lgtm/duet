"""Run one command of tools/assistant/assist.py as a process of its own and hand back what it printed.

assist.py is the tested tool of the PC's work folder (look-ups, chat reading with phone numbers as 〈手机N〉, hat
matching, previews with their duplicate checks, creates behind a fingerprint).  The agent reuses it as it is: importing
it would pull the whole worker in and share its module globals, so each call is a subprocess, started in the agent's
work folder (assist.py wants 图片/ under the current folder) with the worker's home.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from typing import List, Sequence, Tuple

from . import hat_daemon
from .base import ToolError
from .settings import ASSIST_FILE

TIMEOUT_SEC = 300.0
OUTPUT_MAX = 200_000   # characters kept of each stream


def _text(data: bytes) -> str:
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = data.decode("gbk", "replace")
    return text[:OUTPUT_MAX]


def command(argv: Sequence[str]) -> List[str]:
    return [sys.executable, "-X", "utf8", str(ASSIST_FILE), *[str(a) for a in argv]]


def run(settings, workspace: Path, argv: Sequence[str], timeout: float = TIMEOUT_SEC) -> Tuple[int, str, str]:
    """``(exit code, stdout, stderr)`` of ``assist.py <argv>``.  A start failure or a timeout is a ToolError."""
    env = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8", "CLAUDE_RELAY_HOME": str(settings.home)}
    try:
        with hat_daemon.bridge(settings, argv, env, timeout) as channel:
            done = subprocess.run(command(argv), cwd=str(workspace), env=env, stdin=subprocess.DEVNULL,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, **channel)
    except subprocess.TimeoutExpired:
        raise ToolError(f"这条命令 {int(timeout)} 秒还没跑完，停掉了（{argv[0] if argv else ''}）。")
    except OSError as e:
        raise ToolError(f"这条命令起不来（{type(e).__name__}）。")
    return done.returncode, _text(done.stdout), _text(done.stderr)


# Alternative transports and offline replays replace run. Never bypass them.
ORIGINAL_RUN = run
