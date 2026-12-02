"""大脑试运行 (PRM_PLAN off / shadow, default off; 2026-12-01; Windows copilot only, never the Mac's edge side).

Why (the owner, 2026-12-01): 「我们没有一个大脑去控制我们做的这些工具…我不明白整个项目是通过什么方法去判断是寄样还是建链接」.
Today a line of hers goes to three places that each judge alone: the draft writer, 「做事」's narrow yes / no call for a
sample order (it sees almost none of her state: a creator pressing for a faster courier was read as a new sample
request), the rule-driven account finder; nothing reads from her chat that she wants an exclusive link.  The owner wants
ONE deciding step that sees her whole state and says what to do (a reply, the actions), every write still going through
preview and the owner's 「执行」.  This module is the bot's half of its first version, a TRIAL (``shadow``): the deciding
step runs beside the existing flows, changes nothing they do, executes nothing; its plans are recorded (prm.db ``plans``)
and compared with what the existing flows did.  The worker's half: tools/claude_relay (op ``plan``); the owner's
assistant reads ``plans`` read-only.  The contract the three share is fixed (names, shapes): PLAN_OP, PLAN_V, PLAN_TOOLS.

1. What it hears (``heard``, from ``PrmService._take``, after the draft path had the line): every line of hers the bot
   reads on time in a chat of hers (her side's while PRM_GROUP_HER_SIDE makes them hers, a boss's ask in a group the bot
   drafts in: PRM_BOSS_ASKS), also while a person has the deal (人工接管, 暂停: only recorded, the request's
   ``state.mode`` says so); never our own lines, an inactive creator's, a line read late (more than MAX_AGE_SEC after
   it was written: the existing flows treat those apart), the Mac's edge side.  Kept masked (``_safe``) in prm_meta STATE
   until asked.

2. One request a burst (``sweep``, the sender thread): her lines settle as a draft's burst does (the newest line +
   the service's settle seconds, never under SETTLE_SEC), then ONE relay job a creator (kind prm, chat CHAT, text
   JOB_TEXT: no word of hers; ``meta = {"op": PLAN_OP, "party_id", "plan": <request>}``), its ``plans`` row written
   first (``asked``); only while a worker announces the op (``announced``: X-Relay-Ops, the relay's ``worker_ops``),
   else the burst is not planned (no row, no job; one log line an hour).  While a request of hers is in flight, later
   lines wait and go into the next one.  Lines not asked within STALE_SEC (a worker away), and every line while the
   trial is paused, are dropped.  A job nobody took in WAIT_SEC, or one running RUN_MAX_SEC, is cancelled and its row
   ``failed``.

3. The request (``_request``): ``lines`` (at most LINES_MAX, each LINE_CHARS), ``recent`` (the chat's RECENT_MAX lines
   before them, read by 读聊天's reader whatever PRM_DRAFT_RECENT_CHAT says; left out where there is none), ``state``
   (what the bot already knows of her deal, each key built on its own: one that raises is left out with one warning that
   names ids only), ``tools`` (PLAN_TOOLS), ``brand``.  Masked as a draft job's text: her numbers as the placeholders she
   has already (never a new one: the trial makes no row of the existing flows, a number with none is 〈手机〉), a labelled
   微信号 and her platform ids by their last 4 (wechat_review ``_mask_ids``), an address to province and city
   (``retention.scrub``), the bosses by their call (``BossGroups.hide``), her 称呼 as 她.

4. The answer (``on_result``): ``{"op": "plan", "v": 1, "plan": {…}}`` in the contract's shape → ``planned``; a
   ``problem``, or anything not in that shape → ``failed`` with the problem; an answer that is no plan's at all (an older
   worker drafts a reply for a job it does not know: it has a party id) or the worker's codes ``old`` / ``off`` →
   ``failed`` and no request for PAUSE_SEC (one log line).  The relay keeps only a summary of the job afterwards.

5. The comparison (``sweep``, COMPARE_SEC after a planned row was made): ``old`` = what the existing flows did with the
   same lines (did 「做事」 open or join a task, did a draft come and with which platform action, what it sends besides
   words: ``draft.assets``, did the account finder ask, was the deal in 人工接管), ``verdict`` same / differs (the
   plan's tools against the set the flows started, TOOL_OF; ``send_assets`` matched by a draft with ``assets``, the
   same ``which`` when both say one).  Where they differ and either side starts something (the plan an action or a
   question for the admin, the flows anything), one line in the owner's own chat (TELL_HEAD …, BossGroups ``owe``,
   TAG: retried, kept across a restart; never on the Mac's edge side, never without an admin's own chat), at most one
   a creator a TELL_PARTY_SEC and TELL_HOUR_MAX an hour in all (the rest stay untold: ``told_at`` only when told).

6. Never: a plan starts nothing, sends nothing to her, changes no existing flow, is never a draft.  ``shadow`` leaves
   every other job, draft, notice and stored row of a conversation as ``off`` does (tests/test_prm_plan.py runs one both
   ways).  Clean-up: the deal's 8.2 purge clears a plan's ``lines``, ``plan``, ``problem`` (``purge``); rows older than
   KEEP_DAYS go in the hourly purge (``purge_old``); started with the switch off, rows still ``asked`` are ``dropped``
   and their jobs cancelled.  The log holds ids, counts and kinds, never a name or words.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Callable, Optional

from . import card_use, contact, pii, retention

logger = logging.getLogger(__name__)

SWITCH = "prm_plan"                   # the config's field (PRM_PLAN)
MODES = ("off", "shadow")
ON_REFUSED = "PRM_PLAN 这一版只有 off 和 shadow（试运行）"   # (src/config.py says it word for word)
PLAN_OP, PLAN_V = "plan", 1
PLAN_TOOLS = ("sample_order", "exclusive_link", "xhs_code", "return_order", "send_assets", "find_account")
STATE = "plan"                        # prm_meta: the lines waiting, the jobs in flight, the rows to compare, the pause
TAG = "plan"                          # BossGroups ``owe``: this feature's lines (kept while it is on)
CHAT = "prm:plan"                     # the jobs' chat id: no WeChat chat, never a draft's
JOB_TEXT = "大脑试运行"               # the job's text: no word of hers
SETTLE_SEC = 8.0                      # her burst settles at least this long (the drafting job's, PrmService SETTLE_SEC)
ROUND_SEC = 5
LINES_MAX, LINE_CHARS = 20, 300       # a request's lines and each one's characters
RECENT_MAX = 30                       # the chat's lines before them
KEPT_MAX = 60                         # lines kept waiting for one creator (the newest)
STALE_SEC = 6 * 3600                  # a line not asked about this long after it was heard: dropped
WAIT_SEC = 600                        # a job no worker took this long: cancelled, its row failed
RUN_MAX_SEC = 1800                    # ... one a worker took and did not answer this long
PAUSE_SEC = 3600                      # a worker that does not know the op: no request this long
UNANNOUNCED_LOG_SEC = 3600            # no worker announced the op (X-Relay-Ops): said in the log once this long
COMPARE_SEC = 600                     # a planned row compared this long after it was made
KEEP_DAYS = 30                        # rows older than this deleted (the hourly purge)
TELL_PARTY_SEC = 1800                 # the owner told at most once a creator this long ...
TELL_HOUR_MAX = 6                     # ... and this many lines an hour in all
REPLY_CHARS = 60                      # the reply as the owner's line quotes it
STATES = ("asked", "planned", "failed", "dropped")
WHO_LINES = ("她", "她那边", "老板")
CODES = ("model", "parse", "old", "off")
PAUSE_CODES = ("old", "off")
# The answer's limits (the contract's; the worker keeps to them, a longer string is cut here, never guessed)
READ_CHARS, REPLY_MAX, WHY_CHARS, ASK_CHARS, WHAT_CHARS, ARG_CHARS = 60, 200, 40, 80, 60, 40
ACTIONS_MAX, WAYBILLS_MAX = 3, 5
ARGS = {"sample_order": ("what", "courier"), "exclusive_link": ("what", "prefix"), "xhs_code": ("what",),
        "return_order": ("waybills",), "send_assets": ("which",), "find_account": ("platform",)}
ASSETS = ("huopan", "handcards", "site_link")
# What a tool of the plan is among the existing flows' doings (``_old_tools``): a platform action's name -> the tool
TOOL_OF = {"jst.sample_order": "sample_order", "dy.designated_commission": "exclusive_link",
           "dy.channel_goods": "exclusive_link", "xhs.direct_plan": "xhs_code", "jst.return_order": "return_order"}
# The owner's line (``tell_text``)
TELL_HEAD = "（试运行）大脑看 {name} 这几句：{read}"
TELL_REPLY = "· 它会回：「{reply}」"
TELL_NO_REPLY = "· 它不回话"
TELL_DO = "· 它会做：{actions}"
TELL_NO_DO = "· 它不做别的"
TELL_ASK = "· 要问你：{ask}"
TELL_NOW = "· 现在的流程：{now}"
TELL_END = "这条只是给你看，什么都没做"
ACTION_WORDS = {"sample_order": "寄样单", "exclusive_link": "专属链接", "xhs_code": "口令", "return_order": "退样单",
                "find_account": "找她的平台号"}
ASSET_WORDS = {"huopan": "发货盘", "handcards": "发手卡", "site_link": "发选款链接"}
DRAFT_ACTION_WORDS = {"jst.sample_order": "寄样单", "dy.designated_commission": "专属佣金", "dy.channel_goods": "专属链接",
                      "xhs.direct_plan": "口令", "jst.return_order": "退样单"}
DRAFT_ASSET_WORDS = {"huopan": "货盘", "handcards": "手卡", "site_link": "选款链接", "files": "文件"}
NOW_TASK = "开了寄样任务 T{task}"
NOW_DRAFT = "草稿 #{id} 带{what}"
NOW_ACCOUNT = "问了她的平台号"
NOW_MANUAL = "人工接管中，没起草"
NOW_NOTHING = "什么都没开"
NOW_REPLY = "只起草了回复（草稿 #{id}）"     # (a plain reply draft: no action, nothing attached)
# A row's problem when no answer came (``_expire``, ``_answer``)
NOBODY = "没有 worker 接（{minutes} 分钟）"
TOO_LONG = "worker 做了 {minutes} 分钟还没答"
NOT_PLAN = "worker 交回的不是大脑的答复（可能是旧版 worker，不认识 plan）"
NOT_READ = "worker 交回的答复读不懂"
BAD_SHAPE = "worker 交回的答复不是约定的样子：{why}"
# The request's words for what the bot knows (``_state``)
MODE_OF = {"copilot": "copilot", "human": "manual", "paused": "paused"}
TASK_STATE_WORDS = {"open": "刚开", "preparing": "在准备", "ready": "准备好了，等执行", "waiting_admin": "等你回答",
                    "waiting_creator": "等她回答", "executing": "在建单"}
LINK_FROM = {"account_find": "你确认的（按名字找到）", "task": "做事里你给的", "register": "登记时填的",
             "console": "控制台关联的", "friend_add": "加微信时关联的", "buyin": "百应私信里认出的"}
UNSURE = ("ACCEPTED_UNVERIFIED", "INDETERMINATE", "UNKNOWN", "PARTIAL", "CHANGED_WITH_SIDE_EFFECT",
          "OBSERVED_DESIRED_STATE")
DONE = ("VERIFIED_SUCCESS", "NO_CHANGE_NEEDED")
SAMPLES_MAX, DRAFTS_MAX, ITEMS_MAX = 5, 8, 8
NOTE_CHARS, OURS_CHARS, TITLE_CHARS = 300, 60, 20
TAIL = 4
_WARNED: set = set()


def mode_of(config) -> str:
    """PRM_PLAN as this bot runs it: off / shadow.  Off: a config object without it, a value that is not shadow (``on`` is
    not built: the config refuses it), the copilot off, the Mac's edge side."""
    value = str(getattr(config, SWITCH, "off") or "off").strip().lower()
    if value != "shadow":
        if value not in ("off", "") and value not in _WARNED:
            _WARNED.add(value)
            logger.warning("PRM: 大脑试运行: PRM_PLAN=%s is not built: off (%s)", value, "off / shadow")
        return "off"
    if (str(getattr(config, "prm_copilot", "on") or "on").strip().lower() == "off"
            or str(getattr(config, "wechat_backend", "") or "") == "edge"):
        return "off"
    return "shadow"


def tail(value) -> str:
    value = str(value or "").strip()
    return value[-TAIL:] if len(value) > TAIL else value


def day(at) -> Optional[str]:
    """``MM-DD`` of a time, None for none."""
    try:
        return time.strftime("%m-%d", time.localtime(float(at))) if at else None
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def cut(text, limit: int) -> str:
    """One line of at most ``limit`` characters, 「…」 when it was cut."""
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[:limit - 1] + "…"


def read_answer(text, tools=PLAN_TOOLS) -> tuple:
    """``(kind, value)`` of a worker's answer: ``("plan", plan)`` in the contract's shape (strings cut to their limits,
    each action's ``args`` only its tool's keys, short strings; an action whose tool is not offered dropped),
    ``("problem", (words, code))``, ``("other", why)`` for an answer that is no plan's (an older worker's draft: JSON
    with no ``op`` plan), ``("bad", why)`` for one that does not read (not JSON, a plan not in the shape).  Never
    guesses a plan."""
    try:
        data = json.loads(text or "")
    except (TypeError, ValueError):
        return "bad", NOT_READ
    if not isinstance(data, dict):
        return "bad", NOT_READ
    if data.get("op") != PLAN_OP:
        return "other", NOT_PLAN
    if "problem" in data and "plan" not in data:
        code = str(data.get("code") or "")
        return "problem", (cut(data.get("problem"), 200) or "worker 没说原因", code if code in CODES else "")
    plan = data.get("plan")
    if data.get("v") != PLAN_V or not isinstance(plan, dict):
        return "bad", BAD_SHAPE.format(why="没有 plan" if not isinstance(plan, dict) else f"v 是 {data.get('v')!r}")
    for key in ("read", "reply", "ask_admin"):
        if not isinstance(plan.get(key, ""), str):
            return "bad", BAD_SHAPE.format(why=f"{key} 不是字")
    if not isinstance(plan.get("read"), str) or not plan["read"].strip():
        return "bad", BAD_SHAPE.format(why="没有 read")
    if plan.get("sure") not in ("high", "low"):
        return "bad", BAD_SHAPE.format(why="sure 不是 high / low")
    actions = plan.get("actions", [])
    if not isinstance(actions, list):
        return "bad", BAD_SHAPE.format(why="actions 不是列表")
    kept = []
    for action in actions:
        if not isinstance(action, dict) or not isinstance(action.get("args", {}), dict) \
                or not isinstance(action.get("why", ""), str):
            return "bad", BAD_SHAPE.format(why="一个 action 不是约定的样子")
        tool = action.get("tool")
        if tool not in PLAN_TOOLS:
            return "bad", BAD_SHAPE.format(why=f"不认识的 tool {str(tool)[:20]!r}")
        if tool not in tools:
            continue                                   # (a tool not offered: the whole action dropped, the contract's)
        kept.append({"tool": tool, "args": _args(tool, action.get("args") or {}), "why": cut(action.get("why"), WHY_CHARS)})
    if len(kept) > ACTIONS_MAX:
        return "bad", BAD_SHAPE.format(why=f"{len(kept)} 个 action（最多 {ACTIONS_MAX} 个）")
    return "plan", {"read": cut(plan["read"], READ_CHARS), "reply": str(plan.get("reply") or "").strip()[:REPLY_MAX],
                    "actions": kept, "ask_admin": cut(plan.get("ask_admin"), ASK_CHARS), "sure": plan["sure"]}


def _args(tool: str, args: dict) -> dict:
    """An action's ``args``: only its tool's keys (ARGS), short strings (``waybills`` a list of at most WAYBILLS_MAX);
    an unknown value of ``which`` / ``platform`` left out."""
    out: dict = {}
    for key in ARGS.get(tool, ()):
        value = args.get(key)
        if key == "waybills":
            if isinstance(value, list):
                out[key] = [cut(v, ARG_CHARS) for v in value if isinstance(v, str) and v.strip()][:WAYBILLS_MAX]
            continue
        if not isinstance(value, str):
            continue
        value = cut(value, WHAT_CHARS if key == "what" else ARG_CHARS)
        if key == "which" and value not in ASSETS or key == "platform" and value not in ("dy", "xhs", ""):
            continue
        out[key] = value
    return out


def action_text(action: dict) -> str:
    """One action as the owner's line says it: 寄样单（what） / 专属链接（what） / 口令 / 退样单 / 发货盘 / 发手卡 /
    发选款链接 / 找她的平台号."""
    tool, args = action.get("tool"), action.get("args") or {}
    if tool == "send_assets":
        return ASSET_WORDS.get(str(args.get("which") or ""), "发货盘 / 手卡 / 选款链接")
    word = ACTION_WORDS.get(tool, str(tool))
    what = str(args.get("what") or "").strip() if tool in ("sample_order", "exclusive_link") else ""
    return f"{word}（{what}）" if what else word


def tell_text(name: str, plan: dict, now_said: list) -> str:
    """The owner's line (verbatim, the brief's): the head, the reply (or that it says nothing), the actions (or none),
    the question for the admin (only when there is one), what the existing flows did, the closing words."""
    reply = cut(plan.get("reply"), REPLY_CHARS)
    actions = [action_text(a) for a in plan.get("actions") or []]
    lines = [TELL_HEAD.format(name=name, read=plan.get("read") or ""),
             TELL_REPLY.format(reply=reply) if reply else TELL_NO_REPLY,
             TELL_DO.format(actions="、".join(actions)) if actions else TELL_NO_DO]
    if plan.get("ask_admin"):
        lines.append(TELL_ASK.format(ask=plan["ask_admin"]))
    lines += [TELL_NOW.format(now="、".join(now_said) if now_said else NOW_NOTHING), TELL_END]
    return "\n".join(lines)


def old_tools(old: dict) -> set:
    """What the existing flows started for a burst (``old``), as the plan's tools (the contract's mapping; a draft that
    sends anything besides words, ``draft.assets`` not "", is ``send_assets``)."""
    out = set()
    if old.get("task") == "sample_order":
        out.add("sample_order")
    draft = old.get("draft") if isinstance(old.get("draft"), dict) else None
    if draft:
        if draft.get("action") in TOOL_OF:
            out.add(TOOL_OF[draft["action"]])
        if draft.get("assets"):
            out.add("send_assets")
    if old.get("account_find"):
        out.add("find_account")
    return out


def verdict_of(plan: dict, old: dict) -> str:
    """``same`` when the tools the plan would start are the set the existing flows started, else ``differs``.  The
    plan's ``send_assets`` is matched by a draft that sends something besides words (``draft.assets``), with the same
    ``which`` when both say one (``files``: any other files, says none)."""
    actions = [a for a in plan.get("actions") or [] if isinstance(a, dict)]
    if {a.get("tool") for a in actions} != old_tools(old):
        return "differs"
    assets = str((old.get("draft") or {}).get("assets") or "") if isinstance(old.get("draft"), dict) else ""
    which = {str((a.get("args") or {}).get("which") or "") for a in actions if a.get("tool") == "send_assets"} - {""}
    if assets in ASSETS and which and assets not in which:
        return "differs"
    return "same"


def now_text(old: dict) -> list:
    """What the existing flows did, as the owner's line says it (``tell_text``'s 「现在的流程」)."""
    said = []
    if old.get("task") and old.get("task_id"):
        said.append(NOW_TASK.format(task=old["task_id"]))
    draft = old.get("draft") if isinstance(old.get("draft"), dict) else None
    if draft and (draft.get("action") or draft.get("assets")):
        words = [DRAFT_ACTION_WORDS.get(str(draft.get("action") or ""), str(draft.get("action") or ""))]
        words.append(DRAFT_ASSET_WORDS.get(str(draft.get("assets") or ""), ""))
        said.append(NOW_DRAFT.format(id=draft.get("id"), what="和".join(w for w in words if w)))
    elif draft:
        said.append(NOW_REPLY.format(id=draft.get("id")))
    if old.get("account_find"):
        said.append(NOW_ACCOUNT)
    if old.get("manual") and not draft:
        said.append(NOW_MANUAL)
    return said


class Plan:
    """大脑试运行 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay, masking helpers,
    ``boss_groups`` (the admin's queue, the bosses' names, the chat reader), ``wechat_review`` (names as the admin's chat
    shows them), ``account_find``, ``admin_chat_ok``)."""

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.mode = mode_of(config)
        self.on = self.mode != "off"
        self._brand = " ".join(str(getattr(config, "prm_friend_add_brand", "") or "").split())[:20]
        self._lock = threading.RLock()
        self._state: Optional[dict] = None
        self._last = 0.0
        self._said: set = set()
        self._unannounced_at = 0.0                     # (when the log last said no worker announced the op)
        if not self.on:
            self._switched_off()

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        parties = raw.get("parties") if isinstance(raw.get("parties"), dict) else {}
        rows = raw.get("rows") if isinstance(raw.get("rows"), dict) else {}
        self._state = {"parties": {str(k): v for k, v in parties.items() if str(k).isdigit() and isinstance(v, dict)},
                       "rows": {str(k): v for k, v in rows.items() if str(k).isdigit() and isinstance(v, dict)},
                       "pause": float(raw.get("pause") or 0)}
        return self._state

    def _save(self) -> None:
        state = self._state or {}
        for key in [k for k, e in state.get("parties", {}).items() if not e.get("lines") and not e.get("job")]:
            del state["parties"][key]
        empty = not state.get("parties") and not state.get("rows") and not state.get("pause")
        self._service.store.set_meta_value(STATE, "" if empty else json.dumps(state, ensure_ascii=False,
                                                                              sort_keys=True))

    def _switched_off(self) -> None:
        """Started with the switch off: what an earlier run kept goes, its rows still ``asked`` are ``dropped`` and their
        jobs cancelled (cut to a summary).  Nothing at all when there is nothing of it (no write, no log line)."""
        store = self._service.store
        try:
            if store.meta_value(STATE):
                store.set_meta_value(STATE, "")
            asked = store.plan_rows(("asked",))
        except Exception:
            logger.exception("PRM: 大脑试运行: what an earlier run left could not be dropped")
            return
        now = self._clock()
        for row in asked:
            store.update_plan(row["id"], state="dropped")
            if str(row.get("job_id") or "").isdigit():
                self._cancel(int(row["job_id"]), row, now)
        if asked:
            logger.info("PRM: 大脑试运行: switched off: %d request(s) still asked dropped", len(asked))

    def _cancel(self, job_id: int, row: dict, now: float) -> None:
        relay = self._service._relay.store
        try:
            relay.cancel(int(job_id), now)
        except Exception:
            logger.exception("PRM: 大脑试运行: job #%s could not be cancelled", job_id)
        try:                                           # (cancelled: its lines and her state are not kept there)
            relay.replace_meta(int(job_id), {"op": PLAN_OP, "party_id": int(row["party_id"]),
                                             "summary": {"plan_id": int(row["id"]), "cancelled": True}})
        except Exception:
            logger.exception("PRM: 大脑试运行: what job #%s held could not be cut", job_id)

    # ── her lines (PrmService._take) ──────────────────────────────────────

    def heard(self, party: dict, line: str, at: float, *, chat_id: str = "", side: bool = False,
              boss: bool = False) -> None:
        """A line of hers (her side's: ``side``; a boss's ask: ``boss``) the bot read on time in a chat of hers, after
        the draft path had it (drafted, or recorded for a person): kept masked for the next request of hers.  Never
        raises."""
        if not self.on:
            return
        try:
            if not party or ("active" in party and not party.get("active")):
                return
            store, now = self._service.store, self._clock()
            deal = store.deal_of(party["id"], now)
            text = str(line or "")
            for mark in self._marks():
                if text.startswith(mark):
                    text = text[len(mark):]
            text = cut(self._safe(text, party, deal), LINE_CHARS)
            if not text:
                return
            who = "老板" if boss else "她那边" if side else "她"
            with self._lock:
                entry = self._load()["parties"].setdefault(str(int(party["id"])), {"lines": [], "job": None})
                entry["lines"] = [*(entry.get("lines") or []),
                                  {"at": float(at or now), "heard": now, "who": who, "text": text,
                                   "chat": str(chat_id or party["wxid"])}][-KEPT_MAX:]
                self._save()
        except Exception:
            logger.exception("PRM: 大脑试运行: a line of party %s could not be kept", (party or {}).get("id"))

    @staticmethod
    def _marks() -> tuple:
        from .boss_groups import HER_SIDE_MARK         # (boss_groups imports this module)
        from .service import BOSS_ASK_MARK
        return HER_SIDE_MARK, BOSS_ASK_MARK

    # ── masking (as a draft job's text, never a new placeholder) ──────────

    def _masker(self, party: dict, deal: Optional[dict]) -> Callable[[str], str]:
        """``text`` -> what a request may carry of it: her numbers as the placeholders she has (one with none: 〈手机〉, the
        trial never makes a row of the existing flows), the bosses by their call, an address to province and city (the
        deal's own addresses too), a labelled 微信号 and her platform ids by their last characters, her 称呼 as 她; one
        line."""
        from .wechat_review import _mask_ids          # (wechat_review is the service's; no cycle at run time)
        store, svc = self._service.store, self._service
        known = {(kind, value): token for token, (kind, value) in store.tokens(party["id"]).items()}
        addresses = retention.address_values((deal or {}).get("slots") or {})
        try:
            ids = svc.wechat_review._ids_of({"party_id": party["id"], **({"deal_id": deal["id"]} if deal else {})})
        except Exception:
            ids = []
        from .account_find import GENERIC_NAMES     # (a 称呼 like 老师 is no name of hers: never replaced)
        names = [n for n in {str(party.get("name") or "").strip()}
                 if len(n) >= 2 and n not in GENERIC_NAMES and not n.isdigit()]

        def mask(text) -> str:
            text = pii.mask(str(text or ""), lambda kind, label, value: known.get((kind, value), f"〈{label}〉"))
            try:
                text = svc.boss_groups.hide(text)
            except Exception:
                pass
            text = _mask_ids(retention.scrub(text, addresses), ids)
            for name in names:
                text = text.replace(name, "她")
            return " ".join(contact.mask_contacts(text).split())

        return mask

    def _safe(self, text, party: dict, deal: Optional[dict]) -> str:
        return self._masker(party, deal)(text)

    # ── the rounds (PrmService.tick) ──────────────────────────────────────

    def sweep(self, now: Optional[float] = None) -> None:
        """One round when due (ROUND_SEC): the jobs nobody answered cancelled; a request for each creator whose burst
        settled and who has none in flight; the planned rows due compared (and the owner told).  Never raises."""
        if not self.on:
            return
        now = self._clock() if now is None else now
        if self._last and now - self._last < ROUND_SEC:
            return
        self._last = now
        try:
            self._expire(now)
            self._ask_due(now)
        except Exception:
            logger.exception("PRM: 大脑试运行: the round failed; again in %d s", ROUND_SEC)
        try:
            self._compare_due(now)
        except Exception:
            logger.exception("PRM: 大脑试运行: the comparison failed; again in %d s", ROUND_SEC)

    def _settle(self, chat: str) -> float:
        group = str(chat or "").endswith("@chatroom")
        extra = float(getattr(self._service, "_group_settle_sec", 0) or 0) if group else 0.0
        return max(SETTLE_SEC, extra)

    def _expire(self, now: float) -> None:
        """A job no worker took in WAIT_SEC, or one running RUN_MAX_SEC: cancelled, its row ``failed``.  A job that
        ended and was handed over (answered before it was noted in flight) is no longer in flight; one cancelled by
        somebody else (never handed over) fails its row."""
        gone, ended = [], []
        with self._lock:
            state = self._load()
            for entry in state["parties"].values():
                job = entry.get("job")
                if not isinstance(job, dict) or not int(job.get("id") or 0):
                    continue
                if self._ended(int(job["id"])):
                    entry["job"] = None
                    ended.append((int(job["id"]), int(job.get("plan") or 0)))
                    continue
                taken = self._taken_at(int(job["id"]))
                age = now - float(job.get("at") or now)
                if (taken is None and age >= WAIT_SEC) or age >= RUN_MAX_SEC:
                    why = (NOBODY if taken is None else TOO_LONG).format(minutes=int(age // 60))
                    gone.append((int(job["id"]), int(job.get("plan") or 0), why))
                    entry["job"] = None
                    state["rows"].pop(str(int(job.get("plan") or 0)), None)
            if gone or ended:
                self._save()
        store = self._service.store
        for job_id, plan_id in ended:
            row = store.plan_row(plan_id)
            if row is not None and row["state"] == "asked":
                with self._lock:
                    self._load()["rows"].pop(str(plan_id), None)
                    self._save()
                store.update_plan(plan_id, state="failed", problem="任务被取消了")
                self._cancel(job_id, row, now)
        for job_id, plan_id, why in gone:
            row = store.plan_row(plan_id)
            if row is not None and row["state"] == "asked":
                store.update_plan(plan_id, state="failed", problem=why)
            self._cancel(job_id, row or {"id": plan_id, "party_id": 0}, now)
            logger.warning("PRM: 大脑试运行: job #%d (plan %d) had no answer: %s", job_id, plan_id, why)

    def _ended(self, job_id: int) -> bool:
        """Has this job ended and its end been handed over (``on_result``; a cancelled one never is: ``delivered``)?"""
        try:
            row = self._service._relay.store.get(int(job_id))
        except Exception:
            return False
        return bool(row) and row.get("status") not in ("pending", "running") and bool(row.get("delivered"))

    def _taken_at(self, job_id: int) -> Optional[float]:
        try:
            row = self._service._relay.store.get(int(job_id))
        except Exception:
            return None
        if not row or row.get("status") == "pending" or not row.get("claimed_at"):
            return None
        return float(row["claimed_at"])

    def announced(self) -> bool:
        """Does a worker that knows the op serve the relay now (``"plan"`` in ``relay.worker_ops()``: its X-Relay-Ops,
        within the window the job kinds use; contract amendment 2, 2026-12-01: a worker from before runs a plan job,
        which carries a party id, as an ordinary draft)?  A relay without ``worker_ops`` counts as no."""
        ops = getattr(self._service._relay, "worker_ops", None)
        try:
            return callable(ops) and PLAN_OP in (ops() or [])
        except Exception:
            return False

    def _ask_due(self, now: float) -> None:
        """For each creator whose newest line settled and who has no request in flight: ONE request (``_ask``), only
        while a worker announces the op (``announced``: else no row, no job, the settled lines are not planned, one
        log line an hour).  Lines not asked within STALE_SEC, and every line while paused, are dropped."""
        due = []
        announced = self.announced()
        with self._lock:
            state = self._load()
            paused = now < float(state.get("pause") or 0)
            changed = False
            for key, entry in state["parties"].items():
                lines = [x for x in entry.get("lines") or [] if now - float(x.get("heard") or 0) < STALE_SEC]
                if paused:
                    lines = []
                if lines != entry.get("lines"):
                    entry["lines"], changed = lines, True
                if not lines or entry.get("job"):
                    continue
                newest = max(lines, key=lambda x: float(x.get("heard") or 0))
                if now - float(newest.get("heard") or 0) < self._settle(newest.get("chat")):
                    continue
                if not announced:                      # (no worker that knows the op: not planned at all)
                    entry["lines"], changed = [], True
                    if now - self._unannounced_at >= UNANNOUNCED_LOG_SEC:
                        self._unannounced_at = now
                        logger.info("PRM: 大脑试运行: no worker announces op %s (X-Relay-Ops): her burst is not planned",
                                    PLAN_OP)
                    continue
                entry["lines"], entry["job"] = [], {"id": 0, "plan": 0, "at": now}   # (taken: later lines wait)
                due.append((int(key), lines))
                changed = True
            if changed:
                self._save()
        for party_id, lines in due:
            asked = None
            try:
                asked = self._ask(party_id, lines, now)
            except Exception:
                logger.exception("PRM: 大脑试运行: the request of party %d could not be made", party_id)
            with self._lock:
                entry = self._load()["parties"].setdefault(str(party_id), {"lines": [], "job": None})
                entry["job"] = asked
                self._save()

    def _ask(self, party_id: int, lines: list, now: float) -> Optional[dict]:
        """ONE request for a creator's settled lines: the ``plans`` row (``asked``), then the job.  Returns what is in
        flight (``{"id", "plan", "at"}``), None when there is no request (an inactive creator now)."""
        store = self._service.store
        party = store.party(party_id)
        if not party or ("active" in party and not party.get("active")):
            return None
        deal = store.deal_of(party_id, now)
        lines = sorted(lines, key=lambda x: (float(x.get("at") or 0), float(x.get("heard") or 0)))[-LINES_MAX:]
        told = [{"at": float(x["at"]), "who": x["who"] if x.get("who") in WHO_LINES else "她",
                 "text": cut(x["text"], LINE_CHARS)} for x in lines]
        chat = str(lines[-1].get("chat") or party["wxid"])
        plan_id = store.add_plan(party_id=party_id, deal_id=deal["id"], chat_id=chat, mode=self.mode, lines=told,
                                 now=now)
        request = self._request(plan_id, party, deal, chat, told, now)
        with self._lock:                               # (before the job: its answer may come at once)
            self._load()["rows"][str(plan_id)] = {
                "from": min(float(x.get("heard") or now) for x in lines),
                "manual": (request.get("state") or {}).get("mode") == "manual"}
            self._save()
        _, job_id = self._service._relay.submit(CHAT, CHAT, JOB_TEXT, kind="prm",
                                                meta={"op": PLAN_OP, "party_id": int(party_id), "plan": request},
                                                fresh=True, input_closed=True)
        store.update_plan(plan_id, job_id=str(job_id))
        logger.info("PRM: 大脑试运行: job #%d asks plan %d for party %d (%d line(s), %d state key(s))", job_id, plan_id,
                    party_id, len(told), len(request.get("state") or {}))
        return {"id": int(job_id), "plan": int(plan_id), "at": now}

    # ── the request ───────────────────────────────────────────────────────

    def _request(self, plan_id: int, party: dict, deal: dict, chat: str, lines: list, now: float) -> dict:
        mask = self._masker(party, deal)
        group = chat.endswith("@chatroom")
        out = {"v": PLAN_V, "plan_id": int(plan_id), "where": "group" if group else "private", "lines": lines}
        try:
            recent = self._recent(chat, party, min(x["at"] for x in lines), now, mask)
            if recent is not None:
                out["recent"] = recent
        except Exception:
            logger.warning("PRM: 大脑试运行: plan %d: the chat's lines could not be read (party %d)", plan_id, party["id"])
        out["state"] = self._state_of(plan_id, party, deal, chat, now, mask)
        out["tools"] = list(PLAN_TOOLS)
        out["brand"] = self._brand
        return out

    def _recent(self, chat: str, party: dict, until: float, now: float, mask: Callable) -> Optional[list]:
        """The chat's lines before her burst (at most RECENT_MAX, oldest first), read by 读聊天's reader (the backend's
        ``chat_lines`` with ``senders``), whatever PRM_DRAFT_RECENT_CHAT says; None where there is no such reader."""
        from . import recent_chat
        from .boss_groups import HER_SIDE, MEMBER
        svc = self._service
        read = getattr(svc.boss_groups.backend, "chat_lines", None)
        if not callable(read):
            return None
        try:
            got = read(chat, last=min(recent_chat.READ_MAX, RECENT_MAX + recent_chat.READ_MARGIN), senders=True)
        except TypeError:                              # (an older reader: no senders)
            return None
        if not isinstance(got, dict) or not isinstance(got.get("lines"), list):
            return None
        group = chat.endswith("@chatroom")
        row = (svc.store.boss_group(chat) or {}) if group else {}
        own = svc._own_wxid()
        words = {recent_chat.US: "我们", recent_chat.HER: "她", HER_SIDE: "她那边", MEMBER: "群成员",
                 svc.boss_groups.call: "老板"}
        out = []
        for line in got["lines"]:
            if not isinstance(line, dict) or not line.get("who") or line.get("kind") == "system":
                continue
            try:
                at = float(line.get("at") or 0)
            except (TypeError, ValueError):
                continue
            if not at or at >= float(until) or now - svc._local(at) > recent_chat.MAX_AGE_SEC:
                continue
            who, _ = svc._chat_role(line, party, row, group, own)
            if who not in words:
                continue
            text = " ".join(str(line.get("text") or "").split())
            if line.get("quote_kind"):
                text += recent_chat.quote_note(str(line["quote_kind"]), mask(str(line.get("quote_text") or "")),
                                               svc._quote_whose(str(line.get("quote_sender") or ""), who, party, row,
                                                                own))
            text = cut(mask(text), LINE_CHARS)
            if text:
                out.append({"at": at, "who": words[who], "text": text})
        return out[-RECENT_MAX:]

    def _state_of(self, plan_id: int, party: dict, deal: dict, chat: str, now: float, mask: Callable) -> dict:
        """What the bot knows of her deal, each key on its own (one that raises is left out, one warning with ids
        only)."""
        pieces = (("mode", lambda: MODE_OF.get(self._mode(deal, now), "copilot")),
                  ("stage", lambda: self._stage(deal)),
                  ("accounts", lambda: self._accounts(party, deal)),
                  ("samples", lambda: self._samples(deal)),
                  ("task", lambda: self._task(deal)),
                  ("drafts", lambda: self._drafts(deal)),
                  ("commissions", lambda: self._made(deal, "dy.designated_commission", "开好了")),
                  ("links", lambda: self._made(deal, "dy.channel_goods", "建好了")),
                  ("codes", lambda: self._codes(deal)),
                  ("returns", lambda: self._returns(deal)),
                  ("sent", lambda: self._sent(deal)),
                  ("note", lambda: cut(mask(deal.get("draft_note") or ""), NOTE_CHARS) or None),
                  ("group", lambda: self._group(deal, chat) if chat.endswith("@chatroom") else None),
                  ("last_ours", lambda: self._last_ours(deal, mask)))
        out: dict = {}
        for key, build in pieces:
            try:
                value = build()
            except Exception:
                logger.warning("PRM: 大脑试运行: plan %d: what the bot knows of %s could not be read (party %d, deal %d)",
                               plan_id, key, party["id"], deal["id"])
                continue
            if value is not None:
                out[key] = value
        return out

    @staticmethod
    def _mode(deal: dict, now: float) -> str:
        from .deals import effective_mode
        return effective_mode(deal, now)

    @staticmethod
    def _stage(deal: dict) -> str:
        from .store import STAGES
        return STAGES.get(str(deal.get("stage") or ""), str(deal.get("stage") or ""))

    def _accounts(self, party: dict, deal: dict) -> list:
        """Her platform accounts the bot knows, by their last 4, and where it has each from.  PRM_ACCOUNT_CARD on: her card
        as ``known()`` gives it (best first: the 号, else the UID, by its last 4; its ``from``), nothing gathered here."""
        from .service import sample_creator_ids
        card = card_use.entries(self._service, party["id"])
        if card is not None:
            return [{"platform": e["platform"], "tail": tail(e["no"] or e["uid"]), "from": e["from"]}
                    for e in card[:card_use.MAX]]
        svc, out, seen = self._service, [], set()

        def add(platform: str, account, source: str) -> None:
            account = str(account or "").strip()
            key = (platform, account.casefold())
            if account and key not in seen:
                seen.add(key)
                out.append({"platform": platform, "tail": tail(account), "from": source})

        for account in sample_creator_ids(svc.store, deal["id"])[0]:
            add("dy", account, "寄样单")
        for link in svc.store.creator_links(party["id"]):
            platform = "xhs" if link.get("platform") == "xhs" else "dy"
            add(platform, link.get("account"), LINK_FROM.get(str(link.get("source") or ""), "合作单上关联的"))
        if getattr(svc, "_premise_on", False):
            for a in svc._premise_told(deal["id"]):
                if a.get("kind") in ("xhs", "douyin"):
                    add("xhs" if a["kind"] == "xhs" else "dy", a.get("no"), "老板转来的记录")
        if svc.account_find.on:
            for platform, number in svc.account_find.typed_accounts(deal["id"]):
                add("xhs" if platform == "XHS" else "dy", number, "她在聊天里打的（没核实）")
        return out

    def _samples(self, deal: dict) -> list:
        """Her sample orders (the bot's own the 聚水潭 sync keeps or it saw verified, the hand-made ones in her deal),
        newest first, at most SAMPLES_MAX: the order's last 4, platform, by whom, the console's status words, hats,
        made / shipped / signed days."""
        from .platforms import LABEL_WORDS, SAMPLE_STATES, VERIFIED
        from .service import SAMPLE_TOOL, sample_out
        from .tasks import pieces
        store = self._service.store
        rows, seen = [], set()
        packets = {p["id"]: p for p in store.deal_packets(deal["id"], tools=(SAMPLE_TOOL,))}
        for row in store.sample_orders(deal_id=deal["id"]):
            shown = sample_out(row) or {}
            action = ((packets.get(row["packet_id"]) or {}).get("platform") or {}).get("action") or {}
            rows.append((float(row.get("made_at") or 0), {
                "tail": tail(row["order_no"]), "platform": str(action.get("creator_platform") or ""), "by": "bot",
                "status": str(shown.get("status_label") or "还没同步到"), "hats": pieces(action) or None,
                "created": day(row.get("made_at")), "shipped": day(row.get("sent_at")),
                "signed": day(row.get("signed_at"))}))
            seen.add(str(row["order_no"]))
        for packet in packets.values():
            data = packet.get("platform") or {}
            execution = data.get("execution") or {}
            number = str((execution.get("created") or {}).get("sample_order_no") or "")
            if execution.get("outcome") != VERIFIED or not number or number in seen:
                continue
            action = data.get("action") or {}
            seen.add(number)
            made = float(packet.get("decided_at") or packet.get("created_at") or 0)
            rows.append((made, {"tail": tail(number), "platform": str(action.get("creator_platform") or ""),
                                "by": "bot", "status": "还没同步到", "hats": pieces(action) or None,
                                "created": day(made), "shipped": None, "signed": None}))
        for row in store.hand_samples(limit=500):
            if row.get("deal_id") != deal["id"] or str(row.get("order_no") or "") in seen:
                continue
            status = SAMPLE_STATES.get(str(row.get("status") or ""), "") or "还没同步到"
            if row.get("waybill") and not row.get("sent_at") and row.get("status") not in ("SIGNED", "DELETED"):
                status = LABEL_WORDS
            made = float(row.get("applied_at") or row.get("created_at") or 0)
            rows.append((made, {"tail": tail(row["order_no"]),
                                "platform": str(row.get("platform") or "").lower() if str(row.get("platform") or "")
                                .upper() in ("DY", "XHS") else "", "by": "hand", "status": status, "hats": None,
                                "created": day(made), "shipped": day(row.get("sent_at")), "signed": None}))
        rows.sort(key=lambda r: r[0], reverse=True)
        return [r for _, r in rows[:SAMPLES_MAX]]

    def _task(self, deal: dict) -> Optional[dict]:
        """The open 「做事」 task of her deal and what it lacks (None: none open)."""
        from .tasks import GAP_WORDS, LIVE
        rows = self._service.store.tasks(LIVE, deal_id=deal["id"], kind="sample_order", limit=1)
        if not rows:
            return None
        task = rows[0]
        missing = [GAP_WORDS.get(str(g.get("name")), str(g.get("name"))) for g in task.get("gaps") or []
                   if isinstance(g, dict) and g.get("name")]
        return {"kind": "sample_order", "state": TASK_STATE_WORDS.get(task["state"], task["state"]), "missing": missing}

    def _drafts(self, deal: dict) -> list:
        """Her drafts waiting for a person or being executed, what each is."""
        from .store import APPROVED, EXECUTING, PENDING, SENDING
        from .service import is_boss_dm, is_buyin
        out = []
        for packet in self._service.store.deal_packets(deal["id"], statuses=(PENDING, APPROVED, SENDING, EXECUTING)):
            if is_buyin(packet) or is_boss_dm(packet):
                continue
            out.append({"id": int(packet["id"]), "what": self._what(packet),
                        "state": "等人批" if packet["status"] == PENDING else "执行中"})
        return out[:DRAFTS_MAX]

    @staticmethod
    def _what(packet: dict) -> str:
        from .platforms import ACTIONS
        from .service import HANDCARDS, HUOPAN, OPENING, SIGNED, SITE_LINK
        tool = str(packet.get("tool") or "")
        if tool in DRAFT_ACTION_WORDS:
            return DRAFT_ACTION_WORDS[tool]
        if tool in ACTIONS:
            return str(ACTIONS[tool].get("label") or tool)[:12]
        meta = packet.get("meta") or {}
        for key, word in (("waybill", "发货通知"), (OPENING, "开场白"), (HUOPAN, "补发货盘"), (HANDCARDS, "手卡"),
                          (SITE_LINK, "选款链接"), (SIGNED, "签收后问一句")):
            if meta.get(key):
                return word
        return "回复"

    def _made(self, deal: dict, tool: str, done_word: str) -> list:
        """Her 专属佣金 / 专属链接 per product: made (verified) or not sure, by the product's last 4 and its title."""
        out, seen = [], set()
        for packet in self._service.store.deal_packets(deal["id"], tools=(tool,)):
            data = packet.get("platform") or {}
            outcome = str((data.get("execution") or {}).get("outcome") or "")
            if outcome not in DONE and outcome not in UNSURE:
                continue
            action = data.get("action") or {}
            item = str(action.get("item_id") or "")
            if not item or item in seen:
                continue
            seen.add(item)
            title = (data.get("catalog") or {}).get("title") or action.get("title") or ""
            out.append({"item": tail(item), "title": cut(title, TITLE_CHARS),
                        "state": done_word if outcome in DONE else "结果不确定"})
        return out[:ITEMS_MAX]

    def _codes(self, deal: dict) -> list:
        out = []
        for packet in self._service.store.deal_packets(deal["id"], tools=("xhs.direct_plan",)):
            execution = (packet.get("platform") or {}).get("execution") or {}
            outcome = str(execution.get("outcome") or "")
            if outcome not in DONE and outcome not in UNSURE:
                continue
            count = (execution.get("created") or {}).get("item_count")
            out.append({"state": "发过了" if outcome in DONE else "结果不确定",
                        "items": count if isinstance(count, int) and not isinstance(count, bool) else None})
        return out[:ITEMS_MAX]

    def _returns(self, deal: dict) -> list:
        from .store import APPROVED, EXECUTING, PENDING, SENDING
        out = []
        for packet in self._service.store.deal_packets(deal["id"], tools=("jst.return_order",)):
            execution = (packet.get("platform") or {}).get("execution") or {}
            outcome = str(execution.get("outcome") or "")
            if packet["status"] == PENDING:
                state = "等人批"
            elif packet["status"] in (APPROVED, SENDING, EXECUTING) and not outcome:
                state = "执行中"
            elif outcome in DONE:
                said = str((execution.get("created") or {}).get("status") or "").strip()
                state = f"建好了（{cut(said, 10)}）" if said else "建好了"
            elif outcome in UNSURE:
                state = "结果不确定"
            else:
                continue
            out.append({"state": state})
        return out[:ITEMS_MAX]

    def _sent(self, deal: dict) -> dict:
        """When the 货盘, the 直播手卡, the 选款链接 last went to her (MM-DD; None: never seen sent)."""
        from .service import HANDCARDS, HUOPAN, SITE_LINK
        from .store import SENT
        out = {"huopan": None, "handcards": None, "site_link": None}
        for packet in self._service.store.deal_packets(deal["id"], statuses=(SENT,)):
            meta = packet.get("meta") or {}
            at = day(packet.get("sent_at"))
            cards = meta.get(HANDCARDS)
            for key, went in (("huopan", meta.get(HUOPAN)), ("site_link", meta.get(SITE_LINK)),
                              ("handcards", isinstance(cards, dict) and cards.get("ok") and not cards.get("left_out"))):
                if went and out[key] is None:
                    out[key] = at
        return out

    def _group(self, deal: dict, chat: str) -> Optional[dict]:
        """The group she wrote in: who made it (``boss`` the 老板拉的群 scan, ``manual`` linked by hand or by the scan of
        群自己接上, ``three_party`` her deal's 三方群) and whether a boss is in it."""
        svc = self._service
        row = svc.store.boss_group(chat) or {}
        if (deal.get("three_party") or {}).get("chat") == chat and (deal["three_party"].get("by") != "boss"):
            kind = "three_party"
        elif row.get("manual"):
            kind = "manual"
        else:
            kind = "boss"
        has_boss = bool(svc.boss_groups._bosses_in(row)) if row.get("manual") else bool(row)
        return {"kind": kind, "has_boss": has_boss}

    def _last_ours(self, deal: dict, mask: Callable) -> Optional[dict]:
        """Our last line to her: the newest draft sent, or a line an operator typed by hand (≤ OURS_CHARS)."""
        from .service import is_boss_dm, is_buyin
        from .store import SENT
        best = None
        for packet in self._service.store.deal_packets(deal["id"], statuses=(SENT,)):
            if is_buyin(packet) or is_boss_dm(packet) or not packet.get("sent_at"):
                continue
            text = packet["final_text"] if packet.get("final_text") is not None else packet.get("text")
            if str(text or "").strip() and (best is None or float(packet["sent_at"]) > best[0]):
                best = (float(packet["sent_at"]), str(text))
        for ev in self._service.store.events(deal["id"], limit=1, kinds=("operator_message",)):
            text = str((ev.get("detail") or {}).get("text") or "")
            if text.startswith("[") and "] " in text[:20]:
                text = text.split("] ", 1)[1]
            if text.strip() and (best is None or float(ev["at"]) > best[0]):
                best = (float(ev["at"]), text)
        if best is None:
            return None
        return {"at": best[0], "text": cut(mask(best[1]), OURS_CHARS)}

    # ── the worker's answers (PrmService.on_result) ───────────────────────

    def on_result(self, job: dict, meta: dict) -> bool:
        status = job["status"]
        if status in ("pending", "running"):
            return True
        if self.on:
            try:
                self._answer(job, meta, status)
            except Exception:
                logger.exception("PRM: 大脑试运行: the answer of job #%s could not be used", job.get("id"))
        self._forget(job, meta)
        return True

    def _answer(self, job: dict, meta: dict, status: str) -> None:
        from .service import _job_error                  # (the service imports this module)
        store, now = self._service.store, self._clock()
        request = meta.get("plan") if isinstance(meta.get("plan"), dict) else {}
        try:
            plan_id = int(request.get("plan_id") or 0)
        except (TypeError, ValueError):
            plan_id = 0
        with self._lock:                               # (its creator may be asked again: later lines went waiting)
            state = self._load()
            for entry in state["parties"].values():
                if isinstance(entry.get("job"), dict) and int(entry["job"].get("id") or 0) == int(job["id"]):
                    entry["job"] = None
            info = state["rows"].pop(str(plan_id), None)
            self._save()
        row = store.plan_row(plan_id) if plan_id else None
        if row is None or row["state"] != "asked":
            return                                     # (an earlier run's, one expired: its answer counts for nothing)
        if status != "done":
            why = {"lost": "worker 失联了", "cancelled": "任务被取消了"}.get(status) or _job_error(job)
            store.update_plan(plan_id, state="failed", problem=cut(why, 200))
            logger.warning("PRM: 大脑试运行: job #%d (plan %d) ended %s", job["id"], plan_id, status)
            return
        tools = request.get("tools") if isinstance(request.get("tools"), list) else PLAN_TOOLS
        kind, value = read_answer(job.get("result_text"), tuple(t for t in tools if t in PLAN_TOOLS))
        if kind == "plan":
            store.update_plan(plan_id, state="planned", planned_at=now, plan=value)
            if info is not None:
                with self._lock:
                    self._load()["rows"][str(plan_id)] = info      # (kept for the comparison)
                    self._save()
            logger.info("PRM: 大脑试运行: plan %d: %d action(s) (%s), sure %s", plan_id, len(value["actions"]),
                        ", ".join(a["tool"] for a in value["actions"]) or "none", value["sure"])
            return
        if kind == "problem":
            why, code = value
            store.update_plan(plan_id, state="failed", problem=why)
            if code in PAUSE_CODES:
                self._pause(now, f"code {code}")
            logger.warning("PRM: 大脑试运行: plan %d: the worker could not plan (code %s)", plan_id, code or "-")
            return
        store.update_plan(plan_id, state="failed", problem=value)
        if kind == "other":
            self._pause(now, "an answer that is no plan's")
        else:
            logger.warning("PRM: 大脑试运行: plan %d: the answer is not in the contract's shape", plan_id)

    def _pause(self, now: float, why: str) -> None:
        """No request for PAUSE_SEC (a worker that does not know the op, or not set up for it): one log line."""
        with self._lock:
            state = self._load()
            fresh = now >= float(state.get("pause") or 0)
            state["pause"] = now + PAUSE_SEC
            for entry in state["parties"].values():
                entry["lines"] = []                    # (what waits now is not asked when the pause ends)
            self._save()
        if fresh:
            logger.warning("PRM: 大脑试运行: the worker cannot plan (%s); no request for %d s", why, PAUSE_SEC)

    def _forget(self, job: dict, meta: dict) -> None:
        """A plan job that ended keeps a summary only (as 「做事」's jobs do): her lines and her state live in the
        ``plans`` row, where the 8.2 clean-up of her deal reaches them."""
        try:
            relay = self._service._relay.store
            request = meta.get("plan") if isinstance(meta.get("plan"), dict) else {}
            lines = request.get("lines") if isinstance(request.get("lines"), list) else []
            party = meta.get("party_id")
            relay.replace_meta(int(job["id"]), {"op": PLAN_OP, **({"party_id": party} if isinstance(party, int) else {}),
                                                "summary": {"plan_id": request.get("plan_id"), "lines": len(lines)}})
            if job.get("status") != "done":
                return
            kind, value = read_answer(job.get("result_text"))
            said = ({"ok": True, "tools": [a["tool"] for a in value["actions"]], "sure": value["sure"]}
                    if kind == "plan" else {"ok": False, "kind": kind,
                                            **({"code": value[1]} if kind == "problem" else {})})
            relay.replace_result(int(job["id"]), json.dumps({"op": PLAN_OP, "summary": said}, ensure_ascii=False))
        except Exception:
            logger.exception("PRM: 大脑试运行: what job #%s held could not be cut to a summary", job.get("id"))

    # ── the comparison and the owner's line ───────────────────────────────

    def _compare_due(self, now: float) -> None:
        store = self._service.store
        for row in store.plan_rows(("planned",), verdict="", before=now - COMPARE_SEC, limit=50):
            with self._lock:
                info = self._load()["rows"].pop(str(row["id"]), None) or {}
                self._save()
            try:
                old = self.old(row, info, now)
            except Exception:
                logger.exception("PRM: 大脑试运行: plan %d could not be compared", row["id"])
                old = {"at": now, "task": "", "task_id": None, "draft": None, "account_find": False,
                       "manual": bool(info.get("manual"))}
            verdict = verdict_of(row["plan"], old)
            text = self._tell(row, old, now) if verdict == "differs" else ""
            store.update_plan(row["id"], old=old, verdict=verdict, **({"told_at": now} if text else {}))
            if text:
                self._service.boss_groups.owe(f"plan:{row['id']}", text, TAG)
            logger.info("PRM: 大脑试运行: plan %d: %s%s", row["id"], verdict, " (told)" if text else "")

    def old(self, row: dict, info: dict, now: float) -> dict:
        """What the existing flows did with the burst of ``row`` (from its first line heard until now): the 「做事」
        task opened or joined, the newest draft of hers that came (its platform action, ``assets``), whether the account
        finder asked, whether the deal was in 人工接管."""
        from .service import is_boss_dm, is_buyin
        store = self._service.store
        since = float(info.get("from") or row["created_at"]) - 1
        out: dict = {"at": now, "task": "", "task_id": None, "draft": None, "account_find": False,
                     "manual": bool(info.get("manual"))}
        for ev in store.events(row["deal_id"], limit=50, kinds=("task_open", "task_line"), since=since):
            task_id = (ev.get("detail") or {}).get("task")
            task = store.task(int(task_id)) if isinstance(task_id, int) else None
            if task is not None and task["kind"] == "sample_order":
                out["task"], out["task_id"] = "sample_order", int(task_id)
                break
        packets = [p for p in store.deal_packets(row["deal_id"], since=since)
                   if not is_buyin(p) and not is_boss_dm(p) and float(p.get("created_at") or 0) <= now]
        if packets:
            acting = [p for p in packets if p.get("tool") in TOOL_OF or self._assets(p)]
            draft = (acting or packets)[0]
            out["draft"] = {"id": int(draft["id"]),
                            "action": str(draft.get("tool") or "") if draft.get("tool") != "message.send" else "",
                            "assets": self._assets(draft)}
        out["account_find"] = self._account_asked(row, since, packets)
        return out

    @staticmethod
    def _assets(packet: dict) -> str:
        """What a draft sends besides words (the contract's ``old.draft.assets``): ``huopan`` (a 补发货盘, or 货盘
        pictures), ``handcards`` (直播手卡), ``site_link`` (the 选款链接), ``files`` (any other files), "" (words only)."""
        from .service import HANDCARDS, HUOPAN, SITE_LINK
        meta = packet.get("meta") or {}
        if meta.get(HUOPAN):
            return "huopan"
        if isinstance(meta.get(HANDCARDS), dict):
            return "handcards"
        if meta.get(SITE_LINK):
            return "site_link"
        files = [a for a in packet.get("attachments") or [] if isinstance(a, dict)]
        if files and all("货盘" in str(a.get("name") or "") for a in files):
            return "huopan"
        return "files" if files else ""

    def _account_asked(self, row: dict, since: float, packets: list) -> bool:
        """Did 达人的平台号自己找 ask (the admin a question about her account, or her draft asking her for it)?"""
        finder = self._service.account_find
        if not finder.on:
            return False
        with finder._lock:
            questions = list(finder._load()["questions"].values())
        if any(int(q.get("deal") or 0) == int(row["deal_id"]) and float(q.get("at") or 0) >= since for q in questions):
            return True
        from ..relay.service import job_meta
        relay = self._service._relay.store
        for packet in packets:
            if packet.get("job_id") is None:
                continue
            job = relay.get(int(packet["job_id"]))
            if job and finder.wanted_of(job_meta(job)):
                return True
        return False

    def _tell(self, row: dict, old: dict, now: float) -> str:
        """The owner's line for a plan that differs, or "" (nothing to start on either side, no admin's own chat, a
        cap reached: it stays untold)."""
        plan = row.get("plan") or {}
        if not (plan.get("actions") or plan.get("ask_admin") or old_tools(old)):
            return ""
        svc = self._service
        if not svc.admin_chat_ok():
            return ""
        store = svc.store
        if store.plans_told(now - TELL_PARTY_SEC, party_id=row["party_id"]):
            logger.info("PRM: 大脑试运行: plan %d not told (party %d was told within %d s)", row["id"], row["party_id"],
                        TELL_PARTY_SEC)
            return ""
        if store.plans_told(now - 3600) >= TELL_HOUR_MAX:
            logger.info("PRM: 大脑试运行: plan %d not told (%d lines this hour)", row["id"], TELL_HOUR_MAX)
            return ""
        party = store.party(row["party_id"]) or {"id": row["party_id"], "name": ""}
        deal = store.deal(row["deal_id"])
        mask = self._masker(party, deal)
        name = svc.wechat_review.creator_name(party, row["deal_id"])
        shown = {"read": mask(plan.get("read")), "reply": mask(plan.get("reply")), "ask_admin": mask(plan.get("ask_admin")),
                 "actions": [{**a, "args": {k: (mask(v) if isinstance(v, str) else v) for k, v in (a.get("args") or {})
                                            .items()}} for a in plan.get("actions") or []]}
        return tell_text(name, shown, now_text(old))

    # ── clean-up, status ──────────────────────────────────────────────────

    def purge(self, deal_id: int) -> int:
        """8.2 clean-up of a deal: its plans' lines, plans and problems, and her lines waiting here.  Returns how many
        rows held something."""
        store = self._service.store
        dropped = store.scrub_plans(int(deal_id))
        if store.meta_value(STATE):
            deal = store.deal(int(deal_id))
            if deal is not None:
                with self._lock:
                    entry = self._load()["parties"].get(str(int(deal["party_id"])))
                    if entry and entry.get("lines"):
                        entry["lines"] = []
                        dropped += 1
                        self._save()
        if dropped:
            logger.info("PRM: 大脑试运行: deal %d: %d plan(s) cleared", deal_id, dropped)
        return dropped

    def purge_old(self, now: Optional[float] = None) -> int:
        """Rows older than KEEP_DAYS deleted (the hourly purge, whatever the switch says)."""
        now = self._clock() if now is None else now
        gone = self._service.store.delete_plans(now - KEEP_DAYS * 86400)
        if gone:
            logger.info("PRM: 大脑试运行: %d plan(s) older than %d days deleted", gone, KEEP_DAYS)
        return gone

    def status(self) -> dict:
        with self._lock:
            state = self._load() if self.on else {"parties": {}, "pause": 0}
            return {"mode": self.mode, "waiting": sum(len(e.get("lines") or []) for e in state["parties"].values()),
                    "in_flight": sum(1 for e in state["parties"].values() if e.get("job")),
                    "pause": state.get("pause") or 0}
