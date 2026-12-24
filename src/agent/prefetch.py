"""Pre-hydrate a background chat look with local/read-only context, before its first model request.

The ordinary tools remain the authority: chat_read supplies the newest twenty lines and dossier_read supplies every live
creator linked to this ref.  Their masking and provenance rules therefore apply here too.  Everything other people wrote is
fenced as untrusted; a missing tool or a failed lookup merely leaves less context, never stops the look.
"""

from __future__ import annotations

import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, List, Tuple

from tools.assistant import chat_format as fmt

from . import dossier, memory, readonly, requirements
from .base import ReadLimited, wrap_untrusted
from .settings import concurrency_of
from .wechat import Relay, RelayError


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


def can_reuse(session: Any) -> bool:
    """Offline replays and other custom chat readers keep their original contract."""
    from .tools.assist_tools import ChatReader
    get = getattr(session.registry, "get", None)
    return bool(get and isinstance(getattr(get("chat_read"), "run", None), ChatReader))


class _Images(fmt.peek.Bot):
    """Use peek's picture retry/formatting and only the gateway that supplied this page."""

    def __init__(self, session):
        self.settings = session.settings
        self.source = getattr(session.proposals, "_relay", None)

    def _get(self, path, timeout):
        if not path.startswith(("/relay/chat/image?", "/relay/image?")):
            raise ValueError("仅可读取图片")
        try:
            if self.source is None:
                self.source = Relay(self.settings)
            status, headers, data = self.source._once("GET", path, None, "", timeout)
        except RelayError:
            raise fmt.peek.Stop(4, fmt.CHAT_AWAY) from None
        return status, {k.title(): v for k, v in headers.items()}, data


def prompt_name(settings, name):
    """Mask the reminder's title too. Verification continues to use the gateway's original title."""
    try:
        names = fmt.local_names(settings.home, Path(settings.workspace).resolve())
        return fmt.clean(fmt.clean_words(names.hide(name))), names
    except Exception:
        return "（聊天名称未核实）", None


def _chat(session, ref, prefetched_page, names=None):
    ctx = session.ctx
    args = {"target": ref, "last": 20}
    if prefetched_page is None or not can_reuse(session):
        return session.registry.call(ctx, "chat_read", args)

    page = (prefetched_page.page() if isinstance(prefetched_page, requirements.ChatSnapshot) else prefetched_page)
    if not requirements.valid_page(page, ref) or not re.fullmatch("[0-9a-f]{12}", ref):
        raise ValueError("聊天与当前任务不匹配")
    book = session.proposals
    if book is not None and ref not in ctx.input_versions:
        ctx.input_versions[ref] = requirements.capture(book, ref, prefetched_page=prefetched_page)

    workspace, home = ctx.workspace.resolve(), session.settings.home
    names = names or fmt.local_names(home, workspace)
    files = fmt.ChatFiles(home / "assistant", workspace)
    fmt.prune_chat_files(files, time.time(), from_cli=False)
    lines = page["lines"]
    latest = dict(page, lines=lines[-20:], more=bool(page.get("more") or len(lines) > 20))
    rendered = fmt.format_chat(latest, names, files, _Images(session), target=ref, vision=True)
    return session.registry.get("chat_read").run.prefetched(ctx, args, rendered)


def hydrate(session: Any, ref: str, *, prefetched_page=None, names=None) -> Tuple[str, list]:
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
        chat_future = pool.submit(_chat, session, ref, prefetched_page, names) if can_chat else None
        dossier_future = pool.submit(_dossiers, session, ref) if can_dossier else None
        if chat_future is not None:
            try:
                result = chat_future.result()
                if result.error and getattr(result, "retry_read_sec", 0):
                    raise ReadLimited(result.retry_read_sec, gateway=True)
                if not result.error:
                    chat = result.text
                    session.ctx.cooperation_chat = chat
                    if prefetched_page is not None and can_reuse(session):
                        session.ctx.screenshot_reads.add(ref)
                        readonly.remember_links(session.ctx, chat)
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
