"""仅写 Windows 本地状态文件供 Mac 经 SSH 读取，不接入运营看板或网络上报。"""
from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path

from . import trace


def revision():
    git = Path(__file__).resolve().parents[2] / ".git"
    try:
        ref = (git / "HEAD").read_text().strip()
        if ref.startswith("ref: "):
            ref = (git / ref[5:]).read_text().strip()
        return ref[:8]
    except OSError:
        return ""


def snapshot(watch, version):
    now = round(time.time() * 1000)
    pending = [{"plan_id": row["plan_id"], "action": row["action"],
                "expires": round(row["expires_ts"] * 1000)} for row in watch.store.pending()]
    active = trace.running(watch.settings.workspace)
    # 合句和排队跨越多轮轮询，还没有进入参谋线程。
    with watch._tasks.mutex:
        waiting = list(watch._tasks.queue)
    burst = watch._burst
    for job in waiting + ([burst] if burst else []):
        start = job.started if job is burst else job.queued
        active.append({"trace_id": job.trace_id, "stage": "merge" if job is burst else "queue",
                       "count": job.count, "start": now - round((watch.mono() - start) * 1000)})
    return {"pid": os.getpid(), "heartbeat": now, "poll": watch.last_poll, "version": version,
            "active": active, "pending": pending, "backoff": watch.backoff}


def publish(watch, version):
    path = watch.settings.workspace / "logs" / "live_status.json"
    data = snapshot(watch, version)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, path)


def run(watch, version):
    while not watch.stopping:
        try:
            publish(watch, version)
        except Exception as exc:
            logging.getLogger(__name__).warning("监控状态更新失败（%s）", type(exc).__name__)
        time.sleep(1)
