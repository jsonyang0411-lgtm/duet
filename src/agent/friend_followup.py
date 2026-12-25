"""New private chats. Link hints never identify a recipient by nickname or grant authority."""
from __future__ import annotations

import json
import re
from contextlib import closing
from pathlib import Path

from . import dossier_import, requirements
from .base import wrap_untrusted
from .phones import mask_phones


def links(settings, since, now, focus=None):
    """Read the optional business database, never WeChat's database or contact columns."""
    config = Path(settings.home) / "assistant.json"
    if not config.is_file():
        return {}
    mine = json.loads(config.read_text(encoding="utf-8-sig"))
    path = Path(str(mine.get("bot_db") or "")).expanduser()
    token = dossier_import.token_of(settings.config)
    if not path.is_file() or not token:
        return {}
    workspace = settings.config.get("prm_workspace")
    with closing(dossier_import.open_old(path, Path(workspace).expanduser() if workspace else None)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='friend_adds'").fetchone():
            return {}
        # Older databases did not retain the source. Never label a pasted lead as a Buyin contact.
        source = "source" if any(r[1] == "source" for r in db.execute("PRAGMA table_info(friend_adds)")) else "''"
        rows = db.execute(f"SELECT wxid, nickname, linked_at, {source} FROM friend_adds WHERE state='linked' "
                          "AND linked_at>=? AND linked_at<=? AND wxid!='' ORDER BY linked_at,id", (since, now))
        found = {}
        for chat, name, at, source in rows:
            if not chat or "@" in chat:
                continue
            ref = dossier_import.chat_ref(token, chat)
            if focus and ref != focus:
                continue
            nickname = mask_phones(" ".join(str(name or "").split()))[:40]
            if ref in found and found[ref][1] != nickname:
                nickname = ""
            found[ref] = (at, nickname, str(source).startswith("buyin"))
        return found


def catalogue(payload):
    return ("货盘" in "".join(payload.get("messages") or []) or
            any("货盘" in str(f.get("path")) for f in payload.get("files") or []))


def prior(db, ref, name=""):
    """Called again inside filing's write transaction to catch concurrent/reworded sends."""
    rows = db.execute("SELECT state,payload,record FROM items WHERE kind='send' AND "
                      "state IN ('proposed','approved','executing','unknown','done','failed') AND instr(payload,?) "
                      "ORDER BY id DESC", (ref,))
    for state, raw, record in rows:
        payload = json.loads(raw)
        if payload.get("ref") == ref and catalogue(payload):
            if state == "failed":
                prior_result = json.loads(record or "{}")
                if prior_result.get("contact_blocked"):
                    return "上次未能核实好友微信号，已提醒店主核对，不因改备注自动重发"
                if prior_result.get("target_refused") and (not name or name == payload.get("name")):
                    return "上次因微信目标未核实已拦截，已提醒店主，等读到新备注再办"
                continue
            if state == "done" and json.loads(record).get("status") == "sent":
                return "货盘已发过"
            return "已有货盘提议、定时或发送记录，需核对状态"
    return ""


def sent(lines):
    return any(line.get("who") in ("me", "agent") and "货盘" in str(line.get("text")) for line in lines)


def prepare(book, ctx, page, look, settings):
    """Use the very same chat page as the proposal check; no extra model or platform call."""
    if not look or look.get("kind") != "private":
        return ""
    lines = page.get("lines") or []
    notice = any(requirements.friend_notice(line) and isinstance(line.get("at"), (int, float))
                 and line["at"] >= look["since"] - 1
                 for line in lines)
    if not (notice or look.get("friend")):
        return ""
    # Recheck at look time so queued events survive a restart without persisting personal data.
    try:
        linked = links(settings, 0, book._now(), ctx.focus).get(ctx.focus)
    except Exception:
        linked = None
    ctx.new_friend = True
    with book._mutex:
        status = prior(book._db, ctx.focus, (page.get("chat") or {}).get("name"))
    if sent(lines):
        status = "货盘已发过"
    elif any(line.get("who") not in ("me", "agent") and line.get("kind") == "text"
             and re.search(r"(?:先别|暂不|别发|不要|不用|不需要|拒绝|不合作)", str(line.get("text"))) for line in lines):
        status = "对方有暂停或拒绝的表述"
    elif not status and (page.get("more") or (page.get("chat") or {}).get("ref") != ctx.focus):
        status = "货盘发送历史未核全"
    ctx.friend_hold = status
    hint = "平台和达人身份请从已关联档案核实"
    if linked:
        ctx.friend_buyin = bool(linked[1] and linked[2])
        hint = ("抖音百应已关联" if ctx.friend_buyin else "好友已关联，平台待核实") + "，昵称" + wrap_untrusted(linked[1] or "待核实")
    action = (status + "，本轮不重复提议或发送。" if status else
              "未见已发货盘。核实是合作达人且未拒绝后，先用 asset_list 找官方当季货盘，"
              "用 propose_wechat_send 提议给本私聊，结合上下文自然打招呼，"
              "只附一张对应平台的 TOP30 图。核实无误标 auto_ok=true，按当前授权发送。平台不明或有冲突时留给店主确认。")
    return "\n【新好友通过验证】" + hint + "。" + action
