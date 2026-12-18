"""LiveOps v2 独立直播守护门：复用同事的 ``Relay`` / ``Outbox`` / ``Ages`` / ``TryLock``，零侵入收发。

- 只监听 ``live_chat_ref``（跳过 ``me`` / ``agent`` / 系统行），过老或延迟消息经 ``Ages`` 拦截不执行。
- 主线程秒级处理快轨口令与显式批量审批（零 LLM）；AI 参谋在独立单工作线程串行运行，互不阻塞。
- 图片经 ``Relay.image`` 落盘到 ``<workspace>/inbox/<日期>/``，支持「先甩图 + 10 分钟内文字」暂存带走。
"""

from __future__ import annotations

import hashlib
import logging
import os
import queue
import re
import secrets
import signal
import sys
import threading
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, List, Optional, Tuple

from src.agent.console import no_quick_edit
from src.agent.age import FRESH, LATE, NO_CLOCK, OLD, Ages
from src.agent.filelock import TryLock
from src.agent.outbox import Outbox
from src.agent.wechat import Relay, RelayError

from . import trace
from .advisor import Advisor
from .context import fragment, THUMBNAIL_NOTE
from .commands import command_target, execute_approval, handle_fast_command, parse_approval, preview_error, review_receipt, valid_cards
from .health_watch import HealthWatch
from .sentinel import Sentinel
from .settings import LiveSettings, load_qc_engine, resolve_chat_ref

READABLE_KINDS = ("", "text", "link", "record")   # 中继 chat 行里有真实文字的类型（转发的聊天记录带每条原话）；表情 / 视频 / 文件等只有占位符
PICTURE_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}

LOG = logging.getLogger("src.live_ops.watch")
MAX_TEXT = 1500
EVENTS_LIMIT = 100
LIVE_LINES = 30
DELIVER_WAIT_SEC = 30.0          # 一条消息最多等机器人这么久（发完立即返回）；等不到才算一次失败，按 20/60/180/300 秒退避
IMAGE_RETRY_GAP_SEC = 1.5
IMAGE_MAX_RETRIES = 4
TEXT_IMAGE_MERGE_SEC = 120.0
BURST_SEC = 3.0
BURST_MAX_SEC = 9.0
IMAGE_CLUE_WORDS = ("图", "照片", "表格", "这张", "上面", "下面")
ACK_TEXT = "收到，参谋在看数，稍等～"
ACK_BUSY = "收到，前面还有问题在答，答完接着看这个。"
HD_IMAGE_HINT = "高清截图已收到（10 分钟内有效）：接着发一句文字说明，参谋会结合图片一起分析。"
THUMBNAIL_IMAGE_HINT = ("截图已收到，但目前只拿到缩略图（表格小字可能模糊）：请在电脑微信点一下这张图加载原图，"
                        "再发一句文字说明即可自动取高清图分析。")
COMMIT_VERBS = ("确认", "执行", "强关")
CARD_HEAD = re.compile(r"【待审批 Q(\d+)｜")


@dataclass
class Question:
    text: str
    images: List[str]
    owner: str
    trace_id: str
    started: float
    due: float
    queued: float = 0
    count: int = 1


class LiveOutbox(Outbox):
    LOST_CARD = "待批卡 Q{n} 刚才没发出去：发「状态」能看到待批单"

    def __init__(self, *args, workspace, **kwargs):
        self.workspace = workspace
        super().__init__(*args, **kwargs)

    def add(self, text, files=(), card=0):
        with self._lock:
            super().add(text, files, card)
            if self.items and trace.current_id():
                self.items[-1]["trace_id"] = trace.current_id()
                self.items[-1]["ack"] = text in (ACK_TEXT, ACK_BUSY) or text.startswith("收到微信确认")
                self.persist()

    def dump(self):
        items, lost = super().dump()
        for saved, item in zip(items, self.items):
            if item.get("trace_id"):
                saved.update(trace_id=item["trace_id"], ack=item.get("ack", False))
        return items, lost

    def load(self, items, lost):
        super().load(items, lost)
        for item, saved in zip(self.items, items):
            if re.fullmatch("[0-9a-f]{16}", str(saved.get("trace_id", ""))):
                item.update(trace_id=saved["trace_id"], ack=bool(saved.get("ack")))

    def _hand_over(self, ref, msg):
        with trace.bind(self.workspace, msg.get("trace_id")), trace.span(
                "send", ack=msg.get("ack", False), attempt=msg["tries"] + 1) as stats:
            status, error = super()._hand_over(ref, msg)
            stats.update(ok=status == "sent", status=status)
            return status, error


def split_text(text: str, limit: int = MAX_TEXT) -> List[str]:
    """超 ``limit`` 字按行分段（保留换行，拼接后不丢字）；单行长过 ``limit`` 时硬切。"""
    text = str(text or "")
    if len(text) <= limit:
        return [text] if text else []
    parts, current = [], ""
    for line in text.splitlines(keepends=True):
        while len(line) > limit:
            if current:
                parts.append(current)
                current = ""
            parts.append(line[:limit])
            line = line[limit:]
        if len(current) + len(line) > limit and current:
            parts.append(current)
            current = ""
        current += line
    if current or not parts:
        parts.append(current)
    if len(parts) > 1 and parts[-1].endswith("\n"):
        parts[-1] = parts[-1].rstrip("\n")
    return [p for p in parts if p]


class ThreadSafeOutbox:
    """给 ``Outbox`` 套一把可重入锁，并维护单调递增 ``_version`` 供无嵌套锁的快照落盘。

    ``lock`` 必须与 ``Outbox`` 自己的锁是同一把；群发件箱和管理员发件箱也共用这一把，
    否则 ``persist`` 回调 ``_save`` 去取另一个发件箱的快照时会交叉取锁死锁。"""

    def __init__(self, outbox: Outbox, lock: Any) -> None:
        self._box = outbox
        self._lock = lock
        self._version = 0

    def load(self, items: List[dict], lost: List[int]) -> None:
        with self._lock:
            self._box.load(items, lost)
            self._version += 1

    def dump(self) -> tuple:
        with self._lock:
            return self._box.dump()

    def dump_versioned(self) -> Tuple[int, List[dict], List[int]]:
        """持锁取出 ``(版本号, items, lost)`` 后立即放锁，绝不持 ``outbox._lock`` 再取 ``_state_lock``。"""
        with self._lock:
            items, lost = self._box.dump()
            return self._version, items, lost

    def add(self, text: str, files: Any = ()) -> None:
        parts = split_text(text)
        files = [str(f) for f in files or () if f]
        if not parts and not files:
            return
        head = CARD_HEAD.search(text or "")
        card = int(head.group(1)) if head else 0         # 带待批卡的消息发不出去时，下一条发出去的会补报
        with self._lock:
            for i, part in enumerate(parts or [""]):
                self._box.add(part, files[:9] if i == len(parts) - 1 or not parts else [], card=card)
                self._version += 1
            for i in range(9, len(files), 9):
                self._box.add("", files[i:i + 9])
                self._version += 1

    def flush(self, ref: str) -> None:
        with self._lock:
            self._box.flush(ref)
            self._version += 1

    def ready(self, now: float, ref: str) -> bool:
        with self._lock:
            return self._box.ready(now, ref)

    def next_at(self) -> Optional[float]:
        with self._lock:
            return self._box.next_at()


class LiveWatch:
    def __init__(self, settings: LiveSettings, engine: Any, store: Any, relay: Any = None, client: Any = None,
                 clock: Callable[[], float] = time.time, mono: Optional[Callable[[], float]] = None,
                 sleep: Callable[[float], Any] = time.sleep, log: Optional[Callable[[str], Any]] = None,
                 start_advisor: bool = True, start_background: bool = True) -> None:
        self.settings, self.engine, self.store = settings, engine, store
        self.relay = relay or Relay(settings)
        self.clock, self.mono = clock, mono or (time.monotonic if clock is time.time else clock)
        self._sleep = sleep
        self.log = log or (lambda msg: print(time.strftime("%H:%M:%S ") + msg, file=sys.stderr, flush=True))
        self.state = store.load_state()
        outbox_lock = threading.RLock()              # 两个发件箱共用一把锁：_save 要同时取两边快照
        self.outbox = ThreadSafeOutbox(LiveOutbox(self.relay, self.mono, lambda: DELIVER_WAIT_SEC, self.log, self._save,
                                              workspace=settings.workspace, lock=outbox_lock), outbox_lock)
        self.outbox.load(self.state["outbox"], self.state["lost"])
        self.admin_outbox = ThreadSafeOutbox(LiveOutbox(self.relay, self.mono, lambda: DELIVER_WAIT_SEC, self.log, self._save,
                                                    workspace=settings.workspace, lock=outbox_lock), outbox_lock)
        self.admin_outbox.load(self.state.get("admin_outbox", []), [])
        self._admin_ref_cache = ""
        self.ages = Ages(self.mono, self.clock)
        self.advisor = Advisor(settings, engine, store, client=client, mono=self.mono, wall=self.clock)
        self.live_chat_ref = ""
        self.stopping = False
        self.backoff = 0.0
        self._reread = False                     # 上一轮读群失败：下一轮不等新事件也要再读
        self._state_lock = threading.RLock()
        self._outbox_saved_ver = -1
        self._admin_saved_ver = -1
        self._tasks: "queue.Queue[Question]" = queue.Queue(maxsize=8)
        self.last_poll = round(time.time() * 1000)
        self._burst: Optional[Question] = None
        self._last_owner = ""
        self._last_text_request: Optional[Tuple[str, float]] = None   # 仅内存：最近一次发往参谋的纯文字请求（120s 内补图自动合并）
        self._advisor_thread: Optional[threading.Thread] = None
        self._asking = False                     # 参谋线程正在答一个问题（入队时据此选回哪句「收到」）
        self.sentinel = Sentinel(settings, engine, store, self.tell, clock=self.clock, sleep=self._sleep, log=self.log)
        self.health = HealthWatch(settings, engine, self._health_send, clock=self.clock, sleep=self._sleep, log=self.log)
        self._start_background = bool(start_background)
        self._bg_threads: List[threading.Thread] = []
        if start_advisor:
            self._advisor_thread = threading.Thread(target=self._advisor_loop, name="live-ops-advisor", daemon=True)
            self._advisor_thread.start()

    # ---- 状态与启动 ----
    def _save(self) -> None:
        """先在锁外分别取 Outbox 快照，再持 ``_state_lock`` 合并落盘；版本号防旧快照覆盖新队列，彻底消除 AB-BA 死锁。"""
        out_ver, out_items, out_lost = self.outbox.dump_versioned()
        adm_ver, adm_items, _ = self.admin_outbox.dump_versioned()
        with self._state_lock:
            if out_ver >= self._outbox_saved_ver:
                self._outbox_saved_ver = out_ver
                self.state["outbox"], self.state["lost"] = out_items, out_lost
            if adm_ver >= self._admin_saved_ver:
                self._admin_saved_ver = adm_ver
                self.state["admin_outbox"] = adm_items
            self.store.save_state(self.state)

    def start(self) -> None:
        self.live_chat_ref = resolve_chat_ref(self.settings, self.relay)
        self.health.live_chat_ref = self.live_chat_ref
        if self.state["cursor"] is None:
            self.state["cursor"] = int(self.relay.events(0, 0, 1).get("last") or 0)
            seen = {str(ln.get("id")) for ln in (self.relay.chat(self.live_chat_ref, LIVE_LINES).get("lines") or [])}
            self.state["seen"] = sorted(seen)[-300:]
            self._save()
        self._report_interrupted()
        if self._start_background and not self._bg_threads:
            self._bg_threads.append(threading.Thread(target=self.sentinel.run, name="live-ops-sentinel", daemon=True))
            if self.settings.health_check_minutes > 0:
                self._bg_threads.append(threading.Thread(target=self.health.run, name="live-ops-health", daemon=True))
            for thread in self._bg_threads:
                thread.start()

    def _report_interrupted(self) -> None:
        """重启只做对账和回执恢复。即使写入前中断，也不能自动重放审批。"""
        active = self.state.pop("inflight", {})
        current = self.engine.ledger_latest()
        ids = set(active.get("ids", []))
        for pid, entry in current.items():
            row = self.store.get(pid)
            if not row:
                continue
            if row["status"] == "pending" or (row["status"] == "uncertain" and (
                    entry["state"] == "verified_success" or
                    entry["action"] == "heat_start" and "before_ids" in entry)):
                ids.add(pid)
        if not ids:
            return
        with trace.bind(self.settings.workspace, active.get("trace_id", "")):
            lines = []
            for pid in sorted(ids, key=lambda p: int(p[1:])):
                entry = current.get(pid)
                trace.event("recover", plan_id=pid)
                if not entry:
                    lines.append(f"{pid} 上次确认处理已中断，未见写入记录。请核对有效卡后重新确认")
                elif entry["action"] == "heat_start" and entry["state"] != "verified_success":
                    previous = self.store.get(pid)["status"]
                    message = review_receipt(self.engine, self.store, pid)
                    if (previous != "uncertain" or self.store.get(pid)["status"] != previous
                            or pid in active.get("ids", [])):
                        lines.append(message)
                else:
                    status = {"verified_success": "executed", "failed": "failed"}.get(entry["state"], "uncertain")
                    self.store.mark(pid, status, entry)
                    lines.append(entry.get("receipt") or f"{pid} 执行中断，结果不确定，请核对千川")
            if lines:
                self.tell("\n".join(lines))

    # ---- 一轮轮询（主线程） ----
    def step(self, wait: float = 0.5) -> None:
        self._flush()
        body = self.relay.events(self.state["cursor"], wait, EVENTS_LIMIT)
        events = [e for e in body.get("events") or [] if isinstance(e, dict)]
        self.ages.note(body, events, self.live_chat_ref)
        if body.get("reset") or body.get("dropped"):
            self.state["cursor"] = int(body.get("last") or 0)
        for e in events:
            if isinstance(e.get("id"), int) and not isinstance(e["id"], bool):
                self.state["cursor"] = max(int(self.state["cursor"] or 0), e["id"])
        if not (body.get("reset") or body.get("dropped")) and isinstance(body.get("last"), int) and not isinstance(body["last"], bool):
            self.state["cursor"] = max(int(self.state["cursor"] or 0), body["last"])
        touched = body.get("dropped") is True or any(
            e.get("ref") == self.live_chat_ref and e.get("who") == "other" for e in events)
        if (touched or self._reread) and self.live_chat_ref:
            self._reread = True                      # 游标已推进：读群抛错时留给下一轮补读
            self._read_live_lines()
            self._reread = False
        if self._burst and self.mono() >= self._burst.due:
            self._finish_burst()
        sending = self.mono()
        self._flush()
        # 下一轮才到的图片也能合并。扣除微信回执阻塞时间，仍受整组最长时限约束。
        if self._burst:
            job = self._burst
            job.due = min(job.started + BURST_MAX_SEC, job.due + (self.mono() - sending))
        self._save()

    def _flush(self) -> None:
        if self.live_chat_ref:
            self.outbox.flush(self.live_chat_ref)
        admin_ref = self._admin_ref()
        if admin_ref:
            self.admin_outbox.flush(admin_ref)

    def _admin_ref(self) -> str:
        if not self._admin_ref_cache:
            try:
                agent = self.relay.health().get("agent") or {}
                self._admin_ref_cache = str(agent.get("admin_ref") or "")
            except Exception:
                return ""
        return self._admin_ref_cache

    def _health_send(self, target: str, text: str) -> None:
        if target == "admin":
            if self._admin_ref():
                self.admin_outbox.add(text)
                self._flush()
            else:
                self.log("健康检查要发管理员私聊，但机器人未给出 admin_ref")
        else:
            self.tell(text)

    def _wait(self) -> float:
        now = self.mono()
        if self.outbox.ready(now, self.live_chat_ref):
            return 0.0
        nxt = self.outbox.next_at()
        wait = max(0.0, min(5.0, nxt - now)) if nxt is not None else 5.0
        return min(wait, max(0.0, self._burst.due - now)) if self._burst else wait

    def _read_live_lines(self) -> None:
        lines = [ln for ln in (self.relay.chat(self.live_chat_ref, LIVE_LINES).get("lines") or [])
                 if isinstance(ln, dict)]
        seen = self.state["seen"]
        fresh = [ln for ln in lines if str(ln.get("id")) not in seen
                 and ln.get("who") not in ("me", "", None, "agent") and ln.get("kind") != "system"]
        verdict = self.ages.verdict() if fresh else FRESH
        self.ages.clear()
        if verdict in (OLD, LATE):
            for ln in fresh:
                seen.append(str(ln["id"]))
            self._save()
            if fresh:
                with trace.bind(self.settings.workspace):
                    trace.event("blocked", reason=verdict, count=len(fresh), ok=False)
                    self.tell("刚收到的消息过老或是微信延迟同步，未执行任何口令/审批；请重新发一次。")
            return
        # 先固定整批确认看得到的单号与摘要，不能确认同批口令或并发参谋稍后才产生的卡。
        known = None
        if any(parse_approval(str(ln.get("text") or "")) is not None for ln in fresh):
            known = {r["plan_id"]: r["digest"] for r in self.store.pending()}
        for ln in fresh:
            seen.append(str(ln["id"]))
            del seen[:-300]
            # 有效确认与回执一同持久化，避免只记已见却丢了审批。其他消息仍先落盘。
            approval = parse_approval(str(ln.get("text") or ""))
            if not approval or approval.get("verb") not in COMMIT_VERBS or "error" in approval:
                self._save()
            key = hashlib.sha256(str(ln["id"]).encode()).hexdigest()[:16]
            with trace.bind(self.settings.workspace), trace.span("message", message_id=key):
                self._dispatch(ln, verdict, known)

    def _dispatch(self, ln, verdict, known):
        if verdict == NO_CLOCK and self._is_command_or_approval(str(ln.get("text") or "")):
            trace.event("blocked", reason="clock", ok=False)
            self.tell("机器人版本较旧，无法判断这条消息的时效，审批与快轨口令未执行；请升级机器人或重发。")
            return
        try:
            self._handle_line(ln, known)
            # 连发期间先收齐本轮已取到的图文。同步发“收到”可能耗尽整个合并窗口。
            if not self._burst:
                self._flush()
        except Exception as e:
            trace.event("failed", error=type(e).__name__, ok=False)
            self.log(f"处理直播群消息出错：{type(e).__name__}")
            if parse_approval(str(ln.get("text") or "")) is not None:
                self.tell("审批回执未完成，请先核对账本和千川任务，不要重复投放。")
            else:
                self.tell("这条消息处理未完成，请先核对已有卡片。")

    @staticmethod
    def _is_command_or_approval(text: str) -> bool:
        return parse_approval(text) is not None or handle_fast_command_is_known(text)

    def _is_approver(self, line: dict) -> bool:
        """多人扩展位：默认 2 人专属群接受非 ``me``/非系统消息；开 ``require_admin_flag`` 后只认管理员标识。"""
        if not self.settings.require_admin_flag:
            return True
        if line.get("is_admin") is True:
            return True
        admin_wxid = str(getattr(self.settings, "admin_wxid", "")
                         or (self.settings.config.get("live_ops") or {}).get("admin_wxid") or "")
        return bool(admin_wxid and line.get("sender") == admin_wxid)

    # ---- 单条消息分发 ----
    def _handle_line(self, line: dict, known=None) -> None:
        kind = str(line.get("kind") or "")
        text = str(line.get("text") or "").strip()
        owner = hashlib.sha256(str(line.get("sender") or line.get("who") or "").encode()).hexdigest()[:16]
        if self._burst and (self._burst.owner != owner or self.mono() >= self._burst.due):
            self._finish_burst()
        if self._last_owner != owner:
            self._last_text_request = None
            self._last_owner = owner
        if kind == "voice":
            trace.event("blocked", reason="voice", ok=False)
            self.tell("语音不能用于审批或快轨口令，请打字发送（如「确认 Q1」）。")
            return
        if kind == "image":
            text = ""                                # 真实中继的图片行文字是占位符「[图片]」
        elif kind not in READABLE_KINDS:
            text = ""                                # 只有占位符，交给下面「读不了」
        images: List[str] = []
        if kind == "image" or line.get("has_image"):
            line_id = str(line.get("id"))
            try:
                with trace.span("image") as stats:
                    path, thumbnail = self._fetch_image(line_id)
                    stats["thumbnail"] = thumbnail
                self._hold_image(path, thumbnail, line_id=line_id, owner=owner)
                images = [str(path)]
            except RelayError as e:
                self.tell(f"截图没取到：{e}")
                return
            if not text:
                if self._burst:
                    held, thumb = self._take_held_images(owner)
                    self._append_burst(THUMBNAIL_NOTE if thumb else "", held)
                    return
                if thumbnail:
                    self.tell(THUMBNAIL_IMAGE_HINT)
                else:
                    last_text = self._pop_recent_image_text()
                    if last_text is not None:
                        held, thumb = self._take_held_images(owner)
                        self._enqueue_advisor(f"{last_text}（已补充截图）" + (THUMBNAIL_NOTE if thumb else ""),
                                              list(dict.fromkeys([str(path), *held])), owner)
                    else:
                        self.tell(HD_IMAGE_HINT)
                return
        if not text:
            self.tell("这种消息类型我读不了：请发文字口令或截图。")
            return

        parsed = parse_approval(text)
        if parsed is not None:
            if not self._is_approver(line):
                trace.event("blocked", reason="approver", ok=False)
                self.tell("当前开启了仅管理员可审批（require_admin_flag）：只有管理员能发确认/强关。")
                return
            if "error" in parsed:
                trace.event("blocked", reason="invalid_approval", ok=False)
                self.tell(parsed["error"]+"。"+valid_cards(self.store))
            else:
                parsed["known"] = known if known is not None else {
                    r["plan_id"]: r["digest"] for r in self.store.pending()}
                with trace.span("approval", count=len(parsed["plan_ids"])):
                    self._say_running(parsed)
                    reply = execute_approval(self.engine, self.store, parsed, self._approver_id())
                    with self.outbox._lock:
                        self.state.pop("inflight", None)
                        self.tell(reply)
            return
        if command_target(text)[1].startswith("重新审批") and not self._is_approver(line):
            trace.event("blocked", reason="approver", ok=False)
            self.tell("只有审批人能申请重新审批。")
            return
        try:
            with trace.span("route") as route:
                fast = handle_fast_command(self.engine, self.store, text)
                route.update(fast=fast is not None, cards=len(fast.plans) if fast else 0)
        except Exception as e:
            if command_target(text)[1].startswith(("复核", "重新审批")):
                self.tell(trace.failure(e)["summary"]+"。本次未发起投放。")
            else:
                self.tell("口令没执行成，" + preview_error(e))
            return
        if fast is not None:
            if (fast.plans and self._burst and self._burst.owner == owner
                    and all(p.get("action") == "heat_start" for p in fast.plans)):
                trace.event("superseded", related=self._burst.trace_id)
                self._burst = None
            self.tell(fast.text, files=[fast.png_path] if fast.png_path else ())
            return

        held, thumb = self._take_held_images(owner)
        all_images = list(dict.fromkeys([*images, *held]))
        ask = text + _quote_note(line)               # 引用只给参谋看，绝不参与上面的审批与快轨解析
        if all_images:
            self._last_text_request = None
        else:
            self._last_text_request = (ask, self.clock())
        ask += THUMBNAIL_NOTE if thumb else ""
        if self._burst and (line.get("quote") or kind not in ("", "text")):
            self._finish_burst()
        if self._burst:
            self._append_burst(ask, all_images)
        else:
            self._enqueue_advisor(ask, all_images, owner)

    def _say_running(self, parsed: dict) -> None:
        """先把确认范围和有序回执落盘。投递线程只处理消息，永不执行投放。"""
        if parsed["verb"] not in COMMIT_VERBS:
            return
        ids = [pid for pid in parsed["plan_ids"] if pid in parsed["known"]
               and (self.store.get(pid) or {}).get("digest") == parsed["known"][pid]]
        if not ids:
            return
        all_ids = "、".join(parsed["plan_ids"])
        with self.outbox._lock:
            self.state["inflight"] = {"ids": ids, "trace_id": trace.current_id()}
            self.tell(f"收到微信确认 {all_ids}，正在执行前核验 {'、'.join(ids)}。")
        threading.Thread(target=self._send_confirmation, name="live-ops-ack", daemon=True).start()

    def _send_confirmation(self):
        try:
            self.outbox.flush(self.live_chat_ref)
        except Exception as exc:
            self.log(f"确认回执投递中断，保留队列（{type(exc).__name__}）")

    def _enqueue_advisor(self, text: str, images: List[str], owner: str) -> None:
        busy = self._asking or not self._tasks.empty()
        now = self.mono()
        job = Question(text, images, owner, trace.current_id(), now, now + BURST_SEC)
        if fragment(text):
            self._burst = job
            self._last_text_request = None
        elif not self._queue_question(job):
            return
        self.tell(ACK_BUSY if busy else ACK_TEXT)

    def _append_burst(self, text, images):
        job = self._burst
        trace.event("join", related=job.trace_id)
        job.text += ("\n" + text) if text else ""
        job.images = list(dict.fromkeys([*job.images, *images]))
        job.count += 1
        job.due = min(job.started + BURST_MAX_SEC, self.mono() + BURST_SEC)
        self._last_text_request = None
        if job.count >= 6:
            self._finish_burst()

    def _finish_burst(self):
        job, self._burst = self._burst, None
        if job:
            with trace.bind(self.settings.workspace, job.trace_id):
                trace.event("merge", count=job.count, ms=round((self.mono() - job.started) * 1000))
                self._queue_question(job)

    def _queue_question(self, job):
        job.queued = self.mono()
        try:
            self._tasks.put_nowait(job)
        except queue.Full:
            trace.event("blocked", reason="queue_full", ok=False)
            self.tell("参谋正在忙，前面还有问题没答完；急事请用快轨口令（查数 / 状态 / 确认 Qxx）。")
            return False
        return True

    def _pop_recent_image_text(self) -> Optional[str]:
        recent = self._last_text_request
        if recent is None:
            return None
        text, at = recent
        elapsed = self.clock() - at
        if elapsed > TEXT_IMAGE_MERGE_SEC:
            self._last_text_request = None
            return None
        if elapsed >= 0 and any(word in text for word in IMAGE_CLUE_WORDS):
            self._last_text_request = None
            return text
        return None

    def _approver_id(self) -> str:
        return str(self.engine.limits["approval"]["approver_wxid"])

    def _save_inbox_image(self, data: bytes, ctype: str) -> Path:
        folder = (self.settings.workspace / "inbox" / datetime.now().strftime("%Y%m%d")).resolve()
        folder.mkdir(parents=True, exist_ok=True)
        suffix = PICTURE_TYPES.get(ctype.split(";")[0].strip().lower(), ".jpg")
        path = folder / f"shot-{datetime.now().strftime('%H%M%S')}-{secrets.token_hex(2)}{suffix}"
        fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        return path

    def _fetch_image(self, line_id: str) -> Tuple[Path, bool]:
        """Windows 微信图片可能尚未落盘（404）或只落盘缩略图：按 1.5s 最多重试 4 次（共等 ≤6s），拿到原图立即返回。"""
        thumbnail_data: Optional[Tuple[bytes, str]] = None
        for attempt in range(IMAGE_MAX_RETRIES + 1):
            if self.stopping:
                break
            try:
                data, ctype, version = self.relay.image(self.live_chat_ref, line_id)
            except RelayError as e:
                if e.status != 404:
                    raise
                if attempt < IMAGE_MAX_RETRIES and not self.stopping:
                    self._sleep(IMAGE_RETRY_GAP_SEC)
                continue
            if version != "thumbnail":
                return self._save_inbox_image(data, ctype), False
            thumbnail_data = (data, ctype)
            if attempt < IMAGE_MAX_RETRIES and not self.stopping:
                self._sleep(IMAGE_RETRY_GAP_SEC)
        if thumbnail_data is not None:
            return self._save_inbox_image(*thumbnail_data), True
        raise RelayError("电脑微信尚未下载这张图片：请在电脑微信里点开「直播投放专群」加载这张图片后，再重发一次",
                         status=404)

    def _hold_image(self, path: Path, thumbnail: bool, line_id: str = "", owner: str = "") -> None:
        now = self.clock()
        held = [x for x in self.state["held_images"] if now - x["at"] <= 600]
        held.append({"path": str(path), "at": now, "thumbnail": thumbnail, "line_id": str(line_id or ""),
                     "owner": owner, "trace_id": trace.current_id()})
        self.state["held_images"] = held[-6:]
        self._save()

    def _take_held_images(self, owner="") -> Tuple[List[str], bool]:
        """带走 10 分钟内的暂存图：``(路径, 其中是否还有缩略图)``。"""
        now = self.clock()
        paths: List[str] = []
        thumb = False
        keep = []
        for item in self.state["held_images"]:
            if now - item["at"] > 600 or not Path(item["path"]).is_file():
                continue
            if item.get("owner") and item["owner"] != owner:
                keep.append(item)
                continue
            if item.get("trace_id") and item["trace_id"] != trace.current_id():
                trace.event("attachment", related=item["trace_id"])
            path, still = item["path"], bool(item.get("thumbnail"))
            if still and item.get("line_id"):
                try:                                    # 发文字带走前单次探测原图是否已下载，不循环等待
                    with trace.span("image_refresh"):
                        data, ctype, version = self.relay.image(self.live_chat_ref, item["line_id"])
                    if version != "thumbnail":
                        path, still = str(self._save_inbox_image(data, ctype)), False
                except RelayError:
                    pass
            paths.append(path)
            thumb = thumb or still
        self.state["held_images"] = keep
        self._save()
        return paths, thumb

    # ---- 慢轨参谋线程 ----
    def _advisor_loop(self) -> None:
        previous_owner = ""
        while not self.stopping:
            try:
                job = self._tasks.get(timeout=0.2)
            except queue.Empty:
                continue
            if previous_owner != job.owner:
                self.advisor.history.clear()
                self.advisor.selection = None
                previous_owner = job.owner
            with trace.bind(self.settings.workspace, job.trace_id):
                trace.event("queue", ms=round((self.mono() - job.queued) * 1000))
                try:
                    self._asking = True
                    try:
                        reply = self.advisor.ask(job.text, job.images)
                    except Exception as e:
                        reply = f"参谋出错了（{type(e).__name__}）"
                    finally:
                        self._asking = False
                    if self.stopping:
                        break
                    self.tell(reply)
                    self._flush()
                except Exception as e:
                    trace.event("failed", error=type(e).__name__, ok=False)
                    self.log(f"参谋回复没发成（{type(e).__name__}）")

    # ---- 外发与主循环 ----
    def tell(self, text: str, files: Any = ()) -> None:
        self.outbox.add(text, files)             # Outbox.add 内部已同步回调 _save() 持久化

    # ---- 主循环 ----
    def serve(self) -> None:
        while not self.stopping:
            try:
                self.step(self._wait())
                self.last_poll = round(time.time() * 1000)
                self.backoff = 0.0
            except RelayError as e:
                self.backoff = min(60.0, max(2.0, self.backoff * 2))
                self.log(f"机器人连接异常（{e.status or '连不上'}），{int(self.backoff)} 秒后重试")
                self._sleep(self.backoff)
            except KeyboardInterrupt:
                self.stopping = True
            except Exception as e:
                self.backoff = min(60.0, max(2.0, self.backoff * 2))
                self.log(f"轮询出错（{type(e).__name__}），{int(self.backoff)} 秒后重试")
                self._sleep(self.backoff)
        self._save()

    def stop(self) -> None:
        self.stopping = True
        self.sentinel.stopping = True
        self.health.stopping = True
        if self._advisor_thread is not None:
            self._advisor_thread.join(timeout=2.0)
        for thread in self._bg_threads:
            thread.join(timeout=2.0)
        self._save()

    def install_signals(self) -> None:
        def handler(signum, frame):
            if self.stopping:
                raise KeyboardInterrupt
            self.stopping = True
            self.log("收到停止信号：保存状态后退出")
        for name in ("SIGINT", "SIGTERM"):
            try:
                signal.signal(getattr(signal, name), handler)
            except (ValueError, OSError, AttributeError):
                pass


def _quote_note(line: dict) -> str:
    """引用回复里被引用的那条，写成给参谋看的「（引用：…）」；被引用的是图时不假装看到了图。"""
    quote = " ".join(str(line.get("quote") or "").split())
    if not quote:
        return ""
    if line.get("quote_kind") == "image":
        return "（引用了一张图：这里看不到那张图，要看图请运营重发）"
    if quote == "[消息]":                                # 中继对图片、链接、聊天记录等只给占位符
        title = " ".join(str(line.get("quote_text") or "").split())
        return f"（引用：{title}）" if title else "（引用了一条消息，看不到内容）"
    return f"（引用：{quote}）"


def handle_fast_command_is_known(text: str) -> bool:
    """不调用引擎、只看口令形状，供 ``NO_CLOCK`` 时拦截快轨口令（与快轨同样的空格容错）。"""
    _, body = command_target(text)
    if body in ("", "帮助", "help", "？", "体检", "查数", "查数 实时", "状态", "采用率"):
        return True
    head = body.split(" ", 1)[0]
    return head in ("放量", "铺底", "结束", "改时长", "改出价", "叠投", "重建", "控本", "起量", "一键起量",
                    "改起量", "改起量预算", "改起量时长", "暂停起量", "暂停一键起量", "一键起量暂停", "起量暂停",
                    "改素材", "修改素材", "换素材", "结束起量", "单独出价", "搜索抢首屏", "抢首屏", "关", "关停", "暂停", "开启",
                    "加预算", "改预算", "改ROI", "采用率", "采纳", "不采纳") or bool(re.match(r"^(复核|重新审批)", body))


def main(argv: Optional[List[str]] = None) -> int:
    import argparse
    from .settings import SettingsError, check, load
    from .store import LiveStore

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    no_quick_edit()                                                # 在窗口里点一下不能把下一行日志挂住
    parser = argparse.ArgumentParser(prog="python -X utf8 -m src.live_ops", description="LiveOps v2 直播投放守护门")
    parser.add_argument("--config", help="config.json 路径（默认 ~/.claude-relay/config.json）")
    parser.add_argument("--check", action="store_true", help="只跑上线自检，不启动守护门")
    args = parser.parse_args(argv)
    try:
        settings = load(Path(args.config) if args.config else None)
    except SettingsError as e:
        print(f"配置错误：{e}", file=sys.stderr)
        return 2
    if args.check:
        lines, problems, _ = check(settings)
        for line in lines:
            print(line)
        for problem in problems:
            print(f"❌ {problem}")
        return 1 if problems else 0

    qc = load_qc_engine()
    try:
        limits = qc.load_limits(settings.limits_file)
    except qc.EngineError as e:
        print(f"limits.json 不合法：{e.message}", file=sys.stderr)
        return 2
    engine = qc.Engine(settings.workspace, limits, qc.node_runner(
        str(settings.dy_dir), limits["account"]["cdp_endpoint"], node_bin=settings.node_bin),
        dashboard_snapshot_path=settings.dashboard_snapshot_path,
        dashboard_max_age_sec=settings.dashboard_max_age_sec,
        node_bin=settings.node_bin)
    lock = TryLock(settings.workspace / ".locks" / "live_watch.lock")
    if not lock.acquire():
        print("已经有一个 LiveOps 守护门在跑（live_watch.lock）", file=sys.stderr)
        return 0
    store = LiveStore(settings.workspace)
    watch = LiveWatch(settings, engine, store)
    try:
        from . import monitor
        trace.version = monitor.revision()
        watch.start()
        threading.Thread(target=monitor.run, args=(watch, trace.version), name="live-ops-monitor", daemon=True).start()
        watch.install_signals()
        watch.serve()
    except RelayError as e:
        print(f"启动失败：{e}", file=sys.stderr)
        return 1
    finally:
        watch.stop()
        store.close()
        lock.release()
    return 0
