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
import re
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


_CELL = re.compile(r"^([A-Z]{1,3})([1-9][0-9]{0,6}): ")
_PICTURE_WRITE = re.compile(r": (?:图片换成|新增图片) ")
PICTURES_NAMED = 3                               # compact: the pictures put in, named by file (the rest counted)
OVERWRITE = "（覆盖了原来的内容）"
KIND_WORDS = {".xlsx": "表格变更", ".xls": "表格变更", ".pptx": "PPT 变更", ".docx": "文档变更"}
OVER_SIDE_MAX = 60               # compact: each side of an overwrite (the old, the new) at most this long on the card
_OVER = re.compile(r"^(?P<cell>[^:：]{1,40}: )「(?P<old>.*?)」 → (?P<new>.*)" + re.escape(OVERWRITE) + r"$")


def _side(value: str) -> Tuple[str, bool]:
    """One side of an overwrite as a compact card shows it: ``(text, cut)``."""
    return (value, False) if len(value) <= OVER_SIDE_MAX else (value[:OVER_SIDE_MAX] + "…", True)


def short_overwrite(write: str) -> str:
    """2026-12-16: an overwrite on a compact card, each side cut to ``OVER_SIDE_MAX`` characters with 「…」 (the whole of
    both is in the file that goes with the card, and in the record beside it).  A line of another shape: as it is."""
    found = _OVER.match(write)
    if not found:
        return write
    old, cut_old = _side(found.group("old"))
    new = found.group("new")
    quoted = len(new) >= 2 and new.startswith("「") and new.endswith("」")
    new, cut_new = _side(new[1:-1] if quoted else new)
    new = f"「{new}」" if quoted else new
    return f"{found.group('cell')}「{old}」 → {new}{OVERWRITE}" + ("（全文见附件）" if cut_old or cut_new else "")


def compact_lines(record: dict) -> List[str]:
    """P12 (``agent.card_style`` compact): the same record in a few lines.  One line counts it (where it came from, the new
    cells and the rows they are in, the texts changed, the pictures put in, how many old contents were overwritten); then
    only what needs his eye, one by one: every overwrite (each side cut at ``OVER_SIDE_MAX``: ``short_overwrite``) and
    every warning.  The record beside the file keeps every write; the file itself goes with the card."""
    writes = [str(w) for w in record.get("writes") or []]
    over = [w for w in writes if w.endswith(OVERWRITE)]
    cells = [_CELL.match(w) for w in writes]
    new_cells = [m for m, w in zip(cells, writes) if m and w not in over]
    rows = sorted({int(m.group(2)) for m in cells if m})
    swaps = [w for w in writes if _PICTURE_WRITE.search(w)]            # (a deck's picture: counted with the pictures below)
    texts = len(writes) - len(over) - len(new_cells) - len(swaps)
    parts = []
    if new_cells:
        span = (f"第 {rows[0]} 行" if rows[0] == rows[-1] else f"第 {rows[0]}–{rows[-1]} 行") if rows else ""
        parts.append(f"新增 {len(new_cells)} 格" + (f"（{span}）" if span else ""))
    if texts:
        parts.append(f"改了 {texts} 处文字")
    pictures = record.get("pictures") or []
    if pictures:
        names = [Path(str(p.get("path") or "")).name for p in pictures[:PICTURES_NAMED]]
        parts.append(f"插图 {len(pictures)} 张（{'、'.join(names)}" + ("…" if len(pictures) > PICTURES_NAMED else "") + "）")
    parts.append(f"覆盖 {len(over)} 处" if over else "无覆盖")
    what = KIND_WORDS.get(Path(str(record.get("file") or "")).suffix.lower(), "文件变更")
    lines = [f"{what}：由「{str(record.get('source') or '？')}」填出，" + "、".join(parts) + "（详见附件）"]
    lines += [f"  覆盖：{short_overwrite(w)}" for w in over[:SHOWN_WRITES]]
    if len(over) > SHOWN_WRITES:
        lines.append(f"  ……还有 {len(over) - SHOWN_WRITES} 处覆盖：发之前请打开文件看一眼")
    lines += [f"  副本里没有或者变了样：{w}" for w in record.get("warnings") or []]
    return lines


def card_lines(record: dict, compact: bool = False) -> List[str]:
    """The lines of a card for a file with a matching record: where it came from, how many places were changed and the first
    ``SHOWN_WRITES`` of them in full (the rest counted), the pictures put in, what the copy lacks.  ``compact`` (P12):
    ``compact_lines``."""
    if compact:
        return compact_lines(record)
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
