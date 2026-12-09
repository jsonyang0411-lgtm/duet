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

7. ``on`` (大脑正式版, 2026-12-02; the owner: 「别再搞这些试运行了，太慢了」; the contract v2, briefs/plan-on-contract.md):
   the same request, but FIRST, and what it answers binds what follows.
   - The order (a held draft job, not a chain): the draft job her line went into (``PrmService._submit``'s, queued or
     joined) is held in the relay (``RelayStore.hold``: a ``held_until`` no later line of hers re-times; ``heard``'s
     ``job``) until her burst's plan answered (``_settle``: released with ``meta.plan``, DRAFT_V), failed, or did not
     answer in PLAN_WAIT_SEC from the ask (``_wait_due``; while the plan's job waits for a worker busy with another prm
     job the wait goes on, WAIT_SEC at most: her draft could not be written sooner either).  Lines she writes while
     her plan is in flight join the held job and the next request; the job is released with every plan that answered
     for it (``combined``).  The lines a group's takeover hands to ``_take`` (``meta.link_first``) are planned the same
     way (``hears`` / ``binds``), read late or not.
   - What the bot starts (``_settle``, sure ``high``, the deal in 副驾驶, her request not made in a takeover):
     ``sample_order`` → 「做事」 opens or joins her task with the burst's lines (``Tasks.plan_done``: ``opened_by``
     plan; 认事 is never asked about lines the plan answered, ``heard``'s ``planned``; PRM_TASKS off: the admin is told
     instead); ``exclusive_link`` → 「建链接」's own start (``LinkCommand.ask``, the plan's 【prefix】 and the codes its
     ``what`` names, 抖音, ``by`` plan: its words say the brain started it), its answer in the admin's line;
     ``find_account`` → the account finder looks now (``AccountFind.look_now``); ``ask_admin`` → the admin's line.  The
     profile links of the burst (``AccountFind.heard``'s ``planned``) are kept for her deal only when it starts one of
     NEEDS_ACCOUNT (``AccountFind.plan_done``; not bound: kept as ever).  ``sure`` low: nothing started, the draft waits for a
     person (LOW_HELD, ``PrmService._hand_hold``), the admin's line says what it read and would do.  Every start ends in
     the existing preview and 「执行」; nothing is sent to her by any new path.
   - What lives in a job of its own (2026-12-04, LATER: a 手卡, a 选款链接 of the plan's send_assets; sure high, no
     question for the admin, its path on): her draft job carries ``meta.plan.later``; once her burst's draft came without
     it and no draft of hers waits, the bot starts 「做手卡」 / 「发选款链接」 itself (``_later_due``), always reviewed; a
     refusal is one line in the admin's chat.  (The 口令, the 货盘, the 退样单 the worker fills in the draft.)
   - The admin's line (one a plan, TAG_WORD first, ``_tells_due``): waits for the burst's draft (its number) at most
     TELL_WAIT_SEC; v1's caps (TELL_PARTY_SEC, TELL_HOUR_MAX), only with an admin's own chat.
   - A person has her deal (人工接管, 暂停), she is inactive: as ``shadow`` (recorded, nothing started or told).
   - The fallback (the plan failed, no worker announces the op or the requests are paused, no answer in time): the burst
     goes exactly as with the switch off (the job released without a plan of its own, 认事 judges the lines, the finder by
     its rules); one log line; after DOWN_AFTER in a row DOWN_TEXT to the admin (once an hour), UP_TEXT once it answers.
   - The record: ``plans.mode`` 'on', ``done`` (what was started and how each start ended, the draft's number, the
     fallback), never compared (no ``old`` / ``verdict``, no trial line).  Switched to ``shadow`` / ``off``: every held
     job is released, every line held from 认事 goes to it.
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
SHADOW, ON = "shadow", "on"
MODES = ("off", SHADOW, ON)
PLAN_OP, PLAN_V = "plan", 1
PLAN_TOOLS = ("sample_order", "exclusive_link", "xhs_code", "return_order", "send_assets", "find_account",
              "platform_other", "wx_exclusive")
# 万能工具 (PRM_PLATFORM_GENERIC, 2026-12-03): the 7th tool, offered to the worker only while that switch is on (``_tools``)
GENERIC_TOOL = "platform_other"
# 微信小店 (2026-12-09): its 专属佣金 / 专属价 (platforms.WX_ACTIONS), offered only while a worker says it can run them
# (X-Relay-Ops ``platforms.WX_OP``, ``_wx_offered``); the draft carries the action, nothing the bot starts (no ``_settle``
# path); the request's state then says what of them she has (``wx_commissions``, ``wx_prices``)
WX_TOOL = "wx_exclusive"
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
        "return_order": ("waybills",), "send_assets": ("which",), "find_account": ("platform",),
        GENERIC_TOOL: ("what",), WX_TOOL: ("what",)}
ASSETS = ("huopan", "handcards", "site_link")
# What a tool of the plan is among the existing flows' doings (``_old_tools``): a platform action's name -> the tool
TOOL_OF = {"jst.sample_order": "sample_order", "dy.designated_commission": "exclusive_link",
           "dy.channel_goods": "exclusive_link", "xhs.direct_plan": "xhs_code", "jst.return_order": "return_order",
           "cli.run": GENERIC_TOOL, "wx.designated_commission": WX_TOOL, "wx.exclusive_price": WX_TOOL}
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
                "find_account": "找她的平台号", GENERIC_TOOL: "别的平台操作", WX_TOOL: "微信小店专属佣金 / 专属价"}
ASSET_WORDS = {"huopan": "发货盘", "handcards": "发手卡", "site_link": "发选款链接"}
DRAFT_ACTION_WORDS = {"jst.sample_order": "寄样单", "dy.designated_commission": "专属佣金", "dy.channel_goods": "专属链接",
                      "xhs.direct_plan": "口令", "jst.return_order": "退样单", "cli.run": "万能工具",
                      "wx.designated_commission": "微信专属佣金", "wx.exclusive_price": "微信专属价"}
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
# ── on (大脑正式版, 2026-12-02): the names of the contract v2 ──
# 我们自己的退样地址 (2026-12-08): the street addresses of her line (``retention.address_spans``, numbers masked) go with it
# to the worker (the request's line's ADDR_KEY, never the ``plans`` row, never prm_meta), which compares them with our own
# return address in the kb (tools/claude_relay/task_stage.py ``carries_ours``) and drops them before the model is asked
ADDR_KEY = "addr"
# ... and her names go with her draft job when its plan has a return_order (the worker fills the 退样单 of her offline
# record by name when her number is not known: tools/claude_relay/worker.py RETURN_NAMES_KEY, a test keeps them in step)
RETURN_NAMES_KEY = "return_names"
RETURN_NAMES_MAX = 5
ADDR_MAX, ADDR_CHARS, ADDR_KEPT = 4, 120, 300
# A burst of only pictures (2026-12-08, the real case: the photo came a minute before the words, the plan was asked on the
# photo alone): its plan waits this long from its newest line for her words (a line of words ends the wait; the draft
# job is held as long, ``_hold``); PICTURE_KEY marks such a line in the state
PICTURE_WAIT_SEC = 75
PICTURE_KEY = "pic"
# The brain is told what a picture shows (2026-12-08: its model reads no picture, it got 「[图片]」): a picture line keeps
# the relay's copy of it (FILE_KEY, ``heard``'s ``files``), the request's job carries the newest PICTURES_MAX of the burst
# (relay files) and each such line of the request says which (PICTURE_NO: its file's number in the job, 1 up); the worker
# asks the model that looks at pictures on that PC for one fixed phrase each, within the plan's time (a phrase late: the
# plan goes without it), and puts it beside 「[图片]」 (tools/claude_relay/plan_stage.py ``with_captions``)
FILE_KEY = "file"
PICTURE_NO = "picture"
PICTURES_MAX = 3
CAPTION_SEC = 8                       # the worker's plan_stage.CAPTION_BUDGET_SEC: added to the wait for such a plan job
# ... our own waybills to her go with a request whose lines carry an address (the worker never takes one of them for a
# waybill of hers back: plan_stage SENT_KEY)
SENT_KEY = "sent_waybills"
SENT_MAX = 20
PICTURE_SUFFIXES = (".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp")
PLAN_WAIT_SEC = 40                    # her draft waits for her burst's plan at most this long after it was asked
DRAFT_V = 2                           # the draft job's ``meta.plan`` (``draft_meta``)
HOLD_SLACK_SEC = 2 * ROUND_SEC + 5    # the relay's own last resort for a held job, past the plan's deadline
TELL_WAIT_SEC = 300                   # the admin's line waits this long for the burst's draft (its number)
WATCH_SEC = 3600                      # a released job's draft is looked for this long (``done.draft``)
DOWN_AFTER, DOWN_EVERY_SEC = 3, 3600  # fallbacks in a row before the admin hears it, and at most once this long
ACTOR = "plan"                        # the deal events of what it starts (「建链接」's run)
FALLBACKS = ("timeout", "failed", "no_worker")
ON_KEYS = ("asked", "tell", "watch", "down", "later")   # prm_meta keys only ``on`` writes (and the parties' ``hold``)
# 大脑定了、草稿没带 (2026-12-04; the owner: a brain decision is carried out by a system path, never left as a notice):
# what of a plan's send_assets lives in a job of its own, not in her draft (its cards made by 「做手卡」's model run, her
# 选款链接 made on the site by her 档位).  When a bound plan (sure high) sends one of these and the bot's own path for it is
# on (PRM_HANDCARDS; the 选款网站, PRM_SAMPLE_SITE_MIN), her draft job carries ``meta.plan.later`` (LATER_KEY: the worker's
# plan_stage.DRAFT_LATER_KEY, a test keeps them in step) and the bot owes it (prm_meta ``later``): once her burst's draft
# came without it (手卡: no cards on it; 选款链接: a draft never carries one) and no draft of hers is being written or
# waits (the console's own refusal says so), the bot starts the existing job as the console's button does (``actor``
# ACTOR: 「做手卡」 of her latest 抖店 sample order's products, 「发选款链接」 by her 档位), its draft always reviewed.  A
# refusal that is not a wait (switched off since, she is in a group only, no 档位 …) or LATER_MAX_SEC without a chance:
# one line in the admin's own chat saying exactly why, nothing started.
LATER_KEY = "later"
LATER = ("handcards", "site_link")
LATER_EVERY_SEC = 30                  # an owed job is tried at most this often
LATER_MAX_SEC = 6 * 3600              # ... and given up (one line) this long after the plan settled
LATER_WORDS = {"handcards": "直播手卡", "site_link": "选款链接"}
LATER_BUTTONS = {"handcards": "做手卡", "site_link": "发选款链接"}
# Review 2026-12-04 (M4, L4): what is owed follows her burst's draft.  A person's 「不发」 on it drops the owed kinds (one
# line, ON_LATER_DECLINED); a draft put out of date carries them to the draft that replaces it (her next one of the
# same reply lane, once); a newer bound plan of the deal that does not name a kind removes it; the kinds go only when
# the worker that wrote the draft read ``later`` (its packet's LATER_MARK 1: the answer's plan block, result.Draft
# ``plan_later``; 0: an older worker told the operator to do it by hand, the bot owes nothing).  The state is written
# back under ``_lock`` from what is there then (``_settle_row`` runs on the relay's delivery thread): only the kinds
# this round handled go.
LATER_MARK = "plan_later"             # a packet's meta: 1 / 0 when its job carried ``later`` (service.on_result)
# ... a job of the bot's own (a step of the chain or 「建链接」, a 补发货盘, 做手卡, 签收后问一句, 选款链接, a no-model op) her line
# joined is never held nor given ``meta.plan``: the worker takes out of a bound draft every platform action its plan does
# not name (the worker side, 2026-12-02), a step's own action included
NOT_HELD = ("system_note", "op", "step", "huopan", "handcards", "signed", "site_link")
# ... the profile links shared in a burst the plan answered are kept for her deal (the account finder searches by them)
# only when the plan starts one of these (each needs her account); else they are dropped (2026-12-02: 「这个达人可以合作啵」
# with ANOTHER creator's profile: the finder asked 「哪个是她的」 about that creator).  Not bound: kept as ever
NEEDS_ACCOUNT = ("find_account", "sample_order", "xhs_code", "exclusive_link", "return_order")
# Every line of the brain in the admin's own chat starts with TAG_WORD (tests pin each)
TAG_WORD = "（大脑）"
ON_HEAD = TAG_WORD + "{name}：{read}"
ON_LOW = "· 没把握，什么都没开，草稿等你看过再发"
ON_LOW_WOULD = "；它本来会做：{actions}"
ON_LINK = "· 专属链接{what}：{answer}"
ON_SAMPLE_OFF = "· 她要寄样：{what}（「做事」关着，寄样单要人建）"
ON_TASK = "· 开了寄样任务 T{task}"
ON_ASK = "· 要问你：{ask}"
ON_DRAFT = "· 草稿 #{id} 在等你看"
DOWN_TEXT = TAG_WORD + "大脑这会儿答不上来，先按老办法"
# ... an owed 手卡 / 选款链接 the bot could not start (``_later_due``)
ON_LATER_REFUSED = TAG_WORD + "{name}：大脑定的{what}没派出去：{why}"
ON_LATER_LATE = TAG_WORD + "{name}：大脑定的{what}等了 {hours} 小时，她的草稿一直没处理完，没派；要的话在控制台点「{button}」"
ON_LATER_DECLINED = TAG_WORD + "{name}：大脑定的{what}没做：她这份草稿（#{draft}）你点了不发；还要的话在控制台点{buttons}"
# ... a newer plan of her later lines does not name it (review 2026-12-04 L-i: once, whichever came first)
ON_LATER_DROPPED = TAG_WORD + "{name}：大脑定的{what}没做：她后来又说了话，新的决定里没有它；还要的话在控制台点{buttons}"
UP_TEXT = TAG_WORD + "大脑又答得上来了，照它办"
LOW_HELD = "大脑没把握：这份草稿等你看过再发"    # (a draft's hold, PrmService._hand_hold: its card says it)
# ... the problem of an ``on`` row that fell back
TIMEOUT_PROBLEM = "{sec} 秒没答，先按老办法"
NO_WORKER_PROBLEM = "没有 worker 认大脑（X-Relay-Ops 里没有 plan），先按老办法"
PAUSED_PROBLEM = "worker 这会儿答不了大脑（停一小时），先按老办法"
TAKEN_PROBLEM = "草稿没等大脑就被 worker 拿走了，先按老办法"


def mode_of(config) -> str:
    """PRM_PLAN as this bot runs it: off / shadow / on.  Off: a config object without it, a value that is none of them,
    the copilot off, the Mac's edge side."""
    value = str(getattr(config, SWITCH, "off") or "off").strip().lower()
    if value not in (SHADOW, ON):
        if value not in ("off", "") and value not in _WARNED:
            _WARNED.add(value)
            logger.warning("PRM: 大脑试运行: PRM_PLAN=%s is not a mode: off (%s)", value, " / ".join(MODES))
        return "off"
    if (str(getattr(config, "prm_copilot", "on") or "on").strip().lower() == "off"
            or str(getattr(config, "wechat_backend", "") or "") == "edge"):
        return "off"
    return value


def draft_meta(plan_id: int, plan: dict, later=()) -> dict:
    """A draft job's ``meta.plan`` (the contract v2) of one plan as ``read_answer`` gave it; ``later`` (2026-12-04): the
    kinds of LATER the bot does itself once the draft is handled (LATER_KEY; none: no such key, as before)."""
    out = {"v": DRAFT_V, "plan_id": int(plan_id), "read": str(plan.get("read") or ""),
           "actions": [{"tool": a.get("tool"), "args": dict(a.get("args") or {}), "why": str(a.get("why") or "")}
                       for a in plan.get("actions") or [] if isinstance(a, dict)],
           "ask_admin": str(plan.get("ask_admin") or ""), "sure": "low" if plan.get("sure") == "low" else "high",
           "reply": str(plan.get("reply") or "")}
    later = [k for k in LATER if k in (later or ())]
    if later:
        out[LATER_KEY] = later
    return out


def bound_plan(meta) -> Optional[dict]:
    """The ``meta.plan`` a draft job carries (DRAFT_V), or None (none: a job of the switch off or shadow, or one released
    without a plan: the old flows)."""
    plan = meta.get("plan") if isinstance(meta, dict) else None
    return plan if isinstance(plan, dict) and plan.get("v") == DRAFT_V else None


def low(meta) -> bool:
    """Does a draft job carry a plan that is not sure (its draft waits for a person: LOW_HELD)?"""
    plan = bound_plan(meta)
    return plan is not None and plan.get("sure") == "low"


def combined(metas: list) -> dict:
    """The ``meta.plan`` of a job several plans answered for (her lines kept coming while one was asked), newest last:
    the newest's words, its actions first and then the older ones' other tools (at most ACTIONS_MAX), its question for
    the admin (else the newest one asked), ``low`` when any was."""
    metas = [m for m in metas if isinstance(m, dict)]
    newest = metas[-1]
    actions, have = [], set()
    for m in reversed(metas):
        for a in m.get("actions") or []:
            if isinstance(a, dict) and a.get("tool") not in have:
                have.add(a.get("tool"))
                actions.append(a)
    ask = next((str(m.get("ask_admin")) for m in reversed(metas) if m.get("ask_admin")), "")
    out = {**newest, "actions": actions[:ACTIONS_MAX], "ask_admin": ask,
           "sure": "low" if any(m.get("sure") == "low" for m in metas) else "high"}
    later = [k for k in LATER if any(k in (m.get(LATER_KEY) or ()) for m in metas)]
    out.pop(LATER_KEY, None)
    if later:
        out[LATER_KEY] = later
    return out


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
    what = str(args.get("what") or "").strip() if tool in ("sample_order", "exclusive_link", WX_TOOL) else ""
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
        # (2026-12-08: the address pieces of her lines, read before masking, for the worker to compare with our own
        # return address: ADDR_KEY of the request's lines; in memory only, never in prm.db: a restart forgets them)
        self._addr: dict = {}
        if not self.on:
            self._switched_off()
        if self.mode != ON:
            self._unhold()

    def binds(self, late: bool, at_link: bool = False) -> bool:
        """``on``: does her burst's plan come first for this line (PrmService._take: a line read on time, or one that
        waited at a group's takeover, ``at_link``, read late or not)?  Its 认事 then waits for the plan."""
        return self.mode == ON and (not late or bool(at_link))

    def hears(self, late: bool, at_link: bool = False) -> bool:
        """Is this line of hers heard (``heard``)?  A line read on time (v1); ``on``: also one that waited at a group's
        takeover."""
        return self.on and (not late or (self.mode == ON and bool(at_link)))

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
        for key in ON_KEYS:                            # (``on``'s own: kept only while there is something in them)
            if isinstance(raw.get(key), dict) and raw[key]:
                self._state[key] = raw[key]
        return self._state

    def _save(self) -> None:
        state = self._state or {}
        for key in [k for k, e in state.get("parties", {}).items()
                    if not e.get("lines") and not e.get("job") and not e.get("hold")]:
            del state["parties"][key]
        for key in [k for k in ON_KEYS if k in state and not state[k]]:
            del state[key]
        empty = (not state.get("parties") and not state.get("rows") and not state.get("pause")
                 and not any(state.get(k) for k in ON_KEYS))
        self._service.store.set_meta_value(STATE, "" if empty else json.dumps(state, ensure_ascii=False,
                                                                              sort_keys=True))

    def _on(self, key: str) -> dict:
        """(under ``_lock``) One of ``on``'s own parts of the state (ON_KEYS), made when missing."""
        return self._load().setdefault(key, {})

    def _unhold(self) -> None:
        """Not ``on`` (started so, or switched since): every draft job an earlier ``on`` run held is released as it is (no
        plan of its own: the old flows), every line held from 认事 goes to it, ``on``'s own state goes.  Nothing at all
        when there is nothing of it."""
        try:
            relay = self._service._relay.store
            held = relay.held() if callable(getattr(relay, "held", None)) else []
            for job_id in held:
                relay.release(job_id)
            tasks = getattr(self._service, "tasks", None)
            freed = tasks.unplan_all() if tasks is not None else 0
            finder = getattr(self._service, "account_find", None)
            freed += finder.unplan_all() if finder is not None else 0
            with self._lock:
                state = self._load() if self._service.store.meta_value(STATE) else None
                dropped = bool(state) and (any(k in state for k in ON_KEYS)
                                           or any("hold" in e for e in state["parties"].values()))
                if dropped:
                    for key in ON_KEYS:
                        state.pop(key, None)
                    for entry in state["parties"].values():
                        entry.pop("hold", None)
                    self._save()
            if held or freed or dropped:
                logger.info("PRM: 大脑: not on: %d held draft job(s) released, %d line(s) back to 认事", len(held), freed)
        except Exception:
            logger.exception("PRM: 大脑: what an earlier run held could not be released")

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
              boss: bool = False, job: Optional[tuple] = None, picture: bool = False, files: tuple = (),
              typed: str = "") -> None:
        """A line of hers (her side's: ``side``; a boss's ask: ``boss``) the bot read on time in a chat of hers, after
        the draft path had it (drafted, or recorded for a person): kept masked for the next request of hers.  ``job``
        (``on``: ``PrmService._submit``'s ``(how, job id)``): the draft job the line went into, held while her burst's
        plan is asked (``_hold``).  ``picture`` (2026-12-08): the line is a picture of hers, no word of hers in it
        (PICTURE_KEY: a burst of only these waits PICTURE_WAIT_SEC for her words, ``_settled``); ``files``: the relay's
        copy of it (``(name, path, size)``: FILE_KEY, the request's job carries it for the worker to say what it shows,
        ``_pictures``).  ``typed`` (fix round 2026-12-08): the words she typed herself (a text message: never a picture's
        words read off it, never a forwarded record's lines), the only text its address pieces are read from
        (``_keep_addr``).  Never raises."""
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
                if not boss and not picture and typed:  # (our own return address in her words? the worker compares)
                    self._keep_addr(party, str(chat_id or party["wxid"]), float(at or now), text, str(typed))
                entry["lines"] = [*(entry.get("lines") or []),
                                  {"at": float(at or now), "heard": now, "who": who, "text": text,
                                   "chat": str(chat_id or party["wxid"]), **({PICTURE_KEY: True} if picture else {}),
                                   **({FILE_KEY: list(self._picture_file(files))} if picture and
                                      self._picture_file(files) else {})}
                                  ][-KEPT_MAX:]
                if self.mode == ON and job:
                    # (a picture: the relay's last resort past the longer wait; a burst that falls back is released
                    # at once all the same, ``_fall_now``)
                    self._hold(entry, job, str(chat_id or party["wxid"]), now, picture)
                self._save()
        except Exception:
            logger.exception("PRM: 大脑试运行: a line of party %s could not be kept", (party or {}).get("id"))

    @staticmethod
    def _picture_file(files) -> Optional[tuple]:
        """The first picture of a message's files (``(name, path, size)``: a picture's suffix), or None."""
        for f in files or ():
            if (isinstance(f, (list, tuple)) and len(f) == 3 and isinstance(f[0], str) and isinstance(f[1], str)
                    and f[0].lower().endswith(PICTURE_SUFFIXES)):
                return (f[0], f[1], int(f[2] or 0))
        return None

    @staticmethod
    def _pictures(lines: list, told: list) -> tuple:
        """The pictures a request's job carries (2026-12-08: the worker says what each one shows, a fixed phrase beside
        「[图片]」): the newest PICTURES_MAX picture lines of the burst that have the relay's copy (FILE_KEY): ``(files,
        told)``, ``told`` with PICTURE_NO (its file's number, 1 up, in the job's order) on each of those lines.  None of
        them: ``((), told)`` as it was."""
        found = [i for i, x in enumerate(lines) if isinstance(x.get(FILE_KEY), list) and len(x[FILE_KEY]) == 3]
        found = found[-PICTURES_MAX:]
        if not found:
            return (), told
        files, out = [], list(told)
        for i in found:
            name, path, size = lines[i][FILE_KEY]
            files.append((str(name), str(path), int(size or 0)))
            out[i] = {**out[i], PICTURE_NO: len(files)}
        return tuple(files), out

    def _keep_addr(self, party: dict, chat: str, at: float, text: str, raw: str) -> None:
        """(under ``_lock``) The street addresses ``raw`` (her line before masking) writes out (``retention
        .address_spans``), numbers masked as the request's are, kept in memory under her line as kept (``text``) for
        the request that asks about it (``_with_addr``).  None: nothing kept (the request then is as before)."""
        pieces = []
        try:
            known = {(kind, value): token for token, (kind, value) in self._service.store.tokens(party["id"]).items()}
            for span in retention.address_spans(raw)[:ADDR_MAX]:
                piece = " ".join(pii.mask(span, lambda kind, label, value: known.get((kind, value), f"〈{label}〉"))
                                 .split())
                if piece:
                    pieces.append(cut(piece, ADDR_CHARS))
        except Exception:
            logger.warning("PRM: 大脑: the address pieces of a line of party %s could not be read", party.get("id"))
            return
        if pieces:
            self._addr[(int(party["id"]), chat, round(float(at), 3), text)] = pieces
            for old in list(self._addr)[:-ADDR_KEPT]:
                self._addr.pop(old, None)

    def _with_addr(self, party_id: int, lines: list, told: list) -> list:
        """(under ``_lock``) ``told`` (the request's lines, in the order of ``lines``, the kept ones) with ADDR_KEY on
        each one whose address pieces ``_keep_addr`` kept (taken out of memory: asked once)."""
        out = []
        for kept, line in zip(lines, told):
            pieces = self._addr.pop((int(party_id), str(kept.get("chat") or ""), round(float(kept.get("at") or 0), 3),
                                     kept.get("text")), None)
            out.append({**line, ADDR_KEY: pieces} if pieces else line)
        return out

    def forget(self, party: dict, chat: str, at: float, line: str, left: str = "") -> int:
        """Her line taken back (2026-12-04, ``PrmService._recall_drop``; ``line`` as ``heard`` had it, ``left`` what is
        left of it: a burst's other bubbles, "" for none): out of her lines not asked about yet (one asked already is in
        its request: the draft job and the worker hold the line out of what follows).  Her lines all gone while a draft
        job waits for their plan and none is in flight: the job goes on as the old flows (``_release``).  Returns how many
        lines changed; never raises."""
        if not self.on:
            return 0
        try:
            store, now = self._service.store, self._clock()
            deal = store.deal_of(party["id"], now)

            def told(text) -> str:
                text = str(text or "")
                for mark in self._marks():
                    if text.startswith(mark):
                        text = text[len(mark):]
                return cut(self._safe(text, party, deal), LINE_CHARS)

            was, now_text = told(line), (told(left) if left else "")
            release = False
            with self._lock:
                entry = self._load()["parties"].get(str(int(party["id"])))
                if not entry:
                    return 0
                kept, hit = [], 0
                for x in entry.get("lines") or []:
                    if (not hit and str(x.get("chat") or "") == str(chat or "") and x.get("text") == was
                            and abs(float(x.get("at") or 0) - float(at or 0)) < 1):
                        hit = 1
                        if now_text:
                            kept.append({**x, "text": now_text})
                        continue
                    kept.append(x)
                if not hit:
                    return 0
                entry["lines"] = kept
                release = not kept and not entry.get("job") and bool(entry.get("hold"))
                self._save()
            if release:
                self._release(int(party["id"]), 0, None, now)
            logger.info("PRM: 大脑: a line of party %d taken back is out of the lines waiting for a plan", party["id"])
            return hit
        except Exception:
            logger.exception("PRM: 大脑: a line taken back of party %s could not be dropped", (party or {}).get("id"))
            return 0

    def _hold(self, entry: dict, job: tuple, chat: str, now: float, picture: bool = False) -> None:
        """(under ``_lock``) ``on``: the draft job her line went into (queued, or joined while no worker took it) waits for
        her burst's plan; the relay's own last resort (``held_until``) is the plan's deadline and HOLD_SLACK_SEC more
        (a picture of hers: past the longer wait for her words, PICTURE_WAIT_SEC, too; the hold only ever later).
        A line that became a follow-up of a job being written: nothing to hold."""
        from ..relay.service import job_meta
        how, job_id = job
        if how not in ("queued", "merged") or not int(job_id or 0):
            return
        relay = self._service._relay.store
        meta = job_meta(relay.get(int(job_id)) or {})
        if any(meta.get(key) for key in NOT_HELD):
            return                                     # (a job of the bot's own her line joined: never bound by a plan)
        settle = max(self._settle(chat), PICTURE_WAIT_SEC) if picture else self._settle(chat)
        until = now + settle + ROUND_SEC + PLAN_WAIT_SEC + HOLD_SLACK_SEC
        if relay.hold(int(job_id), until):
            hold = entry.setdefault("hold", {"jobs": {}, "plans": [], "ids": []})
            hold["jobs"][str(int(job_id))] = chat
            logger.info("PRM: 大脑: draft job #%d waits for the plan", int(job_id))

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
        if self.mode == ON:
            for step in (self._expire, self._wait_due, self._ask_due_on, self._settle_rows, self._watch_due,
                         self._tells_due, self._later_due):
                try:
                    step(now)
                except Exception:
                    logger.exception("PRM: 大脑: a part of the round failed; again in %d s", ROUND_SEC)
            return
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

    def _settled(self, lines: list, now: float, asked: bool = True) -> bool:
        """Has her burst settled (its newest line the settle seconds ago)?  A burst of only pictures (PICTURE_KEY: no
        word of hers yet) that will be asked (``asked``: a worker announces the op, the requests are not paused; fix
        round 2026-12-08: one that falls back goes at once) waits PICTURE_WAIT_SEC from its newest line for her words
        (2026-12-08: the photo came a minute before the address and the waybill, the plan was asked on the photo
        alone); a line of words ends that wait."""
        newest = max(lines, key=lambda x: float(x.get("heard") or 0))
        wait = self._settle(newest.get("chat"))
        if asked and all(x.get(PICTURE_KEY) for x in lines):
            wait = max(wait, PICTURE_WAIT_SEC)
        return now - float(newest.get("heard") or 0) >= wait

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
                if not self._settled(lines, now, announced and not paused):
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
        upto = max(float(x.get("heard") or now) for x in lines)       # (``on``: the newest line this request answers)
        lines = sorted(lines, key=lambda x: (float(x.get("at") or 0), float(x.get("heard") or 0)))[-LINES_MAX:]
        told = [{"at": float(x["at"]), "who": x["who"] if x.get("who") in WHO_LINES else "她",
                 "text": cut(x["text"], LINE_CHARS)} for x in lines]
        chat = str(lines[-1].get("chat") or party["wxid"])
        plan_id = store.add_plan(party_id=party_id, deal_id=deal["id"], chat_id=chat, mode=self.mode, lines=told,
                                 now=now)
        with self._lock:                               # (the address pieces go to the worker only, never to the row)
            asked = self._with_addr(party_id, lines, told)
        files, asked = self._pictures(lines, asked)    # (2026-12-08: what each picture shows, said by the worker)
        request = self._request(plan_id, party, deal, chat, asked, now)
        if any(ADDR_KEY in x for x in asked):           # (our own waybills to her: never hers back, settle_ours)
            sent = self._sent_waybills(party_id)
            if sent:
                request[SENT_KEY] = sent
        with self._lock:                               # (before the job: its answer may come at once)
            if self.mode == ON:                        # (no comparison: what ``_settle`` needs instead)
                self._on("asked")[str(plan_id)] = {
                    "party": int(party_id), "deal": int(deal["id"]), "job": 0, "at": now, "upto": upto,
                    "manual": (request.get("state") or {}).get("mode") in ("manual", "paused"),
                    **({"pics": len(files)} if files else {})}
            else:
                self._load()["rows"][str(plan_id)] = {
                    "from": min(float(x.get("heard") or now) for x in lines),
                    "manual": (request.get("state") or {}).get("mode") == "manual"}
            self._save()
        _, job_id = self._service._relay.submit(CHAT, CHAT, JOB_TEXT, kind="prm",
                                                meta={"op": PLAN_OP, "party_id": int(party_id), "plan": request},
                                                fresh=True, input_closed=True, **({"files": files} if files else {}))
        store.update_plan(plan_id, job_id=str(job_id))
        if self.mode == ON:
            with self._lock:
                info = self._on("asked").get(str(plan_id))
                if info is not None:
                    info["job"] = int(job_id)
                self._save()
        logger.info("PRM: 大脑试运行: job #%d asks plan %d for party %d (%d line(s), %d state key(s))", job_id, plan_id,
                    party_id, len(told), len(request.get("state") or {}))
        return {"id": int(job_id), "plan": int(plan_id), "at": now, **({"pics": len(files)} if files else {})}

    def _sent_waybills(self, party_id: int) -> list:
        """Our own waybills to her (every deal of hers, the newest first, SENT_MAX at most): what the worker never takes
        for a waybill of hers back (fix round 2026-12-08); [] when they cannot be read."""
        out: list = []
        try:
            store = self._service.store
            for deal in store.party_deals(int(party_id)):
                for row in store.shipments(int(deal["id"])):
                    bill = str(row.get("waybill") or "").strip().upper()
                    if bill and bill not in out:
                        out.append(bill)
        except Exception:
            logger.warning("PRM: 大脑: the waybills sent to party %s could not be read", party_id)
        return out[:SENT_MAX]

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
        wx = self._wx_offered()
        out["state"] = self._state_of(plan_id, party, deal, chat, now, mask, wx=wx)
        out["tools"] = [t for t in PLAN_TOOLS if (t != GENERIC_TOOL or getattr(self._service, "_generic", None))
                        and (t != WX_TOOL or wx)]
        out["brand"] = self._brand
        return out

    def _wx_offered(self) -> bool:
        """Does a worker that can run 微信小店's actions serve the relay now (``platforms.WX_OP`` in its X-Relay-Ops)?  A
        relay without ``worker_ops``, or one that fails: no (the tool is not offered, as before 2026-12-09)."""
        from .platforms import WX_OP
        ops = getattr(self._service._relay, "worker_ops", None)
        try:
            return callable(ops) and WX_OP in (ops() or [])
        except Exception:
            logger.warning("PRM: 大脑: the workers' ops could not be read (微信小店 not offered)")
            return False

    def _recent(self, chat: str, party: dict, until: float, now: float, mask: Callable) -> Optional[list]:
        """The chat's lines before her burst (at most RECENT_MAX, oldest first), read by 读聊天's reader (the backend's
        ``chat_lines`` with ``senders``), whatever PRM_DRAFT_RECENT_CHAT says; None where there is no such reader."""
        from . import recent_chat
        from .boss_groups import HER_SIDE, MEMBER
        from .anchor import made_up
        svc = self._service
        read = getattr(svc.boss_groups.backend, "chat_lines", None)
        if not callable(read) or made_up(chat):        # (合作单挂在群上: an anchor is no chat: never read)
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
        staff = self._staff(party, chat)               # (对接人的私聊: anybody but us there is her side's)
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
            who, _ = svc._chat_role(line, party, row, group, own, **({"staff": True} if staff else {}))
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

    def _state_of(self, plan_id: int, party: dict, deal: dict, chat: str, now: float, mask: Callable,
                  wx: bool = False) -> dict:
        """What the bot knows of her deal, each key on its own (one that raises is left out, one warning with ids
        only).  ``wx`` (微信小店's tool offered, 2026-12-09): her 微信小店 专属佣金 / 专属价 too, and her 带货 ID among her
        accounts; else no such key (the request as before)."""
        pieces = (("mode", lambda: MODE_OF.get(self._mode(deal, now), "copilot")),
                  ("stage", lambda: self._stage(deal)),
                  ("accounts", lambda: self._accounts(party, deal, wx=wx)),
                  ("samples", lambda: self._samples(deal)),
                  ("task", lambda: self._task(deal)),
                  ("drafts", lambda: self._drafts(deal)),
                  ("commissions", lambda: self._made(deal, "dy.designated_commission", "开好了")),
                  ("links", lambda: self._made(deal, "dy.channel_goods", "建好了")),
                  ("wx_commissions", lambda: self._made(deal, "wx.designated_commission", "开好了") if wx else None),
                  ("wx_prices", lambda: self._made(deal, "wx.exclusive_price", "设好了") if wx else None),
                  ("codes", lambda: self._codes(deal)),
                  ("returns", lambda: self._returns(deal)),
                  ("sent", lambda: self._sent(deal)),
                  ("note", lambda: cut(mask(deal.get("draft_note") or ""), NOTE_CHARS) or None),
                  ("group", lambda: self._group(deal, chat) if chat.endswith("@chatroom") else None),
                  # (对接人的私聊, PRM_STAFF_CHAT: the private chat of one of her side's people, not hers: the reply
                  # goes to that 对接人; no such key elsewhere)
                  ("staff_chat", lambda: True if self._staff(party, chat) else None),
                  ("last_ours", lambda: self._last_ours(deal, mask)),
                  # (2026-12-04, src/prm/recall_drop.py: her recalls, which line is out of her lines or that it cannot
                  # be told; no such key without one)
                  ("recall", lambda: self._recalls(deal)))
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

    def _recalls(self, deal: dict) -> Optional[list]:
        """``state.recall``: the deal's recalls as a draft job has them (``Recalls.job_meta``), None for none."""
        recalls = getattr(self._service, "recalls", None)
        told = recalls.job_meta(int(deal["id"])) if recalls is not None else []
        return told or None

    def _staff(self, party: dict, chat: str) -> bool:
        """对接人的私聊 (PRM_STAFF_CHAT on): is ``chat`` a private chat that is not her own (a 对接人's, ``_take`` routed
        her burst there)?"""
        staff = getattr(self._service, "staff_chat", None)
        chat = str(chat or "")
        return bool(staff is not None and staff.on and chat and not chat.endswith("@chatroom")
                    and chat != str(party.get("wxid") or ""))

    @staticmethod
    def _mode(deal: dict, now: float) -> str:
        from .deals import effective_mode
        return effective_mode(deal, now)

    @staticmethod
    def _stage(deal: dict) -> str:
        from .store import STAGES
        return STAGES.get(str(deal.get("stage") or ""), str(deal.get("stage") or ""))

    def _accounts(self, party: dict, deal: dict, wx: bool = False) -> list:
        """Her platform accounts the bot knows, by their last 4, and where it has each from.  PRM_ACCOUNT_CARD on: her card
        as ``known()`` gives it (best first: the 号, else the UID, by its last 4; its ``from``), nothing gathered here;
        with ``wx`` (2026-12-09) her 视频号带货 IDs on it after them (platform "wx")."""
        from .service import sample_creator_ids
        card = card_use.entries(self._service, party["id"])
        if card is not None:
            ids = card_use.wx_ids(self._service, party["id"]) if wx else []
            return ([{"platform": e["platform"], "tail": tail(e["no"] or e["uid"]), "from": e["from"]}
                     for e in card[:card_use.MAX]]
                    + [{"platform": "wx", "tail": tail(e["no"]), "from": e["from"]} for e in ids[:2]])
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
        """Her 专属佣金 / 专属链接 per product: made (verified) or not sure, by the product's last 4 and its title (a
        微信小店 action's other products, ``extra_item_ids``, without a title)."""
        out, seen = [], set()
        for packet in self._service.store.deal_packets(deal["id"], tools=(tool,)):
            data = packet.get("platform") or {}
            outcome = str((data.get("execution") or {}).get("outcome") or "")
            if outcome not in DONE and outcome not in UNSURE:
                continue
            action = data.get("action") or {}
            more = action.get("extra_item_ids") if isinstance(action.get("extra_item_ids"), list) else []
            for n, item in enumerate([str(action.get("item_id") or ""), *(str(i) for i in more)]):
                if not item or item in seen:
                    continue
                seen.add(item)
                title = ((data.get("catalog") or {}).get("title") or action.get("title") or "") if n == 0 else ""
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
        if self.mode == ON:
            try:                                       # (at once: her draft waits for it)
                request = meta.get("plan") if isinstance(meta.get("plan"), dict) else {}
                row = self._service.store.plan_row(int(request.get("plan_id") or 0))
                if row is not None:
                    self._settle_row(row, self._clock())
            except Exception:
                logger.exception("PRM: 大脑: the answer of job #%s could not be followed", job.get("id"))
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
            if self.mode != ON:                        # (``on``: what waits falls back to the old flows, ``_ask_due_on``)
                for entry in state["parties"].values():
                    entry["lines"] = []                # (what waits now is not asked when the pause ends)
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

    # ── on: the plan first, what follows bound by it ──────────────────────

    def _ask_due_on(self, now: float) -> None:
        """``on``: as ``_ask_due``, but a settled burst that cannot be asked (no worker announces the op, the requests are
        paused) is never just dropped: it falls back to the old flows at once, recorded (``_fall_now``)."""
        due, fall = [], []
        announced = self.announced()
        with self._lock:
            state = self._load()
            paused = now < float(state.get("pause") or 0)
            changed = False
            for key, entry in state["parties"].items():
                lines = [x for x in entry.get("lines") or [] if now - float(x.get("heard") or 0) < STALE_SEC]
                if lines != entry.get("lines"):
                    entry["lines"], changed = lines, True
                if not lines or entry.get("job"):
                    continue
                if not self._settled(lines, now, announced and not paused):
                    continue
                entry["lines"], changed = [], True
                if paused or not announced:
                    fall.append((int(key), lines, "failed" if paused else "no_worker"))
                    continue
                entry["job"] = {"id": 0, "plan": 0, "at": now}             # (taken: later lines wait)
                due.append((int(key), lines))
            if changed:
                self._save()
        for party_id, lines, why in fall:
            try:
                self._fall_now(party_id, lines, why, now)
            except Exception:
                logger.exception("PRM: 大脑: the burst of party %d could not fall back", party_id)
        for party_id, lines in due:
            asked = None
            try:
                asked = self._ask(party_id, lines, now)
            except Exception:
                logger.exception("PRM: 大脑: the request of party %d could not be made", party_id)
            with self._lock:
                entry = self._load()["parties"].setdefault(str(party_id), {"lines": [], "job": None})
                entry["job"] = asked
                self._save()
            if asked is None:                          # (inactive now, or the request failed: the old flows)
                try:
                    self._fall_now(party_id, lines, "failed", now)
                except Exception:
                    logger.exception("PRM: 大脑: the burst of party %d could not fall back", party_id)
                continue
            self._keep_held(party_id, now + PLAN_WAIT_SEC + HOLD_SLACK_SEC + (CAPTION_SEC if asked.get("pics") else 0))

    def _fall_now(self, party_id: int, lines: list, why: str, now: float) -> None:
        """A burst nobody can plan now (``why``: no_worker / failed): its row (``failed``, ``done.fallback``), the draft
        job released as it is, its lines to 认事, the fallback counted.  An inactive creator's: released, nothing more."""
        store = self._service.store
        party = store.party(party_id)
        upto = max(float(x.get("heard") or now) for x in lines)
        if not party or ("active" in party and not party.get("active")):
            self._release(party_id, 0, None, now)
            deal = store.deal_of(party_id, now) if party else None
            if deal is not None:
                self._service.tasks.plan_done(deal["id"], upto, bound=False, now=now)
                self._service.account_find.plan_done(deal["id"], upto, keep=True, now=now)
            return
        deal = store.deal_of(party_id, now)
        lines = sorted(lines, key=lambda x: (float(x.get("at") or 0), float(x.get("heard") or 0)))[-LINES_MAX:]
        told = [{"at": float(x["at"]), "who": x["who"] if x.get("who") in WHO_LINES else "她",
                 "text": cut(x["text"], LINE_CHARS)} for x in lines]
        plan_id = store.add_plan(party_id=party_id, deal_id=deal["id"], chat_id=str(lines[-1].get("chat") or party["wxid"]),
                                 mode=ON, lines=told, now=now)
        store.update_plan(plan_id, state="failed", problem=NO_WORKER_PROBLEM if why == "no_worker" else PAUSED_PROBLEM,
                          done=self._skeleton(why))
        self._service.tasks.plan_done(deal["id"], upto, bound=False, now=now)
        self._service.account_find.plan_done(deal["id"], upto, keep=True, now=now)
        self._release(party_id, plan_id, None, now)
        self._fell_back(why, plan_id, now)

    @staticmethod
    def _skeleton(fallback: str = "") -> dict:
        return {"task": None, "link": None, "find": False, "asked": False, "draft": None, "fallback": fallback}

    def _done(self, plan_id: int, **fields) -> None:
        """Some of a settled row's ``done`` written (what is there kept: the draft's number may come meanwhile)."""
        store = self._service.store
        row = store.plan_row(int(plan_id))
        if row is None:
            return
        done = dict(row.get("done") or self._skeleton())
        done.update(fields)
        store.update_plan(int(plan_id), done=done)

    def _busy(self, job_id: int) -> bool:
        """Is a worker busy with another prm job now (the plan's job could not be taken sooner)?"""
        try:
            return any(j.get("kind") == "prm" and int(j["id"]) != int(job_id)
                       for j in self._service._relay.store.running())
        except Exception:
            return False

    def _keep_held(self, party_id: int, until: float) -> None:
        """Her held draft jobs wait at least until ``until`` (the relay's last resort; the bot releases them sooner)."""
        with self._lock:
            hold = (self._load()["parties"].get(str(int(party_id))) or {}).get("hold") or {}
            jobs = [int(j) for j in hold.get("jobs") or {}]
        for job_id in jobs:
            self._service._relay.store.hold(job_id, until)

    def _taken_without(self, party_id: int) -> bool:
        """Was a held draft job of hers taken by a worker without its release (the relay's own deadline passed: the bot
        was slow)?  One cancelled meanwhile just leaves the hold."""
        relay = self._service._relay.store
        with self._lock:
            hold = (self._load()["parties"].get(str(int(party_id))) or {}).get("hold") or {}
            jobs = list(hold.get("jobs") or {})
        taken, gone = False, []
        for key in jobs:
            row = relay.get(int(key))
            if row is None or row.get("status") == "cancelled":
                gone.append(key)
            elif row.get("status") != "pending":
                taken = True
        if gone:
            with self._lock:
                hold = (self._load()["parties"].get(str(int(party_id))) or {}).get("hold")
                for key in gone:
                    (hold or {}).get("jobs", {}).pop(key, None)
                self._save()
        return taken

    def _wait_due(self, now: float) -> None:
        """``on``: a plan in flight that did not answer PLAN_WAIT_SEC after it was asked (after a worker took it, when it
        waited for a worker busy with another prm job: no more than WAIT_SEC in all), or one whose draft job a worker took
        without it: ``failed``, its job cancelled, the burst falls back (``_settle_row``)."""
        store, relay = self._service.store, self._service._relay.store
        with self._lock:
            asked = {k: dict(v) for k, v in self._on("asked").items()}
        for key, info in asked.items():
            row = store.plan_row(int(key))
            if row is None or (row["state"] != "asked" and row.get("done")):
                with self._lock:                       # (gone, or settled already: nothing to wait for)
                    self._on("asked").pop(key, None)
                    self._save()
                continue
            if row["state"] == "asked" and not int(info.get("job") or 0) and now - float(info.get("at") or now) > WAIT_SEC:
                store.update_plan(int(key), only_state="asked", state="dropped")    # (its job was never queued: the
                with self._lock:                                                     # burst fell back, ``_ask_due_on``)
                    self._on("asked").pop(key, None)
                    self._save()
                continue
            if row["state"] != "asked" or not int(info.get("job") or 0):
                continue
            job = relay.get(int(info["job"]))
            pending = job is not None and job.get("status") == "pending"
            taken = float(job["claimed_at"]) if job and not pending and job.get("claimed_at") else None
            # (fix round 2026-12-08: a plan job with pictures is told what they show first, CAPTION_SEC more)
            deadline = ((taken if taken is not None else float(info.get("at") or now)) + PLAN_WAIT_SEC
                        + (CAPTION_SEC if info.get("pics") else 0))
            # (a worker busy with another prm job: her draft could not be written sooner either; never past v1's own
            # WAIT_SEC, ``_expire``)
            waits = (pending and self._busy(int(info["job"]))
                     and now - float(info.get("at") or now) < WAIT_SEC - 2 * ROUND_SEC)
            if self._taken_without(int(info["party"])):
                problem = TAKEN_PROBLEM
            elif now >= deadline and not waits:
                problem = TIMEOUT_PROBLEM.format(sec=PLAN_WAIT_SEC)
            else:
                self._keep_held(int(info["party"]), max(deadline, now) + HOLD_SLACK_SEC)
                continue
            if store.update_plan(int(key), only_state="asked", state="failed", problem=problem) is None:
                continue                               # (its answer came this moment: ``on_result`` settles it)
            with self._lock:
                mine = self._on("asked").get(key)
                if mine is not None:
                    mine["why"] = "timeout"
                entry = self._load()["parties"].get(str(int(info["party"])))
                if entry and isinstance(entry.get("job"), dict) and int(entry["job"].get("id") or 0) == int(info["job"]):
                    entry["job"] = None
                self._save()
            self._cancel(int(info["job"]), row, now)
            logger.warning("PRM: 大脑: plan %s (job #%s) did not answer in time", key, info["job"])
            self._settle_row(store.plan_row(int(key)), now)

    def _settle_rows(self, now: float) -> None:
        """``on``: every row answered, failed or timed out and not settled yet (a restart in between, a job v1's
        ``_expire`` failed)."""
        for row in self._service.store.plan_rows(("planned", "failed"), mode=ON, undone=True, limit=50):
            self._settle_row(row, now)

    def _binding(self, info: dict, party: Optional[dict], deal: Optional[dict], now: float) -> bool:
        """Does the plan bind (start things, carry the draft)?  Not when a person has her deal (asked in a takeover or
        paused, or one now), nor for an inactive creator: as ``shadow``."""
        if not party or not deal or ("active" in party and not party.get("active")) or info.get("manual"):
            return False
        return self._mode(deal, now) == "copilot"

    def _settle_row(self, row: Optional[dict], now: float) -> None:
        """``on``: a row answered (``planned``) or not (``failed``): the 认事 lines and her held draft job settled, what
        lives outside the draft started (sure high), the admin's line queued, the fallback counted, ``done`` written.
        Once a row (``done`` written first: a restart never starts it twice)."""
        if row is None or row["mode"] != ON or row["state"] not in ("planned", "failed") or row.get("done"):
            return
        svc, store = self._service, self._service.store
        with self._lock:
            info = self._on("asked").pop(str(row["id"]), None) or {}
            self._save()
        party, deal = store.party(row["party_id"]), store.deal(row["deal_id"])
        plan = row.get("plan") or {}
        bound = row["state"] == "planned" and self._binding(info, party, deal, now)
        done = self._skeleton("" if row["state"] == "planned" else
                              info.get("why") if info.get("why") in FALLBACKS else "failed")
        store.update_plan(row["id"], done=done)
        upto = float(info.get("upto") or row["created_at"])
        sure = bound and plan.get("sure") != "low"
        actions = {a.get("tool"): a for a in plan.get("actions") or [] if isinstance(a, dict)} if sure else {}
        sample = actions.get("sample_order")
        what = str(((sample or {}).get("args") or {}).get("what") or "")
        task_id = svc.tasks.plan_done(row["deal_id"], upto, bound=bound,
                                      sample=what if sample is not None and svc.tasks.on else None, now=now)
        if task_id:
            done["task"] = int(task_id)
        svc.account_find.plan_done(row["deal_id"], upto, now=now,     # (her profile links: hers to search by?)
                                   keep=not bound or any(tool in actions for tool in NEEDS_ACCOUNT))
        # (a plan that asks the admin first holds the draft to a short reply: nothing of it is done later either)
        later = self._later_kinds(plan) if sure and not plan.get("ask_admin") else []
        jobs = self._release(row["party_id"], row["id"], draft_meta(row["id"], plan, later) if bound else None, now)
        if bound:
            self._owe_later(row, later, jobs, now)
        if later:
            done["later"] = list(later)
        tell, ask = [], False
        if bound:
            mask = self._masker(party, deal)
            if not sure:
                acted = [action_text({**a, "args": {k: mask(v) if isinstance(v, str) else v
                                                    for k, v in (a.get("args") or {}).items()}})
                         for a in plan.get("actions") or [] if isinstance(a, dict)]
                tell.append(ON_LOW + (ON_LOW_WOULD.format(actions="、".join(acted)) if acted else ""))
            if sample is not None and not svc.tasks.on:
                tell.append(ON_SAMPLE_OFF.format(what=mask(what) or "没说哪几款"))
            if "exclusive_link" in actions:
                done["link"], said = self._start_link(row, party, deal, actions["exclusive_link"])
                link_what = mask(str((actions["exclusive_link"].get("args") or {}).get("what") or ""))
                tell.append(ON_LINK.format(what=f"（{link_what}）" if link_what else "", answer=said))
            if "find_account" in actions:
                done["find"] = bool(svc.account_find.look_now(row["deal_id"], now=now)) if svc.account_find.on else False
            if plan.get("ask_admin"):
                tell.append(ON_ASK.format(ask=mask(plan["ask_admin"])))
                ask = True
            if tell and done["task"]:
                tell.insert(0, ON_TASK.format(task=done["task"]))
        if tell:
            name = svc.wechat_review.creator_name(party, row["deal_id"])
            with self._lock:
                self._on("tell")[str(row["id"])] = {
                    "at": now, "jobs": jobs, "deal": int(row["deal_id"]), "ask": ask,
                    "lines": [ON_HEAD.format(name=name, read=mask(plan.get("read"))), *tell]}
                self._save()
        self._done(row["id"], **{k: v for k, v in done.items() if k != "draft"})
        if done["fallback"]:
            self._fell_back(done["fallback"], row["id"], now)
        elif bound:
            self._answered(now)
        logger.info("PRM: 大脑: plan %d settled: %s (task %s, link %s, find %s, %d job(s))", row["id"],
                    "bound" if bound else done["fallback"] or "recorded only", done["task"],
                    "started" if done["link"] == "started" else "refused" if done["link"] else "-", done["find"],
                    len(jobs))
        if tell:
            self._tells_due(now)

    def _release(self, party_id: int, plan_id: int, meta: Optional[dict], now: float) -> list:
        """Her held draft jobs, once the plan of ``plan_id`` settled (``meta``: its ``meta.plan``, None when it does not
        bind): released with every plan that answered for them (``combined``), or as they are (none: the old flows).
        While later lines of hers wait for the next request the jobs stay held (that plan answers for them too).
        Returns the jobs' ids (released or still held: the admin's line waits for their draft)."""
        with self._lock:
            entry = self._load()["parties"].get(str(int(party_id)))
            hold = (entry or {}).get("hold")
            if not hold:
                return []
            if plan_id:
                hold["ids"] = [*(hold.get("ids") or []), int(plan_id)]
            if meta:
                hold["plans"] = [*(hold.get("plans") or []), meta]
            jobs = [int(j) for j in hold.get("jobs") or {}]
            if entry.get("lines") or entry.get("job"):
                self._save()
                return jobs
            plans, ids = list(hold.get("plans") or []), list(hold.get("ids") or [])
            entry.pop("hold", None)
            self._save()
        relay = self._service._relay.store
        released = []
        names = self._return_names(party_id) if any(
            a.get("tool") == "return_order" for p in plans for a in (p.get("actions") or []) if isinstance(a, dict)) else []
        for job_id in jobs:
            if relay.release(job_id, (lambda m: self._amended(m, plans, names)) if plans else None):
                released.append(job_id)
                logger.info("PRM: 大脑: draft job #%d released (%s)", job_id,
                            "with its plan" if plans else "no plan of its own: the old flows")
        if released and ids:
            with self._lock:
                watch = self._on("watch")
                for job_id in released:
                    watch[str(job_id)] = {"plans": ids, "at": now}
                self._save()
        return jobs

    @staticmethod
    def _amended(meta: dict, plans: list, names=()) -> dict:
        """A held draft job's meta as it is released: ``plan`` (every plan that answered for it, the one it may carry
        already first); a plan that is not sure: no ``night`` (the Mac writes as by day: its draft waits for a person).
        ``names`` (2026-12-08, a plan with a return_order): her names, RETURN_NAMES_KEY, for the 退样单 of an offline
        record the worker fills by name when her number is not known."""
        prior = bound_plan(meta)
        merged = combined(([prior] if prior else []) + list(plans))
        out = {k: v for k, v in meta.items() if not (k == "night" and merged["sure"] == "low")}
        out["plan"] = merged
        if names and any(a.get("tool") == "return_order" for a in merged.get("actions") or [] if isinstance(a, dict)):
            out[RETURN_NAMES_KEY] = list(names)
        return out

    def _return_names(self, party_id: int) -> list:
        """Her names as the bot holds them (2026-12-08, the 退样单 of an offline record): the names that tie an account to
        her (达人资料卡's ``her_name_list``: her 称呼 unless a placeholder or an agency's word, the creator's name a group's
        title names, a sure boss profile link's name, the nickname of an account a person confirmed), RETURN_NAMES_MAX at
        most; [] when they cannot be read."""
        try:
            card = getattr(self._service, "account_card", None)
            names = card.her_name_list(int(party_id)) if card is not None else []
            return [str(n) for n in names or [] if isinstance(n, str) and n.strip()][:RETURN_NAMES_MAX]
        except Exception:
            logger.warning("PRM: 大脑: the names of party %s could not be read", party_id)
            return []

    def _start_link(self, row: dict, party: dict, deal: dict, action: dict) -> tuple:
        """``exclusive_link``: what the admin's 「建链接 <名字> …」 starts (``LinkCommand.ask``, actor ACTOR): her 抖音 link,
        the codes and 抖店 ids the plan's ``what`` names, its 【prefix】.  ``(done.link, the answer as the admin's chat
        shows it)``: "started", or the refusal (at most 80 characters)."""
        from .link_cmd import _SPLIT, ref_of
        svc = self._service
        args = action.get("args") or {}
        refs = [m.group(0) for m in _SPLIT.finditer(str(args.get("what") or ""))
                if (ref_of(m.group(0)) or ("",))[0] in ("code", "item")]
        prefix = str(args.get("prefix") or "").strip()
        if prefix and (ref_of(prefix) or ("",))[0] == "prefix":
            refs.append(prefix)
        refs.append("抖音")
        try:
            out = svc.link_cmd.ask(row["deal_id"], refs, actor=ACTOR, by=ACTOR)
        except Exception:
            logger.exception("PRM: 大脑: plan %d: 「建链接」 could not be started", row["id"])
            out = {"ok": False, "text": "出错了（详见日志），没起草"}
        said = svc.wechat_review._hide({"party_id": party["id"], "deal_id": deal["id"], "meta": {}},
                                       str(out.get("text") or ""))
        said = " ".join(said.split())
        return ("started" if out.get("ok") else cut(said, 80)), said

    def _later_kinds(self, plan: dict) -> list:
        """The kinds of LATER a bound plan sends (its send_assets naming one) whose job the bot can start: 手卡 with
        PRM_HANDCARDS on, 选款链接 with the 选款网站 on (a kind whose path is off keeps the draft's own line)."""
        svc = self._service
        named = {(a.get("args") or {}).get("which") for a in plan.get("actions") or []
                 if isinstance(a, dict) and a.get("tool") == "send_assets"}
        able = {"handcards": bool(getattr(svc, "_handcards", False)),
                "site_link": bool(getattr(getattr(svc, "sample_site", None), "enabled", False))}
        return [k for k in LATER if k in named and able[k]]

    def _owe_later(self, row: dict, later: list, jobs: list, now: float) -> None:
        """A bound plan settled: what the deal owes (prm_meta ``later``, one entry a deal; 2026-12-04).  The first: its
        ``later``.  Another plan of the same burst (its held jobs shared): added to, never a second start of a kind.  A
        newer plan of a later burst (review 2026-12-04, M4): its ``later`` only, a kind it does not name removed (one
        unsure or asking the admin first owes nothing); an older plan settled late changes nothing."""
        key = str(int(row["deal_id"]))
        with self._lock:
            owed = self._on("later")
            was = owed.get(key) or {}
            had = [k for k in was.get("kinds") or [] if k in LATER]
            old_jobs = {int(j) for j in was.get("jobs") or []}
            # (review 2026-12-04 L-i: the jobs plans named, never the drafts ``_later_due`` followed a supersede to: the
            # replacing draft is the newer plan's own job, and whether the round followed it first must not matter;
            # an entry of before keeps its jobs as its own)
            own = {int(j) for j in (was["own"] if isinstance(was.get("own"), list) else was.get("jobs") or [])}
            newer = int(row["id"]) > int(was.get("plan") or 0)
            since = float(was.get("at") or now)
            if not was or set(jobs) & own:
                kinds = [k for k in LATER if k in had or k in later]
                own |= {int(j) for j in jobs}
            elif newer:
                kinds, since = [k for k in LATER if k in later], now       # (a new decision: its own wait)
                own = {int(j) for j in jobs}
            else:
                return                                 # (an older plan settled late: the newer decision stands)
            gone = [k for k in had if k not in kinds]
            if not kinds:
                if not was:
                    return
                owed.pop(key, None)
            else:
                owed[key] = {"deal": int(row["deal_id"]), "party": int(row["party_id"]),
                             "plan": max(int(row["id"]), int(was.get("plan") or 0)), "kinds": kinds,
                             "jobs": sorted({*old_jobs, *(int(j) for j in jobs)}), "own": sorted(own), "at": since}
            self._save()
        if gone:
            logger.info("PRM: 大脑: deal %s: the owed %s dropped: the newer plan %d does not name it", key,
                        "、".join(gone), row["id"])
            # (L-i: a decided kind dropped is told once, as a 「不发」 is: never only a log line)
            self._later_told(key, {**was, "deal": int(row["deal_id"]), "party": int(row["party_id"])}, "dropped",
                             ON_LATER_DROPPED.format(name="{name}", what="、".join(LATER_WORDS[k] for k in gone),
                                                     buttons="".join(f"「{LATER_BUTTONS[k]}」" for k in gone)))

    def _replacement(self, packet: dict) -> Optional[dict]:
        """The draft that replaced one put out of date (review 2026-12-04, M4): her next reply draft of the same chat
        (a job's draft, not a 百应 one, not a boss's private ask, not a step of the bot's lane, not a job of the bot's own:
        NOT_HELD), the oldest after it; None while it is not there."""
        from ..relay.service import job_meta
        from .store import BUYIN_TOOL, LANE_SYSTEM
        relay = self._service._relay.store
        for other in sorted(self._service.store.deal_packets(int(packet["deal_id"])), key=lambda p: int(p["id"])):
            if int(other["id"]) <= int(packet["id"]) or not other.get("job_id") or other["chat_id"] != packet["chat_id"]:
                continue
            if (other.get("tool") == BUYIN_TOOL or other.get("route") == "boss_dm"
                    or (other.get("meta") or {}).get("lane") == LANE_SYSTEM):
                continue
            try:
                meta = job_meta(relay.get(int(other["job_id"])) or {})
            except Exception:
                meta = {}
            if not any(meta.get(k) for k in NOT_HELD):
                return other
        return None

    def _burst(self, owed: dict) -> tuple:
        """``(jobs, packets, moved)``: her burst's draft jobs as they stand (review 2026-12-04, M4): a draft put out of
        date followed to the one that replaced it (``_replacement``; each once: the entry's jobs are written so), and
        their drafts (one out of date still waiting for its replacement among them); ``moved``: one was followed."""
        from .store import SUPERSEDED
        store = self._service.store
        jobs, packets, moved = [], [], False
        for job_id in [int(j) for j in owed.get("jobs") or []]:
            packet = store.packet_for_job(job_id)
            if packet is not None and packet["status"] == SUPERSEDED:
                other = self._replacement(packet)
                if other is not None:
                    job_id, packet, moved = int(other["job_id"]), other, True
            if job_id not in jobs:
                jobs.append(job_id)
                if packet is not None:
                    packets.append(packet)
        return jobs, packets, moved

    def _later_write(self, key: str, owed: dict, handled=(), jobs: Optional[list] = None,
                     next_at: Optional[float] = None) -> None:
        """The deal's owed entry written back under ``_lock`` from what is there NOW (review 2026-12-04, M4: a plan
        settled on the relay's thread meanwhile may have added kinds or jobs): the ``handled`` kinds removed; ``jobs``
        (followed drafts) only when nobody changed them since ``owed`` was read; ``next_at`` when kinds wait."""
        with self._lock:
            entry = self._on("later")
            now_owed = entry.get(key)
            if now_owed is None:
                return
            kinds = [k for k in now_owed.get("kinds") or [] if k in LATER and k not in handled]
            if not kinds:
                entry.pop(key, None)
            else:
                now_owed["kinds"] = kinds
                if jobs is not None and [int(j) for j in now_owed.get("jobs") or []] == [
                        int(j) for j in owed.get("jobs") or []]:
                    now_owed["jobs"] = list(jobs)
                if next_at is not None:
                    now_owed["next"] = next_at
            self._save()

    def _carried(self, kind: str, packets: list) -> bool:
        """Did one of her burst's drafts carry this kind (手卡: cards were asked for on it, made or not; 选款链接: a link of
        the site, or a link draft)?"""
        from .sample_site import has_link
        from .service import HANDCARDS, SITE_LINK
        for packet in packets:
            meta = packet.get("meta") or {}
            if kind == "handcards" and isinstance(meta.get(HANDCARDS), dict):
                return True
            if kind == "site_link" and (meta.get(SITE_LINK) or has_link(packet.get("text"))):
                return True
        return False

    def _start_later(self, kind: str, deal_id: int) -> dict:
        """The existing job of an owed kind, as the console's button starts it (actor ACTOR): ``{"ok", "job"}`` or
        ``{"ok": False, "error", "wait"}`` (``wait``: a draft of hers is being written or waits, her 档位 is being looked
        up: try again later)."""
        from .sample_site import looking_up
        from .service import DRAFT_WAITING, DRAFT_WRITING
        svc = self._service
        try:
            if kind == "handcards":
                out = svc.ask_handcards(deal_id, None, actor=ACTOR)
            else:
                out = svc.sample_site.ask_link(deal_id, actor=ACTOR)
        except Exception:
            logger.exception("PRM: 大脑: deal %d: the owed %s could not be started", deal_id, kind)
            return {"ok": False, "error": "出错了（详见日志）", "wait": False}
        if out.get("ok"):
            return out
        why = str(out.get("error") or "")
        return {"ok": False, "error": why,
                "wait": why in (DRAFT_WRITING, DRAFT_WAITING) or (kind == "site_link" and looking_up(why))}

    def _later_due(self, now: float) -> None:
        """Each owed 手卡 / 选款链接 (``later``): once her burst's draft came (or its job ended, or WATCH_SEC passed) and did
        not carry it, its job is started (``_start_later``); a wait is tried again in LATER_EVERY_SEC; a refusal, or
        LATER_MAX_SEC without a chance, is one line in the admin's own chat (``_later_told``); nothing else is said.
        Review 2026-12-04 (M4, L4): her draft waiting for a person is waited for (LATER_MAX_SEC at most); one put out of
        date is followed to the draft that replaced it (``_burst``; WATCH_SEC for it to come); a draft an older worker
        wrote (LATER_MARK 0) owes nothing; a person's 「不发」 on it (no draft of the burst went out) drops the kinds
        with one line (ON_LATER_DECLINED); the entry is written back from what it holds then (``_later_write``)."""
        from .store import DROPPED, PENDING, SUPERSEDED, name_waiting
        with self._lock:
            owed = {k: dict(v) for k, v in self._on("later").items()}
        for key, o in owed.items():
            owned = [k for k in o.get("kinds") or [] if k in LATER]
            jobs, packets, moved = self._burst(o)
            if moved:                                  # (a draft put out of date: its replacement's now, M4)
                self._later_write(key, o, jobs=jobs)
                o = {**o, "jobs": jobs}
            age = now - float(o.get("at") or now)
            if jobs and not packets and not all(self._ended(j) for j in jobs) and age < WATCH_SEC:
                continue                               # (her burst's draft is not here yet)
            if now < float(o.get("next") or 0):
                continue
            live = [p for p in packets if p["status"] != SUPERSEDED]
            if any((p.get("meta") or {}).get(LATER_MARK) == 0 for p in live):
                # (the worker that wrote it never read ``later``: its draft told the operator to do it by hand, L4)
                logger.info("PRM: 大脑: deal %s: the owed %s dropped: an older worker wrote the draft", key,
                            "、".join(owned))
                self._later_write(key, o, handled=owned)
                continue
            if any(p["status"] == PENDING or name_waiting(p) for p in packets) and age < LATER_MAX_SEC:
                continue                               # (her burst's draft not handled yet: a 「不发」 may come, M4)
            if any(p["status"] == SUPERSEDED for p in packets) and age < WATCH_SEC:
                continue                               # (put out of date: the draft that replaces it not here yet)
            carried = [k for k in owned if self._carried(k, live)]
            kinds = [k for k in owned if k not in carried]
            declined = [p for p in live if p["status"] == DROPPED and p.get("outcome") != "covered"]
            if kinds and declined and all(p["status"] == DROPPED for p in live):
                # (a person said 「不发」 to her burst's draft: what it was to bring is not done either; one line, M4)
                logger.info("PRM: 大脑: deal %s: the owed %s dropped: her draft #%s was declined", key,
                            "、".join(kinds), declined[0]["id"])
                self._later_told(key, o, "declined", ON_LATER_DECLINED.format(
                    name="{name}", what="、".join(LATER_WORDS[k] for k in kinds), draft=declined[0]["id"],
                    buttons="".join(f"「{LATER_BUTTONS[k]}」" for k in kinds)))
                self._later_write(key, o, handled=owned)
                continue
            left = []
            for kind in kinds:
                if age >= LATER_MAX_SEC:
                    self._later_told(key, o, kind, ON_LATER_LATE.format(
                        name="{name}", what=LATER_WORDS[kind], hours=LATER_MAX_SEC // 3600, button=LATER_BUTTONS[kind]))
                    continue
                out = self._start_later(kind, int(o["deal"]))
                if out.get("ok"):
                    logger.info("PRM: 大脑: deal %s: the owed %s started (job #%s, plan %s)", key, kind, out.get("job"),
                                o.get("plan"))
                    if o.get("plan"):
                        self._done(int(o["plan"]), **{f"later_{kind}": int(out.get("job") or 0)})
                elif out.get("wait"):
                    left.append(kind)
                else:
                    logger.info("PRM: 大脑: deal %s: the owed %s refused", key, kind)
                    self._later_told(key, o, kind, ON_LATER_REFUSED.format(name="{name}", what=LATER_WORDS[kind],
                                                                           why=out.get("error") or "没说为什么"))
            # (only what this round handled goes: a plan settled meanwhile keeps what it added, M4)
            self._later_write(key, o, handled=[k for k in owned if k not in left],
                              next_at=now + LATER_EVERY_SEC if left else None)

    def _later_told(self, key: str, owed: dict, kind: str, text: str) -> None:
        """One line of an owed kind not started, in the admin's own chat (none without one); her name as the admin's
        chat shows it, her numbers masked by the line's own words (``wechat_review._hide``)."""
        svc = self._service
        if not svc.admin_chat_ok():
            return
        party = svc.store.party(int(owed.get("party") or 0)) or {"id": int(owed.get("party") or 0)}
        name = svc.wechat_review.creator_name(party, int(owed["deal"]))
        said = svc.wechat_review._hide({"party_id": party["id"], "deal_id": int(owed["deal"]), "meta": {}},
                                       text.replace("{name}", name, 1))
        svc.boss_groups.owe(f"plan:later:{owed.get('plan') or key}:{kind}", " ".join(said.split()), TAG)

    def _watch_due(self, now: float) -> None:
        """The draft of a released job came (``done.draft``: its number), or never will (its job ended without one, or
        WATCH_SEC passed)."""
        store = self._service.store
        with self._lock:
            watch = {k: dict(v) for k, v in self._on("watch").items()}
        for key, w in watch.items():
            packet = store.packet_for_job(int(key))
            if packet is not None:
                for plan_id in w.get("plans") or []:
                    row = store.plan_row(int(plan_id))
                    if row is not None and row.get("done") and row["done"].get("draft") is None:
                        self._done(int(plan_id), draft=int(packet["id"]))
            elif not self._ended(int(key)) and now - float(w.get("at") or now) < WATCH_SEC:
                continue
            with self._lock:
                self._on("watch").pop(key, None)
                self._save()

    def _tells_due(self, now: float) -> None:
        """The admin's line of a settled plan, once the burst's draft is there (its number) or TELL_WAIT_SEC passed, or
        at once when no draft job of the burst waits (then the number of a draft of hers waiting, if any)."""
        from .store import PENDING
        store = self._service.store
        with self._lock:
            tells = {k: dict(v) for k, v in self._on("tell").items()}
        for key, t in tells.items():
            jobs = [int(j) for j in t.get("jobs") or []]
            packets = [p for p in (store.packet_for_job(j) for j in jobs) if p is not None]
            if (not packets and jobs and now - float(t.get("at") or now) < TELL_WAIT_SEC
                    and not all(self._ended(j) for j in jobs)):
                continue
            with self._lock:
                self._on("tell").pop(key, None)
                self._save()
            waiting = [p for p in packets if p["status"] == PENDING]
            number = waiting[-1]["id"] if waiting else None if jobs else self._waiting_draft(int(t.get("deal") or 0))
            try:
                self._tell_on(int(key), t, number, now)
            except Exception:
                logger.exception("PRM: 大脑: the admin's line of plan %s could not be queued", key)

    def _waiting_draft(self, deal_id: int) -> Optional[int]:
        """The newest reply draft of hers waiting in 待审批 (no 百应 one, no boss's private one), or None."""
        from .service import is_boss_dm, is_buyin
        from .store import PENDING
        drafts = [p for p in self._service.store.deal_packets(int(deal_id), statuses=(PENDING,))
                  if not is_buyin(p) and not is_boss_dm(p)]
        return max((int(p["id"]) for p in drafts), default=None)

    def _tell_on(self, plan_id: int, t: dict, number: Optional[int], now: float) -> None:
        """One line of the brain about one plan in the admin's own chat (v1's caps: TELL_PARTY_SEC a creator,
        TELL_HOUR_MAX an hour; none without an admin's own chat: it stays untold)."""
        svc = self._service
        store = svc.store
        row = store.plan_row(plan_id)
        if row is None:
            return
        if not svc.admin_chat_ok():
            return
        if store.plans_told(now - TELL_PARTY_SEC, party_id=row["party_id"]):
            logger.info("PRM: 大脑: plan %d not told (party %d was told within %d s)", plan_id, row["party_id"],
                        TELL_PARTY_SEC)
            return
        if store.plans_told(now - 3600) >= TELL_HOUR_MAX:
            logger.info("PRM: 大脑: plan %d not told (%d lines this hour)", plan_id, TELL_HOUR_MAX)
            return
        text = "\n".join([*(t.get("lines") or []), *([ON_DRAFT.format(id=number)] if number else [])])
        store.update_plan(plan_id, told_at=now)
        if t.get("ask"):
            self._done(plan_id, asked=True)
        svc.boss_groups.owe(f"plan:{plan_id}", text, TAG)
        logger.info("PRM: 大脑: plan %d told to the admin%s", plan_id, f" (draft #{number})" if number else "")

    def _fell_back(self, why: str, plan_id: int, now: float) -> None:
        """One fallback (one log line); DOWN_AFTER in a row: DOWN_TEXT to the admin, at most once a DOWN_EVERY_SEC."""
        logger.warning("PRM: 大脑: plan %d: %s; the old flows go on", plan_id, why)
        with self._lock:
            down = self._on("down")
            down["n"] = int(down.get("n") or 0) + 1
            tell = (down["n"] >= DOWN_AFTER and now - float(down.get("told") or 0) >= DOWN_EVERY_SEC
                    and self._service.admin_chat_ok())
            if tell:
                down["told"], down["said"] = now, True
            self._save()
        if tell:
            self._service.boss_groups.owe(f"plan:down:{int(now)}", DOWN_TEXT, TAG)

    def _answered(self, now: float) -> None:
        """It answered: the fallbacks in a row start again; when the admin heard it could not, UP_TEXT once."""
        with self._lock:
            down = self._on("down")
            said = bool(down.get("said"))
            told = float(down.get("told") or 0)
            down.clear()
            if told and now - told < DOWN_EVERY_SEC:
                down["told"] = told                    # (the next DOWN_TEXT no sooner than its hour)
            self._save()
        if said and self._service.admin_chat_ok():
            self._service.boss_groups.owe(f"plan:up:{int(now)}", UP_TEXT, TAG)

    # ── the comparison and the owner's line ───────────────────────────────

    def _compare_due(self, now: float) -> None:
        store = self._service.store
        for row in store.plan_rows(("planned",), verdict="", before=now - COMPARE_SEC, limit=50, other_than=ON):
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
                    tells = self._load().get("tell") or {}           # (``on``: an admin's line not told yet)
                    gone = [k for k, t in tells.items() if int(t.get("deal") or 0) == int(deal_id)]
                    for key in gone:
                        del tells[key]
                    if gone:
                        dropped += len(gone)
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
                    "pause": state.get("pause") or 0,
                    **({"held": sum(len((e.get("hold") or {}).get("jobs") or {}) for e in state["parties"].values())}
                       if self.mode == ON else {})}
