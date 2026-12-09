"""Proposals: everything the agent does OUTSIDE this computer goes through here, and through one door.

A ``WRITE`` tool only previews (read-only) and files a proposal with ``Proposals.propose``.  Nothing is carried out
when the model calls a tool.  What was proposed is carried out only by ``Proposals.operator_line``, and only when the
OPERATOR's own raw line, read by ``parse_line`` (code, a whole-line grammar), is an approval: ``执行 12``,
``执行 12 的 1、3``.  The entry point calls ``operator_line`` with the raw line before any model call; the model's text
never reaches it, and no tool, no public method, can mark an item approved or run it.

All proposals of one operator turn of one session are a bundle (the card ``#12``); items are numbered from 1.

    proposed -> approved -> executing -> done | failed | unknown      (+ cancelled, stale)

``approved`` is the moment of the operator's word (committed), ``executing`` is committed together with the
idempotency key BEFORE the executor is called; an item found ``executing`` at start-up (the process died mid-way)
becomes ``unknown`` and is never run again by itself.  ``done`` / ``failed`` / ``unknown`` are final: a new try is a new
proposal.  ``unknown`` (a result nobody can vouch for: the platform may have written) blocks a later approval of the
same target until the operator says ``已处理 N 的 a`` (he looked at the platform by hand).

Three kinds of executors, all over code that already carries the guards (nothing is re-implemented here):
``platform`` (src/prm/platforms.py ``preview`` / ``execute``, under the worker's CLI lock, the ledger of the worker),
``order`` and ``doc`` (tools/assistant/assist.py as a subprocess: its duplicate checks, fingerprints, read-back).
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import sqlite3
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from . import assist as _assist
from .base import ToolError
from .settings import WORKER_FILE, load_module

PLATFORM_ACTIONS = ("dy.designated_commission", "dy.channel_goods", "xhs.direct_plan", "wx.designated_commission",
                    "wx.exclusive_price")
PREVIEW_WAIT_SEC = 120.0            # the CLI lock, for a preview
EXECUTE_WAIT_SEC = 600.0            # ... and for an execution
ORDER_PREVIEW_SEC = 600.0           # assist.py reads 聚水潭 page by page: a preview may be slow
WRITE_TIMEOUT_SEC = 1800.0          # a create / a doc write is never cut short in the middle (assist_hook.py: >= 600 s)
ASSIST_FP_MINUTES = 25              # assist.py's fingerprints live 30 minutes (assistant.json may shorten them)
STATE_WORDS = {"proposed": "", "approved": "（正在核对）", "executing": "（正在做）", "done": "（已做好）",
               "failed": "（没做成）", "unknown": "（结果不确定）", "cancelled": "（已取消）",
               "stale": "（作废了，要重新提议）"}
HOW_TO = "回「执行 {b}」全部执行｜「执行 {b} 的 1、3」只执行这几项｜「取消 {b}」不做"
DOC_PAGE_LINE = "执行前请在页面上看一眼要写的这几行：回「执行」就算你看过了"
CREATED_WORDS = {"invite_code": "口令", "link": "专属链接", "wx_links": "带货链接", "channel_id": "渠道品 ID",
                 "group_id": "计划 ID", "plan_name": "计划名", "item_count": "款数", "live_price": "直播价（元）",
                 "strategy_ids": "策略号", "item_id": "渠道商品 ID", "campaign_id": "计划号", "return_status": "状态",
                 "sample_order_no": "寄样单号", "return_order_no": "退样单号"}
MODEL_SEES = ("channel_id", "item_count", "live_price", "sample_order_no", "return_order_no", "return_status")
# (the 口令, the links and the plan's name are for the operator and the creator only: the drafting model of the bot
#  never reads them back either: they reach her through the reply's {口令} / {链接} placeholders, bot-side)

_FULL = str.maketrans({"０": "0", "１": "1", "２": "2", "３": "3", "４": "4", "５": "5", "６": "6", "７": "7", "８": "8",
                       "９": "9", "＃": "#", "　": " "})
_SEP = r"(?:[ \t]*[、,，][ \t]*|[ \t]+)"
_CMD = re.compile(r"(执行|取消|看|已处理)[ \t]*#?[ \t]*([1-9][0-9]{0,5})(?:[ \t]*的[ \t]*([1-9][0-9]{0,2}(?:%s[1-9][0-9]{0,2})*))?。?"
                  % _SEP)
_PHONE = re.compile(r"(?<![0-9])(1[3-9][0-9])[0-9]{4}([0-9]{4})(?![0-9])")
_CTRL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def parse_line(text) -> Optional[Tuple[str, int, Optional[List[int]]]]:
    """``(verb, bundle, items)`` when the WHOLE line is an approval command, else None (the line goes to the model).
    Full-width digits and spaces are read as ASCII; one trailing 「。」 is allowed; nothing else is."""
    if not isinstance(text, str):
        return None
    line = text.translate(_FULL).strip(" \t\r\n")
    if "\n" in line or "\r" in line or len(line) > 80:
        return None
    m = _CMD.fullmatch(line)
    if m is None:
        return None
    verb, number = m.group(1), int(m.group(2))
    items = list(dict.fromkeys(int(x) for x in re.split(_SEP, m.group(3)))) if m.group(3) else None
    if (verb == "看" and items is not None) or (verb == "已处理" and (items is None or len(items) != 1)):
        return None
    return verb, number, items


def tail(value) -> str:
    text = str(value or "").strip()
    return text if len(text) <= 4 else "…" + text[-4:]


def safe(text, ids=()) -> str:
    """A line as a person reads it here: no control characters, the creators' ids by their last 4, phones masked."""
    text = _CTRL.sub("", str(text))
    for one in sorted({str(i).strip() for i in ids if len(str(i).strip()) > 4}, key=len, reverse=True):
        text = text.replace(one, tail(one))
    return _PHONE.sub(r"\1****\2", text)


def digest_of(payload: dict, run: Any, lines: List[str]) -> str:
    """What the operator was shown, as one hash: the checked payload, what an approval runs, the verdict (always
    ``ready`` here), the preview's lines.  The assist.py fingerprint is left out (it is new with every preview)."""
    body = {"payload": {k: v for k, v in payload.items() if k != "fingerprint"}, "run": run, "verdict": "ready",
            "lines": list(lines)}
    return hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")).hexdigest()


@dataclass
class Handled:
    text: str          # what the operator reads
    note: str          # the same facts for the model (no secrets)


@dataclass
class Preview:
    ok: bool
    lines: List[str] = field(default_factory=list)
    run: Any = None
    problems: List[str] = field(default_factory=list)
    payload: Dict[str, Any] = field(default_factory=dict)      # what a preview adds to the stored payload


@dataclass
class Outcome:
    state: str                 # done | failed | unknown
    lines: List[str]
    note: str
    record: Dict[str, Any]
    result: str


class Busy(Exception):
    """The platform's CLI lock was not had in time: nothing was started."""


# ── the kinds ─────────────────────────────────────────────────────────────────────────────────────────────────────

class Kind:
    name = ""
    recheck_always = False
    assist_fingerprint = False

    def __init__(self, settings):
        self.s = settings

    def max_age(self) -> float:
        minutes = min(self.s.preview_minutes, ASSIST_FP_MINUTES) if self.assist_fingerprint else self.s.preview_minutes
        return minutes * 60.0

    def enter(self, stack: contextlib.ExitStack, wait: float):
        return None

    def verify(self, payload: dict) -> str:
        return ""

    def make_key(self, item: dict) -> str:
        return str(item["payload"].get("fingerprint") or "")

    def ids(self, payload: dict) -> list:
        return []

    def targets(self, payload: dict, run: Any) -> List[str]:
        return []

    def title(self, payload: dict) -> str:
        raise NotImplementedError

    def preview(self, payload: dict, held=None) -> Preview:
        raise NotImplementedError

    def execute(self, item: dict, key: str, say: Callable, held) -> Outcome:
        raise NotImplementedError


class PlatformKind(Kind):
    """The five allow-listed platform actions: ``platforms.preview`` / ``execute`` under the worker's CliLock."""

    name = "platform"

    def _env(self):
        worker = load_module("webot_agent_worker", WORKER_FILE)
        platforms = getattr(worker, "platforms", None)
        if platforms is None:
            raise ToolError("这台电脑的 worker 没有平台模块（src/prm/platforms.py）：不碰平台。")
        if Path(worker.HOME_DIR).resolve() != Path(self.s.home).resolve():
            raise ToolError("worker 用的家目录和 agent 的不一样：锁和台账会对不上，不碰平台。")
        config = {**worker.DEFAULTS, **self.s.config}
        configured = str(config.get("prm_workspace") or "").strip()
        catalog = platforms.load_catalog(os.path.realpath(os.path.expanduser(configured))) if configured else None
        return worker, platforms, config, platforms.config(config), catalog

    def enter(self, stack, wait):
        platforms = self._env()[1]
        lock = platforms.CliLock(Path(self.s.home) / "platform" / "cli.lock", wait=wait)
        try:
            return stack.enter_context(lock)
        except (TimeoutError, OSError, platforms.Cancelled) as e:
            raise Busy(f"平台命令锁一直没拿到（{type(e).__name__}）：机器人那边在用平台，什么都没动。过一会儿再试。")

    def make_key(self, item):
        return uuid.uuid4().hex                          # one approval key, 32 hex (``platforms.claim``)

    def ids(self, payload):
        a = payload.get("action") or {}
        return [a.get("creator_platform_id") or ""]

    def title(self, payload):
        platforms = self._env()[1]
        a = payload["action"]
        item = a.get("item_id")
        return " · ".join([platforms.label(a["action"]), f"达人 {tail(a.get('creator_platform_id'))}"]
                          + ([f"商品 {tail(item)}"] if item else []))

    def targets(self, payload, run):
        a = payload["action"]
        creator = str(a.get("creator_platform_id") or "").strip().lower()
        if a["action"] == "xhs.direct_plan" and a.get("items_from"):
            if not set((run or {}).get("steps") or ()) & {"create", "add", "coupons"}:
                return []                       # her 口令 only read back: nothing is opened
            return [f"platform|{a['action']}||{creator}"]
        items = [a.get("item_id")] + list(a.get("extra_item_ids") or [])
        return [f"platform|{a['action']}|{i}|{creator}" for i in items if i]

    def preview(self, payload, held=None):
        worker, platforms, config, cfg, catalog = self._env()
        raw = payload["action"]
        context = dict(worker.invite_context(config, None))
        if (cfg.get("xhs_plan_coupons") and "xhs" in cfg.get("dirs", {}) and isinstance(raw, dict)
                and raw.get("action") == "xhs.direct_plan" and raw.get("items_from")):
            context["coupons"] = True
        block = platforms.preview(raw, cfg, catalog=catalog, context=context)
        action = block.get("action")
        ids = list(self.ids({"action": action or raw})) + [str((block.get("run") or {}).get("buyer_id") or "")]
        if block.get("verdict") != "ready" or not isinstance(action, dict):
            why = platforms.VERDICTS.get(block.get("verdict"), str(block.get("verdict")))
            problems = [safe(p, ids) for p in block.get("problems") or []] or [why]
            return Preview(False, problems=[f"{why}：" + "；".join(problems)] if problems != [why] else problems)
        entry = platforms.catalog_item(catalog, platforms.catalog_platform(action), action.get("item_id") or "")
        facts = [f for s in block.get("steps") or [] for f in s.get("facts") or []] + list(block.get("facts") or [])
        lines = [f"要做的：{platforms.label(action['action'])}"]
        lines += [f"  {d['label']}：{d['value']}" for d in platforms.describe(action, entry)]
        lines += [f"  {f['label']}：{f['value']}" for f in facts if isinstance(f, dict)]
        lines.append("做了会怎样：" + platforms.effect_of(action))
        caveat = (platforms.ACTIONS.get(action["action"]) or {}).get("caveat")
        if caveat:
            lines.append("提醒：" + caveat)
        return Preview(True, [safe(line, ids)[:400] for line in lines[:400]], block.get("run") or {},
                       payload={"action": action})

    def execute(self, item, key, say, held):
        worker, platforms, config, cfg, catalog = self._env()
        action = item["payload"]["action"]
        context = {"packet_id": f"agent-{item['bundle']}-{item['n']}", **worker.invite_context(config, None)}
        if hasattr(platforms, "CLI_HOLD"):
            context[platforms.CLI_HOLD] = held          # a wx read-back lets the lock go while it waits
        if action["action"] == "dy.channel_goods":      # channel products an earlier try made and did not bind
            left = [str(((o["record"] or {}).get("created") or {}).get("channel_id") or "") for o in item["related"]
                    if (o["record"] or {}).get("outcome") != "VERIFIED_SUCCESS"]
            if [c for c in left if c.isdigit()]:
                context["leftover"] = [c for c in left if c.isdigit()][:5]
        record = platforms.execute(action, cfg, plan=item["run"], key=key, ledger=worker.platform_ledger(),
                                   catalog=catalog, context=context)
        written = platforms.written_state(record)
        try:
            checked = platforms.check_record(record)
        except Exception:
            checked = {"outcome": record.get("outcome") or "UNKNOWN", "problems": list(record.get("problems") or [])[:5],
                       "created": {}}
        outcome = checked["outcome"]
        words = f"{outcome}：{platforms.outcome_text(outcome)}"
        ids = self.ids(item["payload"])
        mine = [safe(p, ids) for p in checked.get("problems") or []][:5]
        earlier = record.get("earlier") if isinstance(record.get("earlier"), dict) else {}
        if earlier.get("outcome"):                      # ALREADY_RUN: never run again, the earlier outcome is the answer
            mine.append("这个批准号上一次的结果：" + platforms.outcome_text(str(earlier["outcome"])))
        created = checked.get("created") or {}
        shown = platforms.without_code({"created": created})["created"]
        kept = {"outcome": outcome, "written": written, "problems": mine, "created": shown}
        said = _created_lines(created, ids)
        known = "；".join(f"{CREATED_WORDS[k]} {created[k]}" for k in MODEL_SEES if k in created)
        hidden = "、".join(CREATED_WORDS[k] for k in created if k in CREATED_WORDS and k not in MODEL_SEES)
        tell = (f"（{known}）" if known else "") + (f"；{hidden}已经给运营看了，不在这里" if hidden else "")
        if written == "verified":
            return Outcome("done", ["已做好，平台上读回核验过了。", *said, *[f"  {p}" for p in mine]],
                           f"已做好（{words}）{tell}", kept, "已做好，读回核验通过")
        if written == "not_done":
            return Outcome("failed", [f"没有做成，平台上什么都没写（{words}）。", *[f"  {p}" for p in mine], *said],
                           f"没做成，平台上什么都没写（{words}）：{'；'.join(mine)}", kept, f"没做成（{words}）")
        hold = (f"结果不确定（{words}）：平台上可能已经做了一部分或全部。先到平台后台核对，不要再提同样的事；"
                f"核对完了回「已处理 {item['bundle']} 的 {item['n']}」。")
        return Outcome("unknown", [hold, *[f"  {p}" for p in mine], *said],
                       f"结果不确定（{words}）{tell}：不要再提同样的事，等运营核对", kept, f"结果不确定（{words}）")


def _created_lines(created: dict, ids) -> List[str]:
    """What an execution made, for the operator (the 口令 and the links too: they are his to give to her)."""
    out = []
    for key, label in CREATED_WORDS.items():
        if key in created:
            value = created[key]
            value = "、".join(map(str, value)) if isinstance(value, list) else str(value)
            out.append(f"  {label}：" + (value if key == "invite_code" else safe(value, ids)).replace("\n", "\n    "))
    return out


class _AssistKind(Kind):
    """Common ground of the kinds that run assist.py as a subprocess (it takes its own locks)."""

    assist_fingerprint = True
    started = ""                 # what assist.py prints once it has begun to write
    refuses = ()                 # the exit codes of a command that stopped BEFORE it began (assist.py's Refused)

    def _spec(self, payload) -> Path:
        return Path(self.s.workspace) / payload["spec"]

    def verify(self, payload):
        try:
            data = self._spec(payload).read_bytes()
        except OSError:
            return "单子文件不见了"
        return "" if hashlib.sha256(data).hexdigest() == payload.get("spec_sha256") else "单子文件在预览以后被改过"

    def _run(self, argv, timeout):
        return _assist.run(self.s, self.s.workspace, argv, timeout=timeout)

    def _shown(self, out: str, err: str, ids) -> List[str]:
        lines = [safe(x.rstrip(), ids) for x in (out or err or "").splitlines()]
        return [x for x in lines if x.strip() and not x.lstrip().startswith("收件：")][-30:]

    def _write(self, item, argv, say) -> Outcome:
        """One write command; ``started`` in what it printed says it had begun (before that nothing was written)."""
        ids = self.ids(item["payload"])
        try:
            rc, out, err = self._run(argv, WRITE_TIMEOUT_SEC)
        except ToolError as e:
            return Outcome("unknown", [f"结果不确定（命令没有正常结束：{e}）：可能已经做了一部分或全部。先到平台核对，别再提同样的事；"
                                       f"核对完了回「已处理 {item['bundle']} 的 {item['n']}」。"],
                           "结果不确定（命令没有正常结束）：不要再提同样的事，等运营核对", {}, "命令没有正常结束")
        text = self._shown(out, err, ids)
        began = self.started in out
        if rc == 0 and self._complete(out):
            made = dict(re.findall(r"^\s*(寄样单号|借样单号|退样单号)：([0-9A-Za-z_-]+)", out, re.M))
            made_s = "；".join(f"{k} {v}" for k, v in made.items())
            return Outcome("done", ["已做好。", *[f"  {x}" for x in text]],
                           "已做好" + (f"（{made_s}；单号是内部的，不发给达人）" if made_s else ""),
                           {"made": made}, "已做好")
        if (not began and rc in self.refuses) or (began and rc == 1 and "没有建（什么都没写）" in out):
            return Outcome("failed", ["没有做成，什么都没写：", *[f"  {x}" for x in text]],
                           "没做成，什么都没写：" + "；".join(x.strip() for x in text[-3:]), {}, "没做成，什么都没写")
        return Outcome("unknown", [f"结果不确定（命令退出码 {rc}）：可能已经做了一部分或全部。先到平台核对，别再提同样的事；"
                                   f"核对完了回「已处理 {item['bundle']} 的 {item['n']}」。", *[f"  {x}" for x in text]],
                       f"结果不确定：不要再提同样的事，等运营核对（{'；'.join(x.strip() for x in text[-2:])}）",
                       {}, f"结果不确定（命令退出码 {rc}）")

    def _complete(self, out: str) -> bool:
        return True


class OrderKind(_AssistKind):
    """A sample order, a return order, a loan: ``assist.py preview`` then ``create --yes-i-read-this <fingerprint>``."""

    name = "order"
    started = "开始建"
    refuses = (1,)
    _FP = re.compile(r"^指纹：([0-9a-f]{12})", re.M)

    def ids(self, payload):
        return [payload.get("creator") or ""]

    def title(self, payload):
        what = {"jst.sample_order": "寄样单", "jst.return_order": "退样单", "jst.loan_order": "借样单"}[payload["action"]]
        return f"{what} · {tail(payload.get('creator'))}" + ("（再寄一张）" if payload.get("command") == "create-again" else "")

    def targets(self, payload, run):
        return [f"order|{payload['action']}|{str(payload.get('creator') or '').lower()}"]

    def _argv(self, payload, verb) -> List[str]:
        again = "-again" if payload.get("command") == "create-again" else ""
        return [verb + again, payload["spec"], *(["--loan"] if payload.get("loan") else [])]

    def _region(self, payload) -> str:
        try:
            r = json.loads(self._spec(payload).read_text(encoding="utf-8")).get("receiver") or {}
            return f"{r.get('province') or ''}{r.get('city') or ''}" or "（单子里没写）"
        except (OSError, ValueError, AttributeError):
            return "（读不出）"

    def preview(self, payload, held=None):
        bad = self.verify(payload)
        if bad:
            return Preview(False, problems=[bad])
        rc, out, err = self._run(self._argv(payload, "preview"), ORDER_PREVIEW_SEC)
        ids, card, model = self.ids(payload), [], []
        for raw in (out or err or "").splitlines():
            line = safe(raw.rstrip(), ids)
            if re.match(r"\s*(指纹：|要建：|要再寄这一张：)", line) or "--yes-i-read-this" in line:
                continue
            if line.lstrip().startswith("收件："):
                card.append(f"  收件：{self._region(payload)}（详细地址在单子文件里，这里不列）")
                continue
            card.append(line)
            if not line.lstrip().startswith("手机 "):
                model.append(line)
        card, model = _tidy(card), _tidy(model)
        found = self._FP.search(out or "")
        if rc != 0 or found is None:
            return Preview(False, problems=model[-40:] or [f"预览没有给出结果（退出码 {rc}）"])
        return Preview(True, card, None, payload={"fingerprint": found.group(1)})

    def execute(self, item, key, say, held):
        p = item["payload"]
        out = self._write(item, [*self._argv(p, "create"), "--yes-i-read-this", p["fingerprint"]], say)
        if out.state == "unknown":     # assist.py's own 「settle」 (a record only it can make) comes with the lines it printed
            out.lines.append("  助手自己也记着这一张的结果不确定，它的 settle 命令（见上面的几行）要店主在聚水潭看过以后另外记。")
        return out


class DocKind(_AssistKind):
    """An agency's online sheet: ``doc fill`` (a dry run) then ``doc fill --write --page-checked --fingerprint``."""

    name = "doc"
    started = "开始写"
    refuses = (2, 4)           # tdocs: 2 refused (nothing written), 4 the connector (before the first write)
    _FP = re.compile(r"^指纹：([0-9a-f]{12})", re.M)

    def title(self, payload):
        return f"填在线表格 · {payload.get('rows')} 行"

    def targets(self, payload, run):
        return [f"doc|{payload['link'].split('?')[0]}"]

    def preview(self, payload, held=None):
        bad = self.verify(payload)
        if bad:
            return Preview(False, problems=[bad])
        rc, out, err = self._run(["doc", "fill", payload["link"], "--plan", payload["spec"]], ORDER_PREVIEW_SEC)
        lines = [safe(x.rstrip()) for x in (out or err or "").splitlines()
                 if not re.match(r"\s*(指纹：|确实空着)", x) and "--page-checked" not in x]
        lines = _tidy(lines)
        found = self._FP.search(out or "")
        if rc != 0 or found is None:
            return Preview(False, problems=lines[-40:] or [f"演练没有给出结果（退出码 {rc}）"])
        if len(lines) > 400:
            return Preview(False, problems=[f"这份 plan 太大（演练有 {len(lines)} 行输出）：分成几次填"])
        return Preview(True, [*lines, DOC_PAGE_LINE], None, payload={"fingerprint": found.group(1)})

    def execute(self, item, key, say, held):
        p = item["payload"]
        return self._write(item, ["doc", "fill", p["link"], "--plan", p["spec"], "--write", "--page-checked",
                                  "--fingerprint", p["fingerprint"]], say)

    def _complete(self, out):
        return "写完" in out


def _tidy(lines: List[str]) -> List[str]:
    out: List[str] = []
    for line in lines[:500]:
        if line.strip() or (out and out[-1].strip()):
            out.append(line[:300])
    while out and not out[-1].strip():
        out.pop()
    return out


def preview_now(kind: Kind, payload: dict) -> Preview:
    """A tool's preview: read-only, under the lock when the kind takes it.  Raises ToolError when it cannot be made."""
    with contextlib.ExitStack() as stack:
        try:
            held = kind.enter(stack, PREVIEW_WAIT_SEC)
        except Busy as e:
            raise ToolError(str(e))
        return kind.preview(payload, held)


def refusal(pv: Preview) -> str:
    return "预览没通过，不能提议（什么都没做）：" + "；".join(x.strip() for x in pv.problems if x.strip())[:1500]


# ── the store ─────────────────────────────────────────────────────────────────────────────────────────────────────

SCHEMA = """
CREATE TABLE IF NOT EXISTS bundles (id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT NOT NULL,
  turn INTEGER NOT NULL, created_at REAL NOT NULL, UNIQUE (session, turn));
CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, bundle INTEGER NOT NULL, n INTEGER NOT NULL,
  kind TEXT NOT NULL, title TEXT NOT NULL, lines TEXT NOT NULL, payload TEXT NOT NULL, run TEXT NOT NULL,
  images TEXT NOT NULL, digest TEXT NOT NULL, targets TEXT NOT NULL, state TEXT NOT NULL, key TEXT NOT NULL DEFAULT '',
  released INTEGER NOT NULL DEFAULT 0, result TEXT NOT NULL DEFAULT '', record TEXT NOT NULL DEFAULT '{}',
  previewed_at REAL NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL, UNIQUE (bundle, n));
"""
JSON_COLUMNS = ("lines", "payload", "run", "images", "targets", "record")


@dataclass
class Step:
    n: int
    title: str
    ok: bool
    lines: List[str]
    note: str


class Proposals:
    def __init__(self, settings, clock: Callable[[], float] = time.time, kinds: Optional[Dict[str, Kind]] = None):
        self.settings = settings
        self._now = clock
        self.kinds = kinds if kinds is not None else {k.name: k for k in (
            PlatformKind(settings), OrderKind(settings), DocKind(settings))}
        self._mutex = threading.RLock()
        self._busy = threading.Lock()                 # never two executions at once
        path = Path(settings.db_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        os.close(os.open(str(path), os.O_RDWR | os.O_CREAT, 0o600))
        try:
            os.chmod(str(path), 0o600)
        except OSError:
            pass
        self._db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA synchronous = FULL")          # the key and 'executing' must be on disk before the call
        self._db.executescript(SCHEMA)
        self._q("UPDATE items SET state = 'unknown', updated_at = ?, result = ? WHERE state = 'executing'",
                self._now(), "程序在做这一项的时候停了：不知道平台上做了没有，请到平台后台核对")
        self._q("UPDATE items SET state = 'proposed' WHERE state = 'approved'")

    # -- the database ---------------------------------------------------------------------------------------------

    def _q(self, sql: str, *args) -> list:
        with self._mutex:
            cur = self._db.execute(sql, args)
            return cur.fetchall() if cur.description else [cur.rowcount]

    @staticmethod
    def _item(row) -> dict:
        d = dict(row)
        for column in JSON_COLUMNS:
            d[column] = json.loads(d[column])
        return d

    def _items(self, bundle: int) -> List[dict]:
        return [self._item(r) for r in self._q("SELECT * FROM items WHERE bundle = ? ORDER BY n", bundle)]

    def _set(self, item_id: int, when: str = "1 = 1", **columns) -> bool:
        columns["updated_at"] = self._now()
        sets = ", ".join(f"{k} = ?" for k in columns)
        values = [json.dumps(v, ensure_ascii=False) if k in JSON_COLUMNS else v for k, v in columns.items()]
        return self._q(f"UPDATE items SET {sets} WHERE id = ? AND {when}", *values, item_id)[0] == 1

    # -- filing a proposal (the WRITE tools) ----------------------------------------------------------------------

    def propose(self, ctx, kind: str, title: str, lines: List[str], payload: dict, run: Any = None,
                images=()) -> str:
        if kind not in self.kinds:
            raise ToolError(f"不认识的提议种类：{kind}")
        if Path(ctx.workspace).resolve() != Path(self.settings.workspace).resolve():
            raise ToolError("这次的工作目录不是设置里的那一个：不提议。")
        k = self.kinds[kind]
        ids = k.ids(payload)
        shown = [safe(x, ids) for x in lines]
        now = self._now()
        with self._mutex:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                found = self._db.execute("SELECT id FROM bundles WHERE session = ? AND turn = ?",
                                         (ctx.session, int(ctx.turn))).fetchone()
                bundle = found[0] if found else self._db.execute(
                    "INSERT INTO bundles (session, turn, created_at) VALUES (?, ?, ?)",
                    (ctx.session, int(ctx.turn), now)).lastrowid
                n = self._db.execute("SELECT COALESCE(MAX(n), 0) + 1 FROM items WHERE bundle = ?", (bundle,)).fetchone()[0]
                self._db.execute(
                    "INSERT INTO items (bundle, n, kind, title, lines, payload, run, images, digest, targets, state,"
                    " previewed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)",
                    (bundle, n, kind, safe(title, ids), json.dumps(shown, ensure_ascii=False),
                     json.dumps(payload, ensure_ascii=False), json.dumps(run, ensure_ascii=False),
                     json.dumps([str(i) for i in images]), digest_of(payload, run, shown),
                     json.dumps(k.targets(payload, run)), now, now, now))
                self._db.execute("COMMIT")
            except BaseException:
                self._db.execute("ROLLBACK")
                raise
        try:
            ctx.log({"event": "proposal", "bundle": bundle, "n": n, "kind": kind, "title": safe(title, ids)})
        except Exception:                                      # (a log that cannot be written never undoes a filed proposal)
            pass
        return (f"已列入确认卡 #{bundle} 第 {n} 项：{safe(title, ids)}。预览通过，但现在什么都没有做：要等店主回"
                f"「执行 {bundle}」（只做这一项：「执行 {bundle} 的 {n}」）才会做。你不能替他回，也别说已经做了。")

    # -- the card -------------------------------------------------------------------------------------------------

    def card(self, session: str, turn: int) -> str:
        rows = self._q("SELECT id FROM bundles WHERE session = ? AND turn = ?", session, int(turn))
        return self._render(rows[0][0]) if rows and self._items(rows[0][0]) else ""

    def _render(self, bundle: int) -> str:
        items = self._items(bundle)
        out = [f"确认卡 #{bundle}（{len(items)} 项；{self.settings.preview_minutes} 分钟内回话有效，放久了我会先重新预览再问你）"]
        for it in items:
            out.append(f"{it['n']}. {it['title']}{STATE_WORDS.get(it['state'], '')}")
            out += [f"   {x}" for x in it["lines"]] + [f"   图：{p}" for p in it["images"]]
            if it["result"] and it["state"] not in ("proposed", "approved"):
                out.append(f"   结果：{it['result']}")
            if it["kind"] == "doc" and DOC_PAGE_LINE not in it["lines"]:
                out.append(f"   {DOC_PAGE_LINE}")
        if any(it["state"] == "proposed" for it in items):
            out.append(HOW_TO.format(b=bundle))
        return "\n".join(out)

    # -- the operator's word --------------------------------------------------------------------------------------

    def operator_line(self, session: str, text, say: Callable[[str], Any] = print) -> Optional[Handled]:
        """None: not an approval command (the text goes to the model).  Else it was handled HERE, by code."""
        cmd = parse_line(text)
        if cmd is None:
            return None
        verb, number, items = cmd
        said = f"运营回了「{str(text).strip()[:40]}」"
        rows = self._q("SELECT id FROM bundles WHERE id = ?", number)
        if not rows:
            return Handled(f"没有 #{number} 这张确认卡，什么都没动。", f"{said}，没有这张确认卡，什么都没执行。")
        every = self._items(number)
        if verb == "看":
            return Handled(self._render(number), f"{said}，看了确认卡，什么都没执行。")
        if verb in ("取消", "已处理"):
            return self._cancel(number, every, items, said) if verb == "取消" else self._release(number, every, items[0], said)
        return self._approve(number, every, items, said, say)

    def _pick(self, number, every, wanted, said):
        have = {it["n"]: it for it in every}
        missing = [n for n in wanted or [] if n not in have]
        if missing:
            tell = f"#{number} 上没有第 {'、'.join(map(str, missing))} 项，什么都没动。"
            return None, Handled(tell, f"{said}，{tell}")
        return [have[n] for n in wanted] if wanted else list(every), None

    def _cancel(self, number, every, wanted, said) -> Handled:
        chosen, bad = self._pick(number, every, wanted, said)
        if bad:
            return bad
        done, kept = [], []
        for it in chosen:
            if self._set(it["id"], "state IN ('proposed', 'stale')", state="cancelled"):
                done.append(it["n"])
            else:
                kept.append(f"第 {it['n']} 项已经是「{STATE_WORDS.get(it['state'], '')[1:-1] or it['state']}」，取消不了")
        tell = (f"取消了 #{number} 的第 {'、'.join(map(str, done))} 项，什么都没做。" if done else "没有取消任何一项。") \
            + "".join(f"\n{x}。" for x in kept)
        return Handled(tell, f"{said}，{tell.replace(chr(10), ' ')}")

    def _release(self, number, every, n, said) -> Handled:
        chosen, bad = self._pick(number, every, [n], said)
        if bad:
            return bad
        it = chosen[0]
        blocking = it["state"] == "unknown" or (it["state"] == "done" and it["kind"] == "platform")
        if not blocking or it["released"]:
            tell = f"#{number} 第 {n} 项现在是「{it['state']}」，没有什么要「已处理」的。"
            return Handled(tell, f"{said}，{tell}")
        self._set(it["id"], released=1)
        tell = (f"记下了：#{number} 第 {n} 项（{it['title']}）你到平台上核对过了，同样的事以后可以再提。"
                "（这只放开这里的拦截；助手自己的记录要另外用它的 settle 命令记。）")
        return Handled(tell, f"{said}，他核对过 #{number} 第 {n} 项，同样的事可以再提议了。")

    def _blocked(self, item: dict) -> str:
        mine = set(item["targets"])
        if not mine:
            return ""
        for o in (self._item(r) for r in self._q(
                "SELECT * FROM items WHERE id != ? AND released = 0 AND state IN ('unknown', 'executing', 'done')", item["id"])):
            if not mine & set(o["targets"]) or (o["state"] == "done" and o["kind"] != "platform"):
                continue
            ref = f"#{o['bundle']} 第 {o['n']} 项"
            if o["state"] == "done":
                return (f"同一件事已经做过了（{ref}，读回核验过），不做第二次。平台上其实已经没有了、要重做的话，"
                        f"先回「已处理 {o['bundle']} 的 {o['n']}」。")
            if o["state"] == "executing":
                return f"同一件事（{ref}）还在做，等它做完。"
            return (f"同一件事上次（{ref}）的结果不确定，平台上可能已经做了，所以这一项不能直接做。先到平台后台核对："
                    f"确实没有，就回「已处理 {o['bundle']} 的 {o['n']}」再回「执行」；已经有了，就回「取消 {item['bundle']} 的 {item['n']}」。")
        return ""

    def _approve(self, number, every, wanted, said, say) -> Handled:
        chosen, bad = self._pick(number, every, wanted, said)
        if bad:
            return bad
        if wanted:
            off = [it for it in chosen if it["state"] != "proposed"]
            if off:
                tell = "".join(f"第 {it['n']} 项现在是「{it['state']}」，不能再执行。" for it in off) + "什么都没动。"
                return Handled(tell, f"{said}，{tell}")
        skipped = [it for it in chosen if it["state"] != "proposed"]
        todo = [it for it in chosen if it["state"] == "proposed"]
        if not todo:
            tell = f"#{number} 上没有还能执行的项（做过的、取消的、作废的都不再执行）。"
            return Handled(tell, f"{said}，{tell}")
        if not self._busy.acquire(blocking=False):
            return Handled("另一个「执行」还在做，等它做完再回。", f"{said}，另一个执行还在做，这次什么都没执行。")
        steps: List[Step] = []
        try:
            for it in todo:
                step = self._do_item(self._item(self._q("SELECT * FROM items WHERE id = ?", it["id"])[0]), say)
                steps.append(step)
                if not step.ok:
                    break
        finally:
            self._busy.release()
        left = [it["n"] for it in todo[len(steps):]]
        text, note = [f"执行 #{number}："], [said + "，系统照他的话办了："]
        for s in steps:
            text += [f"{s.n}. {s.title}：{s.lines[0]}", *[f"   {x}" for x in s.lines[1:]]]
            note.append(f"第 {s.n} 项（{s.title}）{s.note}。")
        if left:
            text.append(f"后面的第 {'、'.join(map(str, left))} 项没有动（前面一项没做成就停下；要接着做回「执行 {number} 的 …」）。")
            note.append(f"第 {'、'.join(map(str, left))} 项没有执行。")
        if skipped:
            text.append("跳过：" + "；".join(f"第 {it['n']} 项{STATE_WORDS.get(it['state'], '')}" for it in skipped))
        return Handled("\n".join(text), " ".join(note))

    def _related(self, item) -> list:
        mine = set(item["targets"])
        return [o for o in (self._item(r) for r in self._q("SELECT * FROM items WHERE id != ?", item["id"]))
                if mine & set(o["targets"])] if mine else []

    def _do_item(self, item: dict, say) -> Step:
        """One approved item, start to end.  Whatever goes wrong before the executor is called leaves the item as
        it was (``proposed``), or ``stale`` when it can never run; after that nothing is run again."""
        iid, n, title = item["id"], item["n"], item["title"]
        kind = self.kinds.get(item["kind"])
        if kind is None or not self._set(iid, "state = 'proposed'", state="approved"):
            return Step(n, title, False, ["没有执行：这一项的状态变了，或者我不认识它的种类。"], "没有执行：状态变了")
        try:
            return self._run_item(kind, item, say)
        except BaseException:
            self._set(iid, "state = 'approved'", state="proposed")       # (an item already executing is not touched)
            raise

    def _run_item(self, kind: Kind, item: dict, say) -> Step:
        iid, n, title = item["id"], item["n"], item["title"]

        def stop(said, note, state="proposed", **columns) -> Step:
            self._set(iid, "state = 'approved'", state=state, **columns)
            return Step(n, title, False, said, note)

        why = self._blocked(item)
        if why:
            return stop([f"没有执行：{why}"], "没有执行：被同一件事上次的结果挡住了")
        with contextlib.ExitStack() as stack:
            try:
                held = kind.enter(stack, EXECUTE_WAIT_SEC)
            except (Busy, ToolError) as e:
                return stop([f"没有执行：{e}"], "没有执行：平台命令锁没拿到或者平台模块不能用")
            bad = kind.verify(item["payload"])
            if bad:
                return stop([f"没有执行：{bad}，这一项作废了，要重新提议。"], f"没有执行：{bad}，作废了", "stale", result=bad)
            if self._now() - item["previewed_at"] > kind.max_age() or kind.recheck_always:
                say(f"第 {n} 项的预览放久了，先重新预览一次…")
                try:
                    pv = kind.preview(item["payload"], held)
                except Exception as e:
                    return stop([f"没有执行：重新预览没做成（{type(e).__name__}：{str(e)[:200]}）。要执行请再回一次。"],
                                "没有执行：重新预览没做成")
                if not pv.ok:
                    why = "；".join(x.strip() for x in pv.problems)[:300]
                    return stop([f"没有执行：重新预览以后不通过了（{why}），这一项作废了，要重新提议。"],
                                "没有执行：重新预览不通过，作废了", "stale", result=f"重新预览不通过：{why}")
                payload = {**item["payload"], **pv.payload}
                new = digest_of(payload, pv.run, pv.lines)
                if new != item["digest"]:
                    return stop(["没有执行：预览变了（下面是新的），要执行请再回一次。", *pv.lines],
                                "没有执行：预览变了，新的预览已经给运营看了，等他再回「执行」", lines=pv.lines, run=pv.run,
                                payload=payload, digest=new, previewed_at=self._now(),
                                targets=kind.targets(payload, pv.run))
                self._set(iid, "state = 'approved'", payload=payload, previewed_at=self._now())
                item["payload"] = payload
            item["related"] = self._related(item)
            key = kind.make_key(item)
            if not self._set(iid, "state = 'approved'", state="executing", key=key):      # committed: the key, then the call
                return Step(n, title, False, ["没有执行：这一项的状态变了。"], "没有执行：状态变了")
            say(f"正在做第 {n} 项：{title} …")
            try:
                out = kind.execute(item, key, say, held)
            except BaseException as e:           # the key is taken, the executor was called: what it did is not known
                self._set(iid, "state = 'executing'", state="unknown",
                          result=f"执行的时候出错（{type(e).__name__}）：不知道平台上做了没有")
                if not isinstance(e, Exception):
                    raise
                return Step(n, title, False, [f"结果不确定：执行的时候出错了（{type(e).__name__}），平台上可能已经做了。"
                                              f"先核对，别再提同样的事；核对完了回「已处理 {item['bundle']} 的 {n}」。"],
                            "结果不确定：执行的时候出错了，不要再提同样的事，等运营核对")
        self._set(iid, "state IN ('executing', 'unknown')", state=out.state, result=out.result, record=out.record)
        return Step(n, title, out.state == "done", out.lines or [out.result], out.note)
