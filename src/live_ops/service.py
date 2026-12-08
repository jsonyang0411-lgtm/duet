"""直播千川投放在机器人这一侧的服务（docs/live-ops-design.md 第四节）。

- ``handle``：路由步骤 ``live_ops`` 调它。提需求人私聊里的口令变成中转任务（快轨 ``live_fast``、慢轨 ``live_ai``），
  审批人打字发的「确认 Qxx」变成 ``commit`` 任务。机器人自己不碰千川，也不碰 ``limits.json``。
- ``on_fast_result`` / ``on_ai_result``：任务做完，把结果说给该听的人；出了单就登记进 ``live_ops.db``，审批卡只发审批人。
- ``push``：``POST /relay/live-push``，本机哨兵推战报、告警、审批卡；收件人这里定，请求里不能指定。

权责分离：谁都可以提需求（``requesters``），只有 ``approver`` 的打字消息能批；这一条在这里判一次，
``qc_engine commit`` 用 ``limits.json`` 的 ``approver_wxid`` 再判一次。
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from typing import Callable, Optional

from ..relay.attachments import HOLD_SEC, KINDS, attachment_kind
from ..relay.service import KINDS_WINDOW_SEC, MAX_AGE_SEC, job_meta
from ..relay.store import LIVE_AI, LIVE_FAST, session_key
from .commands import HELP, Command, parse_code, parse_command
from .store import OPEN_STATES, LiveOpsStore

logger = logging.getLogger(__name__)

PUSH_KINDS = ("report", "alert", "approval_card")
PUSH_MAX_CHARS = 4000
SNAPSHOT_TASK_LINES = 12             # 「投 查数」的文字里最多列几条在投的追投（实测一天 200 多条，大多已结束）
PUSH_KEYS = {"source", "kind", "text", "image_path", "plan"}
IMAGE_SUFFIXES = (".png", ".jpg")
LOOPBACK = ("127.0.0.1", "::1", "::ffff:127.0.0.1")
EXIT_FRESH_READ_ABORTED = 41         # tools/live_ops/qc_engine.py 的退出码
EXIT_ALREADY_COMMITTED = 42
EXIT_LOCK_TIMEOUT = 43
STATUS_WORDS = {"pending": "待审批", "committing": "执行中", "fresh_aborted": "刚出单被拦，可强关", "done": "已执行",
                "rejected": "已拒绝", "expired": "已过期", "failed": "未执行", "uncertain": "结果不确定"}
_QUOTE_PREFIX = re.compile(r"^\s*wxid_[a-zA-Z0-9]+:\s*")
_VOICE = re.compile(r"^\[语音\]\s*(.*)$", re.S)
_PLAN_ID = re.compile(r"^Q\d+$")
_DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")
_SOURCE = re.compile(r"^[a-z][a-z0-9_-]{0,30}$")


class LiveOpsService:
    def __init__(self, config, relay, *, send: Callable[[str, str], bool],
                 send_file: Optional[Callable[[str, str], bool]] = None,
                 is_creator: Optional[Callable[[str], bool]] = None,
                 store: Optional[LiveOpsStore] = None, clock: Callable[[], float] = time.time):
        self._relay = relay
        self._send = send
        self._send_file = send_file
        self._is_creator = is_creator
        self._clock = clock
        self.store = store if store is not None else LiveOpsStore(getattr(config, "live_ops_db", "data/live_ops.db"))
        self.prefix = str(getattr(config, "live_ops_prefix", "投") or "投")
        self.approver = str(getattr(config, "live_ops_approver_wxid", "") or "").strip()
        listed = [str(w).strip() for w in getattr(config, "live_ops_requester_wxids", None) or []]
        self.requesters = {w for w in [self.approver, *listed] if w}
        self._report_to_requesters = getattr(config, "live_ops_report_to_requesters", "off") == "on"
        self._workspace = str(getattr(config, "live_ops_workspace", "") or "")
        relay.register_kind(LIVE_FAST, self.on_fast_result)
        relay.register_kind(LIVE_AI, self.on_ai_result)
        relay.live_push = self.push

    # ── 给微信后端的两个判断 ─────────────────────────────────────────────

    def is_party_chat(self, username: str) -> bool:
        """这个私聊要读（审批人和提需求人的）。"""
        return username in self.requesters

    def _command(self, msg: dict) -> tuple[Optional[Command], bool]:
        """``(这条消息是哪条口令 / 审批码, 是不是语音)``；不是投放的话是 ``(None, …)``。"""
        if msg.get("is_group", True) or str(msg.get("sender_id", "")) not in self.requesters:
            return None, False
        try:
            msg_type = int(msg.get("msg_type", 1) or 1)
        except (TypeError, ValueError):
            return None, False
        if msg_type not in (1, 34):
            return None, False
        text = _QUOTE_PREFIX.sub("", str(msg.get("content", "") or "")).strip()
        if msg_type == 34:
            heard = _VOICE.match(text)
            text = heard.group(1).strip().rstrip("。.！!，,、 ") if heard else ""
        return parse_code(text) or parse_command(text, self.prefix), msg_type == 34

    def claims(self, msg: dict) -> bool:
        return self._command(msg)[0] is not None

    def is_fast_message(self, msg: dict) -> bool:
        """不用等连发合并的消息（``MessageBurstBuffer.bypass``）：口令和审批码。"""
        return self.claims(msg)

    # ── 微信来的 ───────────────────────────────────────────────────────

    def handle(self, msg: dict) -> tuple[bool, Optional[str]]:
        """``(matched, reply)``：matched = 这条是投放的口令或审批码。"""
        cmd, voice = self._command(msg)
        if cmd is None:
            return self._attachment(msg)
        now = self._clock()
        timestamp = float(msg.get("timestamp", 0) or 0)
        if timestamp and now - timestamp > MAX_AGE_SEC:      # 启动时重放的旧消息：不是指令
            return True, None
        sender, chat = str(msg["sender_id"]), str(msg["chat_id"])
        self.store.expire(now)
        if voice and (cmd.kind in ("approve", "force", "reject") or cmd.op == "code"):
            return True, "语音不能审批：请打字发审批码"
        if cmd.kind in ("approve", "force", "reject"):
            return True, self._decide(cmd, sender, now)
        if cmd.kind == "usage":
            return True, cmd.text
        if cmd.kind == "local":
            return True, self._local(cmd, chat, now)
        if cmd.kind == "fast":
            meta = {"op": cmd.op, "requester": sender}
            if cmd.op == "prepare":
                meta.update(action=cmd.action, params=cmd.params)
            self._relay.submit(chat, sender, f"{cmd.op} {cmd.action}".strip(), kind=LIVE_FAST, meta=meta, fresh=True,
                               input_closed=True)
            return True, self._offline(LIVE_FAST)
        # 暂存的图片 / 文件只跟参谋的任务走（和 cc 共用中转的那一个队列：谁先来谁带走）；固定口令不动它
        files, problems = self._relay.collect(self._relay.take_held(chat))
        self._relay.submit(chat, sender, cmd.text, kind=LIVE_AI, meta={"requester": sender}, files=tuple(files))
        notes = ([f"带 {len(files)} 个附件"] if files else []) + problems
        reply = self._offline(LIVE_AI) or "收到，参谋在看"
        return True, reply + (f"（{'；'.join(notes)}）" if notes else "")

    def _attachment(self, msg: dict) -> tuple[bool, Optional[str]]:
        """提需求人私聊里的一张图片 / 一个文件：暂存 ``HOLD_SEC``，下一条交给参谋的「投 …」带上它。发的人同时也能用 cc
        时不在这里接：中转自己收（``ClaudeRelay.handle``，回执照旧），存进的是同一个队列。"""
        sender = str(msg.get("sender_id", ""))
        kind = attachment_kind(msg)
        if not kind or msg.get("is_group", True) or sender not in self.requesters or self._relay.allows(sender):
            return False, None
        timestamp = float(msg.get("timestamp", 0) or 0)
        if timestamp and self._clock() - timestamp > MAX_AGE_SEC:
            return False, None
        count = self._relay.hold(str(msg["chat_id"]), kind, msg)
        return True, (f"收到{KINDS[kind]}，下一条「{self.prefix} ...」会带上它"
                      f"（现在有 {count} 个附件，{HOLD_SEC // 60} 分钟内有效）")

    def _offline(self, kind: str) -> Optional[str]:
        seen = self._relay.kind_seen(kind)
        if seen is not None and self._clock() - seen <= KINDS_WINDOW_SEC:
            return None
        return "已收到，但投放 worker 不在线：它上线后才会处理"

    def _decide(self, cmd: Command, sender: str, now: float) -> str:
        """一条审批码点到的每张单各判各的，按写的顺序一张张提交（快轨 worker 和 ``qc_write.lock`` 保证串行执行）；
        几张单的回执合成一条，每张一行。"""
        ids = cmd.plan_ids or (cmd.plan_id,)
        lines, queued = [], False
        for plan_id in ids:
            try:
                text, sent = self._decide_one(cmd.kind, plan_id, sender, now)
            except Exception:
                if len(ids) == 1:
                    raise
                logger.exception("LIVE_OPS: %s of a batch was not decided", plan_id)
                text, sent = f"{plan_id} 处理出错了，没有执行", False
            lines.append(text)
            queued = queued or sent
        offline = self._offline(LIVE_FAST) if queued else None
        if len(ids) == 1:
            return offline or lines[0]
        word = {"approve": "确认", "force": "强关", "reject": "取消"}[cmd.kind]
        return "\n".join([f"批量{word} {len(ids)} 张：", *(f"· {line}" for line in lines), *([offline] if offline else [])])

    def _decide_one(self, kind: str, plan_id: str, sender: str, now: float) -> tuple[str, bool]:
        """``(这张单的回执, 是不是提交了执行任务)``。"""
        plan = self.store.get(plan_id)
        if plan is None:
            return f"没有 {plan_id} 这张单", False
        if kind == "reject":
            if sender != self.approver and sender != plan["requester_chat_id"]:
                return f"{plan_id} 只有审批人或提这张单的人能取消", False
            if not self.store.move(plan_id, "rejected", only_from=OPEN_STATES, decided_at=now, decided_by=sender):
                return f"{plan_id} 现在是「{STATUS_WORDS.get(plan['status'], plan['status'])}」，不用取消", False
            self.store.add_event(plan_id, "reject", sender, now=now)
            self._tell_requester(plan, f"{plan_id} 已被取消", but=sender)
            return f"{plan_id} 已取消，不会执行", False
        if sender != self.approver:
            self.store.add_event(plan_id, "approve_refused", sender, "not the approver", now)
            return "只有审批人能确认执行", False
        allowed = ("fresh_aborted",) if kind == "force" else OPEN_STATES
        if plan["status"] not in allowed:
            if kind == "force" and plan["status"] == "pending":
                return f"{plan_id} 没被「刚出单」拦过：正常发「确认 {plan_id}」", False
            return f"{plan_id} 现在是「{STATUS_WORDS.get(plan['status'], plan['status'])}」，不能执行", False
        if not self.store.move(plan_id, "committing", only_from=allowed, decided_at=now, decided_by=sender):
            return f"{plan_id} 已经在处理了", False
        force = kind == "force"
        try:
            _, job_id = self._relay.submit(
                plan["approver_chat_id"], sender, f"commit {plan_id}", kind=LIVE_FAST, fresh=True, input_closed=True,
                meta={"op": "commit", "plan_id": plan_id, "digest": plan["digest"], "approved_by": sender,
                      "force_close": force})
        except Exception:
            self.store.move(plan_id, plan["status"], only_from=("committing",))
            raise
        self.store.move(plan_id, "committing", commit_job_id=job_id)
        self.store.add_event(plan_id, "approve", sender, "force_close" if force else "", now)
        return f"{plan_id} 执行中", True

    def _local(self, cmd: Command, chat: str, now: float) -> str:
        if cmd.op == "help":
            return HELP.replace("投放口令：", f"投放口令（前面加「{self.prefix} 」）：")
        if cmd.op == "new_session":
            self._relay.store.reset_session(session_key(LIVE_AI, chat), now)
            return f"好，新的一场{('「' + cmd.text + '」') if cmd.text else ''}：参谋从头开始，不带上一场的上下文"
        lines = []
        for plan in self.store.open_plans():
            left = max(0, int(plan["expires_at"] - now))
            lines.append(f"{plan['plan_id']}｜{STATUS_WORDS.get(plan['status'], plan['status'])}｜"
                         + (plan["card_text"].splitlines()[0] if plan["card_text"] else plan["action"])
                         + (f"｜还剩 {left // 60} 分 {left % 60} 秒" if plan["status"] in OPEN_STATES else ""))
        workers = "、".join(f"{name}{'在线' if self._offline(kind) is None else '不在线'}"
                           for name, kind in (("快轨", LIVE_FAST), ("参谋", LIVE_AI)))
        return "\n".join([f"投放 worker：{workers}", *(lines or ["没有待审批的单"])])

    # ── 说给人听 ───────────────────────────────────────────────────────

    def _tell(self, chat: str, text: str) -> bool:
        try:
            return bool(self._send(chat, text))
        except Exception:
            logger.exception("LIVE_OPS: a message was not sent")
            return False

    def _tell_requester(self, plan: dict, text: str, but: str = "") -> None:
        requester = plan["requester_chat_id"]
        if requester and requester not in (self.approver, but):
            self._tell(requester, text)

    def _approver_problem(self) -> str:
        """审批卡 / 告警能不能发给审批人（"" = 能）。"""
        if not self.approver or self.approver.endswith("@chatroom"):
            return "没有配置审批人（LIVE_OPS_APPROVER_WXID）"
        try:
            if self._is_creator is not None and self._is_creator(self.approver):
                return "审批人的 wxid 是一位已登记达人的：不往那里发"
        except Exception:
            logger.exception("LIVE_OPS: could not check the approver against the creators")
            return "核对不了审批人是不是已登记达人：这次不发"
        return ""

    def _register(self, plan, requester: str, source: str, card: str, now: float) -> str:
        """登记一张引擎出的单并把审批卡发给审批人；返回 "" 或者没发成的原因。"""
        if not isinstance(plan, dict) or not _PLAN_ID.match(str(plan.get("plan_id", ""))) \
                or not _DIGEST.match(str(plan.get("digest", ""))) or not str(card or "").strip():
            return "出的单不完整，没有登记"
        try:
            expires = plan.get("expires_ts", plan.get("expires_at"))
            expires = float(expires)
        except (TypeError, ValueError):
            return "出的单没有有效期，没有登记"
        why = self._approver_problem()
        if why:
            return why
        plan_id = plan["plan_id"]
        added = self.store.add_plan(plan_id=plan_id, action=str(plan.get("action", "")), digest=plan["digest"],
                                    requester=requester, approver=self.approver, source=source, card_text=card,
                                    budget_delta=float(plan.get("budget_delta_yuan") or 0), expires_at=expires, now=now)
        if not added:
            return ""                                  # 同一张单再来一次（结果重投）：卡已经发过
        self.store.add_event(plan_id, "prepare", requester, source, now)
        if not self._tell(self.approver, card):
            return f"{plan_id} 的审批卡没发出去"
        if requester != self.approver:
            self._tell(requester, f"已出单 {plan_id}，等审批人确认")
        return ""

    # ── 任务做完 ───────────────────────────────────────────────────────

    def on_fast_result(self, job: dict) -> bool:
        meta = job_meta(job)
        op, chat, now = str(meta.get("op", "")), str(job["chat_id"]), self._clock()
        try:
            data = json.loads(job.get("result_text") or "") if job["status"] == "done" else None
        except ValueError:
            data = None
        result = data.get("result") if isinstance(data, dict) and isinstance(data.get("result"), dict) else None
        if op == "commit":
            self._commit_result(meta, data.get("exit_code") if result is not None else None, result or {}, now)
            return True
        if result is None:
            self._tell(chat, "这条投放指令没做成（worker 掉线或出错），请重发")
            return True
        if not result.get("ok"):
            self._tell(chat, f"没做成：{result.get('message') or '原因不明'}")
        elif op == "prepare":
            why = self._register(result, chat, "fast", str(result.get("card_text") or ""), now)
            if why:
                self._tell(chat, why)
        elif op == "snapshot":
            self._tell(chat, self._snapshot_text(result))
            self._send_outfiles(job, chat)
        elif op == "doctor":
            problems = [str(p) for p in result.get("problems") or []]
            self._tell(chat, "✅ 体检通过：千川账号、写主机、限额都正常" if not problems else
                       "体检有问题：\n" + "\n".join(f"· {p}" for p in problems))
        elif op == "ledger":
            self._tell(chat, f"本场（{result.get('day')}）新增预算 ¥{result.get('session_added_budget_yuan')} / "
                             f"¥{result.get('session_added_budget_cap_yuan')}，降 ROI {result.get('roi_drops_today')} 次，"
                             f"写操作 {len(result.get('rows') or [])} 条")
        return True

    @staticmethod
    def _snapshot_text(result: dict) -> str:
        lines = [str(result.get("summary_text") or "")]
        active = [task for task in result.get("heat_tasks") or [] if task.get("short_no") is not None]   # 没短编号 = 已结束
        for task in active[:SNAPSHOT_TASK_LINES]:
            lines.append(f"#{task.get('short_no')} {task.get('video_label') or task.get('task_id')}｜"
                         f"{'放量' if task.get('mode') == 'nobid' else '控成本'}｜¥{task.get('cost')} / {task.get('orders')} 单")
        if len(active) > SNAPSHOT_TASK_LINES:
            lines.append(f"…在投的还有 {len(active) - SNAPSHOT_TASK_LINES} 条，看战报图")
        lines += [f"⚠️ {alert.get('summary')}" for alert in result.get("alerts") or []]
        return "\n".join(line for line in lines if line)

    def _send_outfiles(self, job: dict, chat: str) -> None:
        if self._send_file is None:
            return
        for item in self._relay.store.outfiles(job["id"]):
            try:
                self._send_file(chat, item["path"])
            except Exception:
                logger.exception("LIVE_OPS: a report picture was not sent")

    def _commit_result(self, meta: dict, exit_code, result: dict, now: float) -> None:
        plan_id = str(meta.get("plan_id", ""))
        plan = self.store.get(plan_id)
        if plan is None:
            return
        message = str(result.get("receipt") or result.get("message") or "")
        state = str(result.get("state") or "")
        if exit_code == 0:
            status, event = "done", "commit_ok"
        elif exit_code == EXIT_FRESH_READ_ABORTED:
            status, event = "fresh_aborted", "fresh_abort"
        elif exit_code == EXIT_LOCK_TIMEOUT:
            status, event, message = "pending", "commit_fail", f"{plan_id} 没执行：有另一条写操作在途，稍后再发「确认 {plan_id}」"
        elif exit_code == EXIT_ALREADY_COMMITTED:
            status, event = ("done" if state == "verified_success" else "failed" if state == "failed" else "uncertain"), \
                            "commit_fail"
        elif exit_code is None:                        # worker 没把结果传回来：可能已经写出去了
            status, event = "uncertain", "commit_fail"
            message = f"⚠️ {plan_id} 的执行结果没传回来。不要重发，请先到千川页面核对实际状态"
        elif state == "uncertain" or exit_code == 130:
            status, event = "uncertain", "commit_fail"
        else:
            status, event = "failed", "commit_fail"
        self.store.move(plan_id, status, result_text=message)
        self.store.add_event(plan_id, event, str(meta.get("approved_by", "")), f"exit {exit_code}", now)
        text = message or f"{plan_id}：{STATUS_WORDS[status]}"
        self._tell(plan["approver_chat_id"], text)
        self._tell_requester(plan, text)

    def on_ai_result(self, job: dict) -> bool:
        chat, now = str(job["chat_id"]), self._clock()
        if job["status"] != "done":
            self._tell(chat, "参谋这次没答上来（超时或出错），请再发一次")
            return True
        raw = str(job.get("result_text") or "")
        try:
            data = json.loads(raw)
        except ValueError:
            data = None
        if not isinstance(data, dict):
            data = {"text": raw, "plans": []}
        text = str(data.get("text") or "").strip()
        if text:
            self._tell(chat, text)
        for plan in data.get("plans") or []:
            why = self._register(plan, chat, "ai", str(plan.get("card_text") or "") if isinstance(plan, dict) else "", now)
            if why:
                self._tell(chat, why)
        self._send_outfiles(job, chat)
        return True

    # ── 哨兵推来的 ─────────────────────────────────────────────────────

    def _report_image(self, given) -> Optional[str]:
        """``image_path`` 只能是投放工作区 ``reports/`` 下的一张图（按解析后的真实路径算）。"""
        if not isinstance(given, str) or not given or not self._workspace:
            return None
        folder = os.path.realpath(os.path.join(self._workspace, "reports"))
        path = os.path.realpath(given)
        if os.path.dirname(path) != folder or not path.lower().endswith(IMAGE_SUFFIXES) or not os.path.isfile(path):
            return None
        return path

    def push(self, body, address: str = "") -> tuple[int, dict]:
        """``POST /relay/live-push``：``(status, answer)``。只收本机来的；请求里不能有收件人。"""
        if address not in LOOPBACK:
            logger.warning("LIVE_OPS: refused a push from %s (not this computer)", address or "?")
            return 403, {"error": "local only"}
        if not isinstance(body, dict) or not set(body) <= PUSH_KEYS:
            return 400, {"error": "the body is {source, kind, text, image_path?, plan?} and nothing else"}
        kind, text, source = body.get("kind"), body.get("text"), body.get("source") or "sentinel"
        if kind not in PUSH_KINDS or not isinstance(text, str) or not text.strip() \
                or not isinstance(source, str) or not _SOURCE.match(source):
            return 400, {"error": "kind must be report, alert or approval_card; text a non-empty string"}
        text = text.strip()
        if len(text) > PUSH_MAX_CHARS:
            return 413, {"error": "too long", "max_chars": PUSH_MAX_CHARS}
        image = None
        if body.get("image_path") is not None:
            image = self._report_image(body["image_path"])
            if image is None:
                return 400, {"error": "image_path must be a .png / .jpg in the workspace's reports folder"}
        why = self._approver_problem()
        if why:
            return 409, {"error": "no approver chat", "why": why}
        now = self._clock()
        if kind == "approval_card":
            why = self._register(body.get("plan"), self.approver, "sentinel", text, now)
            return (409, {"error": "not registered", "why": why}) if why else (200, {"sent": True})
        to = [self.approver]
        if kind == "report" and self._report_to_requesters:
            to += sorted(self.requesters - {self.approver})
        sent = False
        for chat in to:
            if image is not None and self._send_file is not None:
                try:
                    self._send_file(chat, image)
                except Exception:
                    logger.exception("LIVE_OPS: a pushed picture was not sent")
            sent = self._tell(chat, text) or sent
        if kind == "alert":
            self.store.add_event("", "sentinel_alert", source, text[:200], now)
        return (200, {"sent": True}) if sent else (502, {"error": "WeChat did not take it"})
