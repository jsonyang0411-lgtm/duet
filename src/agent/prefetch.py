"""Pre-hydrate a background chat look with local/read-only context, before its first model request.

The ordinary tools remain the authority: chat_read supplies the newest twenty lines and dossier_read supplies every live
creator linked to this ref.  Their masking and provenance rules therefore apply here too.  Everything other people wrote is
fenced as untrusted; a missing tool or a failed lookup merely leaves less context, never stops the look.
"""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, List, Tuple

from . import dossier, memory
from .base import ReadLimited, wrap_untrusted
from .settings import concurrency_of


def _dossiers(session: Any, ref: str) -> Tuple[List[int], List[Tuple[int, str]]]:
    ids = dossier.linked_creator_ids(session.settings.agent_home / "dossiers.db", ref)
    out = []
    for cid in ids[:4]:
        result = session.registry.call(session.ctx, "dossier_read", {"creator": f"#{cid}"})
        if not result.error:
            out.append((cid, result.text))
    if len(ids) > 4:
        out.append((0, f"这个聊天还关联了另外 {len(ids) - 4} 位；需要时用 dossier_search 查，不要自行选择一位。"))
    return ids, out


def hydrate(session: Any, ref: str) -> Tuple[str, list]:
    """The fenced text and local cover images for the first model request of a background look."""
    if not ref or not hasattr(session.registry, "get"):
        return "", []
    images = []
    can_chat = session.registry.get("chat_read") is not None
    can_dossier = session.registry.get("dossier_read") is not None
    chat, cards, problems = "", [], []
    creator_ids = None
    began = time.monotonic()                     # (P10: how long the prefetch took is in the trajectory; the door meters it too)
    with ThreadPoolExecutor(max_workers=min(2, int(concurrency_of(session.settings)["tool_workers"])),
                            thread_name_prefix="agent-prefetch") as pool:
        chat_future = pool.submit(session.registry.call, session.ctx, "chat_read", {"target": ref, "last": 20}) if can_chat else None
        dossier_future = pool.submit(_dossiers, session, ref) if can_dossier else None
        if chat_future is not None:
            try:
                result = chat_future.result()
                if result.error and getattr(result, "retry_read_sec", 0):
                    raise ReadLimited(result.retry_read_sec, gateway=True)
                if not result.error:
                    chat = result.text
                    session.ctx.cooperation_chat = chat
                    images = result.images
            except ReadLimited:
                raise
            except Exception as e:
                problems.append(type(e).__name__)
        if dossier_future is not None:
            try:
                creator_ids, cards = dossier_future.result()
            except Exception as e:
                problems.append(type(e).__name__)
    sections = []
    if chat:
        sections.append("最近 20 条聊天（旧的在前）：\n" + wrap_untrusted(chat))
    if cards:
        sections.append("本地已关联达人档案：\n" + "\n\n".join(wrap_untrusted(text) for _, text in cards))
    try:
        recalled = memory.recall(session.settings, ref, creator_ids, chat)
        if recalled:
            sections.append(recalled)
    except Exception as e:
        problems.append(type(e).__name__)
    session.log({"event": "prefetch", "chat": bool(chat), "dossiers": len(cards), "problems": problems,
                 "seconds": round(time.monotonic() - began, 2)})
    if not chat and not cards:
        return ("\n\n" + sections[0] if sections else ""), []
    return ("\n\n[系统记录] 以上为已预取的近 20 条聊天与已关联档案。除非需要翻更早记录或图片原图，否则无需重复调用 "
            "chat_read / dossier_search，直接进入判断与办理！\n" + "\n\n".join(sections)), images
