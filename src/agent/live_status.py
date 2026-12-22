"""Disposable, single-writer desktop telemetry. Never used to authorize or resume work.

Only counters, enumerations and guarded display names cross this boundary. No args,
message text, exception text, paths, model output or tool results are serialized.
"""
from __future__ import annotations

import bisect
import contextlib
import contextvars
import json
import math
import os
import re
import tempfile
import threading
import time
import unicodedata
from pathlib import Path

from . import heartbeat_io
from .words import shown_name

STAGES = {"idle": "待命中 · 监听微信消息", "settling": "等对方说完", "reading": "读取聊天与档案",
          "thinking": "分析与查证中", "proposing": "正在生成待确认方案", "executing": "正在执行已批准操作",
          "degraded": "已暂停 · 待处理", "stopped": "已停止"}
BADGES = {"ok": "正常", "slow": "偏慢", "error": "步骤异常", "waiting": "等候重试", "recovered": "已恢复"}
REASONS = {"limit": "读取限流", "budget": "步数用完", "route": "转完整处理", "retry": "重试成功",
           "missing": "工具不可用", "invalid": "工具参数不完整", "crash": "工具运行失败",
           "auth": "模型鉴权失败", "rate": "模型限流", "timeout": "请求超时", "network": "连接失败"}
TOOLS = {name: label for label, names in (
    ("按图认款与三栏对图", "hat_match compare_sheet picture_cut view_image return_match"),
    ("查询平台与库存数据", "stock_scan platform_read shop_goods"),
    ("查询寄样与退样", "order orders her_orders returns"),
    ("查询选款网站", "site_status site_submissions"),
    ("生成选款链接", "site_make_link"),
    ("核对合作档位", "site_tier_check"),
    ("读取商品资料", "products resolve_shop_link"),
    ("查询达人资料", "find_creator creator_card"),
    ("读取在线表格", "doc_info doc_read doc_check_empty"),
    ("查阅本地资料", "asset_list list_files read_text_file playbook_list playbook_read"),
    ("制作表格 / 手卡并自检", "xlsx_fill pptx_fill handcard_make"),
    ("只读查证链接 / 核对表格", "readonly_browser readonly_sandbox"),
    ("预演寄样 / 退样单", "propose_sample_order propose_return_order"),
    ("核价并预演平台操作", "propose_platform_action propose_stock"),
    ("起草微信回复", "propose_wechat_send propose_scheduled_send"),
    ("预览在线表格", "propose_doc_fill propose_deck_fill"),
    ("读取聊天与档案", "chat_read chat_list dossier_read dossier_search"),
    ("整理待确认事项", "notify_operator"),
) for name in names.split()}
_JOB = contextvars.ContextVar("live_job", default=None)
_REQUEST = contextvars.ContextVar("live_request", default=None)
HEARTBEAT = 2.0
RECENT = 30


def display(name, kind):
    # Validate BEFORE truncating. Decline free-form labels, contacts and addresses.
    fallback = "群聊" if kind == "group" else "私聊"
    raw = unicodedata.normalize("NFKC", str(name or "")).strip()
    if (not re.fullmatch(r"[\u3400-\u9fffA-Za-z0-9 ·（）()🍀🌸]{1,40}", raw)
            or re.search(r"\d.*\d.*\d|[A-Za-z]{10}|路|街|巷|号楼|弄|省|市|区|县|村|镇|栋|幢|室|单元|"
                         r"地址|电话|手机|密钥|密码|收件|token|secret|key|wxid", raw, re.I)):
        return fallback
    return shown_name(raw, 12)


def _count(n):
    return n if type(n) is int and 0 <= n < 10**9 else 0


def _version():
    from .settings import ROOT
    try:
        git = ROOT / ".git"
        head = (git / "HEAD").read_text().strip()
        if head.startswith("ref: refs/"):
            ref = head[5:]
            if (git / ref).is_file():
                head = (git / ref).read_text().strip()
            else:
                head = next(x.split()[0] for x in (git / "packed-refs").read_text().splitlines() if x.endswith(" " + ref))
        return head[:7] if re.fullmatch("[a-f0-9]{40,64}", head) else ""
    except (OSError, ValueError, StopIteration):
        return ""


class LiveStatus:
    def __init__(self, settings, clock=time.time, mono=time.monotonic, refresh=None):
        self.path = Path(settings.agent_home) / "live_status.json"
        self.clock, self.mono, self.refresh = clock, mono, refresh
        self.slow = getattr(settings, "live_slow_sec", 30)
        self.started = clock()
        self.version = _version()
        self.lock, self.changed = threading.RLock(), threading.Event()
        self.closed, self.seq = False, 0
        self.jobs, self.recent = {}, []
        self.day = ""
        self.gateway = {"ok": False, "source_id": "", "last_poll_at": 0, "error": ""}
        style = getattr(settings, "card_style", "compact")
        self.mode = {"autonomy": "manual", "quiet_active": False, "card_style": style if style in ("verbose", "clean") else "compact"}
        # The picking site and WeChat Shop are different services. Never infer
        # the latter's permissions from a healthy site or another shop.
        self.health = {k: dict(status="unknown", label="未检测", checked_at=0)
                       for k in ("dy", "jst", "xhs", "wx_shop", "site")}
        self.health.update(hat_index=dict(status="unknown", label="未检测", synced_at=0),
                           backup=dict(status="unknown", label="暂无演练记录", last_at=0))
        self.queued, self.waiting, self.paused = [], 0, False
        self._roll()
        self._restore_today()
        self.writer = threading.Thread(target=self._write_loop, daemon=True, name="agent-status")

    def _roll(self):
        day = time.strftime("%Y-%m-%d", time.localtime(self.clock()))
        if self.day != day:
            self.day, self.times = day, []
            self.today = dict.fromkeys(("recovered_steps", "requeues", "looked", "cards", "auto_done", "errors", "error_steps",
                                        "model_calls", "p95_sec", "tokens_total"), 0)

    def _restore_today(self):
        # Same-day restart. Never import free text, old jobs or decisions from disk.
        try:
            saved = json.loads(heartbeat_io.retry_busy(self.path.read_text, "utf-8"))
            if saved["schema_version"] != 1 or saved["day"] != self.day:
                return
            times = saved["elapsed_ms"]
            if not isinstance(times, list) or any(type(t) is not int or not 0 <= t < 10**9 for t in times):
                return
            if not isinstance(saved["today"], dict):
                return
            counts = {k: _count(saved["today"].get(k, 0)) for k in self.today if k != "p95_sec"}
            self.times = sorted(times)
            self.today.update(counts)
        except (OSError, ValueError, TypeError, KeyError, RecursionError):
            pass

    def start(self):
        self.writer.start()
        self.changed.set()

    def stop(self):
        with self.lock:
            self.closed = True
        self.changed.set()
        self.writer.join(timeout=HEARTBEAT)

    def _write_loop(self):
        while True:
            self.changed.wait(HEARTBEAT)
            self.changed.clear()
            if self.refresh:
                with contextlib.suppress(Exception):
                    self.refresh(self)
            try:
                view = self.snapshot()
                self._write(view)
            except Exception:
                if self.closed:
                    return
                continue
            if view["state"] == "stopped":
                return

    def _write(self, view):
        temp = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.path.parent,
                                             prefix=".live-", delete=False) as f:
                temp = Path(f.name)
                json.dump(view, f, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            heartbeat_io.retry_busy(os.replace, temp, self.path)
        except Exception:
            if temp is not None:
                with contextlib.suppress(OSError):
                    temp.unlink()

    def previous_outage(self, code):
        # A saved outage has not been checked by this process yet.
        with self.lock:
            if code in self.health:
                self.health[code] = dict(status="warn", label="上次异常，等待复查", checked_at=0)

    def platform(self, code, ok):
        if code in ("dy", "xhs", "jst", "wx_shop", "site"):
            with self.lock:
                self.health[code] = dict(status="ok" if ok else "error", label="正常" if ok else "掉线",
                                         checked_at=self.clock())
                self.changed.set()

    def index(self, state):
        at = state.get("success")
        if type(at) in (float, int) and 0 < at <= self.clock():
            label = f"{_count(state.get('entries'))} 条 · {_count(state.get('codes'))} SKU"
            self.health["hat_index"] = dict(status="error" if state.get("error") else "ok", label=label, synced_at=at)

    def poll(self, ok, source=""):
        with self.lock:
            self.gateway.update(ok=ok, error="" if ok else "网关连接失败")
            if ok:
                self.gateway.update(source_id=source if isinstance(source, str) and re.fullmatch("[0-9a-f]{32}", source) else "",
                                    last_poll_at=self.clock())
            self.changed.set()

    def snapshot(self):
        with self.lock:
            self._roll()
            jobs = [dict(j.view) for j in self.jobs.values()]
            reason = "请核对网关来源和恢复状态" if self.paused else self.gateway["error"]
            stage = ("stopped" if self.closed else "degraded" if reason else jobs[0]["stage"] if jobs
                     else "settling" if self.queued else "idle")
            alerts = [reason] if reason else []
            for key, label in (("jst", "聚水潭"), ("dy", "抖音"), ("xhs", "小红书"),
                               ("wx_shop", "微信小店"), ("site", "选款网站")):
                if self.health[key]["status"] == "error":
                    alerts.append(label + "掉线")
            if self.times:
                self.today["p95_sec"] = self.times[math.ceil(len(self.times) * .95) - 1] / 1000
            return dict(schema_version=1, day=self.day, elapsed_ms=list(self.times), state="stopped" if self.closed else "running", pid=os.getpid(),
                        version_commit=self.version, started_at=self.started, heartbeat_at=self.clock(),
                        stage=stage, stage_label=STAGES[stage], gateway=dict(self.gateway), mode=dict(self.mode),
                        active_jobs=jobs, queued=self.queued, recent=list(self.recent), alerts=alerts,
                        today=dict(self.today, waiting_cards=self.waiting), health=dict(self.health))

    def finish(self, job, outcome):
        with self.lock:
            del self.jobs[job.id]
            row = job.result(outcome)
            self.recent.insert(0, row)
            del self.recent[RECENT:]
            self._roll()
            t = self.today
            t["looked"] += job.source == "look"
            t["cards"] += len(job.cards)
            t["auto_done"] += outcome == "auto_done" and not job.deferred
            t["errors"] += row["status"] == "error"
            t["error_steps"] += row["error_steps"]
            t["recovered_steps"] += row["recovered_steps"]
            t["requeues"] += outcome == "rate_requeued"
            t["model_calls"] += row["model_calls"]
            t["tokens_total"] += row["tokens_in"] + row["tokens_out"]
            bisect.insort(self.times, round(row["elapsed_sec"] * 1000))
            self.changed.set()


class Job:
    def __init__(self, live, source):
        self.live, self.source, self.start = live, source, live.mono()
        self.spans, self.cards = [], []
        self.deferred, self.executed = False, None
        self.incomplete, self.read_limited = "", False
        with live.lock:
            live.seq += 1
            self.id = f"job-{live.seq}"
            name = {"operator": "店主", "ships": "物流跟进", "sites": "选款申请"}.get(source, "微信会话")
            self.view = dict(id=self.id, chat_name=name, chat_kind="private", track="deep", stage="reading",
                             stage_label=STAGES["reading"], detail="", step=0, step_total=0, started_at=live.clock())
            live.jobs[self.id] = self
            live.changed.set()

    def result(self, outcome):
        elapsed = max(0, self.live.mono() - self.start)
        waiting = outcome == "rate_requeued"
        if waiting:
            for span in self.spans:
                if span["status"] == "error" and (span.get("reason") == REASONS["limit"]
                        or not self.read_limited and span["kind"] == "llm"):
                    span.update(status="waiting", reason="读取限流" if self.read_limited else "模型限流")
        errors = sum(s["status"] == "error" for s in self.spans)
        recovered = sum(s["status"] == "recovered" for s in self.spans)
        status = ("error" if errors or outcome == "error" or self.incomplete else "waiting" if waiting
                  else "slow" if elapsed > self.live.slow else "recovered" if recovered else "ok")
        card = self.executed or (self.cards[-1] if self.cards else 0)
        kind, label = ("card", "生成待确认方案") if card else ("look", "处理会话")
        if self.executed is not None:
            kind, label = "execution", "执行已批准操作"
        summary = f"已生成待确认 #{card}" if kind == "card" else label
        if self.executed is not None:
            summary = f"#{card} 执行结束" if card else "定时发送结束"
        if self.deferred:
            summary = "已排队，静默时段结束后复核发送"
        if waiting and not errors:
            summary = ("读取限流" if self.read_limited else "模型限流") + " · 已排队重试"
        elif status == "error":
            first = next((s for s in self.spans if s["status"] == "error"), {})
            reason = self.incomplete or first.get("reason") or (first.get("label", "") + "失败" if first else "处理未完成")
            if waiting:
                reason += " · 另有步骤待重试"
            elif self.read_limited:
                reason = "读取限流，未完成"
            summary += " · " + reason
        elif recovered:
            summary += f" · 重试成功 {recovered} 步"
        return dict(id=self.id, at=self.live.clock(), chat_name=self.view["chat_name"], kind=kind, card_id=card,
                    action_label=label, summary=summary, elapsed_sec=round(elapsed, 3), status=status, badge=BADGES[status],
                    model_calls=sum(s["kind"] == "llm" for s in self.spans),
                    tool_calls=sum(s["kind"] == "tool" for s in self.spans), error_steps=errors, recovered_steps=recovered,
                    tokens_in=sum(s.get("tokens_in", 0) for s in self.spans),
                    tokens_out=sum(s.get("tokens_out", 0) for s in self.spans),
                    spans=sorted(self.spans, key=lambda s: s["offset_ms"]))


def read_limit():
    job = _JOB.get()
    if job:
        job.read_limited = True


def incomplete(capped):
    job = _JOB.get()
    if job:
        job.incomplete = "步数用完" if capped else "未得出结论"


@contextlib.contextmanager
def tracking(live, source, meter):
    if live is None or _JOB.get() is not None:
        yield
        return
    try:
        job = Job(live, source)
    except Exception:
        yield
        return
    token = _JOB.set(job)
    try:
        yield
    finally:
        _JOB.reset(token)
        with contextlib.suppress(Exception):
            job.deferred = getattr(meter, "quiet_deferred", False)
            live.finish(job, getattr(meter, "outcome", "noop"))


def stage(code, *, name=None, kind="", track="", tool="", step=0, total=0, card=0):
    job = _JOB.get()
    if not job:
        return
    with job.live.lock:
        if tool or code != job.view["stage"]:
            job.view["detail"] = "正在" + TOOLS.get(tool, "查证资料") if tool else ""
        job.view.update(stage=code, stage_label=STAGES[code])
        if name is not None:
            job.view.update(chat_name=display(name, kind), chat_kind="group" if kind == "group" else "private")
        if track in ("fast", "deep", "escalated"):
            job.view["track"] = track
        if step:
            job.view.update(step=step, step_total=total)
        if card and card not in job.cards:
            job.cards.append(card)
        job.live.changed.set()


@contextlib.contextmanager
def span(kind, tool="", step=0, total=0, bundle=0):
    job = _JOB.get()
    if job is None:
        yield {}
        return
    clock = job.live.mono
    start = clock()
    row = dict(kind=kind, status="error", offset_ms=round((start - job.start) * 1000))
    if kind == "llm":
        stage("thinking", step=step, total=total)
        row.update(label=f"模型请求 · 第 {step} 轮", ttft_ms=None, think_ms=None, first_tool_ms=None,
                   tokens_in=0, tokens_out=0)
    elif kind == "tool":
        tool = tool if isinstance(tool, str) else ""
        stage("proposing" if tool in TOOLS and tool.startswith("propose_") else "thinking", tool=tool)
        row.update(label=TOOLS.get(tool, "查证资料"), tool=tool if tool in TOOLS else "other")
    else:
        job.executed = _count(bundle)
        stage("executing")
        row["label"] = STAGES["executing"]
    request = [row, start, clock, False, []] if kind == "llm" else None
    token = _REQUEST.set(request)
    stats = {}
    try:
        yield stats
        row["status"] = "error" if stats.get("error") else "ok"
        reason = stats.get("reason")
        if isinstance(reason, str) and reason in REASONS:
            row["reason"] = REASONS[reason]
            if reason == "route":
                row["status"] = "routed"
            elif reason == "limit":
                job.read_limited = True
        if request and row["status"] == "ok":
            for previous in request[4]:
                previous.update(status="recovered", reason=REASONS["retry"])
    except Exception as exc:
        if kind == "llm" and getattr(exc, "kind", "") in ("auth", "rate", "timeout", "network"):
            row["reason"] = REASONS[exc.kind]
        raise
    finally:
        _REQUEST.reset(token)
        if request:
            start = request[1]
        row["duration_ms"] = max(0, round((clock() - start) * 1000))
        if kind == "llm":
            usage = stats.get("usage")
            if isinstance(usage, dict):
                row.update(tokens_in=_count(usage.get("in")), tokens_out=_count(usage.get("out")))
            if "_thinking" in row:
                row["think_ms"] = row["duration_ms"] - row.pop("_thinking")
        with job.live.lock:
            job.spans.append(row)


def begin_request():
    """Count retries separately, including a provider falling back to plain JSON."""
    request = _REQUEST.get()
    job = _JOB.get()
    if request is None or job is None:
        return
    row, start, clock, previous, retries = request
    now = clock()
    if previous:
        with job.live.lock:
            retries.append(dict(row))
            job.spans.append(retries[-1])
        row.update(ttft_ms=None, think_ms=None, first_tool_ms=None)
    request[1], request[3] = now, True
    row.update(offset_ms=round((now - job.start) * 1000))


def failed_request():
    request = _REQUEST.get()
    if request is not None:
        row, start, clock, _, _ = request
        row["duration_ms"] = round((clock() - start) * 1000)
        if "_thinking" in row:
            row["think_ms"] = row["duration_ms"] - row.pop("_thinking")


def stream_event(event, anthropic):
    """Only temporal boundaries. Keep unavailable values null for non-streamed replies."""
    request = _REQUEST.get()
    if not request:
        return
    row, start, clock, _, _ = request
    ms = round((clock() - start) * 1000)
    if row["ttft_ms"] is None:
        row["ttft_ms"] = ms
    if anthropic:
        block = event.get("content_block") or event.get("delta") or {}
        typ = block.get("type") if isinstance(block, dict) else ""
        thinking = typ in ("thinking", "thinking_delta")
        tool = typ == "tool_use"
        finished = tool or typ in ("text", "text_delta") or event.get("type") == "content_block_stop"
    else:
        choices = event.get("choices")
        choice = choices[0] if isinstance(choices, list) and choices else {}
        delta = choice.get("delta") if isinstance(choice, dict) else {}
        if not isinstance(delta, dict):
            return
        thinking, tool = bool(delta.get("reasoning_content")), bool(delta.get("tool_calls"))
        finished = tool or bool(delta.get("content")) or bool(choice.get("finish_reason"))
    if thinking:
        row.setdefault("_thinking", ms)
    if finished and "_thinking" in row:
        row["think_ms"] = (row["think_ms"] or 0) + ms - row.pop("_thinking")
    if tool and row["first_tool_ms"] is None:
        row["first_tool_ms"] = ms
