"""What differs between macOS / Linux and Windows for the worker side (tools/claude_relay/worker.py and what it loads).

One small module so the rest of the code asks it instead of testing the system itself: on POSIX every function does
exactly what the code did before it (the old path stays as it was); on Windows (``IS_WINDOWS``) it does the nearest
plain equivalent, and where there is none it says so (a lock this system cannot take raises ``LockUnavailable``,
never a silent no-op).  The Windows branches are small functions of their own (``*_windows``) that take what they
call as arguments, so the tests on a Mac run them with fakes; what only a real Windows can show is listed in
docs/windows-worker.md.

- locks: ``open_lock`` / ``try_lock`` / ``unlock`` (fcntl.flock; on Windows msvcrt.locking on the first byte)
- child processes: ``new_group`` (a session / process group of its own), ``signal_child`` / ``signal_group``
  (SIGINT / SIGTERM / SIGKILL; Windows has no signal for another process: its whole tree ends, ``kill_tree``)
- signals of this process: ``install_signals`` (SIGHUP and SIGUSR1 only where they exist; SIGBREAK on Windows)
- keep-awake on Windows: ``keep_awake_windows`` (macOS keeps caffeinate, in the worker)
- finding claude on Windows: ``find_claude_windows`` (the native claude.exe, never a .cmd / .bat / .ps1)
- children's encoding: ``utf8_environment`` (PYTHONUTF8 / PYTHONIOENCODING on Windows), ``hook_command`` (a hook's
  command line: on Windows forward slashes for Git Bash and ``-X utf8``)
- files: ``is_link`` (a junction counts on Windows), ``private_file_problem``, ``reserved_name``, ``venv_python``

Standard library only, Python 3.9 (macOS's /usr/bin/python3): the Mac worker loads this file by its path (with
src/prm/platforms.py and src/prm/handcards.py, which use it too); the bot imports it as src.prm.oscompat through
platforms.py, and runs none of it.
"""

from __future__ import annotations

import glob as _glob
import ntpath
import os
import re
import shlex
import shutil
import signal
import stat
import subprocess

try:
    import fcntl
except ImportError:                     # Windows
    fcntl = None
try:
    import msvcrt
except ImportError:                     # macOS / Linux
    msvcrt = None

IS_WINDOWS = os.name == "nt"


# ── locks ──────────────────────────────────────────────────────────────────

class LockUnavailable(OSError):
    """This system has no file lock the worker can take: whatever needs one refuses to go on (never a silent no-op)."""


def open_lock(path):
    """The file a lock is taken on, opened for ``try_lock``: as before on POSIX ("w"); on Windows without truncating it
    (another process may hold a lock on it)."""
    return open(str(path), "a" if IS_WINDOWS else "w")


def try_lock(handle) -> bool:
    """An exclusive lock on the open file ``handle`` (a file object or a descriptor) without waiting: True when taken,
    False when another holds it (as before: any OSError of the try).  POSIX: ``fcntl.flock`` (held until the file is
    closed or ``unlock``); Windows: ``msvcrt.locking`` of its first byte.  Neither: ``LockUnavailable``."""
    fd = handle if isinstance(handle, int) else handle.fileno()
    if fcntl is not None:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False
    if msvcrt is not None:
        return _try_lock_windows(fd, msvcrt)
    raise LockUnavailable("这个系统上没有能用的文件锁（fcntl / msvcrt 都没有）")


def unlock(handle) -> None:
    """Let go of ``try_lock``'s lock (closing the file does too)."""
    fd = handle if isinstance(handle, int) else handle.fileno()
    if fcntl is not None:
        fcntl.flock(fd, fcntl.LOCK_UN)
    elif msvcrt is not None:
        _unlock_windows(fd, msvcrt)


def _try_lock_windows(fd: int, module) -> bool:
    """Windows: lock the first byte of ``fd`` (``module`` is msvcrt; a byte past the end may be locked).  False when
    another process (or another open of it here) holds it."""
    try:
        os.lseek(fd, 0, os.SEEK_SET)
        module.locking(fd, module.LK_NBLCK, 1)
        return True
    except OSError:
        return False


def _unlock_windows(fd: int, module) -> None:
    try:
        os.lseek(fd, 0, os.SEEK_SET)
        module.locking(fd, module.LK_UNLCK, 1)
    except OSError:
        pass


# ── child processes ───────────────────────────────────────────────────────

def new_group() -> dict:
    """``subprocess.Popen`` keywords that start a child in a group of its own, so a signal to this process (Ctrl+C in
    its window) does not reach it and ``signal_group`` reaches it and what it starts: POSIX ``start_new_session`` (as
    before); Windows ``CREATE_NEW_PROCESS_GROUP``."""
    if IS_WINDOWS:
        return {"creationflags": getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)}
    return {"start_new_session": True}


def _signal(how: str):
    return {"interrupt": signal.SIGINT, "terminate": signal.SIGTERM, "kill": getattr(signal, "SIGKILL", None)}[how]


def signal_group(proc, how: str) -> None:
    """``how`` ("interrupt", "terminate" or "kill") to the process group of ``proc`` (started with ``new_group``):
    POSIX ``os.killpg`` (its errors raise, as before).  Windows has no signal for another process: the child and
    everything it started end at once (``kill_tree``)."""
    if IS_WINDOWS:
        kill_tree(proc)
        return
    os.killpg(proc.pid, _signal(how))


def signal_child(proc, how: str) -> None:
    """``how`` to ``proc`` alone (POSIX ``send_signal``, as before); on Windows its whole tree ends (``kill_tree``)."""
    if IS_WINDOWS:
        kill_tree(proc)
        return
    proc.send_signal(_signal(how))


def kill_tree(proc, run=None) -> None:
    """End ``proc`` and every process it started.  POSIX: SIGKILL to its group (``os.killpg``; a child started with
    ``new_group``), else to it alone.  Windows: ``taskkill /T /F`` (``_kill_tree_windows``).  Never raises."""
    if IS_WINDOWS:
        _kill_tree_windows(proc, run or subprocess.run)
        return
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except OSError:
        try:
            proc.kill()
        except OSError:
            pass


def taskkill_path(environ=None) -> str:
    """Windows' own taskkill.exe (by its full path: nothing on PATH stands in for it)."""
    environ = os.environ if environ is None else environ
    return ntpath.join(environ.get("SystemRoot") or r"C:\Windows", "System32", "taskkill.exe")


def _kill_tree_windows(proc, run, environ=None) -> None:
    """Windows: ``taskkill /PID <pid> /T /F`` ends the child and its descendants (claude's hooks under Git Bash, a
    platform CLI's node, the card script's browser), then the child itself once more (``Popen.kill``) in case taskkill
    could not run.  Never raises."""
    try:
        run([taskkill_path(environ), "/PID", str(int(proc.pid)), "/T", "/F"], stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000))
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    try:
        proc.kill()
    except OSError:
        pass


# ── this process's own signals ───────────────────────────────────────────

def install_signals(stop, restart) -> list:
    """``stop`` for SIGINT and SIGTERM (and SIGHUP: the Terminal window closed), ``restart`` for SIGUSR1 (``kill -USR1``),
    as before, each only where this system has it; on Windows also SIGBREAK (Ctrl+Break in the console) stops.  The
    names it installed."""
    done = []
    for name, handler in (("SIGINT", stop), ("SIGTERM", stop), ("SIGHUP", stop), ("SIGBREAK", stop),
                          ("SIGUSR1", restart)):
        number = getattr(signal, name, None)
        if number is not None:
            signal.signal(number, handler)
            done.append(name)
    return done


# ── keep-awake ─────────────────────────────────────────────────────────────

ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001


def keep_awake_windows(kernel32=None) -> bool:
    """Windows: the system does not go to sleep while this thread (the worker's main one) lives
    (``SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)``; the screen may still turn off, a closed laptop lid
    still sleeps by the power settings).  True when Windows took it."""
    if kernel32 is None:
        import ctypes
        kernel32 = ctypes.windll.kernel32
    return bool(kernel32.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED))


# ── finding claude on Windows ─────────────────────────────────────────────

CLAUDE_NPM_EXE = ("node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")
NOT_EXE = (".cmd", ".bat", ".ps1", ".sh")


def find_claude_windows(configured: str = "", *, which=shutil.which, isfile=os.path.isfile, environ=None,
                        home: str = "", globber=_glob.glob) -> str:
    """Windows: the native ``claude.exe`` (a Python argument list starts it; ``claude.cmd``, npm's wrapper, does not:
    WinError 2).  ``configured`` (config.json ``claude_bin``) first: a .cmd / .bat / .ps1 there is refused with the
    path to use instead; then claude.exe on PATH, the one under npm's folder next to a ``claude`` wrapper on PATH, the
    native installer's (~/.local/bin/claude.exe), npm's under %APPDATA%, the newest VS Code extension's copy.
    FileNotFoundError when there is none."""
    environ = os.environ if environ is None else environ
    home = home or os.path.expanduser("~")
    configured = os.path.expanduser(str(configured or "").strip())
    if configured:
        if configured.lower().endswith(NOT_EXE):
            folder = ntpath.dirname(configured)
            raise FileNotFoundError(f"claude_bin 是 {ntpath.basename(configured)}（npm 的包装脚本，Python 起不了它）："
                                    f"Windows 上要写 claude.exe 的路径，比如 {ntpath.join(folder, *CLAUDE_NPM_EXE)}")
        for path in (configured, configured + ".exe"):
            if path.lower().endswith(".exe") and isfile(path):
                return path
        raise FileNotFoundError(f"claude_bin 写的 {configured} 不是一个 claude.exe")
    candidates = [which("claude.exe") or ""]
    wrapper = which("claude") or ""
    if wrapper:
        candidates.append(ntpath.join(ntpath.dirname(wrapper), *CLAUDE_NPM_EXE))
    candidates.append(ntpath.join(home, ".local", "bin", "claude.exe"))
    if environ.get("APPDATA"):
        candidates.append(ntpath.join(environ["APPDATA"], "npm", *CLAUDE_NPM_EXE))
    for path in candidates:
        if path and path.lower().endswith(".exe") and isfile(path):
            return path
    bundled = [p for p in globber(ntpath.join(home, ".vscode", "extensions", "anthropic.claude-code-*", "resources",
                                              "native-binary", "claude.exe")) if isfile(p)]
    if bundled:
        def version(path: str) -> tuple:
            m = re.search(r"claude-code-(\d+)\.(\d+)\.(\d+)", path)
            return tuple(int(x) for x in m.groups()) if m else (0, 0, 0)
        return max(bundled, key=version)
    raise FileNotFoundError("claude.exe not found: set claude_bin in config.json to the full path of claude.exe "
                            "(…\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe)")


def git_bash(environ=None, which=shutil.which, isfile=os.path.isfile) -> str:
    """Windows: the bash.exe Claude Code runs hooks with (``CLAUDE_CODE_GIT_BASH_PATH``, else Git for Windows' next to
    git.exe on PATH, else its usual place), or "" when there is none.  Without it Claude Code runs a hook with
    PowerShell, where the guard's command line is no command: a draft job must not start then."""
    environ = os.environ if environ is None else environ
    named = str(environ.get("CLAUDE_CODE_GIT_BASH_PATH") or "").strip()
    if named:
        return named if isfile(named) else ""
    git = which("git.exe") or which("git") or ""
    places = []
    if git:
        root = ntpath.dirname(ntpath.dirname(git))               # …\Git\cmd\git.exe → …\Git
        places.append(ntpath.join(root, "bin", "bash.exe"))
    for base in (environ.get("ProgramFiles"), environ.get("ProgramW6432"), r"C:\Program Files"):
        if base:
            places.append(ntpath.join(base, "Git", "bin", "bash.exe"))
    return next((p for p in places if isfile(p)), "")


# ── children's encoding ───────────────────────────────────────────────────

def utf8_environment(environ=None, windows: bool = IS_WINDOWS) -> dict:
    """On Windows every Python child (the guard hook, --sync-products, the cards' script, the hat index) reads and
    writes UTF-8, whatever the console's code page (GBK there: a hook's Chinese reason came out garbled): PYTHONUTF8=1
    and PYTHONIOENCODING=utf-8 unless set.  POSIX: nothing.  What it set."""
    environ = os.environ if environ is None else environ
    if not windows:
        return {}
    set_now = {}
    for key, value in (("PYTHONUTF8", "1"), ("PYTHONIOENCODING", "utf-8")):
        if not environ.get(key):
            environ[key] = value
            set_now[key] = value
    return set_now


def hook_command(executable: str, script: str, flag: str, windows: bool = IS_WINDOWS) -> str:
    """The command line claude runs for a hook of this script: ``<python> <script> <flag>``.  POSIX: as before
    (``shlex.quote``).  Windows (Claude Code runs hooks with Git Bash): forward slashes (bash keeps a backslash in
    quotes, and the Windows programs take ``C:/…``), python.exe for pythonw.exe (a hook's answer is its stdout), and
    ``-X utf8`` (its answer and its reasons in UTF-8)."""
    if not windows:
        return f"{shlex.quote(executable)} {shlex.quote(script)} {flag}"
    if ntpath.basename(executable).lower() == "pythonw.exe":
        executable = ntpath.join(ntpath.dirname(executable), "python.exe")
    return (f"{shlex.quote(executable.replace(chr(92), '/'))} -X utf8 {shlex.quote(script.replace(chr(92), '/'))} "
            f"{flag}")


# ── files ─────────────────────────────────────────────────────────────────

FILE_ATTRIBUTE_REPARSE_POINT = 0x400


def is_link(path, windows: bool = IS_WINDOWS, lstat=os.lstat) -> bool:
    """Is ``path`` a link to somewhere else?  POSIX: a symbolic link (``os.path.islink``, as before).  Windows: a
    symbolic link or a junction, or any other reparse point (a mount point, a cloud placeholder): it may lead out of
    where it seems to be."""
    if not windows:
        return os.path.islink(str(path))
    try:
        st = lstat(str(path))
    except (OSError, ValueError):
        return False
    return stat.S_ISLNK(st.st_mode) or bool(getattr(st, "st_file_attributes", 0) & FILE_ATTRIBUTE_REPARSE_POINT)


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


# Windows' device names: as a file name (with any extension, and with trailing dots or spaces) they open the device.
_RESERVED = re.compile(r"^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$")


def reserved_name(name: str) -> bool:
    """Is ``name`` (one path component) one of Windows' device names (CON, NUL, COM1, LPT¹ …), whatever its case, its
    extension or the dots and spaces after it?"""
    stem = str(name).rstrip(" .").split(".")[0].strip()
    return bool(_RESERVED.match(stem.casefold()))


def venv_python(path: str, windows: bool = IS_WINDOWS) -> str:
    """A virtual environment's Python as a setting names it the macOS way (``…/venv/bin/python``): on Windows the
    same venv keeps it at ``…\\venv\\Scripts\\python.exe``.  Anything else as it is."""
    if windows and re.search(r"[\\/]bin[\\/]python3?$", str(path)):
        return re.sub(r"[\\/]bin[\\/]python3?$", lambda m: "\\Scripts\\python.exe", str(path))
    return path
