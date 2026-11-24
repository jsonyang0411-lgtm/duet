"""WeChat's own picture format "wxgf": the plain file of a picture received in WeChat 4.1 (an HEVC picture inside).

Why (2026-11-24, the production PC): every picture a creator sent had its plain ``.dat`` on disk within seconds, and
every one of them decrypted to ``wxgf…`` instead of a JPEG; only the thumbnail (``_t.dat``) and, when the sender sent an
original, the HD file (``_h.dat``) were ordinary pictures.  The bot took none of them for a picture, so the drafting
model and the hat photo index got a screenshot of the chat window.

Layout (as the open-source chatlog project reads it, dat2img/wxgf.go)::

    [0:4)   b"wxgf"
    [4]     header length: where the data starts
    then one or more partitions: 4 bytes big-endian length, then that many bytes of an HEVC Annex-B stream
    (it starts with 00 00 00 01; a file without any such start code is searched for 00 00 01)

A still picture is the largest partition.  An animated sticker has several partitions (mask and frame, in turns), none
of them most of the file: not decoded here (``why_not`` says so).

The HEVC stream is decoded by PyAV when this Python has it (``import av``), else by an ffmpeg program: the one
``FFMPEG_PATH`` names, an ``ffmpeg`` / ``ffmpeg.exe`` next to the program (the EXE's folder) or in the working folder,
or one on the PATH.  With neither, a wxgf picture stays unreadable and the callers do what they did before.
"""

from __future__ import annotations

import io
import logging
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

MAGIC = b"wxgf"
MIN_BYTES = 15
ANIMATION_MAX_SHARE = 0.6            # several partitions and the largest below this share of the file: an animation
START_CODES = (b"\x00\x00\x00\x01", b"\x00\x00\x01")
FFMPEG_SEC = 20                      # one picture's ffmpeg run at most
FFMPEG_LOOK_SEC = 60                 # "no ffmpeg here" is believed this long (one put there later is found)
JPEG_QUALITY = 92
MAX_STREAM_BYTES = 64 * 1024 * 1024

_ffmpeg_seen: dict = {"at": 0.0, "path": ""}


def is_wxgf(data: Optional[bytes]) -> bool:
    return bool(data) and data[:4] == MAGIC


def partitions(data: bytes) -> list:
    """``[(offset, size)]`` of the HEVC streams in a wxgf file, in file order ([] for anything else).  The 4 bytes
    before a start code are the stream's length (start code included); a start code whose length does not fit the
    file is passed over."""
    if not is_wxgf(data) or len(data) < MIN_BYTES:
        return []
    start = data[4]
    if start >= len(data):
        return []
    for code in START_CODES:
        found, at = [], start
        while True:
            at = data.find(code, at)
            if at < 0:
                break
            size = int.from_bytes(data[at - 4:at], "big") if at >= 4 else 0
            if 0 < size <= len(data) - at:
                found.append((at, size))
                at += size
            else:
                at += 1
        if found:
            return found
    return []


def still_stream(data: bytes) -> Optional[bytes]:
    """The HEVC stream of a still wxgf picture (its largest partition), or None: not wxgf, no stream in it, or an
    animation (several partitions, the largest less than ANIMATION_MAX_SHARE of the file)."""
    parts = partitions(data)
    if not parts:
        return None
    at, size = max(parts, key=lambda part: part[1])
    if len(parts) > 1 and size / len(data) < ANIMATION_MAX_SHARE:
        return None
    if size > MAX_STREAM_BYTES:
        return None
    return data[at:at + size]


def ffmpeg_path(now: Optional[float] = None) -> str:
    """The ffmpeg program to use ("" for none): FFMPEG_PATH, one next to the program or in the working folder, one on
    the PATH.  What was found is kept; "none" is looked for again after FFMPEG_LOOK_SEC."""
    now = time.monotonic() if now is None else now
    seen = _ffmpeg_seen["path"]
    if seen and os.path.isfile(seen):
        return seen
    if not seen and _ffmpeg_seen["at"] and now - _ffmpeg_seen["at"] < FFMPEG_LOOK_SEC:
        return ""                                    # (one that was there and is gone is looked for again at once)
    names = ("ffmpeg.exe", "ffmpeg") if os.name == "nt" else ("ffmpeg",)
    wanted = [os.environ.get("FFMPEG_PATH", "").strip().strip('"')]
    for folder in (Path(sys.executable).resolve().parent, Path.cwd()):
        wanted += [str(folder / name) for name in names]
    found = next((p for p in wanted if p and os.path.isfile(p)), "") or shutil.which("ffmpeg") or ""
    _ffmpeg_seen.update(at=now, path=found)
    return found


def _with_av(stream: bytes) -> Optional[bytes]:
    """The stream's first picture as JPEG bytes by PyAV; None when this Python has no PyAV or it cannot decode it."""
    try:
        import av                                            # noqa: PLC0415 - optional
    except Exception:
        return None
    try:
        with av.open(io.BytesIO(stream), format="hevc") as container:
            for frame in container.decode(video=0):
                out = io.BytesIO()
                frame.to_image().convert("RGB").save(out, "JPEG", quality=JPEG_QUALITY)
                return out.getvalue()
    except Exception as e:
        logger.info("wxgf: PyAV could not decode the picture (%s)", type(e).__name__)
    return None


def _with_ffmpeg(stream: bytes, program: str) -> Optional[bytes]:
    """The stream's first picture as JPEG bytes by an ffmpeg program (the stream on its standard input, the JPEG from
    its standard output; no window on Windows); None when it fails or takes more than FFMPEG_SEC."""
    command = [program, "-hide_banner", "-loglevel", "error", "-f", "hevc", "-i", "pipe:0", "-frames:v", "1",
               "-c:v", "mjpeg", "-q:v", "2", "-f", "image2", "pipe:1"]
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    try:
        done = subprocess.run(command, input=stream, capture_output=True, timeout=FFMPEG_SEC, creationflags=flags)
    except (OSError, subprocess.SubprocessError) as e:
        logger.info("wxgf: ffmpeg could not be run (%s)", type(e).__name__)
        return None
    if done.returncode != 0 or done.stdout[:3] != b"\xff\xd8\xff":
        logger.info("wxgf: ffmpeg gave no picture (exit %s)", done.returncode)
        return None
    return done.stdout


def to_jpeg(data: bytes) -> Optional[bytes]:
    """A still wxgf picture as JPEG bytes, or None (``why_not`` says why)."""
    stream = still_stream(data)
    if stream is None:
        return None
    picture = _with_av(stream)
    if picture is None:
        program = ffmpeg_path()
        picture = _with_ffmpeg(stream, program) if program else None
    return picture if picture and picture[:3] == b"\xff\xd8\xff" else None


def can_decode() -> bool:
    """Is there anything on this computer to decode HEVC with (PyAV or an ffmpeg program)?"""
    try:
        import av                                            # noqa: F401, PLC0415 - optional
        return True
    except Exception:
        return bool(ffmpeg_path())


def why_not(data: bytes) -> str:
    """Why ``to_jpeg`` gave nothing for this wxgf file, in a few words (for the log and the probe tool)."""
    parts = partitions(data)
    if not parts:
        return "no HEVC stream found in it"
    if still_stream(data) is None:
        return "an animated one (a sticker)"
    if not can_decode():
        return ("no HEVC decoder on this computer: put ffmpeg.exe next to the program, or set FFMPEG_PATH, "
                "or install PyAV")
    return "the HEVC decoder could not read it"
