"""One private line about the external writes a background owner grant actually made."""
from __future__ import annotations

import re
import sqlite3
from collections import Counter

from . import autonomy


WRITES = {"order": "建单", "platform": "平台操作", "stock": "调整库存", "wechat.name_group": "起群名",
          "doc": "填在线表格", "deck": "填在线手卡"}


def _label(look, items):
    # A nickname prefix and the card number identify the case. Never copy raw chat names, IDs or free text.
    send = next((it["payload"] for it in items if it["kind"] == "send"), {})
    group = look.get("kind") == "group" or send.get("chat_kind") == "group" or any(it["kind"] == "wechat.name_group" for it in items)
    name = look.get("label") or send.get("name") or next((it["payload"].get("creator") for it in items if it["kind"] == "order"), "")
    match = re.match(r"「?([A-Za-z\u4e00-\u9fff]{1,2})(?=[^」])", str(name or ""))
    return ("群聊" if group else "达人") + (f"「{match[1]}…」" if match else "")


def receipt(store, bundle, items, token, look):
    """Match the original approvals by identity, never by position in a shortened list of results.

    A skipped item can belong to another approval. A quiet-hours reply closes as stale with a schedule,
    while an explicit timer closes as done. Neither has reached the recipient yet.
    """
    if not any(it["kind"] in WRITES for it in items):
        return ""
    try:
        rows = store._q("SELECT i.id,i.digest,i.state,a.schedule FROM items i JOIN delegated_approvals a "
                        "ON a.item=i.id AND a.digest=i.digest WHERE i.bundle=? AND a.grant_id=?", bundle, token)
    except sqlite3.Error:
        return f"【自动办理待核对】#{bundle} 暂时读不到执行记录，请核实原操作，勿直接重试"
    approved = {(row["id"], row["digest"]): row for row in rows}
    completed = Counter()
    pending = []
    queued = sent = 0
    for it in items:
        row = approved.get((it["id"], it["digest"]))
        state = row["state"] if row is not None else ""
        kind = it["kind"]
        if kind == "send" and row is not None and (row["schedule"] or (state == "done" and it["payload"].get("deliver_at"))):
            queued += 1
        elif state != "done":
            status = {"failed": "失败", "unknown": "结果不明", "executing": "进行中"}.get(state, "未自动执行")
            action = "微信回复" if kind == "send" else WRITES.get(kind, "操作")
            pending.append(f"第{it['n']}项{status}（{action}）")
        elif kind == "send":
            sent += 1
        elif kind in WRITES:
            # Only code-owned words. The general step formatter can include group names and filenames.
            words = ("已完成" if kind == "platform" else "已") + WRITES[kind]
            action = it["payload"].get("action")
            if kind == "order":
                words = autonomy.ORDER_WORDS.get(action, words)
            elif kind == "platform" and isinstance(action, dict):
                words = autonomy.ACTION_WORDS.get(action.get("action"), words)
            completed[words] += 1
    if not completed:
        return ""
    parts = [word + (f"×{n}" if n > 1 else "") for word, n in completed.items()]
    if queued:
        parts.append(f"{queued}条回复已排队")
    if pending:
        if sent:
            parts.append(f"{sent}项微信回复已发")
        detail = "、".join(pending[:8]) + (f"等{len(pending)}项" if len(pending) > 8 else "")
        parts.append("待核对 " + detail + "，请先核实原操作，勿直接重试")
    head = "【自动办理未完成】" if pending else autonomy.DONE_MARK
    return f"{head}{_label(look, items)} #{bundle} " + "，".join(parts)
