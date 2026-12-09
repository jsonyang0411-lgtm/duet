"""The record of what a fill tool put into a file: ``outbox/<file>.changes.json``, written BESIDE the copy by ``xlsx_fill`` /
``pptx_fill`` (``write``) and read back when that copy is proposed as an attachment (``check``, ``card_lines``).

Why: the operator answers 「执行」 to a card; what is inside a file he approves to send must be on that card.  The fill tools are
the only makers of an office file here, so they leave this record (the source's name, the copy's sha256, every write with its
value IN FULL, every picture put in with its sha256, the warnings), and the send door shows it; an office-type file without a
matching record (not made by a fill tool, or changed since) gets a card line saying that nobody can list what is in it.  The
record is private (0600); ``write_text_file`` refuses a name that ends like it (a record cannot be written by hand), and the
sha256 ties the record to the exact bytes it describes.  Standard library only.
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any, List, Tuple

SUFFIX = ".changes.json"
SHOWN_WRITES = 30
OFFICE_TYPES = ("xlsx", "xls", "docx", "pptx", "zip", "pdf")        # (files that can hold what nobody listed)
NO_RECORD = "注意：这份文件不是填表工具做出来的（或者做出来以后被改过），里面的内容我没法列给你：发之前请打开看一眼"


def record_path(path: Path) -> Path:
    return Path(path).with_name(Path(path).name + SUFFIX)


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for piece in iter(lambda: f.read(1 << 20), b""):
            digest.update(piece)
    return digest.hexdigest()


def write(path: Path, source: str, writes: List[str], pictures: List[dict], warnings: List[str]) -> Path:
    """The record of ``path`` (a copy a fill tool just made): ``pictures`` is ``[{"path": <work folder path>, "sha256"}]``."""
    body = {"v": 1, "file": Path(path).name, "sha256": sha256_of(path), "source": str(source), "writes": [str(w) for w in writes],
            "pictures": [{"path": str(p["path"]), "sha256": str(p["sha256"])} for p in pictures], "warnings": [str(w) for w in warnings]}
    target = record_path(path)
    part = target.with_name(target.name + ".part")
    fd = os.open(str(part), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
        json.dump(body, f, ensure_ascii=False)
    os.replace(str(part), str(target))
    return target


def check(path: Path) -> Tuple[str, dict]:
    """``("ok", record)`` when a record lies beside ``path`` and describes exactly its bytes; ``("none", {})`` when there is none;
    ``("changed", {})`` when there is one for other bytes (or an unreadable one)."""
    target = record_path(path)
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return "none", {}
    except (OSError, ValueError):
        return "changed", {}
    try:
        if (isinstance(data, dict) and data.get("v") == 1 and data.get("file") == Path(path).name
                and data.get("sha256") == sha256_of(path) and isinstance(data.get("writes"), list)
                and isinstance(data.get("pictures"), list)):
            return "ok", data
    except OSError:
        pass
    return "changed", {}


def card_lines(record: dict) -> List[str]:
    """The lines of a card for a file with a matching record: where it came from, how many places were changed and the first
    ``SHOWN_WRITES`` of them in full (the rest counted), the pictures put in, what the copy lacks."""
    writes = [str(w) for w in record.get("writes") or []]
    lines = [f"这份文件是从「{str(record.get('source') or '？')}」填出来的，改了 {len(writes)} 处："]
    lines += [f"  {w}" for w in writes[:SHOWN_WRITES]]
    if len(writes) > SHOWN_WRITES:
        lines.append(f"  ……还有 {len(writes) - SHOWN_WRITES} 处")
        lines.append("  （后面这些没有逐条列在卡上：发之前请打开文件看一眼）")
    pictures = record.get("pictures") or []
    if pictures:
        lines.append(f"放进去的图 {len(pictures)} 张（卡上附了）：" + "、".join(str(p.get("path")) for p in pictures[:10]))
    for w in record.get("warnings") or []:
        lines.append(f"  副本里没有或者变了样：{w}")
    return lines


def office_type(path: Any) -> bool:
    return Path(str(path)).suffix.lower().lstrip(".") in OFFICE_TYPES
