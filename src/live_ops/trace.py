"""本地链路计时。跨线程只传链路号，审批用 Q 单号关联，不记录消息和工具参数。"""
from __future__ import annotations

import secrets
import time
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

from src.decision_trace import JsonlSink

_ACTIVE = ContextVar("live_trace", default=None)
_ZONE = timezone(timedelta(hours=8))
LOG_NAME = "live_trace.jsonl"


@lru_cache(maxsize=8)
def _sink(workspace: Path) -> JsonlSink:
    return JsonlSink(workspace / "logs" / LOG_NAME)


def current_id() -> str:
    active = _ACTIVE.get()
    return active[1] if active else ""


@contextmanager
def bind(workspace, trace_id=""):
    """一个消息、一次巡检或恢复的异步任务。嵌套时保留同链路的父节点。"""
    active = _ACTIVE.get()
    if trace_id and active and trace_id == active[1]:
        yield trace_id
        return
    trace_id = trace_id or secrets.token_hex(8)
    token = _ACTIVE.set((Path(workspace), trace_id, ""))
    try:
        yield trace_id
    finally:
        _ACTIVE.reset(token)


@contextmanager
def span(stage, **fields):
    """按单调时钟测区间。仅由调用点写入固定标签、统计量和内部编号。"""
    active = _ACTIVE.get()
    if not active:
        yield fields
        return
    workspace, trace_id, parent = active
    node = secrets.token_hex(5)
    token = _ACTIVE.set((workspace, trace_id, node))
    at = datetime.now(_ZONE).isoformat(timespec="milliseconds")
    start = time.perf_counter()
    try:
        yield fields
    except BaseException as exc:
        fields.update(ok=False, error=type(exc).__name__)
        raise
    finally:
        elapsed = round((time.perf_counter() - start) * 1000)
        _ACTIVE.reset(token)
        try:
            _sink(workspace).write({"trace_id": trace_id, "span": node, "parent": parent,
                                    "at": at, "stage": stage, "ms": elapsed, "ok": True, **fields})
        except Exception:
            pass  # 追踪异常不能影响出卡、写入或发回执


def event(stage, **fields):
    if _ACTIVE.get():
        with span(stage, **fields):
            pass


def model_stats(reply):
    """只取客户端已测得的计时和用量。"""
    timing = getattr(reply, "timing", None) or {}
    usage = getattr(reply, "usage", None) or {}
    keys = ("total_ms", "attempts", "retry_wait_ms", "gate_wait_ms", "attempt_start_ms",
            "first_chunk_ms", "first_reasoning_ms", "reasoning_ms", "first_text_ms", "first_tool_ms")
    out = {k: timing[k] for k in keys if isinstance(timing.get(k), int)}
    out.update({f"tokens_{k}": usage[k] for k in ("in", "out", "cache_read", "cache_write", "reasoning")
                if isinstance(usage.get(k), int)})
    return out
