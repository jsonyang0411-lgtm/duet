"""The office tools' side of the child process (``office_worker.py``): read or fill one file there, with a wall-clock limit.

This module imports no office library and never parses a file: it checks the package's bounds (``office.check_package``: the
zip's own directory and a streamed look at the sheet tags, standard library only), starts ``python -X utf8 -I -c <boot>`` with
the request as JSON on stdin, waits at most ``READ_SEC`` (a read) or ``FILL_SEC`` (a fill), and kills the process together with
what it started when that is over (``oscompat.kill_tree``: the process group on POSIX, ``taskkill /T /F`` on Windows).  What the
child answers is ONE plain sentence on every failure: a missing library (``OfficeMissing``, the child's own sentence passed on),
a refusal (``OfficeError``), too long (「读这个文件用了太久，停掉了」), a crash (the exit code only: no trace, no path).

The child's environment is a short list (the path, the temp folder, the system folder Windows needs), its working folder the
temp folder; ``-I`` keeps the working folder, the user site and every ``PYTHON*`` variable out.  The user site is the one thing the boot string
puts back (at the END of ``sys.path``, outside a virtual environment): a ``pip install --user`` is where the libraries are on a
computer without the right to install for everybody, and a child that could not see them would say 「还没装」 about a package that is
installed.  The boot string makes ``src`` and ``src.agent`` packages by their folders (nothing of the checkout is on ``sys.path``).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Sequence

from . import office
from .filelock import oscompat
from .settings import ROOT

READ_SEC, FILL_SEC = 30.0, 60.0
REVIEW_SEC = 120.0                        # (the visual critic's review: LibreOffice's start is slow; ``agent.critic.render_sec``)
MAX_REPLY = 16 * 1024 * 1024
_KEEP_ENV = ("PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE",
             "APPDATA", "LOCALAPPDATA", "LANG", "LC_ALL", "LC_CTYPE")
BOOT = ("import sys,types,os,site;r=sys.argv[1];"
        "u=site.getusersitepackages() if sys.prefix==sys.base_prefix else '';u and os.path.isdir(u) and sys.path.append(u);"
        "[(sys.modules.__setitem__(n,types.ModuleType(n)),setattr(sys.modules[n],'__path__',[r+'/'+p])) "
        "for n,p in (('src','src'),('src.agent','src/agent'))];"
        "from src.agent import office_worker;office_worker.main()")


def argv() -> List[str]:
    """The command of the child (tests wrap it to run the child without a library)."""
    return [sys.executable, "-X", "utf8", "-I", "-c", BOOT, str(ROOT)]


def _env() -> Dict[str, str]:
    return {k: v for k, v in os.environ.items() if k.upper() in _KEEP_ENV}


def call(request: Dict[str, Any], timeout: float) -> Dict[str, Any]:
    """The ``result`` of the child for ``request``; ``OfficeMissing`` / ``OfficeError`` with its sentence otherwise."""
    kill = oscompat()
    options = dict(kill.new_group())
    if sys.platform == "win32":
        options["creationflags"] = int(options.get("creationflags", 0)) | 0x08000000      # (CREATE_NO_WINDOW)
    try:
        proc = subprocess.Popen(argv(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                cwd=tempfile.gettempdir(), env=_env(), **options)
    except OSError as e:
        raise office.OfficeError(f"这台电脑起不来读 Office 文件的程序（{type(e).__name__}）：告诉店主。") from None
    try:
        out, _ = proc.communicate(json.dumps(request, ensure_ascii=True).encode("ascii"), timeout=timeout)
    except subprocess.TimeoutExpired:
        kill.kill_tree(proc)
        try:
            proc.communicate(timeout=10)
        except (subprocess.TimeoutExpired, OSError, ValueError):
            pass
        raise office.OfficeError(office.TOO_LONG) from None
    except BaseException:                                 # (Ctrl+C: nothing is left running)
        kill.kill_tree(proc)
        raise
    lines = [x for x in (out or b"").decode("utf-8", "replace").splitlines() if x.strip()]
    try:
        reply = json.loads(lines[-1]) if lines and len(out) <= MAX_REPLY else None
    except ValueError:
        reply = None
    if not isinstance(reply, dict):
        raise office.OfficeError(f"读这个文件的程序没有答出来（退出码 {proc.returncode}）：请店主看一下这个文件。")
    if reply.get("ok"):
        return reply.get("result") or {}
    error = str(reply.get("error") or "读这个文件的程序没说出了什么问题。")
    raise (office.OfficeMissing if reply.get("missing") else office.OfficeError)(error)


# ── what the tools call ──────────────────────────────────────────────────────────────────────────────────────────

def xlsx_text(path: Path, sheet: str = "", rows: Any = "", max_cells: int = office.MAX_CELLS) -> str:
    office.check_package(Path(path), ".xlsx")
    return call({"op": "xlsx_text", "path": str(path), "sheet": sheet, "rows": rows, "max_cells": max_cells}, READ_SEC)["text"]


def pptx_text(path: Path, slides: Any = "") -> str:
    office.check_package(Path(path), ".pptx")
    return call({"op": "pptx_text", "path": str(path), "slides": slides}, READ_SEC)["text"]


def fill_xlsx(src: Path, folder: Path, out_name: str, sheet: str, cells: Any, pictures: Sequence[dict] = (),
              layout: Any = None) -> dict:
    """``office.fill_xlsx`` in the child (the same answer; ``path`` a ``Path`` or None)."""
    office.check_package(Path(src), ".xlsx")
    request = {"op": "fill_xlsx", "src": str(src), "folder": str(folder), "out_name": out_name, "sheet": sheet, "cells": cells,
               "pictures": [{"cell": p.get("cell"), "path": str(p["path"])} for p in pictures or ()]}
    if layout is not None:
        request["layout"] = layout
    done = call(request, FILL_SEC)
    return {**done, "path": Path(done["path"]) if done.get("path") else None}


def fill_pptx(src: Path, folder: Path, out_name: str, copy_slide: Any, fills: Sequence[Any], delete_slides: Any = None) -> dict:
    """``office_pptx.fill_pptx`` in the child (the same answer; ``path`` a ``Path``)."""
    office.check_package(Path(src), ".pptx")
    plain = [{**f, "picture": str(f["picture"])} if isinstance(f, dict) and "picture" in f and isinstance(f["picture"], Path) else f
             for f in fills]
    done = call({"op": "fill_pptx", "src": str(src), "folder": str(folder), "out_name": out_name, "copy_slide": copy_slide,
                 "fills": plain, "delete_slides": delete_slides}, FILL_SEC)
    return {**done, "path": Path(done["path"])}


def preview_pptx(src: Path, folder: Path) -> dict:
    """``office_pptx.preview_pptx`` in the child (paths and warnings, never the deck changed)."""
    office.check_package(Path(src), ".pptx")
    return call({"op": "preview_pptx", "src": str(src), "folder": str(folder)}, FILL_SEC)


def review_xlsx(src: Path, folder: Path, sheet: str = "", cells: Sequence[str] = (), min_picture_px: int = 40,
                native: bool = True, timeout: float = REVIEW_SEC) -> dict:
    """``office_review.review_xlsx`` in the child: the review pictures of a filled copy (written in ``folder``) and its faults."""
    office.check_package(Path(src), ".xlsx")
    render = max(10.0, float(timeout) - 15.0)
    return call({"op": "review_xlsx", "src": str(src), "folder": str(folder), "sheet": sheet, "cells": list(cells or ()),
                 "min_picture_px": int(min_picture_px), "native": bool(native), "timeout": render}, float(timeout))


def review_pptx(src: Path, folder: Path, filled: Sequence[str] = (), copies: Sequence[int] = (), template: int = 0,
                min_picture_px: int = 40, native: bool = True, timeout: float = REVIEW_SEC) -> dict:
    """``office_review.review_pptx`` in the child: the pages of a filled deck as pictures (in ``folder``) and its faults."""
    office.check_package(Path(src), ".pptx")
    return call({"op": "review_pptx", "src": str(src), "folder": str(folder), "filled": list(filled or ()),
                 "copies": [int(n) for n in copies or ()], "template": int(template or 0),
                 "min_picture_px": int(min_picture_px), "native": bool(native)}, float(timeout))
