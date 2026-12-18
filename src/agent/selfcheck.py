"""What a tool found when it checked its own output: read by the automation (``autonomy.py``), never by the model.

Today one record: the live cards ``handcard_make`` rendered.  The renderer says whether a batch has a red 「待定」 or a line it
had to cut short; the tool writes that down next to the hashes of the pictures it saved, in ``<agent home>/selfcheck/`` (NOT in
``outbox/``: nothing of this is ever an attachment).  A picture counts as a clean handcard only when its batch was clean AND
its bytes are still the ones the tool saved (the hash on the proposal is compared with the hash in the record): a picture
somebody put into the folder afterwards, or changed, is not vouched for.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any, Iterable

HANDCARD_FOLDER = re.compile(r"^手卡-[0-9]{6,8}-[0-9]{1,4}$")
_PICTURES = (".png",)


def _home(settings: Any) -> Path:
    return Path(settings.agent_home) / "selfcheck"


def record_handcards(settings: Any, folder: Path, pictures: Iterable[Path], clean: bool, items=()) -> bool:
    """Write the record of one batch of cards (``folder``: its ``outbox/手卡-…`` folder).  False when it could not be written
    (the cards are then simply not vouched for: they wait for the operator like any other file)."""
    try:
        files = {Path(p).name: hashlib.sha256(Path(p).read_bytes()).hexdigest() for p in pictures}
        home = _home(settings)
        home.mkdir(parents=True, exist_ok=True)
        target = home / f"{Path(folder).name}.json"
        tmp = target.with_name(target.name + ".tmp")
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            ids = [str(i.get("item_id") or "") for i in items if isinstance(i, dict)]
            products = dict(zip(files, ids)) if len(files) == len(ids) else {}
            json.dump({"clean": bool(clean), "files": files, "products": products}, f, ensure_ascii=False)
        os.replace(str(tmp), str(target))
        return True
    except (OSError, AttributeError, TypeError):
        return False


def _picture(settings, rel, sha256):
    parts = str(rel or "").replace("\\", "/").split("/")
    if len(parts) != 3 or parts[0] != "outbox" or not HANDCARD_FOLDER.fullmatch(parts[1]) or not parts[2].lower().endswith(_PICTURES):
        return None
    try:
        record = json.loads((_home(settings) / f"{parts[1]}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError, AttributeError, TypeError):
        return None
    files = record.get("files") if isinstance(record, dict) else None
    if (isinstance(files, dict) and record.get("clean") is True and isinstance(sha256, str)
            and sha256 and files.get(parts[2]) == sha256):
        return record
    return None


def clean_handcard(settings: Any, rel: Any, sha256: Any) -> bool:
    """Is this a card of a clean batch with its original bytes?"""
    return _picture(settings, rel, sha256) is not None


def handcard_item(settings, file):
    """Match an actually delivered picture by its original hash, never by its name alone."""
    path = str(file.get("path") or "").replace("\\", "/")
    record = _picture(settings, path, file.get("sha256"))
    products = record.get("products") if record else None
    return products.get(path.split("/")[-1], "") if isinstance(products, dict) else ""
