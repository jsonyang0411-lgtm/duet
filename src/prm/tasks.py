"""「做事」这一段：说了「稍等」以后，由谁把事办到只差「执行」 (PRM_TASKS off / shadow / on, default off; 2026-11-26; Windows
copilot only, never the Mac's edge side; phase 1: sample orders).

Why (measured on four weeks of production): 156 drafts, zero platform actions.  The bot answered 「好的稍等~」 and then
nothing did the work; a person did all 56 real jobs by hand.  The owner decided: a "do the work" stage whose STEPS are
fixed in code, DeepSeek used only for narrow one-shot judgements, running on the Windows PC (the design:
~/.claude-relay/platform/task-stage/design.md; the replay behind it: replay.md).  This module is the bot's half; the
worker's half is tools/claude_relay/task_stage.py (worker.py ``do_task_spot_job`` / ``do_task_prepare_job``).

1. A task (store ``tasks``, design 1.1–1.4): one thing she (her side, a boss) asked us to do in the back office, which
   lives longer than a draft; at most one live task a deal and kind (LIVE).  Its events go to ``deal_events`` (EVENTS), so
   the 进度表 and 「为什么没回」 read them as before.

2. What opens one (2.1–2.3): every line of hers, her side's or a boss's the bot reads for a creator (drafted, recorded
   for a person in a takeover, read late: ``heard``, called from ``PrmService._take`` / ``_missed``) is kept (masked by
   the bot's 〈手机N〉, at most LINES_KEPT, LINES_DAYS) and, once SETTLE_SEC passed with no newer one, sent with up to
   CONTEXT_LINES lines of CONTEXT_SEC before as ONE narrow judgement (SPOT_OP, the worker's DeepSeek request, no drafting
   model).  Its ``sample_order`` opens (or joins) the deal's task, unless the code-side guard says it is a receipt
   (``receipt``: 收到 / 收样 / 到了 within RECEIPT_DAYS of a shipped order of hers and no 再寄 / 补寄 / 换: measured as
   the one false positive, 3/3).  Any other kind (phase 1) is one deal event (SEEN_EVENT) for the trial week to count,
   nothing else.  In ``on`` the drafting answer's optional ``task`` field (worker PRM_TASK_NOTE, ``drafted``) is a
   second vote: it opens the same task.  In ``shadow`` only the spot opens one (the drafting job is byte-identical).
   A judgement that gave nothing to read (its job failed, DeepSeek's answer was an error) is asked again SPOT_RETRY_SEC
   later, SPOT_TRIES times in all, then its lines count as judged with nothing in them (``_again``).

3. The preparation (3.1–3.8, PREPARE_OP): the task's lines from ``window_from`` up to the newest (at most TASK_LINES),
   her pictures (the files of those lines), the accounts the deal knows (``_deal_accounts``), the names she goes by,
   what the admin answered (``answered``), the deal's draft context (the photo gate's ``confirmed`` codes): the worker
   does D1–D13 and answers ``fields`` / ``account`` / ``items`` / ``gaps`` and, with nothing missing, a ``draft`` whose
   jst.sample_order was previewed and checked by photo (the existing preview, gate and comparison sheets).  Every new
   line of hers prepares again from D1, keeping only what the admin answered.  One preparation at a time; a job nobody
   answered in WAIT_SEC is cancelled and tried again; a worker too old (「任务里没有达人编号」: the job has no party id on
   purpose) or not configured for it (the worker's TASKS_OFF / not ready) pauses every task job PAUSE_SEC, logged once:
   never a loop.

4. What the admin is told (3.8, 1.3), always in the admin's own chat (``BossGroups.owe``, TAG), masked (an account by its
   last TAIL characters, a receiver by province and city, no phone, no address, no order number):
   - the same words about a task are told once (``_tell_once``): a preparation that changed nothing says nothing
     twice; an answer of the admin's is always answered by what the next preparation finds.  Whatever quotes her words
     has an address cut to its province and city first (``_quote``).
   - ready, ``on``: the draft (``jst.sample_order``, job_id None: no reply lane, so an operator's own 「好的」 never
     supersedes it, 4.2) waits in 待审批 for the existing 「执行 N」 / 「不发 N」 / 「对过图 N」; with PRM_WECHAT_REVIEW
     its notification is the task's compact one (``packet meta.task``, wechat_review ``_task_notice``);
     without it one line says it waits in the console.  ``shadow``: no draft enters 待审批; one trial notice, first line
     TRIAL, its sheets deleted; 「执行」 on it (quoted, or 「任务 T 执行」) answers TRIAL_EXECUTE.  Such a trial order is over END_SEC
     after its notice, quietly (``_follow``).  The worker previews such an order with the plan ``("create", "audit")``
     (2026-11-27, the owner's rule for every sample order: audited right after it is made), its new preview too
     (``PrmService._repreview`` asks for it: ``meta.audit``); an audit refused is the existing PARTIAL with the order's
     number.  Its hats are listed by style, each by its colour part and colour's name (``_hats_compact``), and one
     line says when the colours may not be all she wants and how to add one (``_colour_point``).
     The ready notices are compact (2026-11-28, the user: 「一下子发这么大一段文字过来，我看的特别不方便」; a 9-hat
     order's notice ran to 45 lines, was cut, and 「执行」 was refused for it): a head (``_ready_head``: 「<称呼>的寄样单：
     9 顶 · 小红书 …7731 · 中通 · 北京」), the hats on one or two lines (the admin's own 「你给的编码」 / 「你加的」, never
     a 对图 line of theirs), the colour line, how her account was found when it was looked up (``_account_line``),
     「这是加寄」 (``_extra_point``); then the held hats, the reply that goes out once the order is made (``reply_line``:
     nothing for an empty one), where it goes and the commands; the rest (the preview's lines, who asked, the
     receiver) stays in the console.  2026-12-01 (review of f93a683): the head counts the action's pieces (``pieces``),
     a hat made twice says 「× 2」, up to COMPACT_HATS hats are named, and 「执行」 runs from WeChat only while the hats
     it names are the codes 聚水潭's preview makes (``order_codes``, ``meta.task.hats``); an order whose task is being
     prepared again (the admin's change, her later line, an account of hers) never runs until the result is in
     (AGAIN_KEY, ``stop_text``; PrmService ``_approve_execute``), a result is never dropped without a word.
   - a gap that a person answers (account, pictures, picture_lost, items, boss_word): a 「任务 T」 notice (no draft
     number) answered by 「任务 T 1」 / 「任务 T 小红书 号码」 / 「任务 T 线下」 / 「任务 T 不办」 / 「任务 T j 编码 [编码 …]」
     (picture j's hats are exactly these) / 「任务 T 加 编码 [编码 …]」 (hats tied to no picture) / 「任务 T 去掉 编码」 /
     「任务 T 去掉 j」 / 「任务 T 好了」, or the second half of these quoting the notice (``admin_command``, ``quoted``).
     The hat answers (``_hats_answered``) are kept for every next preparation and may come at any time, also once an
     order is ready (it is prepared again; one being made is not changed).  The question about her pictures
     (``pictures``) carries the worker's 对图单 (2026-11-28, the answer's SHEETS_KEY: each picture of hers next to the
     shop's photo of every hat the notice names for it, labelled as the notice says them): they go right after the
     notice (BossGroups ``told_hook`` → ``told``; one WeChat did not take again later, as a draft notice's pictures go;
     PICS_STATE, its own lock), then deleted; so do a trial order's sheets after its trial notice (``shadow``, kept
     from ``_drop_files`` for it: ``_trial_sheets``).  The worker shows a hat the admin named for picture N next to
     picture N on the held hats' sheet, one he added next to no picture of hers, and kept with the draft
     (``photo_given``) so does its new preview.
   - receiver / colour (she answers): ``on``: one ordinary draft to her chat with the one question (pending: a person
     sends it); in a takeover, or in ``shadow``, the admin is told instead.
   - the account gap and PRM_ACCOUNT_FIND (least duplication): while 达人的平台号自己找 has a question open or a look-up
     in flight for the deal (``AccountFind.busy``), the task asks nothing of its own and waits; its answer (a creator
     link) is a known account, and the task waiting for her account is prepared again by itself (``_wake_accounts``,
     2026-11-27: any account her deal comes to know from elsewhere, the console's link and PRM_BOSS_PREMISE's too, which
     its last preparation was not told: ``fields.known``).  A line of hers with an account she typed (``typed_account``)
     prepares such a task at once, whatever the spot makes of it.  When the task does ask, the candidates it lists
     are noted as asked in 达人的平台号自己找 (``AccountFind.note_asked``): it never asks about them a second time.  An
     account the admin picks here is linked on her deal (``creator_links``, source SOURCE): the next task needs no look-up.
   - no offline (线下) order is built in phase 1: a loan to somebody with no platform account found, or a boss's own
     「线下」, ends in the ``boss_word`` gap saying the order has to be made by hand as an offline one, and why; the bot
     never concludes on its own that she has no account (nothing found is the ``account`` gap).

5. The cases (4): a takeover blocks drafting to her, never the task (lines recorded for a person are heard; its notices
   go to the admin only); an operator's own words neither close a task nor supersede its draft (no reply lane); her later
   lines join and prepare again (a ready draft is superseded, the new notice names the old one; while it executes the
   admin hears 「已经在建了」 once); a hand-made order the sync reads for her (``hand_order``) closes the task
   ``done_by_hand``, is attached to her deal, the prepared draft is dropped and the admin told once; END_SEC without an
   answer ends a waiting task with one honest line; ``owed_tell`` keeps reminding and adds 「任务 T 在准备：差 …」
   (``owed_point``).

Modes: ``off``: nothing of this exists at run time (no line kept, no job, no notice, no prompt or schema change, no word
to a creator: tests compare with c0376f6 from git); the table exists, empty.  ``shadow``: as above, the notices trial
ones, nothing in 待审批, nothing to her.  ``on``: as the design says.  The log has ids, counts and kinds, never a name, an
account or words.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
import unicodedata
import uuid
from typing import Callable, Optional

from ..edge import text as edge_text
from ..relay.attachments import attachment_kind
from . import card_use
from . import picture_ledger as ledger_steps
from .store import APPROVED, DROPPED, EXECUTING, FAILED, PENDING, SENDING, SENT, SUPERSEDED
from .task_words import WORDS_OP, TaskWords
from .task_words import HELP_LINE as WORDS_HELP

logger = logging.getLogger(__name__)

SWITCH = "prm_tasks"
MODES = ("off", "shadow", "on")
STATE = "tasks"                       # prm_meta: the lines kept, the jobs in flight, the pause
TAG = "tasks"                         # BossGroups ``owe``: this feature's lines (kept while it is on)
SPOT_OP, PREPARE_OP = "task_spot", "task_prepare"   # the worker's ops (worker.TASK_SPOT_OP / TASK_PREPARE_OP)
SPOT_CHAT, PREPARE_CHAT = "prm:task-spot", "prm:task"   # their chat ids: no WeChat chat, no creator, never a draft
NOTE_KEY = "task_note"                # a draft job's meta in ``on``: the worker's TASK_NOTE_KEY (schema + PRM_TASK_NOTE)
PACKET_KEY = "task"                   # a packet's meta: {"id", "head", "lines", "colours", "replaced"} (wechat_review's
#                                       compact notice reads it; a draft from before 2026-11-28 has "points" instead)
ASK_KEY = "task_ask"                  # a packet's meta: the one question to her a task made (receiver / colour)
SOURCE = "task"                       # creator_links.source of an account the admin picked for a task
KINDS = ("sample_order", "koulin", "live_price", "commission_link", "form", "price_check", "return_order", "other_work")
PREPARED = ("sample_order",)          # the kinds phase 1 prepares; the others are counted (SEEN_EVENT)
LIVE = ("open", "preparing", "ready", "waiting_admin", "waiting_creator", "executing")
EVENTS = ("task_open", "task_line", "task_gap", "task_ready", "task_done", "task_end")
SEEN_EVENT = "task_seen"              # a kind phase 1 does not prepare, spotted (counted in the trial week)
WHO = {"her": "她", "her_side": "她那边的人", "boss": "老板", "us": "我们"}
OPENED_BY = {"her": "her", "her_side": "her_side", "boss": "boss_at", "boss_record": "boss_record", "boss_dm": "boss_dm",
             "plan": "plan"}
# 大脑 (PRM_PLAN=on, src/prm/plan.py, 2026-12-02): a line of hers the plan answers is held from 认事 (``heard``'s
# ``planned``: the item's PLAN_MARK) until the plan settles it (``plan_done``); one held longer than this goes to 认事 as
# ever (never a line nobody judges)
PLAN_MARK = "plan"
PLAN_HOLD_SEC = 15 * 60
ROUND_SEC = 5
SETTLE_SEC = 8.0                      # the drafting job's (PrmService SETTLE_SEC): a burst is one judgement
CONTEXT_LINES, CONTEXT_SEC = 12, 6 * 3600
WINDOW_SEC = 20 * 60                  # a task's lines start this long before the first line that opened it
LINES_KEPT = 200                      # lines kept a deal for the next judgement (a task keeps its own: ``lines``) ...
LINES_CHARS = 12000                   # ... and their words at most (``kept_lines``; prm_meta is written at every line)
LINES_SEC = CONTEXT_SEC + WINDOW_SEC  # ... and this long
LINE_CHARS = 600
# A task's lines, kept and sent to its preparations (2026-12-01: 40 lines let a group's chatter push her colour and her
# address out of the next preparation; text is cheap): their words up to TASK_CHARS, TASK_LINES lines at most; when more
# must go, ours first, then the oldest of theirs no preparation was given yet, never one it was given nor a picture's
# (``kept_lines``); a line of theirs that had to go is counted (``fields.cut``) and the preparation is not certain
TASK_LINES = 400
TASK_CHARS = 20000
NEWEST_KEPT = 20                      # ... and their newest lines never go for words either
# Her pictures a preparation takes at most (2026-11-28: 9, the drafts' number, until then: a burst of more lost its newest
# ones without a word; the ones past this go as ``meta.left_out`` and the worker asks about each by its number)
TASK_FILES = 20
UNRESOLVED_KEPT = 40                  # hats 「认不准」 a task row keeps of a preparation's answer (one a picture; the
                                      # worker's: TASK_FILES and its LEFT_OUT_MAX)
# A picture of hers (the worker's task_stage.PICTURE_SUFFIXES: a test keeps them in step; a GIF too, 2026-12-01, which the
# hat index cannot read: numbered and asked about all the same)
PICTURE_SUFFIXES = (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif")
SPOT_STALE_SEC = 6 * 3600             # lines not judged this long after (a paused worker): never judged
SPOT_TRIES = 3                        # a batch is judged at most this often (a job that failed, an answer not readable)
SPOT_RETRY_SEC = 60                   # ... this long apart; then its lines count as judged with nothing in them
# What is kept of a picture message whose file did not reach this PC (「任务 T 好了」 fetches it again): only what names
# its file exactly (the backend's ``media_names``: WeChat's own names for it), never its words or its raw content
MSG_KEPT = ("message_id", "chat_id", "sender_id", "msg_type", "timestamp", "is_group", "media_names", "media_hint",
            "media_base_dir", "media_path")
WAIT_SEC = 600
# A preparation a worker took runs as long as its heartbeats go on (the relay calls it lost without them), up to this
# (2026-12-01: 20 pictures, each two grid asks and two pick asks, outlast WAIT_SEC; it was cancelled at 600 s whatever its
# heartbeats and queued again without a word, for ever); the worker keeps its own budget well inside it
PREP_MAX_SEC = 1500
PAUSE_SEC = 3600
RETRY_SEC = 600
END_SEC = 48 * 3600
MAX_ATTEMPTS = 3                      # preparations in a row whose preview did not pass: ended; that failed: ``_stuck``
STUCK_HEAD = "{trial}任务 {task} 准备了 {n} 次都没成：{why}"
EXPIRED_WHY = "准备了 {minutes} 分钟还没做完"
RECEIPT_DAYS = 10
RECEIPT_WORDS = ("收到", "收样", "到了")
AGAIN_WORDS = ("再寄", "补寄", "换")
# The second guard (2026-11-28, the PC: her side sent a long order number and 「能帮忙加急发货不」 about goods they had
# bought; the spot said sample_order and the admin had to answer 不办), narrowed 2026-12-01 (it stopped 「02和05可以寄吗？
# 到时候单号发我」 and 「我选好了 A7…，物流走顺丰」: a missed request costs far more than a task the admin closes with 不办):
# only a batch that is purely a question about an order placed already (ORDER_WORDS: an expedite, where it is, whether it
# shipped) with no picture and nothing that could be a choice (``_CHOICE``: a product code, a 货盘 or picture number, a
# colour word with or without 色, 要 / 寄 / 选 / 款 / 顶 / 个) opens no sample task (``order_question``; a live one it joins
# as ever).  The worker's spot prompt says so too (SPOT_ORDER_LINE).  Never a plain 「发货」 or 「快递」 or 「什么时候发」.
ORDER_WORDS = ("加急", "催", "物流", "到哪", "单号", "运单", "订单", "发了吗", "发了没", "发没发", "还没发", "空运",
               "改快递")
_CHOICE = re.compile(r"A7\d{6,}|(?<![0-9A-Za-z])\d{1,3}(?![0-9A-Za-z])|第[一二三四五六七八九十两]"
                     r"|[白黑灰红粉蓝绿黄紫棕咖米杏驼橙橘青褐色]|卡其|[要寄选款顶个]", re.I)
_ATTACHED = ("[图片]", "[视频]", "[文件]", "[聊天记录")
EXTRA_DAYS = 7                        # 4.4: an order of hers this recent: the notice says it is one more
TAIL = 4
TRIAL = "（试运行）"
TRIAL_EXECUTE = "试运行不执行，请照常手动建单"
TOO_OLD_TEXT = "这条「任务 {task} …」是 {minutes} 分钟前写的（微信这会儿才读到），太久了，没做：要做的话请再发一次"
OLD_WORKER = "达人编号"                # an older worker's answer to a job without a party id
NOT_READY_WORDS = ("没开「做事」", "做不了「做事」")   # the worker's TASKS_OFF / TASKS_NOT_READY
GAP_WORDS = {"account": "她的平台号", "receiver": "收件信息", "pictures": "认不准的帽子", "picture_lost": "没到电脑上的图",
             "colour": "颜色", "items": "寄哪几款", "boss_word": "老板点头（线下单）"}
ADMIN_GAPS = ("account", "pictures", "picture_lost", "items", "boss_word")
HER_GAPS = ("receiver", "colour")
ACCOUNT_LABELS = {"XHS": "小红书", "DY": "抖音"}
SOURCE_WORDS = {"deal": "合作单上记着的", "typed": "她发的", "link": "她的主页链接", "admin": "你给的、在聚水潭核过",
                "name": "按「{name}」在聚水潭查到", "premise": "老板转来的聊天记录里的、在聚水潭核过",
                # (PRM_ACCOUNT_CARD: a number off her card; the notice says where the bot has it from, ``said``)
                "card": "{said}、在聚水潭核过",
                # (PRM_ACCOUNT_FIND, 2026-12-04: the boss's profile link in her group: its id is this account's UID;
                # review of 0fc1231: with the account's nickname, the admin sees whose it is)
                "boss_link": "老板在群里发的主页链接（编号和聚水潭里这个号的 UID 一样）",
                "boss_link_nick": "老板在群里发的主页链接（编号和聚水潭里这个号的 UID 一样），号的昵称「{nick}」",
                # (PRM_ACCOUNT_CARD 读号, 2026-12-04: a number no pattern settled, read by the small model; review
                # 2026-12-04 N1: who wrote it, the worker's ``said_by``; the line says 聚水潭's nickname too)
                "read": "{who}在聊天里发的（机器人读出来的）、在聚水潭核过"}
# (review 2026-12-04 N1) the account lines that also say 聚水潭's nickname of the account (a wrong creator at a glance)
NICK_SOURCES = ("card", "read")
NICK_POINT = "，聚水潭里叫「{nick}」"
# (review 2026-12-04 N1) an account the worker found by itself that the bot knows as another active creator's: a question
TAKEN_WHY = "这个号机器人记在另一位在用的达人名下，不一定是她"
# (review 2026-12-05 M2: an account a boss's link proved, ``proven``, too: it may be another creator's he recommends)
TAKEN_SOURCES = ("read", "card", "name", "typed", "premise", "boss_link")
# (review 2026-12-05 L3) the worker's mark that a number it read is tied to her (task_stage ``_read_found``: by her name
# or by a sure boss link's id); a ``read`` account without it is an older worker's: a question, never an account
READ_TIES = ("name", "uid")
READ_OLD_WHY = "机器人读出来的号，旧版 worker 没核对是不是她的，不一定是她"
# (review 2026-12-05 M4) the admin's answers about her account, each with when it was given (``<key>_at``)
ANSWER_KEYS = ("account", "candidate")
# (review 2026-12-04) the account questions whose reason says itself what was found and why it is not certain
WHY_HOWS = ("read", "boss_name", "taken")
# (review 2026-12-04 L-f) several namesakes, one of them her name exactly as written: the others on 「任务 T 同名」
SAME_NAME_WORD = "同名"
# 达人资料卡 (PRM_ACCOUNT_CARD) in a preparation (2026-12-04): the worker reads the numbers no pattern settles in the
# task's lines (READ_KEY: task_stage.READ_KEY), several of hers found are a question of which (HERS: task_stage.HERS),
# her last order's receiver goes again when the lines say none (``meta.last_receiver``, RECEIVER_DAYS), the records a boss
# forwarded to her groups tell a loan (``meta.boss_records``: task_stage.loan_said; LOAN_GUESS its ``offline``)
READ_KEY = "read_accounts"
HERS = "hers"
# 第四次复查 2026-12-05: a question of her accounts with a number read in the same line as the one her name ties
# (the worker's ``rider``): the tied one and the others said apart (the card's wording, account_card.UNTIED_RIDE)
TIED_NOTE = "；对得上她的名字"
RIDER_NOTE = "；同一句里的，不一定是她"
LOAN_GUESS = "看着是借样（拍摄用、要归还）"
RECEIVER_DAYS = 60
RECEIVER_KEYS = ("name", "phone", "province", "city", "district", "address")
RECORDS_BACK_SEC = 2 * 86400
RECORDS_MAX = 3
RECORD_CHARS = 2000
END_REASONS = {"timeout_her": "48 小时没等到她的收件信息", "timeout_admin": "48 小时没等到你的回答",
               "preview": "平台预览一直不过：{why}", "worker": "Windows 上的 worker 一直没准备好：{why}",
               "lost": "她的图在电脑上打不开"}
HELP_LINE = ("\n  任务 <编号> 1 / 任务 <编号> 小红书 <号码> / 任务 <编号> 3 a / 任务 <编号> 1 <编码…> / 任务 <编号> 加 <编码…> / "
             "任务 <编号> 顺丰 / 任务 <编号> 不办 …   机器人在准备的「任务」缺的那一样（谁的号、哪几款哪几个颜色、去掉哪一顶、"
             "快递）")
RELAY_LINE = "\n任务 编号 …（机器人在准备的事缺的那一样：号、款、颜色、快递、不办）"
# 2026-12-01 (r2, the owner: 「好复杂」).  (1) An unsure picture's candidates have letters (the worker's
# task_stage.mark_candidates: a letter a picture was offered never names another style later; ``fields.marks`` keeps them
# all, ``fields.offered`` the newest question's): 「任务 T 3 a」, several 「任务 T 1 b 3 a」, quoting the question 「3 a」, or
# only 「a」 when it asks about one picture.  A letter picks a STYLE (``answered.styles``): its colour comes by the rules of
# any hat (she named it, 齐色, the screenshot's chip, a grid, the photo: PICK_HOW); only a colour she named or 齐色 makes it
# the admin's own (confirmed for the photo gate when the answer comes, ``_prepared``), any other one holds it for a look
# with its colour said; none at all: the colour gap, as any hat's.  (2) Answers close together prepare once: each sets
# the task due ANSWER_SETTLE_SEC later (``_settle``; 「好了」 at once), a preparation of the task in flight is cancelled
# (``_cancel_prep``) and one whose answers changed meanwhile is dropped (``fields.gen``); a waiting order keeps its number
# (``_refill``: the same packet, a new preview, 微信里审批草稿's 「第 N 次通知」).  (3) 「任务 T 顺丰」 sets the courier
# (``answered.courier``), the couriers this PC has (the worker's ``couriers``, ``fields.couriers``) checked
PICK_HOW = "你挑的款"                  # (task_stage.PICK_HOW: a test keeps them in step)
MARK_LETTERS = "abcdefghijklmnopqrstuvwxyz"
ANSWER_SETTLE_SEC = 25
AGAIN_SOON = "。还要改的接着发，{sec} 秒内没有新的我就一起重新准备"
NO_MARKS = "任务 {task} 的通知没有 a、b 这样的候选可挑：请回编码，比如「任务 {task} 3 编码」"
WHICH_PICTURE = "任务 {task} 问了 {count} 张图：写上图号，比如「{example}」"
NOTHING_ASKED = "任务 {task} 现在没有在问哪张图：要寄哪顶就回「任务 {task} 图号 编码」"
NO_CHOICE = "任务 {task} 第 {no} 张图没有候选可挑：要寄哪顶就回「任务 {task} {no} 编码」"
BAD_MARK = "任务 {task} 第 {no} 张图没有 {mark}：可以回 {marks}，或者回编码「任务 {task} {no} 编码」"
TWICE_MARK = "任务 {task} 第 {no} 张图写了两次：一张图只挑一个"
NOTICE_UNKNOWN = "任务 {task}：认不出你引用的是哪一条通知，请写上图号，比如「3 a」"
NOTICES_KEPT = 6                      # the pictures questions a task remembers (``fields.notices``: a lone 「a」 quoting one)
PICK_EXCLUDED = "她说过不要 {styles}，你挑了它，照寄（不寄就回「任务 {task} 去掉 编码」）"
# The couriers a sample order names, by their usual names (the worker's task_stage.COURIERS: a test keeps them in step);
# which of them this PC's 聚水潭 may use is its config's ``jst_logistics`` (the worker's answer ``couriers``)
COURIER_CODES = {"顺丰": "SF", "中通": "ZTO", "圆通": "YTO", "申通": "STO", "韵达": "YUNDA", "极兔": "JTSD", "京东": "JD",
                 "邮政": "EMS", "EMS": "EMS", "德邦": "DBL"}
COURIER_MISSING = ("任务 {task}：这台电脑寄样只配了{have}，用不了{want}（要用得先在 worker 的 config.json 里 "
                   "platforms.jst_logistics 加上 {code}）")
COURIER_NOT_HERE = "你要的{want}这台电脑寄样用不了（只配了{have}），这一单是{got}"
# (the couriers this PC has not known, or the one he wants among them and still not on the order: never a made-up list;
# review of b737566 #6)
COURIER_UNCHANGED = "你要的{want}没改成，这一单还是{got}：这台电脑的 worker 可能是旧的，或者没配{want}"
HER_COURIER = "她说要{want}，这台电脑寄样只配了{have}，这一单是{got}"
HER_COURIER_UNKNOWN = "她说要{want}，这一单是{got}（这台电脑寄样没配{want}）"
COURIER_TRY = "（这台电脑能不能发{name}，准备好了会说）"
AGAIN_SAME_COURIER = ("任务 {task} 重新准备好了，可快递没改成{want}（还是{got}）：{why}；#{n} 还是原来的单，照那条通知回「执行」"
                      "就能建")
URGENT = "她那边说要加急：要改顺丰就回「任务 {task} 顺丰」"
URGENT_NO_SF = "她那边说要加急：这台电脑寄样只配了{have}，换不了顺丰"
PICK_COLOUR = {"named": "她说的颜色", "all": "齐色", "chip": "颜色照截图", "grid": "颜色照拼图", "index": "颜色照图认的"}
_URGENT = re.compile(r"急|尽快|赶时间|越快越好")
# (a negation up to a few characters before 急: 「不急」「不着急」「不用加急」「不要着急哈」「不需要加急的」「没那么急」; a question
# 「能不能加急」「可不可以加急」 is no negation: taken out first; review of b737566 #7)
_ASKING = re.compile(r"能不能|可不可以|可以不可以|行不行|好不好|是不是|要不要")
_NOT_URGENT = re.compile(r"(?:不|别|甭|勿|没|无须|无需)[^，。！？,.!?、；;\s急]{0,4}急|不赶")
_NOTE_TAIL = re.compile(r"（(?:图里的字|聊天记录里第).*$")
_COURIER_NAMES = "|".join(sorted(COURIER_CODES, key=len, reverse=True))
_COURIER = rf"(?:改成|改用|换成|改|换|发|走|用)?\s*({_COURIER_NAMES})(?:快递)?"
_PAIR = r"[1-9]\d?\s*[A-Za-z](?![A-Za-z0-9])"
_PAIRS = rf"({_PAIR}(?:[\s、,，;；]*{_PAIR})*)"
_STYLE_OK = re.compile(r"^[A-Za-z0-9]{4,24}$")
_DRAFT_HEAD = re.compile(r"^\s*[#＃](\d{1,9})\s*草稿")
_NUM = r"(\d{1,6})"
# A hat's code as the worker's task_stage.CODE takes it (the style A7…, its colour letter, an optional size: A7260727023C-F;
# typed in any case, kept in upper case), one or several (2026-11-27: a picture of a style with 13 colours, the owner
# wants 4 of them): a space, 「、」, a comma, 「;」 or 「/」 between two
_HAT = r"A7\d{6,14}[A-Z](?:-[A-Z0-9]{1,10})?"
_HATS = rf"({_HAT}(?:[ 、,;/]+{_HAT})*)"
HAT_VERBS = ("code", "add", "remove")  # the answers whose last part is codes (``_hat_args``: one argument a code)
CODES_MAX = 20                        # codes one answer may give (more: said, nothing changed)
ANSWERED_MAX = 30                     # codes the admin added / removed a task keeps (the newest)
# 「任务 T 货盘 01 04」 (2026-12-03): the 货盘 numbers her screenshot of our 货盘 circled, as the admin reads them (「1号、4号」
# too): each a style of the kb's 货盘 table (the worker's Catalog.huopan), its colours by the rules; at most HUOPAN_MAX
_HUOPAN_NOS = r"((?:[0-9]{1,2}\s*号?)(?:\s*[\s、,，和]\s*[0-9]{1,2}\s*号?)*)"
HUOPAN_MAX = 24
_ANSWERS = (
    ("pick", re.compile(rf"^任务\s*{_NUM}\s+(\d{{1,2}})$")),
    ("given", re.compile(rf"^任务\s*{_NUM}\s+(小红书|抖音|UID|uid)\s*([A-Za-z0-9_.\-]{{4,40}})$")),
    ("word", re.compile(rf"^任务\s*{_NUM}\s+(线下|不办|好了|执行|同名)$")),
    ("drop", re.compile(rf"^任务\s*{_NUM}\s+去掉\s*([1-9]\d?)$")),        # (a picture: from 1)
    ("remove", re.compile(rf"^任务\s*{_NUM}\s+去掉\s*{_HATS}$", re.I)),
    ("add", re.compile(rf"^任务\s*{_NUM}\s+加\s*{_HATS}$", re.I)),
    ("code", re.compile(rf"^任务\s*{_NUM}\s+([1-9]\d?)\s+{_HATS}$", re.I)),
    ("mark", re.compile(rf"^任务\s*{_NUM}\s+{_PAIRS}$")),                    # (2026-12-01: 「任务 T 3 a」, 「任务 T 1 b 3 a」)
    ("courier", re.compile(rf"^任务\s*{_NUM}\s+{_COURIER}$", re.I)),          # (2026-12-01: 「任务 T 顺丰」)
    ("huopan", re.compile(rf"^任务\s*{_NUM}\s+货盘\s*{_HUOPAN_NOS}$")),       # (2026-12-03: 「任务 T 货盘 01 04」)
)
_QUOTED_HEAD = re.compile(rf"^\s*(?:{re.escape(TRIAL)})?任务\s*{_NUM}\s")
_BARE = (
    ("pick", re.compile(r"^(\d{1,2})$")),
    ("given", re.compile(r"^(小红书|抖音|UID|uid)\s*([A-Za-z0-9_.\-]{4,40})$")),
    ("word", re.compile(r"^(线下|不办|好了|执行|同名)$")),
    ("drop", re.compile(r"^去掉\s*([1-9]\d?)$")),
    ("remove", re.compile(rf"^去掉\s*{_HATS}$", re.I)),
    ("add", re.compile(rf"^加\s*{_HATS}$", re.I)),
    ("code", re.compile(rf"^([1-9]\d?)\s+{_HATS}$", re.I)),
    ("mark", re.compile(rf"^{_PAIRS}$")),
    ("mark", re.compile(r"^([A-Za-z])$")),                                   # (the one picture the question asks about)
    ("courier", re.compile(rf"^{_COURIER}$", re.I)),
    ("huopan", re.compile(rf"^货盘\s*{_HUOPAN_NOS}$")),
)
QUOTED_HELP = ("引用「任务 {task}」这条通知时只回后半截：比如「1」「小红书 号码」「3 a」「1 编码」「加 编码」「去掉 2」「去掉 编码」"
               "「顺丰」「不办」「好了」")
# How a hat of a prepared order was chosen, as a notice says it (the worker's ``how`` of its style; ``colour`` of its colour)
HOW_WORDS = {"对图有把握": "对图有把握", "模型比图两次一致": "模型比图", "你给的编码": "你给的编码", "你加的": "你加的",
             "货盘序号或款名": "她说的款", "款名对标题（模型两次一致）": "她说的款名"}
COLOUR_WORDS = {"named": "她点名的颜色", "all": "她要齐色", "grid": "拼图上的颜色", "index": "颜色照图"}
HATS_SHOWN = 16                       # hats a notice lists (more: 「……还有 N 顶」) ...
HAT_LINES = 8                         # ... on this many lines at most
COMPACT_LINE_CHARS = 60               # a ready notice's hats on one line up to this long, else on two (``_hats_compact``)
HELD_SHOWN = 8                        # held hats a trial / console ready notice names (``_held_line``)
NOTES_SHOWN, NOTE_CHARS = 2, 60       # the worker's notes a trial ready notice shows, each cut to this
ADMIN_HOWS = {"你给的编码": "你给的", "你加的": "你加的"}   # the admin's own hats, as a ready notice marks them
# The reason of a prepared order that holds hats for photos (``_ready``; wechat_review's compact notice says the held
# hats on a line of their own and does not repeat it)
HELD_REASON = "寄样单扣着要对图的帽子：先「对过图」再「执行」"
CONSOLE_READY = "在控制台「待审批」里看对图单、批准并执行 #{n}"
TRIAL_READY = "试运行：不建单、不进待审批，回「执行」也不执行；请照常手动建单，这条只是用来和人建的单比一比"
# A ready notice lists every hat of the order or lets nothing run from WeChat (2026-12-01): up to COMPACT_HATS hats, on
# lines of about COMPACT_WIDE_CHARS (more hats: 「……还有 N 顶」, the notice's 「执行」 is the console's)
COMPACT_HATS = 24
PICTURES_SAID_CHARS = 240             # the line about pictures that are no hat (``_pictures_point``, 2026-12-03)
COMPACT_WIDE_CHARS = 120
# 重新准备 while the task's draft waits (2026-12-01, review of f93a683: 「任务 T 去掉 编码」, then 「执行」 quoting the old notice
# made the old order, and the new preparation was dropped without a word): ``fields[AGAIN_KEY]`` = {"packet", "at",
# "why", "admin", "tried", "told"} from the moment it is asked for until its result is in; meanwhile the draft never
# runs (``stop_text``); AGAIN_WAIT_SEC without a result: the admin is told once (AGAIN_LATE)
AGAIN_KEY = "again"
AGAIN_WAIT_SEC = 20 * 60
AGAIN_WHY = {"hats": "你刚改了帽子", "account": "你刚给了她的号", "pictures": "你回了「好了」，在重新认图",
             "her": "她那边后来又说了话", "boss": "老板后来又交代了", "known": "她的号刚知道"}
AGAIN_STOP = "任务 {task} 在重新准备{why}，等新的通知再回"
AGAIN_GAP_STOP = "任务 {task} 重新准备以后{what}（看「任务 {task}」那条通知），#{n} 这一单先不能执行"
AGAIN_ENDED_STOP = "任务 {task} 已经结束了，#{n} 这一单不能执行：要寄的话请到聚水潭手动建"
AGAIN_NEWER = "任务 {task} 已经有新的一单 #{m}，#{n} 这一单不能执行：看 #{m} 的通知"
AGAIN_LATE = ("{trial}任务 {task} 重新准备 {minutes} 分钟还没结果（Windows 上的 worker 可能没在跑）：#{n} 还是改之前的单，"
              "先不能执行；有了结果再发通知，不要了回「任务 {task} 不办」")
AGAIN_SAME = "任务 {task} 重新准备好了：#{n} 的单没有变，照那条通知回「执行」就能建"
AGAIN_GONE = ("任务 {task} 重新准备的单和 #{n} 不一样，可 #{n} 已经在建了（建的是改之前的单），新的没有用上：{note}")
ITEMS_KEPT = 40                       # hats a task row keeps of a preparation's answer
WAKE_SEC = 60                         # a task waiting for her account looks this often for one known from elsewhere
# The pictures with a notice (2026-11-28: the question about her pictures came as words only, the admin on the phone could
# check nothing; 「他微信转发命令给我的时候，对图单也带上」): the 对图单 a preparation sent back (the worker's answer
# ``sheets``: her pictures next to the hats the notice names; a trial order's sheets) go right after its 「任务 T」 notice
# (BossGroups ``told_hook`` → ``told``), each one WeChat did not take again later, as a draft notice's pictures go
# (wechat_review RETRY_SEC / SEND_TRIES), kept in prm_meta (PICS_STATE) across a restart, deleted once sent or given up.
# Locks (2026-12-01: ``told`` ran under the BossGroups lock and took the Tasks one, while ``heard`` holds the Tasks lock
# and its ``_tell`` takes the BossGroups one: the two threads hung): the order is Tasks lock → BossGroups lock, never
# the other way; the pictures have a lock of their own (``_pics_lock``) under which nothing else is called, so
# ``told`` takes no other lock of these and sends the pictures right there, still right after its line
SHEETS_KEY = "sheets"
PICS_STATE = "tasks_pics"             # prm_meta: the notices' pictures owed (``_pics``), apart from STATE
PICS_STALE_SEC = 3 * 3600             # pictures whose notice never left the queue (a lost round): deleted after this
PICTURES_LINE = "（后面附 {n} 张对图单：{what}）"
PICTURES_NONE = "（对图单发不过来：{why}）"
PICTURES_LATE = "{trial}任务 {task} 的对图单补发过来了（在上面）"
PICTURES_FAILED = "{trial}任务 {task} 的对图单没发过来（微信几次都没收下）：照上面通知里的话回就行"
# The shapes the worker's task_stage.typed_accounts takes (2026-11-27; a test keeps them in step): 「小红书号 / 抖音号 /
# UID：…」 anywhere in a line, or a line that is nothing but an account-like token; never a phone.  A line of this kind
# joined to a task waiting for her account prepares it again whatever the spot says (``heard``)
_TOKEN = "A-Za-z0-9_.\\-"
_SEP = r"[\s:：]*(?:是|为)?[\s:：]*(?:/\s*)?"
_LABELLED = (
    re.compile(r"(?:小\s*红\s*书|红书)\s*(?:号|账号|ID|id)" + _SEP + rf"([{_TOKEN}]{{4,30}})(?![{_TOKEN}])"),
    re.compile(r"抖\s*音\s*(?:号|账号|ID|id)" + _SEP + rf"([{_TOKEN}]{{4,30}})(?![{_TOKEN}])"),
    re.compile(r"(?<![A-Za-z])(?i:u\s?i\s?d)" + _SEP + r"([0-9]{6,25})(?![0-9])"),
)
_BARE_TOKEN = re.compile(rf"(?:(?:小红书号|抖音号|红书号|UID|uid|账号|ID)\s*[:：]?\s*)?([{_TOKEN}]{{6,30}})")
_PHONE = re.compile(r"^(?:\+?86)?1[3-9][0-9]{9}$")
_COLOUR_LETTER = re.compile(r"^A7\d+?([A-Z])")
_STYLE_CODE = re.compile(r"^(A7\d+?)([A-Z].*)$")       # a hat's code: its style, then its colour letter and size
_NO_CITY = ("市辖区", "县", "省直辖县级行政区划", "自治区直辖县级行政区划")
_LOST = re.compile(r"没取到）|读不了）")
_WARNED: set = set()
_QUOTE_PREFIX = re.compile(r"^\s*wxid_[a-zA-Z0-9]+:\s*")      # (wechat_review's: a quote's sender before it)
# (2026-11-28: a hat her screenshot of our item page settled, its price and its SKU chip: the worker's task_stage.TEXT_HOW
# and CHIP, as a notice says them; a test keeps them in step)
HOW_WORDS["截图上的价格"] = "按截图上的价格和颜色猜的"           # (a guess the admin looks at, 2026-12-01)
COLOUR_WORDS["chip"] = "截图上选的颜色"
HOW_WORDS[PICK_HOW] = PICK_HOW                                  # (a candidate the admin picked, 2026-12-01 r2)
# (2026-12-04: a zoomed screenshot of one item of our 货盘 picture, named by its printed name and price: the worker's
# task_stage.HUOPAN_HOW, held as a 货盘 number she typed; a test keeps them in step)
HUOPAN_HOW = "货盘上的款名和价格"
HOW_WORDS[HUOPAN_HOW] = HUOPAN_HOW
HUOPAN_NAME_HOW = "货盘上的款名（价格没读到）"                  # (its name alone, no ¥ price read: review 2026-12-04 M3)
HOW_WORDS[HUOPAN_NAME_HOW] = HUOPAN_NAME_HOW
# (2026-12-07: the title of one of our listings printed on her screenshot named its style: the worker's
# task_stage.TITLE_HOW, held for 「对过图」; a test keeps them in step)
TITLE_HOW = "截图上的商品标题"
HOW_WORDS[TITLE_HOW] = TITLE_HOW
# 窗口里点开图 for a task (PRM_OPEN_PICTURES on, 2026-12-04, a real case: her side's picture in a boss's group came in on the
# WCDB poll thread, where no window chore may run, so its opening was dropped and the admin was asked to open it by hand):
# before a task is prepared, PRM's sender thread opens its pictures not on this PC in the window (``_open_lost``), one
# each round (PictureOpening's GAP_SEC between two), the preparation waiting for them OPEN_HOLD_SEC at most
OPEN_HOLD_SEC = 120
# Look again by name (2026-12-05; two first pictures of a burst on the PC, 2026-12-04, told 「没到这台电脑上」 and never
# looked for again, though one was on the PC 17 minutes later): a picture of the task's lines that did not reach this PC
# and whose message names its file (``_openable``) is looked for again by that name only (media ``find_named_image_path``:
# a file look-up, never the window, never another picture by its time), on PRM's sender thread outside every lock:
# - right before each preparation of the task (``_look_again``, at most once in LOOK_DUE_GAP while it is held for the
#   window's openings): one found goes in under its own number (``pics``), no notice of its own;
# - every LOOK_EVERY while the task waits for the admin over her pictures (the ``pictures`` / ``picture_lost`` gap), a
#   picture he has not answered for: one found goes in under its own number and the task prepares again by itself, as
#   for an account known from elsewhere (``_wake_accounts``): its result is the one notice (``_tell_once``: nothing when
#   nothing changed).
# Bounded: LOOK_MAX looks a round in all, a picture LOOK_SEC after its message at most, none once the task is over (a
# task waiting that long ends, END_SEC).  The admin's line for such a picture says the true thing (LOOK_WHY: WeChat
# fetches a picture once the chat shows it; scrolling to it is enough, the bot finds it by itself; 「任务 T 好了」 still
# works).  A step that scrolls the chat to a picture above the part shown would go before these looks; not built (mouse
# input from the bot's process has not taken effect on the PC, a keyboard way is unproven).
LOOK_EVERY = WAKE_SEC
LOOK_DUE_GAP = 20
LOOK_MAX = 8
LOOK_SEC = 48 * 3600
LOOK_GAPS = ("pictures", "picture_lost")
LOOK_WHY = "没到这台电脑上：在电脑微信里把聊天翻到这张图（露出来就行，不用点开），机器人会自己再找它"
# 2026-12-07 (a 聊天记录 the boss forwarded privately, 10 pictures, 9 not on the PC: the admin opened it on the PC, the
# pictures came, and the task waited on for 「任务 T 好了」 that nobody sent): a record line's pictures not on this PC that
# BossDm keeps where to look for (``lost_pictures``) are looked for again by themselves too, at most once in KEPT_EVERY a
# task (``PrmService.task_pictures_kept`` / ``task_pictures_again``: the chat's attach folder, never the window), within
# the same bounds (LOOK_MAX a round, LOOK_SEC, a live task); found ones join the line as 「任务 T 好了」 has them join it,
# and a task waiting for the admin prepares again by itself.  WeChat downloads a record's pictures only when someone opens
# it: RECORD_LOOK_WHY says so.
KEPT_EVERY = 180
RECORD_LOOK_WHY = "没到这台电脑上：在这台电脑的微信里打开那份聊天记录、点开这张图，机器人会自己再找它"
LOOK_POINT = "在这台电脑的微信里把聊天翻到那几张图（露出来就行，不用点开），机器人会自己再找到它们"
AGAIN_WHY["courier"] = "你刚改了快递"
AGAIN_WHY["ours"] = "我们刚回了她的图"                           # (a quote of ours on her picture, 2026-12-03)
AGAIN_WHY["found"] = "没到电脑上的图到了，在重新认图"             # (look again by name, 2026-12-05)


def mode_of(config) -> str:
    """PRM_TASKS as this bot runs it: off / shadow / on.  Off: a config object without it, an unknown value, the copilot
    off, the Mac's edge side, or PRM_DRAFT_CONTEXT off (the photo gate and its 「对过图」 a prepared order needs)."""
    value = str(getattr(config, SWITCH, "off") or "off").strip().lower()
    if value not in MODES or value == "off":
        return "off"
    if (str(getattr(config, "prm_copilot", "on") or "on").strip().lower() == "off"
            or str(getattr(config, "wechat_backend", "") or "") == "edge"):
        return "off"
    if str(getattr(config, "prm_draft_context", "off") or "off").strip().lower() != "on":
        if value not in _WARNED:
            _WARNED.add(value)
            logger.warning("PRM: 「做事」: PRM_TASKS=%s needs PRM_DRAFT_CONTEXT=on (the photo gate): off", value)
        return "off"
    return value


def tail(value) -> str:
    value = str(value or "").strip()
    return value if len(value) <= TAIL else "…" + value[-TAIL:]


def hm(at) -> str:
    try:
        return time.strftime("%m-%d %H:%M", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return "--"


def receipt(lines: list) -> bool:
    """The guard (2.1): a line of the batch says 收到 / 收样 / 到了 and none says 再寄 / 补寄 / 换."""
    said = " ".join(str(line.get("text") or "") for line in lines)
    return any(w in said for w in RECEIPT_WORDS) and not any(w in said for w in AGAIN_WORDS)


def order_question(lines: list) -> bool:
    """The second guard (2026-11-28, narrowed 2026-12-01): the batch asks about an order placed already (ORDER_WORDS), no
    line of it brings a picture, a file, a 聊天记录 or says anything that could be a choice (``_CHOICE``)."""
    said = " ".join(str(line.get("text") or "") for line in lines)
    if any(line.get("files") or line.get("lost") for line in lines) or any(w in said for w in _ATTACHED):
        return False
    return any(w in said for w in ORDER_WORDS) and not _CHOICE.search(said)


def has_pictures(x: dict) -> bool:
    """Does a line hold pictures of hers (a picture file of the job, one that did not reach this PC, a number)?"""
    return bool(x.get("pics") or picture_count(x))


def kept_lines(lines: list, chars: Optional[int] = None, most: Optional[int] = None, used: int = 0) -> tuple:
    """``(kept, cut)``: ``lines`` (oldest first) within ``chars`` of words and ``most`` lines (2026-12-01: text is cheap;
    the 40 newest lines let a group's chatter push her colour and her address out of the next preparation; TASK_CHARS and
    TASK_LINES unless given).  What must
    go goes in this order, oldest first: our own lines; then lines of theirs that hold no picture, that no preparation
    was given yet (``n`` above ``used``: the task's ``fields.upto``) and that are not among their NEWEST_KEPT newest.
    Those never go for words: past ``most`` lines the oldest of any go last of all.  ``cut``: how many lines of theirs
    went (the preparation is then not certain: ``fields.cut``)."""
    chars = TASK_CHARS if chars is None else chars
    most = TASK_LINES if most is None else most
    kept = list(lines)

    def size(x) -> int:
        return len(str(x.get("text") or "")) + 1

    theirs = [x for x in kept if x.get("who") != "us"]
    newest = {id(x) for x in theirs[-NEWEST_KEPT:]}
    total = sum(size(x) for x in kept)
    cut = 0
    for which in ("us", "chatter", "any"):
        for x in list(kept):
            if total <= chars and len(kept) <= most:
                return kept, cut
            if which == "us" and (x.get("who") != "us" or x.get("quoted")):
                continue                               # (a picture of ours she quoted stays: 2026-12-03)
            if which == "chatter" and (x.get("who") == "us" or has_pictures(x) or int(x.get("n") or 0) <= used
                                       or id(x) in newest):
                continue
            if which == "any" and len(kept) <= most:
                break                                  # (only the line cap takes these)
            kept.remove(x)
            total -= size(x)
            cut += x.get("who") != "us"
    return kept, cut


def picture_count(x: dict) -> int:
    """How many pictures of hers a line holds: its picture files (PICTURE_SUFFIXES) and the ones that did not reach this
    PC (``lost``: told as data by whoever knew the message brought no file, never read off the words).  A line of ours
    (2026-12-03: the pictures we send are kept with it) only once a line of hers quoted it (``quoted``): then its pictures
    are the task's too (she may take one: 「这款也可以」); never before."""
    if x.get("who") == "us" and not x.get("quoted"):
        return 0
    files = [f for f in x.get("files") or [] if isinstance(f, list) and len(f) == 3
             and str(f[0]).lower().endswith(PICTURE_SUFFIXES)]
    return len(files) + max(0, int(x.get("lost") or 0))


def number_pictures(lines: list) -> list:
    """Each picture of a task numbered once, for the task's life (2026-12-01: numbers were counted afresh by every
    preparation, so a picture fetched later moved every later number, and the admin's 「任务 T 2 编码」 landed on another
    picture): a line's ``pics``, in the order its pictures came (her picture messages, the ones that did not reach this PC
    included), the next numbers after the highest the task has; a line that holds more pictures than numbers now (a
    record's pictures fetched again) gets new ones after them.  Its picture files take its first numbers, in order, the
    ones not here the rest (``Tasks._prepare_meta``)."""
    nxt = 1 + max((p for x in lines for p in x.get("pics") or [] if isinstance(p, int) and not isinstance(p, bool)),
                  default=0)
    out = []
    for x in lines:
        pics = [p for p in x.get("pics") or [] if isinstance(p, int) and not isinstance(p, bool)]
        add = picture_count(x) - len(pics)
        if add > 0:
            pics += list(range(nxt, nxt + add))
            nxt += add
        out.append({**x, "pics": pics} if pics else {k: v for k, v in x.items() if k != "pics"})
    return out


def parse_answer(text) -> Optional[tuple]:
    """``(verb, task, args)`` of a typed 「任务 T …」 (one 「。」 and any 「！!～~」 after it), or None.  Of HAT_VERBS each
    code is one argument (upper case, each once): 「任务 T 2 A… B…」 is ``("code", T, ("2", "A…", "B…"))``."""
    line = _ended(text)
    if line is None:
        return None
    for verb, pattern in _ANSWERS:
        m = pattern.fullmatch(line)
        if m:
            return verb, int(m.group(1)), _hat_args(verb, m.groups()[1:])
    return None


def parse_bare(text) -> Optional[tuple]:
    """``(verb, args)`` of the second half of an answer (what quoting a 「任务 T」 notice needs), or None."""
    line = _ended(text)
    if line is None:
        return None
    for verb, pattern in _BARE:
        m = pattern.fullmatch(line)
        if m:
            return verb, _hat_args(verb, m.groups())
    return None


def _hat_args(verb: str, groups: tuple) -> tuple:
    """The arguments of an answer: of HAT_VERBS the codes of its last group one by one (upper case, each once); of
    ``mark`` its pairs ``(picture, letter)`` (lower case; the one letter alone: picture ""); of ``courier`` its code."""
    if verb == "mark":
        text = str(groups[-1] or "")
        if re.fullmatch(r"[A-Za-z]", text):
            return (("", text.lower()),)
        return tuple((no, letter.lower()) for no, letter in re.findall(r"([1-9]\d?)\s*([A-Za-z])", text))
    if verb == "courier":
        name = str(groups[-1] or "")
        return (COURIER_CODES.get(name) or COURIER_CODES.get(name.upper(), ""),)
    if verb == "huopan":                       # (the 货盘 numbers, two digits each, each once: 2026-12-03)
        return tuple(dict.fromkeys(f"{int(x):02d}" for x in re.findall(r"[0-9]{1,2}", str(groups[-1] or ""))))
    if verb not in HAT_VERBS:
        return tuple(groups)
    codes = tuple(dict.fromkeys(c.upper() for c in re.findall(_HAT, str(groups[-1] or ""), re.I)))
    return (*groups[:-1], *codes)


def typed_account(text) -> bool:
    """Does a line carry an account she (her side, a boss) typed, as the worker's task_stage.typed_accounts reads one: a
    labelled 小红书号 / 抖音号 / UID anywhere, or nothing but an account-like token of 6–30 letters and digits (one digit
    at least, not 1–5 digits alone); never a phone (the bot's 〈手机N〉 is none either)."""
    line = unicodedata.normalize("NFKC", " ".join(str(text or "").split())[:LINE_CHARS])

    def fits(value: str) -> bool:
        return not _PHONE.match(value) and bool(value.strip(".-_"))

    if any(fits(m.group(1)) for pattern in _LABELLED for m in pattern.finditer(line)):
        return True
    bare = _BARE_TOKEN.fullmatch(line.strip())
    return bool(bare and not re.fullmatch(r"\d{1,5}", bare.group(1)) and re.search(r"\d", bare.group(1))
                and fits(bare.group(1)))


def _ended(text) -> Optional[str]:
    lines = [ln for ln in str(text or "").replace("　", " ").strip().split("\n") if ln.strip()]
    if len(lines) != 1:
        return None
    line = unicodedata.normalize("NFKC", lines[0]).strip()
    line = re.sub(r"[!！~～]+$", "", line)
    line = re.sub(r"。$", "", line).strip()
    if not line or re.search(r"[?？…]|\.\.|\.$", line):
        return None
    return " ".join(line.split())


class Tasks:
    """「做事」这一段 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay, masking,
    ``boss_groups`` (the admin's queue, the groups' names), ``wechat_review`` (names as the admin's chat shows them),
    ``account_find``, ``decide``, ``_draft_context_meta``, ``_creator_ids``, ``_verified_accounts``)."""

    help_line = HELP_LINE

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.mode = mode_of(config)
        self.on = self.mode != "off"
        self._admin = str(getattr(config, "admin_wxid", "") or "").strip()
        self._brand = " ".join(str(getattr(config, "prm_friend_add_brand", "") or "").split())[:20]
        self._lock = threading.RLock()
        self._state: Optional[dict] = None
        self._last = 0.0
        self._woke = 0.0                               # (the last look for an account known from elsewhere, WAKE_SEC)
        self._said: set = set()
        self._sids: dict = {}                          # (packet -> WeChat ids of its pictures read back before heard)
        # (a trial order's 对图单 while its preparation's answer is handled: job id -> ``[{"name", "path", "why"}]``,
        # never deleted by ``_drop_files`` there, they go with its notice; 2026-11-28)
        self._trial_sheets: dict = {}
        # (the notices' pictures owed: their own leaf lock, see PICS_STATE; ``_pics_busy``: keys being sent right now)
        self._pics_lock = threading.Lock()
        self._pics_state: Optional[dict] = None
        self._pics_busy: set = set()
        # (PRM_OPEN_PICTURES, 2026-12-04: the lines whose picture a round looked at, (task, line n); the ones the window
        # was opened for and whose file still did not come (the worker says so: ``tried``); since when a task's
        # preparation waits for its openings: ``_open_lost``)
        self._opened: set = set()
        self._tried: set = set()
        self._hold: dict = {}
        # (look again by name, 2026-12-05: the last round over the tasks waiting for the admin, LOOK_EVERY; a task due to
        # be prepared and when its pictures were looked for, LOOK_DUE_GAP; this run's only: a restart looks again)
        self._looked = 0.0
        self._due_looked: dict = {}
        self._kept_looked: dict = {}                   # {task id: when its record pictures were looked for, KEPT_EVERY}
        if service.store.meta_value(STATE) and not self.on:
            service.store.set_meta_value(STATE, "")     # (switched off: what an earlier run kept goes)
        if service.store.meta_value(PICS_STATE) and not self.on:
            with self._pics_lock:                      # (... its sheets too)
                files = [f for e in self._pics().values() for f in e.get("files") or []]
                self._pics_state = {}
                self._pics_save()
            self._drop_pictures(files)
        # (PRM_TASK_WORDS, 2026-12-01: the admin's own words understood, applied only once he confirms; src/prm/task_words.py)
        self.words = TaskWords(self, config, clock)
        if self.words.on:
            self.help_line = HELP_LINE + WORDS_HELP

    @property
    def shadow(self) -> bool:
        return self.mode == "shadow"

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        deals = raw.get("deals") if isinstance(raw.get("deals"), dict) else {}
        self._state = {"deals": {str(k): v for k, v in deals.items() if str(k).isdigit() and isinstance(v, dict)},
                       "spot": raw.get("spot") if isinstance(raw.get("spot"), dict) else None,
                       "prep": raw.get("prep") if isinstance(raw.get("prep"), dict) else None,
                       "due": {str(k): float(v) for k, v in (raw.get("due") or {}).items()
                               if str(k).isdigit() and isinstance(v, (int, float))},
                       # (the admin's answers settling, 2026-12-01: task -> "soon" (said once) / "now" (「好了」))
                       "batch": {str(k): str(v) for k, v in (raw.get("batch") or {}).items()
                                 if str(k).isdigit() and v in ("soon", "now")},
                       "pause": float(raw.get("pause") or 0), "next": int(raw.get("next") or 1)}
        return self._state

    def _save(self) -> None:
        state = self._state or {}
        if not state.get("batch"):
            state.pop("batch", None)                   # (nothing settling: the state as it was written before)
        empty = not state.get("deals") and not state.get("spot") and not state.get("prep") and not state.get("due")
        self._service.store.set_meta_value(STATE, "" if empty and not state.get("pause") else
                                           json.dumps(state, ensure_ascii=False, sort_keys=True))

    def _entry(self, deal_id) -> dict:
        return self._load()["deals"].setdefault(str(int(deal_id)), {"lines": []})

    # ── her lines (PrmService._take, _missed, _own_line, sent drafts) ─────

    def heard(self, party: dict, line: str, at: float, *, chat_id: str = "", side: bool = False, boss: bool = False,
              files: tuple = (), msg: Optional[dict] = None, ours: bool = False, lost: int = 0,
              planned: bool = False, packet: Optional[int] = None) -> None:
        """A line in a chat of hers the bot reads (drafted or not): kept masked for the next judgement (``ours``: a
        line of ours, context only, never judged) and joined to a live task of her deal (which prepares again; one
        executing gets one admin line, 4.3).  ``lost``: how many pictures of the message did not reach this PC (the
        caller knows: a picture message the relay brought no file for, a record's pictures not here; 2026-12-01, the words
        were read for it and a relay problem's words were not: such a picture had no number and no count).  ``planned``
        (大脑, PRM_PLAN=on): the plan answers this line: no 认事 for it until the plan settles it (``plan_done``; a live
        task hears it exactly as ever).  2026-12-03: a line of ours keeps its picture (``files``: one we sent by hand,
        one of the bot's draft, one line a picture: ``packet`` its draft, its WeChat id comes on read-back,
        ``own_read_back``), counted only once quoted; a line that quotes a picture
        (``msg``: WeChat's 引用) is tied to the line it quotes (``_quoted_line``): hers quoting ours makes our picture the
        task's (``quoted``), ours quoting hers says what we answered of it, and a live task prepares again.  Never
        raises."""
        if not self.on:
            return
        try:
            store, now = self._service.store, self._clock()
            deal = store.deal_of(party["id"], now)
            who = "us" if ours else "boss" if boss else "her_side" if side else "her"
            text = self._service._mask(party["id"], " ".join(str(line or "").split()), now)[:LINE_CHARS]
            if not text:
                return
            lost = 0 if ours else max(0, int(lost or 0))
            kept_msg = None
            if lost and not files and isinstance(msg, dict) and msg.get("media_names"):
                # (her picture that is not on this PC yet: what names its file, MSG_KEPT; a message that names none is
                # not kept: fetched again it could only be guessed by its time)
                kept_msg = {k: msg[k] for k in MSG_KEPT if k in msg}
            with self._lock:
                state = self._load()
                n = int(state["next"])
                state["next"] = n + 1
                item = {"n": n, "at": float(at or now), "heard": now, "who": who, "text": text,
                        "chat": str(chat_id or party["wxid"]), "files": [list(f) for f in files][:TASK_FILES],
                        "lost": lost, "spotted": ours}
                if kept_msg:
                    item["msg"] = kept_msg
                if planned and not ours:
                    item[PLAN_MARK] = True             # (大脑: 认事 waits for the plan, ``plan_done``)
                sid = str((msg or {}).get("server_id") or "").strip() if isinstance(msg, dict) else ""
                if ours and isinstance(msg, dict) and attachment_kind(msg) == "image":
                    item["pic"] = True                 # (a picture of ours by hand, fetched or not: a quote's candidate)
                if packet is not None and ours:
                    item["packet"] = int(packet)       # (a picture of the bot's draft: its id on read-back)
                    owed = self._sids.get(int(packet)) or []
                    if owed and not sid:
                        sid = owed.pop(0)              # (read back before it was heard: in the order sent)
                if sid:
                    item["sid"] = sid
                entry = self._entry(deal["id"])
                lines = [x for x in entry.get("lines") or [] if now - float(x.get("heard") or 0) < LINES_SEC]
                live = self._live(deal["id"], "sample_order")
                target = self._quoted_line(lines, item, msg, ours, str(party.get("wxid") or ""))
                if target is not None:                 # (a 引用 of a picture: 2026-12-03)
                    item["quote"] = int(target["n"])
                    if target["who"] == "us":
                        target["quoted"] = True
                        for x in (live or {}).get("lines") or []:
                            if int(x.get("n") or 0) == int(target["n"]):
                                x["quoted"] = True
                entry["lines"] = kept_lines(lines + [item], LINES_CHARS, LINES_KEPT)[0]
                if live is not None:
                    # (her answer to the one question asked of her prepares at once; any other line only when the next
                    # judgement says it is about the same thing: a 「谢谢」 never prepares a ready order again.  A line of
                    # hers with an account she typed (``typed_account``) while the task waits for her account prepares
                    # at once too, whatever the spot makes of it: 2026-11-27 her UID inside her side's 「链接需求」
                    # template was judged another kind and the task waited on)
                    account = who != "us" and self._waits_account(live) and typed_account(text)
                    if account:
                        fields = live["fields"] or {}
                        forgot = self._forget_given(fields)
                        if forgot is not fields:       # (the admin's number that settled nothing: hers is tried now)
                            store.update_task(live["id"], now, fields=forgot)
                    self._join(live, [item], now, prepare=live["state"] == "waiting_creator" or account)
                    if account:
                        logger.info("PRM: 「做事」: task %d: a line with an account of hers; prepared again", live["id"])
                    elif target is not None and live["state"] != "waiting_creator":
                        self._quote_prepares(live["id"], now, "ours" if ours else "her")
                self._save()
        except Exception:
            logger.exception("PRM: 「做事」: a line could not be kept")

    def forget(self, party: dict, chat: str, at: float, line: str, left: str = "") -> int:
        """Her line taken back (2026-12-04, ``PrmService._recall_drop``; ``line`` as ``heard`` had it, ``left`` what is
        left of it: a burst's other bubbles, "" for none): out of the lines kept for the next judgement and out of the
        lines of a live task of her deal that took it (an executing one too: what it does is decided already; a ready
        order stays as it is, the recall's notice is there).  Returns how many places changed; never raises."""
        if not self.on:
            return 0
        try:
            store, now = self._service.store, self._clock()
            deal = store.deal_of(party["id"], now)

            def told(text) -> str:
                return self._service._mask(party["id"], " ".join(str(text or "").split()), now)[:LINE_CHARS]

            was, to = told(line), (told(left) if left else "")
            changed = 0
            with self._lock:
                entry = self._entry(deal["id"])
                hit = next((x for x in entry.get("lines") or []
                            if x.get("who") != "us" and str(x.get("chat") or "") == str(chat or "")
                            and x.get("text") == was and abs(float(x.get("at") or 0) - float(at or 0)) < 1), None)
                if hit is None:
                    return 0
                n = int(hit.get("n") or 0)
                if to:
                    hit["text"] = to
                else:
                    entry["lines"] = [x for x in entry["lines"] if x is not hit]
                changed += 1
                for task in store.tasks(LIVE, deal_id=int(deal["id"])):
                    lines = task.get("lines") or []
                    if not any(int(x.get("n") or 0) == n for x in lines):
                        continue
                    lines = ([{**x, "text": to} if int(x.get("n") or 0) == n else x for x in lines] if to
                             else [x for x in lines if int(x.get("n") or 0) != n])
                    store.update_task(task["id"], now, lines=lines)
                    changed += 1
                self._save()
            logger.info("PRM: 「做事」: a line of party %d taken back is out (%d place(s))", party["id"], changed)
            return changed
        except Exception:
            logger.exception("PRM: 「做事」: a line taken back of party %s could not be dropped", (party or {}).get("id"))
            return 0

    def _quoted_line(self, lines: list, item: dict, msg: Optional[dict], ours: bool, her: str = "") -> Optional[dict]:
        """The line (of ``lines``, older than ``item``, in its chat) whose picture ``item`` quotes (WeChat's 引用 of a
        picture, ``msg``; 2026-12-03): hers (her side's) quoting a picture of ours, or ours quoting one of hers (a quote
        of one's own side's picture says nothing).  Who wrote the quoted line by its sender against this account's
        wxid: not known (no wxid of ours, no sender): None.  The line WeChat's server id names; none of the kept lines
        has it (or none is named): only when exactly one picture line of that side has no id of its own (one that has
        another id is not it); a line of several pictures only by its id.  None otherwise (no verdict: the notice asks the
        admin; review 2026-12-03: the newest picture of a side was another hat)."""
        if not isinstance(msg, dict):
            return None
        try:
            kind, _ = edge_text.quote_parts(msg)
        except Exception:
            return None
        if kind != "image":
            return None
        sender = edge_text.quote_sender(msg)
        own = str(self._service._own_wxid() or "") if hasattr(self._service, "_own_wxid") else ""
        if not own or not sender:
            return None
        side = "us" if sender == own or own.startswith(sender) or sender.startswith(own) else "theirs"
        if (side == "us") == ours:
            return None

        def pictures(x: dict) -> int:
            return sum(1 for f in x.get("files") or [] if isinstance(f, list) and len(f) == 3
                       and str(f[0]).lower().endswith(PICTURE_SUFFIXES))

        def pictured(x: dict) -> bool:
            if side == "us":
                return x.get("who") == "us" and bool(pictures(x) or x.get("pic"))
            return x.get("who") in ("her", "her_side") and bool(pictures(x) or int(x.get("lost") or 0))

        found = [x for x in lines if x.get("chat") == item["chat"] and int(x.get("n") or 0) < item["n"] and pictured(x)]
        wanted = str(msg.get("quoted_server_id") or "").strip()
        exact = next((x for x in reversed(found) if wanted and x.get("sid") == wanted), None)
        if exact is not None:
            return exact
        bare = [x for x in found if not x.get("sid")]
        if len(bare) != 1 or pictures(bare[0]) + int(bare[0].get("lost") or 0) > 1:
            return None
        return bare[0]

    def own_read_back(self, packet_id, msg: dict) -> None:
        """A picture of the bot's draft read back (``PrmService._own_line``, 2026-12-03): WeChat's id of it goes on the
        first line of that draft's pictures that has none yet, in the order they were sent (one read back before its line
        was heard waits for it, ``heard``'s ``packet``).  Never raises."""
        if not self.on:
            return
        try:
            sid = str((msg or {}).get("server_id") or "").strip()
            if not sid or packet_id is None:
                return
            with self._lock:
                state = self._load()
                for entry in state["deals"].values():
                    line = next((x for x in entry.get("lines") or [] if x.get("packet") == int(packet_id)
                                 and not x.get("sid")), None)
                    if line is not None:
                        line["sid"] = sid
                        self._save()
                        self._sid_on_tasks(int(line["n"]), sid)
                        return
                self._sids.setdefault(int(packet_id), []).append(sid)
                for old in list(self._sids)[:-20]:      # (a few drafts' worth at most)
                    self._sids.pop(old, None)
        except Exception:
            logger.exception("PRM: 「做事」: a picture of ours read back could not be noted")

    def _sid_on_tasks(self, n: int, sid: str) -> None:
        """The id a kept line got (``own_read_back``) on the live tasks' copies of it too.  Under ``_lock``."""
        store = self._service.store
        for task in store.tasks(LIVE, limit=50):
            lines = task.get("lines") or []
            hit = next((x for x in lines if int(x.get("n") or 0) == n and not x.get("sid")), None)
            if hit is not None:
                hit["sid"] = sid
                store.update_task(task["id"], self._clock(), lines=lines)

    def _quote_prepares(self, task_id: int, now: float, why: str) -> None:
        """A quote that settles a picture of the live task (hers taking ours, ours refusing hers; 2026-12-03): it prepares
        again, as a line of hers does (``_join``).  Under ``_lock``."""
        store = self._service.store
        task = store.task(task_id)
        if task is None or task["state"] == "executing" or task["state"] not in LIVE:
            return
        base = task.get("fields") or {}
        marked = self._again_fields(task, base, why, now)
        self._cancel_prep(self._load(), task_id, now)
        store.update_task(task_id, now, state="open", fields={**marked, "gen": int(marked.get("gen") or 0) + 1})
        self._set_due(self._load(), task_id, now + SETTLE_SEC)

    def _join(self, task: dict, items: list, now: float, prepare: bool = True) -> None:
        """Lines joined to a live task: kept on it (up to the newest), and (``prepare``) it prepares again from D1 (a
        ready draft is superseded when a different one comes); one executing is not touched, the admin hears it once
        (4.3)."""
        store = self._service.store
        have = {int(x.get("n") or 0) for x in task["lines"]}
        new = [x for x in items if int(x.get("n") or 0) not in have]
        if not new:
            return
        fields = task.get("fields") or {}
        lines, cut = kept_lines(number_pictures(task["lines"] + [self._task_line(x) for x in new]),
                                used=int(fields.get("upto") or 0))
        extra = {"fields": {**fields, "cut": int(fields.get("cut") or 0) + cut}} if cut else {}
        theirs = [x for x in new if x["who"] != "us"]
        if task["state"] == "executing":
            store.update_task(task["id"], now, lines=lines, **extra)
            if theirs:
                self._tell(f"task:{task['id']}:late", self._executing_text(task, theirs[-1]))
            return
        again = dict(extra)
        if theirs and prepare:                         # (its draft waiting: not run until the new preparation is in)
            fresh = store.task(task["id"]) or task     # (``heard`` may have just written its fields: read them again)
            base = fresh.get("fields") or {}
            counted = {**base, "cut": int(base.get("cut") or 0) + cut} if cut else base   # (lines trimmed: counted)
            marked = self._again_fields(fresh, counted, "boss" if all(x["who"] == "boss" for x in theirs) else "her",
                                        now)
            # (review of b737566: a line of hers that prepares it again counts as an answer does: the preparation in
            # flight was given less than there is, it is cancelled and its result never applied, ``fields.gen``)
            again = {"fields": {**marked, "gen": int(marked.get("gen") or 0) + 1}}
            self._cancel_prep(self._load(), task["id"], now)
        store.update_task(task["id"], now, lines=lines, **({"state": "open"} if theirs and prepare else {}), **again)
        if theirs and prepare:
            store.add_event(task["deal_id"], task["party_id"], "task_line", {"task": task["id"], "lines": len(theirs)},
                            actor="system", now=now)
            self._set_due(self._load(), task["id"], now + SETTLE_SEC)

    @staticmethod
    def _set_due(state: dict, task_id, at: float) -> None:
        """The task prepared again at ``at``; never sooner while the admin's answers settle (``_settle``, 2026-12-01: her
        line joins them, it never cuts the admin short)."""
        key = str(int(task_id))
        if key in (state.get("batch") or {}) and float(state["due"].get(key) or 0) > at:
            return
        state["due"][key] = at

    @staticmethod
    def _task_line(x: dict) -> dict:
        return {k: x[k] for k in ("n", "at", "who", "text", "chat", "files", "lost", "msg", "pics", "sid", "quote",
                                  "quoted", "pic", "packet") if k in x}

    def _live(self, deal_id, kind: str) -> Optional[dict]:
        rows = self._service.store.tasks(LIVE, deal_id=int(deal_id), kind=kind, limit=1)
        return rows[0] if rows else None

    @staticmethod
    def _waits_account(task: dict) -> bool:
        """Did the task's last preparation miss her platform account (the ``account`` gap)?"""
        return any(isinstance(g, dict) and g.get("name") == "account" for g in task.get("gaps") or [])

    # ── a preparation again while the task's draft waits (2026-12-01) ─────

    def _waiting_draft(self, task: dict) -> Optional[int]:
        """The number of the order the task made that waits in 待审批 (not its question to her); None for none."""
        if not task.get("packet_id"):
            return None
        packet = self._service.store.packet(int(task["packet_id"]))
        if packet is None or packet["status"] != PENDING or (packet.get("meta") or {}).get(ASK_KEY):
            return None
        return int(packet["id"])

    def _again_fields(self, task: dict, fields: dict, why: str, now: float, admin: bool = False) -> dict:
        """``fields`` with the mark of a preparation asked for while the task's order waits (AGAIN_KEY: that draft never
        runs until the result is in, ``stop_text``): ``why`` (AGAIN_WHY), when it was first asked for (one asked for
        again keeps that time, AGAIN_WAIT_SEC counts from it), ``admin`` (the admin asked: the result is told even when
        the order stays the same).  ``fields`` itself when no order waits."""
        number = self._waiting_draft(task)
        if number is None:
            return fields
        mark = fields.get(AGAIN_KEY) if isinstance(fields.get(AGAIN_KEY), dict) else {}
        mark = mark if int(mark.get("packet") or 0) == number else {}
        return {**fields, AGAIN_KEY: {**mark, "packet": number, "at": float(mark.get("at") or now), "why": why,
                                      **({"admin": True} if admin or mark.get("admin") else {})}}

    def _again_done(self, task_id: int, now: float) -> dict:
        """The result of a preparation is in: its mark off the task (under ``_lock``); the mark it had ({} for none)."""
        with self._lock:
            task = self._service.store.task(task_id)
            fields = dict((task or {}).get("fields") or {})
            mark = fields.pop(AGAIN_KEY, None)
            if isinstance(mark, dict):
                self._service.store.update_task(task_id, now, fields=fields)
                return mark
        return {}

    def stop_text(self, packet: dict) -> str:
        """Why the order a task prepared cannot run now ("" when it can; the console's card says it, read only): its
        task is being prepared again (the admin changed its hats, she said more, an account of hers came: AGAIN_STOP,
        with the why), its newer preparation ended in a question (AGAIN_GAP_STOP), the task has a newer order
        (AGAIN_NEWER), or the task is over (AGAIN_ENDED_STOP).  Only a task ``ready`` (or ``executing``) with this very
        draft lets it run.  Not a 「做事」 draft, the switch off: ""."""
        if not self.on or packet.get("tool") != "jst.sample_order":
            return ""
        mine = (packet.get("meta") or {}).get(PACKET_KEY)
        if not isinstance(mine, dict) or mine.get("ask") or not isinstance(mine.get("id"), int):
            return ""
        task = self._service.store.task(int(mine["id"]))
        if task is None:
            return ""
        state, n, m = task["state"], int(packet["id"]), int(task.get("packet_id") or 0)
        if state in ("ready", "executing"):
            return "" if m == n else AGAIN_NEWER.format(task=task["id"], n=n, m=m)
        if state in ("open", "preparing"):
            mark = (task.get("fields") or {}).get(AGAIN_KEY) or {}
            why = AGAIN_WHY.get(str(mark.get("why") or "") if isinstance(mark, dict) else "", "")
            return AGAIN_STOP.format(task=task["id"], why=f"（{why}）" if why else "")
        if state in ("waiting_admin", "waiting_creator"):
            missing = "、".join(GAP_WORDS[g["name"]] for g in task.get("gaps") or []
                               if isinstance(g, dict) and g.get("name") in GAP_WORDS)
            return AGAIN_GAP_STOP.format(task=task["id"], what=f"还差{missing}" if missing else "还没好", n=n)
        return AGAIN_ENDED_STOP.format(task=task["id"], n=n)

    def execute_stop(self, packet: dict) -> str:
        """``stop_text`` for an approval (PrmService ``_approve_execute``: the console's 批准并执行 / 改了再执行, WeChat's
        「执行」): a refusal while it is prepared again is noted on the mark (``tried``: its result is told then)."""
        why = self.stop_text(packet)
        if not why:
            return ""
        try:
            task_id = int(((packet.get("meta") or {}).get(PACKET_KEY) or {}).get("id"))
            with self._lock:
                task = self._service.store.task(task_id)
                fields = dict((task or {}).get("fields") or {})
                mark = fields.get(AGAIN_KEY)
                if isinstance(mark, dict) and not mark.get("tried"):
                    fields[AGAIN_KEY] = {**mark, "tried": True}
                    self._service.store.update_task(task_id, self._clock(), fields=fields)
        except Exception:
            logger.exception("PRM: 「做事」: a refused approval could not be noted")
        logger.info("PRM: 「做事」: packet %d not approved: its task is prepared again or waits", packet["id"])
        return why

    def _again_late(self, now: float) -> None:
        """A preparation asked for while the task's order waits that has no result AGAIN_WAIT_SEC later (the worker
        down, paused, failing): the admin is told once (AGAIN_LATE); the order stays as it is, not runnable."""
        late = []
        with self._lock:
            for task in self._service.store.tasks(("open", "preparing"), kind="sample_order", limit=50):
                fields = dict(task.get("fields") or {})
                mark = fields.get(AGAIN_KEY)
                if (not isinstance(mark, dict) or mark.get("told")
                        or now - float(mark.get("at") or now) < AGAIN_WAIT_SEC):
                    continue
                if self._waiting_draft(task) != int(mark.get("packet") or 0):
                    continue
                fields[AGAIN_KEY] = {**mark, "told": now}
                self._service.store.update_task(task["id"], now, fields=fields)
                late.append((task, int(mark["packet"]), int((now - float(mark["at"])) // 60)))
        for task, n, minutes in late:
            self._tell(f"task:{task['id']}:again:{n}", AGAIN_LATE.format(trial=self._trial(), task=task["id"], n=n,
                                                                          minutes=minutes))

    # ── the sweep (PrmService.tick) ───────────────────────────────────────

    def sweep(self, now: Optional[float] = None) -> None:
        """One round when due (ROUND_SEC): the jobs nobody answered cancelled; then (not while paused) one spot of the
        deal whose newest unjudged line is SETTLE_SEC old, one preparation of a task due, the tasks the prepared drafts
        moved on (``_follow``), the ones waiting too long ended.  Never raises."""
        if not self.on:
            return
        now = self._clock() if now is None else now
        if self._last and now - self._last < ROUND_SEC:
            return
        self._last = now
        try:
            self._look_again(now)                      # (a picture not here looked for again by its name, 2026-12-05)
            self._open_lost(now)                       # (PRM_OPEN_PICTURES: the pictures not here, opened first, 12-04)
            with self._lock:
                state = self._load()
                expired = self._expire(state, now)
                for key in [k for k, e in state["deals"].items()
                            if all(now - float(x.get("heard") or 0) >= LINES_SEC for x in e.get("lines") or [])]:
                    del state["deals"][key]            # (nothing of hers left to judge or to open a task with)
                self._wake_accounts(state, now)
                if now >= float(state.get("pause") or 0):
                    if state.get("spot") is None:
                        self._queue_spot(state, now)
                    if state.get("prep") is None:
                        self._queue_prepare(state, now)
                self._save()
            for task_id, why in expired:               # (a preparation a worker took that ran out: counted, 2026-12-01)
                self._prep_failed(task_id, why, now)
            self._follow(now)
            self._end_waiting(now)
            self._again_late(now)                      # (a preparation again with no result: told once, 2026-12-01)
            self._pictures_due(now)                    # (a notice's pictures WeChat did not take: again when due)
        except Exception:
            logger.exception("PRM: 「做事」: the round failed; again in %d s", ROUND_SEC)
        self.words.sweep(now)                          # (PRM_TASK_WORDS: an understanding nobody answered; never raises)

    # ── look again by name (2026-12-05, LOOK_WHY's comment) ───────────────

    def _look_again(self, now: float) -> None:
        """The pictures not on this PC of the task due to be prepared next (at most once in LOOK_DUE_GAP), and every
        LOOK_EVERY those of the tasks waiting for the admin over her pictures (``_lookable``), looked for by the names
        their messages give their files (``_here``: a file look-up, never the window), LOOK_MAX looks a round, here on
        PRM's sender thread outside every lock.  One found is fetched as 「任务 T 好了」 fetches it and written on its line
        (``_found``).  Never raises."""
        store = self._service.store
        try:
            looks = []
            due = self._next_due(now)
            if due is not None and now - self._due_looked.get(due["id"], -LOOK_DUE_GAP - 1.0) >= LOOK_DUE_GAP:
                self._due_looked = {k: v for k, v in self._due_looked.items() if now - v < LOOK_DUE_GAP}
                self._due_looked[due["id"]] = now
                looks.append((due, False))
            if now - self._looked >= LOOK_EVERY:
                self._looked = now
                looks += [(t, True) for t in store.tasks(("waiting_admin",), kind="sample_order", limit=50)
                          if any(isinstance(g, dict) and g.get("name") in LOOK_GAPS for g in t.get("gaps") or [])]
            left, seen = LOOK_MAX, set()
            for task, waiting in looks:
                if left <= 0 or task["id"] in seen:
                    continue
                seen.add(task["id"])
                found = set()
                for x in self._lookable(task, now, waiting):
                    if left <= 0:
                        break
                    left -= 1
                    if self._here(x["msg"]):
                        found.add(int(x.get("n") or 0))
                if found:
                    self._found(task, found, now, waiting)
                # (a record's pictures the boss forwarded privately: RECORD_LOOK_WHY's comment, 2026-12-07)
                left = self._look_kept(task, now, waiting, left)
        except Exception:
            logger.exception("PRM: 「做事」: looking again for the pictures not on this PC failed; again later")

    # ── 取图排队 (PRM_PICTURE_FETCH, src/prm/picture_fetch.py, 2026-12-08) ────────────────────────────────────

    def look_now(self) -> None:
        """A queued picture's file came: the next round looks by name and at a record's kept pictures at once (``_look_
        again`` / ``_look_kept``, their bounds as ever), so the task that waits for it moves through its own paths
        (``_found`` / ``_found_kept``: prepared again, its one notice).  Any thread; only timers are reset."""
        self._last = 0.0
        self._looked = 0.0
        self._due_looked = {}
        self._kept_looked = {}

    def wanted_pictures(self) -> set:
        """``{(chat, message id)}`` of the pictures a live task waits for: her lines' pictures not on this PC that the
        task looks for by name (``_openable``), a boss's record kept to look for again (``task_pictures_kept``'s, BossDm
        ``kept_records``).  The fetch queue's order.  Quiet, never raises."""
        out: set = set()
        try:
            states = tuple(s for s in LIVE if s != "executing")
            for task in self._service.store.tasks(states, kind="sample_order", limit=100):
                for x in task.get("lines") or []:
                    if self._openable(x):
                        out.add((str(x["msg"].get("chat_id") or ""), str(x["msg"].get("message_id") or "")))
            kept = getattr(getattr(self._service, "boss_dm", None), "kept_records", None)
            if callable(kept):
                out |= set(kept())
        except Exception:
            logger.warning("PRM: 「做事」: the pictures the tasks wait for could not be said", exc_info=True)
        return out

    def _kept_lookable(self, task: dict, now: float) -> list:
        """The task's record lines whose pictures not on this PC are kept to be looked for again (a boss's line, given to
        its preparations, written less than LOOK_SEC ago, ``PrmService.task_pictures_kept`` says how many): ``[(line,
        count)]``.  Quiet."""
        kept = getattr(self._service, "task_pictures_kept", None)
        if not callable(kept):
            return []
        out = []
        for x in task.get("lines") or []:
            if (x.get("who") != "boss" or not int(x.get("lost") or 0)
                    or float(x.get("at") or 0) < float(task.get("window_from") or 0)
                    or now - float(x.get("at") or 0) >= LOOK_SEC):
                continue
            try:
                count = int(kept(task, x) or 0)
            except Exception:
                count = 0
            if count:
                out.append((x, count))
        return out

    def _look_kept(self, task: dict, now: float, waiting: bool, left: int) -> int:
        """A task's record pictures looked for again (``_kept_lookable``), at most once in KEPT_EVERY for it, each line
        counting its pictures (at least one) against ``left``; the ones found written on their lines (``_found_kept``).
        Returns what is left of LOOK_MAX."""
        if left <= 0 or now - self._kept_looked.get(task["id"], -KEPT_EVERY - 1.0) < KEPT_EVERY:
            return left
        lines = self._kept_lookable(task, now)
        if not lines:
            return left
        self._kept_looked = {k: v for k, v in self._kept_looked.items() if now - v < KEPT_EVERY}
        self._kept_looked[task["id"]] = now
        again = getattr(self._service, "task_pictures_again", None)
        got: dict = {}
        for x, count in lines:
            if left <= 0:
                break
            left -= max(1, min(count, LOOK_MAX))
            try:
                with ledger_steps.during(ledger_steps.KEPT_LOOK):     # (图片台账: its looks, 2026-12-08)
                    res = again(task, x, now) if callable(again) else None
            except Exception:
                logger.exception("PRM: 「做事」: the record pictures of task %d could not be looked for again", task["id"])
                res = None
            if res:
                got[int(x.get("n") or 0)] = res
        if got:
            self._found_kept(task, got, now, waiting)
        return left

    def _found_kept(self, task: dict, got: dict, now: float, waiting: bool) -> None:
        """Record pictures found (``got``: {line n: (files, words)}, ``task_pictures_again``'s) written on their lines as
        「任务 T 好了」 writes them (``_apply_kept``); a task waiting for the admin prepares again by itself, as ``_found``."""
        store = self._service.store
        again = False
        with self._lock:
            fresh = store.task(task["id"])
            if fresh is None or fresh["state"] not in LIVE or fresh["state"] == "executing":
                return
            lines = fresh["lines"]
            count = 0
            for x in lines:
                one = got.get(int(x.get("n") or 0))
                if one is not None and int(x.get("lost") or 0):
                    count += self._apply_kept(x, one)
            again = waiting and fresh["state"] == "waiting_admin" and count > 0
            if again:
                state = self._load()
                fields = self._again_fields(fresh, fresh.get("fields") or {}, "found", now)
                self._cancel_prep(state, fresh["id"], now)
                store.update_task(fresh["id"], now, lines=lines, state="open",
                                  fields={**fields, "gen": int(fields.get("gen") or 0) + 1})
                self._set_due(state, fresh["id"], now)
                self._save()
            else:
                store.update_task(fresh["id"], now, lines=lines)
        if again:
            store.add_event(task["deal_id"], task["party_id"], "task_line", {"task": task["id"], "found": count},
                            actor="system", now=now)
        logger.info("PRM: 「做事」: task %d: %d picture(s) of a 聊天记录 are on this PC now (looked for by themselves)%s",
                    task["id"], count, "; prepared again" if again else "")

    def _next_due(self, now: float) -> Optional[dict]:
        """The task ``_queue_prepare`` would prepare now (none while paused or while a preparation is in flight)."""
        with self._lock:
            state = self._load()
            if now < float(state.get("pause") or 0) or state.get("prep") is not None:
                return None
            due = sorted((t, int(k)) for k, t in state["due"].items() if t <= now)
        for _, task_id in due:
            task = self._service.store.task(task_id)
            if (task is not None and task["kind"] in PREPARED
                    and task["state"] in ("open", "preparing", "waiting_admin", "waiting_creator", "ready")):
                return task
        return None

    def _lookable(self, task: dict, now: float, waiting: bool = False) -> list:
        """The task's lines whose picture is looked for again by its name: not on this PC and named (``_openable``), given
        to its preparations (``window_from``), written less than LOOK_SEC ago; ``waiting`` (the task waits for the
        admin): not one whose pictures he answered for already (a code, a candidate, 「去掉」)."""
        given: set = set()
        if waiting:
            answered = (task.get("fields") or {}).get("answered") or {}
            for key in ("codes", "styles"):
                given |= {str(k) for k in (answered.get(key) if isinstance(answered.get(key), dict) else {})}
            given |= {str(k) for k in (answered.get("drop") if isinstance(answered.get("drop"), list) else [])}
        return [x for x in task.get("lines") or [] if self._openable(x)
                and float(x.get("at") or 0) >= float(task.get("window_from") or 0)
                and now - float(x.get("at") or 0) < LOOK_SEC
                and not (given and x.get("pics") and all(str(p) in given for p in x["pics"]))]

    def _watched(self, task: dict) -> set:
        """The numbers of the task's pictures the bot looks for again by itself while it waits for the admin (LOOK_WHY)."""
        try:
            return {p for x in self._lookable(task, self._clock(), True) for p in x.get("pics") or []}
        except Exception:
            return set()

    def _watched_kept(self, task: dict) -> set:
        """The numbers of the task's record pictures the bot looks for again by itself (RECORD_LOOK_WHY)."""
        try:
            return {p for x, _ in self._kept_lookable(task, self._clock()) for p in x.get("pics") or []}
        except Exception:
            return set()

    def _here(self, msg: dict) -> bool:
        """Is the full picture this kept message names on this PC now (media ``find_named_image_path``: by its name
        only, never its thumbnail, never another picture by its time; quietly)?  图片台账 (2026-12-08): the look written
        (TASK_LOOK)."""
        from ..relay.attachments import picture_lookup
        from ..wechat import media
        try:
            with media.quietly():
                path = media.find_named_image_path(picture_lookup(getattr(self._service, "_config", None)), msg)
        except Exception:
            logger.warning("PRM: 「做事」: a picture could not be looked for by its name", exc_info=True)
            return False
        ledger = getattr(self._service, "picture_ledger", None)
        if ledger is not None:
            ledger.note(str(msg.get("chat_id") or ""), str(msg.get("message_id") or ""), step=ledger_steps.TASK_LOOK,
                        path=path or "", written=msg.get("timestamp"))
        return bool(path)

    def _found(self, task: dict, found: set, now: float, waiting: bool) -> None:
        """The pictures of these lines (``found``) are on this PC now: fetched as 「任务 T 好了」 fetches them (outside
        ``_lock``: copied, their words read) and written on their lines under it (``_apply_fetched``: their numbers
        stay).  A task waiting for the admin (``waiting``) then prepares again by itself (``_wake_accounts``' way: its
        preparation's result is the one notice, said only when it changed); one due to be prepared is just given them."""
        store = self._service.store
        with ledger_steps.during(ledger_steps.TASK_LOOK):
            fetched = self._fetch_again(task, now, only=found)
        if not fetched:
            return
        again = False
        with self._lock:
            fresh = store.task(task["id"])
            if fresh is None or fresh["state"] not in LIVE or fresh["state"] == "executing":
                return
            lines = fresh["lines"]
            self._apply_fetched(lines, fetched)
            again = waiting and fresh["state"] == "waiting_admin"
            if again:
                state = self._load()
                fields = self._again_fields(fresh, fresh.get("fields") or {}, "found", now)
                self._cancel_prep(state, fresh["id"], now)
                store.update_task(fresh["id"], now, lines=lines, state="open",
                                  fields={**fields, "gen": int(fields.get("gen") or 0) + 1})
                self._set_due(state, fresh["id"], now)
                self._save()
            else:
                store.update_task(fresh["id"], now, lines=lines)
        if again:
            store.add_event(task["deal_id"], task["party_id"], "task_line", {"task": task["id"], "found": len(fetched)},
                            actor="system", now=now)
        logger.info("PRM: 「做事」: task %d: %d picture(s) not on this PC are here now (looked for by name)%s", task["id"],
                    len(fetched), "; prepared again" if again else "")

    @staticmethod
    def _openable(x: dict) -> bool:
        """A line of theirs whose picture did not reach this PC and whose message names its file (MSG_KEPT)."""
        msg = x.get("msg")
        return (x.get("who") != "us" and not x.get("files") and int(x.get("lost") or 0) > 0 and isinstance(msg, dict)
                and bool(msg.get("media_names")) and attachment_kind(msg) == "image")

    def _open_lost(self, now: float) -> None:
        """PRM_OPEN_PICTURES on (2026-12-04): the pictures of the task due to be prepared next that did not reach this PC
        are opened in the WeChat window first, here on PRM's sender thread outside every lock (her side's picture in a
        watched group comes in on the WCDB poll thread, where no window chore may run: its opening was dropped there,
        and the admin was asked to open it by hand), through the opening the drafts use (``PrmService._held_of``:
        PictureOpening.picture, its chats, its limits, the window lock: never while a reply is typed), then written on
        their lines as 「任务 T 好了」 writes them (``_fetch_again``, ``_apply_fetched``).  One picture a round (the
        opening's GAP_SEC between two): while more wait, the task's preparation waits too, OPEN_HOLD_SEC at most.  Each
        line is tried once by these rounds (PictureOpening keeps its own tries too); one whose file did not come stays a
        picture not on this PC, its preparation told so (``tried``).  Review 2026-12-04 (L1): only a real try counts (the
        opening allowed, or tried enough already); one the hour's cap (PER_HOUR) or the gap refused is not tried, the
        preparation goes on without waiting for the cap, and a later preparation of the task tries it again.
        The sender thread this holds, a round at most (PRM's tick: this is ``tasks.sweep``, before ``send_approved`` in
        the same tick, so an approved reply waits for one picture's opening at most, never two): the usual wait
        (FIRST_WAIT_SEC, 3 s), the chat opened and settled (chat_chores SETTLE_SEC 2 s plus the clicks and the window
        lock), the file waited for (FILE_WAIT_SEC 12 s, the viewer looked at 2 s more), the words read (picture_text
        PICTURE_SEC 8 s): about 30 s in the worst case.  Off: nothing.  Never raises."""
        from .open_pictures import GAP_WHY, HOUR_WHY, QUEUED_WHY
        svc = self._service
        opener = getattr(svc, "open_pictures", None)
        if opener is None or getattr(opener, "on", False) is not True or not callable(getattr(svc, "_held_of", None)):
            return
        try:
            with self._lock:
                state = self._load()
                if now < float(state.get("pause") or 0) or state.get("prep") is not None:
                    return
                due = sorted((t, int(k)) for k, t in state["due"].items() if t <= now)
            if not due:
                return
            task_id = due[0][1]
            task = svc.store.task(task_id)
            if task is None or task["state"] not in LIVE or task["kind"] not in PREPARED:
                return
            todo = [x for x in task["lines"] if self._openable(x) and (task_id, int(x.get("n") or 0)) not in self._opened
                    and float(x.get("at") or 0) >= float(task.get("window_from") or 0)]   # (the preparation's lines)
            # (取图排队, fix round 2026-12-08: the admin is never told 「没到这台电脑上」 before the queue had its first window
            # attempt at a picture the task needs: a boss's record kept for it, or her picture whose first attempt is
            # under way on another thread; the preparation waits for it, OPEN_HOLD_SEC at most, as for an opening here)
            fetch = getattr(svc, "picture_fetch", None)
            first_pending = getattr(fetch, "first_pending", None) if getattr(fetch, "on", False) else None
            kept = getattr(getattr(svc, "boss_dm", None), "kept_refs", None)
            records = (callable(first_pending) and callable(kept)
                       and any(first_pending(("record", c, m)) for c, m in kept(int(task["deal_id"]))))
            if not todo:
                since = self._hold.setdefault(task_id, now) if records else now
                if records and now - since < OPEN_HOLD_SEC:
                    self._hold_due(task_id, now)       # (the queue's first opening of the record: its turn comes)
                    return
                self._hold.pop(task_id, None)
                return
            since = self._hold.setdefault(task_id, now)
            first = todo[0]
            msg = first["msg"]
            refused = opener.picture_refusal(str(msg.get("chat_id") or ""), str(msg.get("message_id") or ""))
            if refused == GAP_WHY and now - since < OPEN_HOLD_SEC:
                self._hold_due(task_id, now)           # (another opening a moment ago: its turn next round)
                return
            pending = callable(first_pending) and first_pending(("picture", str(msg.get("chat_id") or ""),
                                                                 str(msg.get("message_id") or "")))
            if refused == QUEUED_WHY and (pending or records) and now - since < OPEN_HOLD_SEC:
                self._hold_due(task_id, now)           # (the queue's first window attempt still to come: it waits)
                return
            if refused in (GAP_WHY, HOUR_WHY, QUEUED_WHY):
                # (no opening now, no try: prepared as it is; a later preparation of the task tries it again, L1; 取图排队
                # has it: its own window attempts, the task moved when it comes: ``look_now``; one it opened already is
                # told so, as one opened here is)
                if refused == QUEUED_WHY and opener.window_opened(str(msg.get("chat_id") or ""),
                                                                  str(msg.get("message_id") or "")):
                    self._tried.add((int(task_id), int(first.get("n") or 0)))
                self._hold.pop(task_id, None)
                logger.info("PRM: 「做事」: task %d: a picture not on this PC is not opened before its preparation "
                            "(%s); tried again later", task_id, refused)
                return
            n = int(first.get("n") or 0)
            self._opened.add((task_id, n))             # (a real try: the opening allowed, or tried enough already)
            with ledger_steps.during(ledger_steps.LOOK):              # (图片台账: its look before the opening)
                fetched = self._fetch_again(task, now, window=True, only={n})
            with self._lock:
                task = svc.store.task(task_id)
                if task is not None and task["state"] in LIVE and fetched:
                    lines = task["lines"]
                    self._apply_fetched(lines, fetched)
                    svc.store.update_task(task_id, now, lines=lines)
            logger.info("PRM: 「做事」: task %d: a picture not on this PC opened in the window before its preparation: %s",
                        task_id, "its file came" if fetched else "no file (see the 窗口里点开图 lines above)")
            if len(todo) > 1 and now - since < OPEN_HOLD_SEC:
                self._hold_due(task_id, now)           # (the next one next round; the preparation waits for it)
            else:
                self._hold.pop(task_id, None)
        except Exception:
            logger.exception("PRM: 「做事」: the pictures not on this PC could not be opened; the preparation goes on")

    def _hold_due(self, task_id: int, now: float) -> None:
        """The task's preparation one round later (``_open_lost``: an opening still to come)."""
        with self._lock:
            state = self._load()
            key = str(int(task_id))
            if key in state["due"]:
                state["due"][key] = max(float(state["due"][key]), now + ROUND_SEC)
                self._save()

    def _expire(self, state: dict, now: float) -> list:
        """The task jobs nobody answered, cancelled: a spot WAIT_SEC after it was queued; a preparation WAIT_SEC after it
        was queued while no worker took it (queued again RETRY_SEC later, no attempt: the worker is away), and one a
        worker took once it ran PREP_MAX_SEC (2026-12-01: its heartbeats keep it, the relay calls it lost without them):
        returned as ``[(task id, why)]`` for ``_prep_failed`` (outside ``_lock``)."""
        out = []
        for key, retry in (("spot", False), ("prep", True)):
            job = state.get(key)
            taken = self._taken_at(job) if retry and job else None
            if taken is not None and now - taken < PREP_MAX_SEC:
                continue                               # (a worker on it, still in time)
            if job and now - float(job.get("at") or now) >= WAIT_SEC:
                try:
                    self._service._relay.store.cancel(int(job["id"]), now)
                except Exception:
                    logger.exception("PRM: 「做事」: job #%s could not be cancelled", job.get("id"))
                try:                                   # (cancelled while queued: no answer will come: ``_forget``)
                    self._service._relay.store.replace_meta(int(job["id"]), {
                        "op": SPOT_OP if key == "spot" else PREPARE_OP, "summary": {"cancelled": True}})
                except Exception:
                    logger.exception("PRM: 「做事」: what job #%s held could not be cut", job.get("id"))
                state[key] = None
                if retry and job.get("task") and taken is not None:
                    out.append((int(job["task"]), EXPIRED_WHY.format(minutes=int((now - taken) // 60))))
                elif retry and job.get("task"):
                    state["due"][str(job["task"])] = now + RETRY_SEC
                logger.warning("PRM: 「做事」: job #%s had no answer in %d s; cancelled", job.get("id"),
                               int(now - float(job.get("at") or now)))
        return out

    def _taken_at(self, job: dict) -> Optional[float]:
        """When a worker took a task job (the relay's ``claimed_at``), None while nobody has (or not known)."""
        try:
            row = self._service._relay.store.get(int(job["id"]))
        except Exception:
            return None
        if not row or row.get("status") == "pending" or not row.get("claimed_at"):
            return None
        return float(row["claimed_at"])

    def _prep_failed(self, task_id: int, why: str, now: float) -> None:
        """A preparation that failed, was lost or ran out (2026-12-01: counted; an expired one was not, and the task was
        prepared again for ever): another one RETRY_SEC later, or, after MAX_ATTEMPTS in a row, the task waits for a
        person (``_stuck``)."""
        store = self._service.store
        task = store.task(int(task_id))
        if task is None or task["state"] not in LIVE:
            return
        attempts = int(task["attempts"]) + 1
        if attempts >= MAX_ATTEMPTS:
            self._stuck(task, attempts, why, now)
            return
        store.update_task(task["id"], now, attempts=attempts, state="open")
        with self._lock:
            self._load()["due"][str(task["id"])] = now + RETRY_SEC
            self._save()

    def _stuck(self, task: dict, attempts: int, why: str, now: float) -> None:
        """MAX_ATTEMPTS preparations in a row failed: the task waits for a person (``waiting_admin``, never queued again
        by itself: END_SEC ends it as any waiting one), the admin told once: 「任务 T 准备了 N 次都没成：…」 and how to go
        on (「任务 T 好了」 prepares it again, 「任务 T 不办」)."""
        store = self._service.store
        store.update_task(task["id"], now, attempts=attempts, state="waiting_admin")
        with self._lock:
            self._load()["due"].pop(str(task["id"]), None)
            self._save()
        n = task["id"]
        why = " ".join(str(why or "").split())[:60] or "没说原因"
        text = _lines(STUCK_HEAD.format(trial=self._trial(), task=n, n=attempts, why=why), [self._asked_point(task)],
                      [f"回「任务 {n} 好了」：再准备一次", f"回「任务 {n} 不办」：这件事不办了，她那边请直接在微信里回"])
        if self._tell_once(task, "stuck", text, now):
            store.update_task(task["id"], now, notice_at=now)
        logger.warning("PRM: 「做事」: task %d: %d preparations failed in a row; it waits for a person", n, attempts)

    def _wake_accounts(self, state: dict, now: float) -> None:
        """A task waiting for her account (the ``account`` gap) is prepared again once her deal knows an account of hers
        its last preparation did not have (``_known``: a creator link PRM_ACCOUNT_FIND's 「是这个号 N」 or the console
        made, the 达人名单, a verified order, PRM_BOSS_PREMISE's accounts), from wherever it came: one round in WAKE_SEC,
        under ``_lock``.  2026-11-27: the admin confirmed the account PRM_ACCOUNT_FIND found and the task did nothing
        until he typed it again for the task.  Its preparation's answer is the one notice."""
        if self._woke and now - self._woke < WAKE_SEC:
            return
        self._woke = now
        store = self._service.store
        for task in store.tasks(("waiting_admin",), kind="sample_order", limit=50):
            if not self._waits_account(task):
                continue
            deal, party = store.deal(task["deal_id"]), store.party(task["party_id"]) or {}
            if deal is None or not party:
                continue
            known = self._known(self._deal_accounts(deal, party), *self._told_accounts(task))
            seen = (task.get("fields") or {}).get("known")
            if not known or (isinstance(seen, list) and not set(known) - set(seen)):
                continue
            self._set_due(state, task["id"], now)
            woke = self._again_fields(task, self._forget_given(task["fields"] or {}), "known", now)
            self._cancel_prep(state, task["id"], now)
            store.update_task(task["id"], now, state="open", fields={**woke, "gen": int(woke.get("gen") or 0) + 1})
            store.add_event(task["deal_id"], task["party_id"], "task_line", {"task": task["id"], "account": "known"},
                            actor="system", now=now)
            logger.info("PRM: 「做事」: task %d: an account of hers is known now; prepared again", task["id"])

    @staticmethod
    def _forget_given(fields: dict) -> dict:
        """``fields`` without the number the admin gave for her account when its last look-up did not settle it (none or
        several found, never one that stopped at a wall or a login: ``account_how`` admin): an account of hers that comes
        later (from elsewhere, or typed by her) is then what the next preparation tries; the worker would try the admin's
        number first and stop there (review 2026-11-27)."""
        answered = fields.get("answered") if isinstance(fields.get("answered"), dict) else {}
        if not answered.get("account") or fields.get("account_how") != "admin" or fields.get("find_stopped"):
            return fields
        return {**fields, "answered": {k: v for k, v in answered.items()
                                       if k not in ("account", "account_at", "account_seq")}}

    @staticmethod
    def _known(deal_accounts: list, premise: list, card: Optional[list] = None) -> list:
        """What a preparation is told of her accounts (``meta.deal_accounts``, ``meta.premise_accounts``, PRM_ACCOUNT_CARD's
        ``meta.card_accounts``) as short hashes, each once, sorted: kept on the task (``fields.known``) to see a new one
        come (never an account as it is)."""
        keys = [f"{a.get('platform')}:{str(a.get('account') or '').casefold()}:{a.get('uid') or ''}"
                for a in deal_accounts or [] if isinstance(a, dict)]
        keys += [f"premise:{a.get('kind')}:{str(a.get('no') or '').casefold()}" for a in premise or []
                 if isinstance(a, dict)]
        keys += [f"card:{a.get('platform')}:{str(a.get('no') or '').casefold()}:{a.get('uid') or ''}" for a in card or []
                 if isinstance(a, dict)]
        return sorted({hashlib.sha1(k.encode("utf-8")).hexdigest()[:12] for k in keys})

    def _told_accounts(self, task: dict) -> tuple:
        """``(premise, card)``: what a preparation of the task is told of her accounts besides the trusted ones.  The
        switch PRM_ACCOUNT_CARD off: PRM_BOSS_PREMISE's (``_premise_accounts``), no card.  On: her card's usable
        entries in its order (``card_use``: a boss's forwarded accounts are on it), and no premise list of its own (an
        entry of a platform in conflict is no number to check)."""
        card = card_use.entries(self._service, task["party_id"])
        if card is None:
            return self._premise_accounts(task["deal_id"]), None
        return [], card_use.job_accounts(card_use.usable(card))

    def _premise_accounts(self, deal_id) -> list:
        """PRM_BOSS_PREMISE on: her accounts named in what a boss forwarded and not known from a verified source
        (``PrmService._premise_told``), ``[{"kind": "xhs" | "douyin" | "uid", "no"}]``: the worker checks them in 聚水潭
        as numbers typed in the chat (a picture's may be misread).  [] when off or none."""
        svc = self._service
        if not getattr(svc, "_premise_on", False):
            return []
        try:
            told = svc._premise_told(int(deal_id))
        except Exception:
            logger.exception("PRM: 「做事」: the accounts a boss forwarded for deal %s could not be read", deal_id)
            return []
        return [{"kind": a["kind"], "no": str(a["no"])} for a in told
                if isinstance(a, dict) and a.get("kind") in ("xhs", "douyin", "uid") and a.get("no")][:3]

    def _queue_spot(self, state: dict, now: float) -> None:
        best = None
        for deal_id, entry in state["deals"].items():
            if float(entry.get("wait") or 0) > now:
                continue                               # (its last judgement failed: again a little later, ``_again``)
            lines = entry.get("lines") or []
            fresh = [x for x in lines if not x.get("spotted")]
            for x in fresh:
                if now - float(x.get("heard") or 0) > SPOT_STALE_SEC:
                    x["spotted"] = True                # (too old to judge: a worker was away)
                if x.get(PLAN_MARK) and now - float(x.get("heard") or 0) >= PLAN_HOLD_SEC:
                    x.pop(PLAN_MARK, None)             # (大脑: held too long for the plan: judged as ever)
            fresh = [x for x in fresh if not x.get("spotted") and not x.get(PLAN_MARK)]
            if not fresh or now - max(float(x.get("heard") or 0) for x in fresh) < SETTLE_SEC:
                continue
            first = min(float(x.get("heard") or 0) for x in fresh)
            if best is None or first < best[0]:
                best = (first, deal_id, fresh)
        if best is None:
            return
        _, deal_id, fresh = best
        lines = state["deals"][deal_id]["lines"]
        start = min(float(x["at"]) for x in fresh)
        context = [x for x in lines if x.get("spotted") and start - CONTEXT_SEC <= float(x["at"]) < start
                   and x not in fresh][-CONTEXT_LINES:]
        sent = [{"at": x["at"], "who": x["who"], "text": x["text"], "new": x in fresh} for x in context + fresh]
        _, job_id = self._service._relay.submit(SPOT_CHAT, SPOT_CHAT, "认事", kind="prm",
                                                meta={"op": SPOT_OP, "lines": sent,
                                                      **({"brand": self._brand} if self._brand else {})},
                                                fresh=True, input_closed=True)
        state["spot"] = {"id": int(job_id), "deal": int(deal_id), "upto": max(int(x["n"]) for x in fresh), "at": now}
        logger.info("PRM: 「做事」: job #%d judges deal %s (%d new line(s), %d of context)", job_id, deal_id, len(fresh),
                    len(context))

    def _queue_prepare(self, state: dict, now: float) -> None:
        due = sorted((t, int(k)) for k, t in state["due"].items() if t <= now)
        for _, task_id in due:
            task = self._service.store.task(task_id)
            if task is None or task["state"] not in ("open", "preparing", "waiting_admin", "waiting_creator", "ready"):
                state["due"].pop(str(task_id), None)
                state.setdefault("batch", {}).pop(str(task_id), None)
                continue
            if task["kind"] not in PREPARED:
                state["due"].pop(str(task_id), None)
                state.setdefault("batch", {}).pop(str(task_id), None)
                continue
            task = self._drop_refused(task, now)      # (review 2026-12-05 M4: a refusal newer than his answer wins)
            meta, files = self._prepare_meta(task, now)
            _, job_id = self._service._relay.submit(PREPARE_CHAT, PREPARE_CHAT, f"准备任务 {task_id}", kind="prm",
                                                    meta=meta, files=tuple(tuple(f) for f in files), fresh=True,
                                                    input_closed=True)
            state["due"].pop(str(task_id), None)
            state.setdefault("batch", {}).pop(str(task_id), None)       # (the admin's answers settled: in this one)
            # (``gen``: the admin's answers it was given; one coming while it runs makes its result outdated, 12-01)
            state["prep"] = {"id": int(job_id), "task": task_id, "at": now,
                             "gen": int((task["fields"] or {}).get("gen") or 0)}
            # (what it was told of her accounts: a new one known later prepares it again, ``_wake_accounts``; the newest
            # line it was given: a judgement of lines no newer prepares nothing again, ``spotted``)
            fields = {**(task["fields"] or {}), "known": self._known(meta["deal_accounts"],
                                                                      meta.get("premise_accounts") or [],
                                                                      meta.get(card_use.KEY)),
                      "upto": max((int(x.get("n") or 0) for x in task["lines"]), default=0)}
            self._service.store.update_task(task_id, now, state="preparing", fields=fields)
            logger.info("PRM: 「做事」: job #%d prepares task %d (%d line(s), %d file(s))", job_id, task_id,
                        len(meta["lines"]), len(files))
            return

    def _refused_since(self, task: dict, answered: dict) -> list:
        """Review 2026-12-05 M4: the admin's answers about her account (``answered.account`` 「任务 T 小红书 号码」,
        ``answered.candidate`` 「任务 T 1」) that a refusal of that very account made AFTER the answer undoes: the card's
        ``rejected`` row (「号 名字 不对」, 「不是这个号 N」 of a number off a picture), 找平台号's 「不是这个号 N」, the
        console's 取消关联 (``creator_unlinked``).  第四次复查: which came last by the store's own order (``<key>_seq``,
        the refusal's ``seq``) when both have one, this PC's clock only as the fallback (it can be corrected
        backwards): an answer without its time (given before it was kept) loses to any refusal; a refusal without its
        time (made before) never undoes an answer that has one.  Never raises."""
        if not any(isinstance(answered.get(key), dict) for key in ANSWER_KEYS):
            return []
        try:
            from .account_find import refusals
            marks = refusals(self._service.store, int(task["party_id"]),
                             card=card_use.reader(self._service) is not None)
        except Exception:
            logger.exception("PRM: 「做事」: the refusals of task %s could not be read", task.get("id"))
            return []
        out = []
        for key in ANSWER_KEYS:
            value = answered.get(key)
            if not isinstance(value, dict):
                continue
            if key == "account":
                kind, no = str(value.get("kind") or ""), str(value.get("no") or "").strip().casefold()
                keys = [("uid", no)] if kind == "uid" else [("dy" if kind == "douyin" else "xhs", no)]
            else:
                platform = "xhs" if value.get("platform") == "XHS" else "dy"
                keys = [(platform, str(value.get("account") or "").strip().casefold()),
                        ("uid", str(value.get("uid") or "").strip().casefold())]
            found = [marks[k] for k in keys if k[1] and k in marks]
            if not found:
                continue
            given = answered.get(f"{key}_at")
            given = float(given) if isinstance(given, (int, float)) and not isinstance(given, bool) else None
            seq = answered.get(f"{key}_seq")
            seq = int(seq) if isinstance(seq, int) and not isinstance(seq, bool) else 0
            if any(self._newer(mark, given, seq) for mark in found):
                out.append(key)
        return out

    @staticmethod
    def _newer(mark: tuple, given: Optional[float], seq: int) -> bool:
        """Is this refusal (``(at, seq)``) newer than an answer given at ``given`` (``seq`` in the store's order)?"""
        at, mseq = mark
        if seq and mseq:
            return mseq > seq
        if given is None:
            return True
        return at is not None and at > given

    def _drop_refused(self, task: dict, now: float) -> dict:
        """(under ``_lock``) The task with the answers ``_refused_since`` says a later refusal undid dropped (kept so):
        the preparation goes back to her account's gap, never the account he refused since."""
        fields = dict(task.get("fields") or {})
        answered = dict(fields.get("answered") or {})
        gone = self._refused_since(task, answered)
        if not gone:
            return task
        for key in gone:
            for field in (key, f"{key}_at", f"{key}_seq"):
                answered.pop(field, None)
        fields["answered"] = answered
        self._service.store.update_task(task["id"], now, fields=fields)
        logger.info("PRM: 「做事」: task %d: the admin's answer about her account was refused since; dropped",
                    task["id"])
        return {**task, "fields": fields}

    def _prepare_meta(self, task: dict, now: float) -> tuple:
        svc, store = self._service, self._service.store
        deal = store.deal(task["deal_id"])
        party = store.party(task["party_id"]) or {}
        # (2026-12-01: every picture keeps the number it got when the task first had it, ``number_pictures``; a task row
        # of before has its numbers now, once, in order)
        numbered = number_pictures(task["lines"])
        if numbered != task["lines"]:
            store.update_task(task["id"], now, lines=numbered)
        fields = task["fields"] or {}
        lines, cut = kept_lines([x for x in numbered if float(x.get("at") or 0) >= float(task["window_from"])],
                                used=int(fields.get("upto") or 0))
        cut += int(fields.get("cut") or 0)
        # (2026-11-28: each line says how many of the job's files it brought, in their order: the worker pairs a picture
        # with its line's words, 「[图片]（图里的字：…）」; 2026-12-01: ``pictures`` says each picture's number and where it
        # is: one of the job's files (``file``, its place among them), past TASK_FILES (``left``), not on this PC (``lost``))
        files, brought, left, pictures = [], [], 0, []
        for i, x in enumerate(lines):
            n, k, pics = 0, 0, list(x.get("pics") or [])
            # (2026-12-03: a line of ours brings its picture only once she quoted it, marked ``ours``; the worker knows the
            # kb's 货盘 pictures itself)
            flags = {"ours": True} if x.get("who") == "us" else {}
            for f in (x.get("files") or []) if x.get("who") != "us" or x.get("quoted") else ():
                if not (isinstance(f, list) and len(f) == 3):
                    continue
                picture = str(f[0]).lower().endswith(PICTURE_SUFFIXES)
                if len(files) < TASK_FILES:
                    files.append(f)
                    n += 1
                    if picture and k < len(pics):
                        pictures.append({"no": pics[k], "line": i, "file": len(files) - 1, **flags})
                elif picture:
                    left += 1
                    if k < len(pics):
                        pictures.append({"no": pics[k], "line": i, "left": True, **flags})
                k += picture
            # (2026-12-04: one the bot opened in the window and whose file did not come: ``tried``, the notice says so)
            tried = {"tried": True} if (task["id"], int(x.get("n") or 0)) in self._tried else {}
            pictures += [{"no": p, "line": i, "lost": True, **flags, **tried} for p in pics[k:]]
            brought.append(n)
        # (a line that quotes a picture: the numbers of the pictures of the line it quotes, 2026-12-03)
        pics_of = {int(x.get("n") or 0): list(x.get("pics") or []) for x in numbered}
        context = svc._draft_context_meta(task["deal_id"])
        answered = fields.get("answered") or {}
        looked = fields.get("looked")
        meta = {"op": PREPARE_OP,
                "task": {"id": task["id"], "party": task["party_id"], "deal": task["deal_id"], "kind": task["kind"]},
                "lines": [{"at": x["at"], "who": x["who"], "text": x["text"], **({"files": n} if n else {}),
                           **({"quotes": pics_of[int(x["quote"])]} if pics_of.get(int(x.get("quote") or 0)) else {})}
                          for x, n in zip(lines, brought)],
                **({"left_out": left} if left else {}), **({"pictures": pictures} if pictures else {}),
                **({"cut": cut} if cut else {}),
                "lost": sum(int(x.get("lost") or 0) for x in lines),
                "deal_accounts": self._deal_accounts(deal, party), "names": self._names(deal, party),
                # (the times of his answers are the bot's own, review 2026-12-05 M4: the worker's meta as before)
                "answered": {k: v for k, v in answered.items()
                             if k not in {f"{a}_{w}" for a in ANSWER_KEYS for w in ("at", "seq")}},
                "same_address_ok": self._had_order(task["deal_id"]),
                "draft_context": context, **({"brand": self._brand} if self._brand else {}),
                **({"looked": looked} if isinstance(looked, dict) else {}),
                # (every letter each picture's candidates were offered under: the worker keeps them, 2026-12-01)
                **({"marks": fields["marks"]} if isinstance(fields.get("marks"), dict) and fields["marks"] else {})}
        creator = svc._creator_ids(task["deal_id"])
        if creator:
            meta["creator"] = creator
        # (PRM_ACCOUNT_FIND, 2026-12-04: her profile links the boss posted in her group, however long before this task's
        # window: their names searched first, a candidate whose UID is one of their ids is hers outright)
        boss_links = self._boss_links(task["deal_id"])
        if boss_links:
            meta["boss_links"] = boss_links
        refused = self._refused(task["deal_id"])
        if refused:                                    # (review of 0fc1231: 「不是这个号 N」 never comes back in a task)
            meta["refused"] = refused
            if isinstance(meta.get("looked"), dict):  # (第四次复查: nor in the question that stands, an older worker's)
                keys = {k.casefold() for k in refused.get("keys") or []}
                uids = {u.lower() for u in refused.get("uids") or []}
                meta["looked"] = {**meta["looked"], "candidates": [
                    c for c in meta["looked"].get("candidates") or [] if not isinstance(c, dict) or (
                        f"{c.get('platform')}:{c.get('account') or ''}".casefold() not in keys
                        and str(c.get("uid") or "").strip().lower() not in uids)]}
        premise, card = self._told_accounts(task)
        if premise:                                    # (PRM_BOSS_PREMISE: checked in 聚水潭 like a number she typed)
            meta["premise_accounts"] = premise
        if card:                                       # (PRM_ACCOUNT_CARD: her card's numbers, checked the same way
            meta[card_use.KEY] = card                  # after the ones typed in the task, before any name)
        if card_use.reader(svc) is not None:           # (PRM_ACCOUNT_CARD, 2026-12-04: the numbers no pattern settles
            meta[READ_KEY] = True                      # read in the task's lines; her last order's receiver)
            mine = self._her_names(task)
            if mine:                                   # (review 2026-12-04 N1: what ties a number read to her)
                meta["her_names"] = mine
            last = self._last_receiver(task, now)
            if last:
                meta["last_receiver"] = last
        records = self._boss_records(task)
        if records:                                    # (2026-12-04: a loan the boss forwarded to her group)
            meta["boss_records"] = records
        return meta, files

    def _her_names(self, task: dict) -> list:
        """PRM_ACCOUNT_CARD (review 2026-12-04 N1): the names she goes by as the card ties a number a model read to her
        (``AccountCard.her_name_list``), at most 12; [] when they cannot be read."""
        card = card_use.reader(self._service)
        try:
            names = getattr(card, "her_name_list", None) if card is not None else None
            return [str(n) for n in (names(int(task["party_id"])) if callable(names) else None) or []
                    if isinstance(n, str)][:12]
        except Exception:
            logger.exception("PRM: 「做事」: her names of party %s could not be read", task.get("party_id"))
            return []

    def _last_receiver(self, task: dict, now: float) -> Optional[dict]:
        """PRM_ACCOUNT_CARD (2026-12-04, 资料卡多记): the receiver of her newest order the bot made and 聚水潭 verified
        within RECEIVER_DAYS, as the bot still keeps it (the deal's 8.2 clean-up cuts it to province and city: then none),
        its phone her placeholder; None for none."""
        from . import platforms                        # (tasks is imported by platforms' users; no cycle at load)
        store = self._service.store
        tokens = store.tokens(int(task["party_id"]))
        best = None
        for deal in store.party_deals(int(task["party_id"])):
            for packet in store.deal_packets(deal["id"], tools=("jst.sample_order",), statuses=(SENT, APPROVED)):
                data = packet.get("platform") or {}
                action, execution = data.get("action") or {}, data.get("execution") or {}
                at = float(packet.get("decided_at") or packet.get("created_at") or 0)
                if execution.get("outcome") != platforms.VERIFIED or now - at > RECEIVER_DAYS * 86400:
                    continue
                receiver = action.get("receiver")
                if not isinstance(receiver, dict):
                    continue
                kept = {k: " ".join(str(receiver.get(k) or "").split()) for k in RECEIVER_KEYS}
                if (not all(kept.values()) or kept["phone"] not in tokens or "已清除" in kept["address"]
                        or (best is not None and best[0] >= at)):
                    continue
                best = (at, kept)
        return best[1] if best else None

    def _boss_records(self, task: dict) -> list:
        """The 聊天记录 a boss forwarded to her groups (the deal's ``group_line`` events of his: masked, his name as
        PRM_BOSS_CALL) from RECORDS_BACK_SEC before the task's lines on, when a line of the task is the boss's: the
        newest RECORDS_MAX, oldest first, each RECORD_CHARS at most (the worker tells a loan by them); [] else."""
        if not any(isinstance(x, dict) and x.get("who") == "boss" for x in task.get("lines") or []):
            return []
        try:
            events = self._service.store.events(int(task["deal_id"]), limit=60, kinds=("group_line",),
                                                since=float(task["window_from"]) - RECORDS_BACK_SEC)
        except Exception:
            logger.exception("PRM: 「做事」: the group lines of deal %s could not be read", task.get("deal_id"))
            return []
        out = []
        for ev in events:
            detail = ev.get("detail") or {}
            text = str(detail.get("text") or "")
            if detail.get("who") == "boss" and text.startswith(edge_text.RECORD_PREFIX):
                out.append(text[:RECORD_CHARS])
        return list(reversed(out[:RECORDS_MAX]))

    def _deal_accounts(self, deal: Optional[dict], party: dict) -> list:
        """The accounts her deal knows from a source the bot trusts (PrmService ``_verified_accounts``, the creator
        links with their UIDs): ``[{"platform": "XHS" | "DY", "account", "uid", "source"}]``."""
        if not deal or not party:
            return []
        out = []
        try:
            known = self._service._verified_accounts(deal, party)
        except Exception:
            logger.exception("PRM: 「做事」: the accounts of deal %s could not be read", deal.get("id"))
            known = {}
        links = self._service.store.creator_links(party["id"])
        for account in sorted(known.get("xhs") or ()):
            link = next((l for l in links if l.get("platform") == "xhs"
                         and str(l.get("account") or "").casefold() == account), {})
            # (review of 0fc1231: one a boss's link recorded by itself says so: its notice shows it, its undo is seen)
            by_link = link.get("source") == "boss_link"
            out.append({"platform": "XHS", "account": str(link.get("account") or account),
                        "uid": str(link.get("uid") or ""), "source": "boss_link" if by_link else "deal",
                        **({"nickname": str(link.get("nickname") or "")[:40]} if by_link and link.get("nickname")
                           else {})})
        uids = sorted(known.get("uid") or ())
        for account in sorted(known.get("douyin") or ()):
            link = next((l for l in links if l.get("platform") == "dy"
                         and str(l.get("account") or "").casefold() == account), {})
            out.append({"platform": "DY", "account": str(link.get("account") or account),
                        "uid": str(link.get("uid") if link.get("uid_source") != "buyin_im" else "") or
                        (uids[0] if uids else ""), "source": "deal"})
        if not any(a["platform"] == "DY" for a in out) and uids:
            out.append({"platform": "DY", "account": "", "uid": uids[0], "source": "deal"})
        # (第四次复查 2026-12-05 M4: an account the admin refused after it was linked is never handed on as hers)
        refused = self._refused_marks(int(party["id"]))
        return [a for a in out if not self._still_refused(a, refused, links)][:6]

    def _refused_marks(self, party_id: int) -> dict:
        """Her refusals as 「做事」 heeds them (``account_find.refusals``): her card's (its switch on), 找平台号's (its
        switch on), the console's 取消关联 (either on); {} when both are off, or they cannot be read."""
        card = card_use.reader(self._service) is not None
        finder = getattr(self._service, "account_find", None)
        find = bool(finder is not None and finder.on)
        if not (card or find):
            return {}
        try:
            from .account_find import refusals
            return refusals(self._service.store, int(party_id), card=card, find=find, console=True)
        except Exception:
            logger.exception("PRM: 「做事」: the refusals of party %s could not be read", party_id)
            return {}

    @staticmethod
    def _still_refused(account: dict, marks: dict, links: list) -> bool:
        """Is this account of hers refused (``marks``) and not linked again since (a link of it newer than the
        refusal: a person linked it after)?"""
        from .account_find import link_keys, refused_after
        platform = "xhs" if account.get("platform") == "XHS" else "dy"
        keys = [(platform, str(account.get("account") or "").strip().casefold()),
                ("uid", str(account.get("uid") or "").strip().casefold())]
        hits = [marks[k] for k in keys if k[1] and k in marks]
        if not hits:
            return False
        mine = [l for l in links if set(link_keys(l)) & {k for k in keys if k[1]}]
        return not any(all(not refused_after(m, l) for m in hits) for l in mine)

    def _names(self, deal: Optional[dict], party: dict) -> list:
        """The names she goes by for a look-up: her groups' names (BossGroups ``title_names``: since 2026-12-04 her
        nickname as the group's name writes it first), her 称呼."""
        out = []
        try:
            out += list(self._service.boss_groups.title_names(deal["id"])) if deal else []
        except Exception:
            logger.exception("PRM: 「做事」: the names of deal %s's groups could not be read", (deal or {}).get("id"))
        name = " ".join(str(party.get("name") or "").split())
        if name and name not in out and not name.startswith(("新好友", "群里的达人")):
            out.append(name)
        return [n for n in out if len(n) >= 2][:5]

    def _boss_links(self, deal_id) -> list:
        """PRM_ACCOUNT_FIND (2026-12-04): the profile links a boss posted in her group (``AccountFind.boss_links``:
        ``[{"name", "ids"}]``); [] when off, none, or they cannot be read."""
        finder = getattr(self._service, "account_find", None)
        if finder is None or not finder.on:
            return []
        try:
            return list(finder.boss_links(deal_id))
        except Exception:
            logger.exception("PRM: 「做事」: the boss's profile links of deal %s could not be read", deal_id)
            return []

    def _refused(self, deal_id) -> dict:
        """The accounts the admin said are not hers (``meta.refused``): PRM_ACCOUNT_FIND's 「不是这个号 N」 (review of
        0fc1231), PRM_ACCOUNT_CARD's rows he refused (「号 名字 不对」: ``rejected``, review 2026-12-04 L-b), the console's
        取消关联 (第四次复查 2026-12-05 M4), as ``{"keys": ["XHS:<号>", …], "uids": [...]}``; one a person linked again
        after he refused it is left out (``_refused_marks``, ``account_find.link_refused``); {} when both switches are
        off, none, or they cannot be read."""
        from .account_find import link_keys, refused_after
        try:
            deal = self._service.store.deal(int(deal_id)) or {}
            if not deal:
                return {}
            marks = self._refused_marks(int(deal["party_id"]))
            links = self._service.store.creator_links(int(deal["party_id"]))
        except Exception:
            logger.exception("PRM: 「做事」: the accounts refused for deal %s could not be read", deal_id)
            return {}
        keys, uids = [], []
        for (where, value), mark in marks.items():
            if any(not refused_after(mark, l) for l in links if (where, value) in link_keys(l)):
                continue                               # (linked again after the refusal: a person's newer word)
            if where == "uid":
                uids.append(value.lower())
            else:
                keys.append(f"{'XHS' if where == 'xhs' else 'DY'}:{value}")
        out = {k: list(dict.fromkeys(v))[-100:] for k, v in (("keys", keys), ("uids", uids)) if v}
        return out

    def _had_order(self, deal_id: int) -> bool:
        store = self._service.store
        if store.shipments(int(deal_id)):
            return True
        return any(r.get("deal_id") == int(deal_id) for r in store.hand_samples(limit=500))

    def _recent_order(self, deal_id: int, days: float, now: float) -> Optional[float]:
        """When an order of hers went out within ``days`` (a shipment of her deal, a hand-made order in it), else None."""
        store = self._service.store
        times = [float(s["created_at"]) for s in store.shipments(int(deal_id))]
        times += [float(r.get("sent_at") or r.get("applied_at") or 0) for r in store.hand_samples(limit=500)
                  if r.get("deal_id") == int(deal_id)]
        recent = [t for t in times if t and now - t <= days * 86400]
        return max(recent) if recent else None

    # ── the worker's answers (PrmService.on_result) ───────────────────────

    def on_result(self, job: dict, meta: dict) -> bool:
        status = job["status"]
        if status in ("pending", "running"):
            return True
        if self.on:
            try:
                if meta.get("op") == SPOT_OP:
                    self._on_spot(job, status)
                elif meta.get("op") == WORDS_OP:       # (PRM_TASK_WORDS: the admin's words understood)
                    self.words.on_result(job, status)
                else:
                    self._on_prepare(job, status, meta)
            except Exception:
                logger.exception("PRM: 「做事」: the answer of job #%s could not be used", job.get("id"))
        self._forget(job, meta)
        return True

    def _forget(self, job: dict, meta: dict) -> None:
        """A task job that ended keeps a summary only (as the 百应 inbox job and the 选款网站 pull do): the lines the bot
        sent the worker and what it answered (a receiver, her accounts) live in the bot's own state and the ``tasks``
        row, where the 8.2 clean-up of her deal reaches them; the relay's shared chats (SPOT_CHAT, PREPARE_CHAT) it never
        would.  A job that failed keeps its error (the worker's own words: no line of hers)."""
        try:
            store, op = self._service._relay.store, str(meta.get("op") or "")
            task = meta.get("task") if isinstance(meta.get("task"), dict) else {}
            lines = meta.get("lines") if isinstance(meta.get("lines"), list) else []
            store.replace_meta(int(job["id"]), {"op": op, "summary": {"lines": len(lines), **(
                {"task": task["id"]} if isinstance(task.get("id"), int) else {})}})
            if job.get("status") != "done":
                return
            try:
                answer = json.loads(job.get("result_text") or "")
            except ValueError:
                answer = None
            said: dict = {}
            if isinstance(answer, dict) and op == SPOT_OP:
                said = {"ok": answer.get("ok") is True,
                        "kinds": [str(t.get("kind"))[:20] for t in answer.get("tasks") or [] if isinstance(t, dict)][:8]}
            elif isinstance(answer, dict) and op == WORDS_OP:     # (the admin's words: never kept here, only counts)
                said = {"ok": answer.get("ok") is True,
                        "verbs": [str(c.get("verb"))[:10] for c in answer.get("changes") or [] if isinstance(c, dict)][:12],
                        "unclear": len(answer.get("unclear") or []) if isinstance(answer.get("unclear"), list) else 0}
            elif isinstance(answer, dict):
                draft = answer.get("draft") if isinstance(answer.get("draft"), dict) else {}
                block = draft.get("platform") if isinstance(draft.get("platform"), dict) else {}
                said = {"gaps": [str(g)[:20] for g in answer.get("gaps") or []][:8],
                        "hats": len(answer.get("items") or []) if isinstance(answer.get("items"), list) else 0,
                        "verdict": str(block.get("verdict") or "")[:20]}
            store.replace_result(int(job["id"]), json.dumps({"op": op, "summary": said}, ensure_ascii=False))
        except Exception:
            logger.exception("PRM: 「做事」: what job #%s held could not be cut to a summary", job.get("id"))

    def _failed(self, job: dict, status: str) -> tuple:
        """``(why, pause)`` of a job that gave no result: an older worker (its answer to a job without a party id) or
        one not configured for this pauses every task job PAUSE_SEC."""
        from .service import _job_error                  # (the service imports this module)
        why = {"lost": "worker 失联了", "cancelled": "任务被取消了"}.get(status) or _job_error(job)
        pause = OLD_WORKER in why or any(w in why for w in NOT_READY_WORDS)
        return why, pause

    @staticmethod
    def _again(entry: dict, mine: dict, now: float) -> bool:
        """The lines of a judgement that gave nothing to read (its job failed or was lost, DeepSeek's answer was an error
        or not readable) are judged again SPOT_RETRY_SEC later, SPOT_TRIES times in all (True); after the last one they
        count as judged with nothing in them (False): never a loop of jobs, never a guessed task."""
        tries = int(entry.get("tries") or 0) + 1
        if tries < SPOT_TRIES:
            entry["tries"], entry["wait"] = tries, now + SPOT_RETRY_SEC
            return True
        for x in entry.get("lines") or []:
            if not x.get("spotted") and not x.get(PLAN_MARK) and int(x.get("n") or 0) <= int(mine.get("upto") or 0):
                x["spotted"] = True
        entry.pop("tries", None)
        entry.pop("wait", None)
        return False

    def _on_spot(self, job: dict, status: str) -> None:
        now = self._clock()
        with self._lock:
            state = self._load()
            mine = state.get("spot")
            if not mine or int(mine.get("id") or 0) != int(job["id"]):
                return
            state["spot"] = None
            entry = state["deals"].get(str(mine["deal"])) or {"lines": []}
            if status != "done":
                why, pause = self._failed(job, status)
                if pause:
                    state["pause"] = now + PAUSE_SEC
                    if why not in self._said:
                        self._said.add(why)
                        logger.warning("PRM: 「做事」: the worker cannot judge (%s); task jobs paused for %d s", why,
                                       PAUSE_SEC)
                elif not self._again(entry, mine, now):
                    logger.warning("PRM: 「做事」: job #%d failed, the %d. time for these lines of deal %s: they count "
                                   "as judged with nothing in them", job["id"], SPOT_TRIES, mine["deal"])
                self._save()
                return
            try:
                result = json.loads(job.get("result_text") or "")
            except ValueError:
                result = None
            judged = isinstance(result, dict) and result.get("ok") is True
            if not judged and self._again(entry, mine, now):
                # (DeepSeek did not answer, or not readably: a failed judgement is never a guessed one, and one hiccup
                # does not lose her request either)
                logger.info("PRM: 「做事」: job #%d could not judge deal %s; asked again in %d s", job["id"],
                            mine["deal"], SPOT_RETRY_SEC)
                self._save()
                return
            batch = [x for x in entry["lines"] if not x.get("spotted") and not x.get(PLAN_MARK)
                     and int(x["n"]) <= int(mine["upto"])]
            for x in batch:
                x["spotted"] = True
            entry.pop("tries", None)
            entry.pop("wait", None)
            tasks = [t for t in result.get("tasks") or [] if isinstance(t, dict) and t.get("kind") in KINDS] \
                if judged else []
            if not judged:
                logger.warning("PRM: 「做事」: job #%d could not judge deal %s, the %d. time: nothing spotted in these "
                               "lines", job["id"], mine["deal"], SPOT_TRIES)
            self._save()
        deal = self._service.store.deal(int(mine["deal"]))
        if deal is None or not batch:
            return
        theirs = [x for x in batch if x["who"] != "us"]
        for t in tasks:
            self.spotted(deal, t, theirs or batch, now)
        if tasks:
            logger.info("PRM: 「做事」: job #%d: deal %d: %s", job["id"], deal["id"], ", ".join(t["kind"] for t in tasks))

    def spotted(self, deal: dict, t: dict, batch: list, now: float, by_draft: bool = False,
                by_plan: bool = False) -> Optional[int]:
        """One spotted kind of a batch: a sample order (past the receipt guard) opens or joins her task; any other kind is
        one deal event.  Returns the task's id.  ``by_plan`` (大脑, PRM_PLAN=on, ``plan_done``): the deciding step that saw
        her whole state said so: the guards against 认事's misreadings (a receipt, a question about an order placed) are
        not asked, the task's ``opened_by`` is ``plan``."""
        store = self._service.store
        kind = str(t.get("kind") or "")
        by = "plan" if by_plan else "draft" if by_draft else "spot"
        if kind not in PREPARED:
            store.add_event(deal["id"], deal["party_id"], SEEN_EVENT, {"kind": kind, "by": by}, actor="system", now=now)
            return None
        if not by_plan and self._recent_order(deal["id"], RECEIPT_DAYS, now) is not None and receipt(batch):
            logger.info("PRM: 「做事」: deal %d: a receipt of shipped samples, not a request (the guard)", deal["id"])
            return None
        if not by_plan and order_question(batch) and self._live(deal["id"], kind) is None:
            logger.info("PRM: 「做事」: deal %d: a question about an order placed already (shipping, an expedite), not a "
                        "sample request (the guard)", deal["id"])
            return None
        with self._lock:
            live = self._live(deal["id"], kind)
            entry = self._entry(deal["id"])
            if live is not None:
                self._join(live, batch, now, prepare=True)
                # (lines a preparation was given already, her account's line say, which ``heard`` prepared at once: not
                # prepared a second time for them, review 2026-11-27; ``fields.upto``, ``_queue_prepare``)
                upto = int((live.get("fields") or {}).get("upto") or 0)
                fresh = any(int(x.get("n") or 0) > upto for x in batch if x.get("who") != "us")
                if live["state"] != "executing" and fresh:
                    self._set_due(self._load(), live["id"], now + SETTLE_SEC)
                    current = self._service.store.task(live["id"]) or live     # (its draft held meanwhile: 2026-12-01)
                    base = current.get("fields") or {}
                    marked = self._again_fields(current, base, "boss" if all(x.get("who") == "boss" for x in batch
                                                                             if x.get("who") != "us") else "her", now)
                    # (her lines make it prepare again: a preparation in flight was given less, it is cancelled and its
                    # result never applied, ``fields.gen``; review of b737566)
                    self._cancel_prep(self._load(), live["id"], now)
                    self._service.store.update_task(live["id"], now, state="open",
                                                    fields={**marked, "gen": int(marked.get("gen") or 0) + 1})
                self._save()
                return live["id"]
            first = min(float(x["at"]) for x in batch)
            window = first - WINDOW_SEC
            lines, cut = kept_lines(number_pictures([self._task_line(x) for x in entry.get("lines") or []
                                                     if float(x["at"]) >= window]))
            who = next((x["who"] for x in batch if x["who"] != "us"), "her")
            chat = next((x["chat"] for x in batch if x["who"] != "us"), "")
            task_id = store.add_task(deal_id=deal["id"], party_id=deal["party_id"], kind=kind,
                                     opened_by=OPENED_BY["plan"] if by_plan else OPENED_BY.get(who, "her"), chat_id=chat,
                                     window_from=window, lines=lines, now=now)
            fields = {"asked": {"who": who, "at": first, "quote": str(t.get("quote") or "")[:20]},
                      **({"cut": cut} if cut else {})}
            store.update_task(task_id, now, fields=fields)
            store.add_event(deal["id"], deal["party_id"], "task_open", {"task": task_id, "kind": kind, "by": by},
                            actor="system", now=now)
            self._load()["due"][str(task_id)] = now
            self._save()
        logger.info("PRM: 「做事」: task %d opened for deal %d (%s)", task_id, deal["id"], kind)
        return task_id

    def drafted(self, job: dict, meta: dict) -> None:
        """``on``: the drafting answer's optional ``task`` (PRM_TASK_NOTE): a second vote, it opens the same task."""
        if self.mode != "on":
            return
        try:
            data = json.loads(job.get("result_text") or "")
            t = data.get("task") if isinstance(data, dict) else None
            if not isinstance(t, dict) or t.get("kind") not in KINDS:
                return
            deal = self._service.store.deal(int(meta.get("deal_id")))
            if deal is None:
                return
            now = self._clock()
            with self._lock:
                lines = [x for x in self._entry(deal["id"]).get("lines") or []
                         if x["who"] != "us" and now - float(x.get("heard") or 0) < CONTEXT_SEC][-6:]
            if lines:
                self.spotted(deal, {"kind": t["kind"], "quote": str(t.get("saw") or "")[:20]}, lines, now,
                             by_draft=True)
        except Exception:
            logger.exception("PRM: 「做事」: a draft's task could not be read")

    # ── 大脑 (PRM_PLAN=on, src/prm/plan.py, 2026-12-02) ──────────────────

    def plan_done(self, deal_id, until: float, *, bound: bool, sample: Optional[str] = None,
                  now: Optional[float] = None) -> Optional[int]:
        """The lines of her deal the plan answers (``heard``'s ``planned``; heard at ``until`` or before) are settled.
        ``bound`` False (the plan failed or did not answer in time, no worker knows the op, a person had her deal): they
        go to 认事 as ever (only their mark goes).  ``bound`` True (the plan answered): they count as judged (no 认事 for
        them); ``sample`` (the plan's ``sample_order``, its ``what``): her task is opened or joined as ``spotted`` does
        (``by_plan``).  Returns the task's id (None: none).  Never raises."""
        if not self.on:
            return None
        now = self._clock() if now is None else now
        try:
            with self._lock:
                entry = self._load()["deals"].get(str(int(deal_id)))
                held = [x for x in (entry or {}).get("lines") or []
                        if x.get(PLAN_MARK) and float(x.get("heard") or 0) <= float(until)]
                for x in held:
                    x.pop(PLAN_MARK, None)
                    if bound:
                        x["spotted"] = True
                if held:
                    self._save()
                batch = [x for x in held if x.get("who") != "us"]
                if bound and sample is not None and not batch:
                    batch = [x for x in (entry or {}).get("lines") or []     # (lines heard in a takeover, say)
                             if x.get("who") != "us" and now - float(x.get("heard") or 0) < CONTEXT_SEC][-6:]
            if not bound or sample is None:
                return None
            deal = self._service.store.deal(int(deal_id))
            if deal is None or not batch:
                logger.info("PRM: 「做事」: deal %s: the plan's sample order has no line of hers to open a task with",
                            deal_id)
                return None
            return self.spotted(deal, {"kind": "sample_order", "quote": str(sample or "")[:20]}, batch, now,
                                by_plan=True)
        except Exception:
            logger.exception("PRM: 「做事」: the plan's lines of deal %s could not be settled", deal_id)
            return None

    def unplan_all(self) -> int:
        """PRM_PLAN no longer ``on``: every line held for a plan goes to 认事 as ever.  How many."""
        if not self.on:
            return 0
        with self._lock:
            state = self._load()
            held = [x for e in state["deals"].values() for x in e.get("lines") or [] if x.get(PLAN_MARK)]
            for x in held:
                x.pop(PLAN_MARK, None)
            if held:
                self._save()
        return len(held)

    def _on_prepare(self, job: dict, status: str, meta: dict) -> None:
        now = self._clock()
        with self._lock:
            state = self._load()
            mine = state.get("prep")
            if not mine or int(mine.get("id") or 0) != int(job["id"]):
                self._drop_files(job["id"])
                return
            state["prep"] = None
            self._save()
        store = self._service.store
        task = store.task(int(mine["task"]))
        if task is None or task["state"] not in LIVE:
            self._drop_files(job["id"])
            return
        if (status != "done" and mine.get("gen") is not None
                and int((task.get("fields") or {}).get("gen") or 0) != int(mine["gen"])):
            # (it failed while the admin answered, or she said more: the preparation that set due follows; never an
            # attempt counted for it, nor its due put off: review of b737566 #3)
            self._drop_files(job["id"])
            return
        if status != "done":
            why, pause = self._failed(job, status)
            with self._lock:
                if pause:
                    self._load()["pause"] = now + PAUSE_SEC
                    if why not in self._said:
                        self._said.add(why)
                        logger.warning("PRM: 「做事」: the worker cannot prepare (%s); task jobs paused for %d s", why,
                                       PAUSE_SEC)
                if pause:
                    self._load()["due"][str(task["id"])] = now + PAUSE_SEC
                self._save()
            if not pause:
                self._prep_failed(task["id"], why, now)
            else:
                store.update_task(task["id"], now, state="open")
            return
        try:
            answer = json.loads(job.get("result_text") or "")
        except ValueError:
            answer = None
        if not isinstance(answer, dict) or answer.get("op") != PREPARE_OP or int(answer.get("task") or 0) != task["id"]:
            self._drop_files(job["id"])
            self._prep_failed(task["id"], "Windows 交回的结果读不懂", now)
            return
        self._prepared(task, answer, job, now, gen=mine.get("gen"))

    def _drop_files(self, job_id) -> None:
        try:
            from . import draft_context
            kept = {f.get("path") for f in self._trial_sheets.get(int(job_id)) or []}    # (they go with its notice)
            draft_context.delete_files([f["path"] for f in self._service._relay.store.operator_files(int(job_id))
                                        if f["path"] not in kept])
        except Exception:
            logger.exception("PRM: 「做事」: the sheets of job #%s could not be deleted", job_id)

    def _job_sheets(self, job: dict, named) -> list:
        """The 对图单 a preparation's job sent back on the operator-only channel, as a notice sends them after it:
        ``[{"name", "path", "why"}]`` (their reasons from the answer's ``named``: its ``sheets``, or a draft's
        ``operator_files``), at most MAX_OPERATOR_FILES; the job's other files, and all of them when it names none,
        deleted (her photo is on them)."""
        from . import draft_context
        try:
            rows = self._service._relay.store.operator_files(int(job["id"]))
        except Exception:
            logger.exception("PRM: 「做事」: the sheets of job #%s could not be read", job.get("id"))
            return []
        entries = draft_context.operator_entries(named)
        if not entries:
            draft_context.delete_files([r.get("path") for r in rows])
            return []
        _, keep, drop = draft_context.take_operator_files(rows, entries, [])
        draft_context.delete_files(drop)
        return keep

    # ── a preparation's answer ────────────────────────────────────────────

    def _prepared(self, task: dict, answer: dict, job: dict, now: float, gen=None) -> None:
        store = self._service.store
        account = answer.get("account") if isinstance(answer.get("account"), dict) else {}
        items = [i for i in answer.get("items") or [] if isinstance(i, dict)][:ITEMS_KEPT]
        gaps = [g for g in answer.get("gaps") or [] if g in GAP_WORDS]
        if account.get("source") == "read" and account.get("tie") not in READ_TIES:
            # (review 2026-12-05 L3: a number an older worker read and took as hers without tying it to her: a question)
            logger.info("PRM: 「做事」: task %d: a number an older worker read (%s) is asked about, never used",
                        task["id"], tail(account.get("account") or account.get("uid")))
            answer = {**answer, "account": None, "candidates": [account], "account_how": "read",
                      "account_why": READ_OLD_WHY, "draft": None}
            gaps = [*gaps, "account"] if "account" not in gaps else gaps
            account = {}
        current = self._service.store.task(task["id"]) or task
        if account.get("source") == "admin" and self._refused_since(task, (current.get("fields") or {}).get("answered")
                                                                     or {}):
            # (review 2026-12-05 M4: refused after his answer while this preparation ran: not his account any more)
            answer = {**answer, "account": None, "candidates": [], "account_how": "", "account_why": "", "draft": None}
            gaps = [*gaps, "account"] if "account" not in gaps else gaps
            account = {}
        if self._taken_account(task, account):
            # (review 2026-12-04 N1: an account the worker found by itself that the bot knows as another active
            # creator's is no account of hers: its question, never its order)
            logger.info("PRM: 「做事」: task %d: the account found (%s) is another active creator's; asked instead",
                        task["id"], tail(account.get("account") or account.get("uid")))
            answer = {**answer, "account": None, "candidates": [account], "account_how": "taken",
                      "account_why": TAKEN_WHY, "draft": None}
            gaps = [*gaps, "account"] if "account" not in gaps else gaps
            account = {}
        sold = answer.get("sold") if isinstance(answer.get("sold"), dict) else {}
        couriers = answer.get("couriers")
        with self._lock:                               # (an answer of the admin's writes ``fields`` too: one at a time)
            task = store.task(task["id"]) or task
            fields = dict(task["fields"] or {})
            outdated = gen is not None and int(fields.get("gen") or 0) != int(gen)
            if not outdated:
                self._took(fields, answer, account, items, gaps, sold, couriers, task=task)
                store.update_task(task["id"], now, fields=fields, account=account, items=items,
                                  gaps=[{"name": g, "who": "admin" if g in ADMIN_GAPS else "her", "asked_at": None}
                                        for g in gaps])
        if outdated:
            # (2026-12-01: the admin answered again while it ran: its result is of the answers before, never a draft of
            # them; the preparation his answer set due follows with all of them)
            self._drop_files(job["id"])
            logger.info("PRM: 「做事」: task %d: the admin answered while job #%s prepared it; its result dropped, the "
                        "next one has every answer", task["id"], job.get("id"))
            return
        task = store.task(task["id"])
        party = store.party(task["party_id"]) or {}
        if account.get("source") == "admin" and account.get("account"):
            self._link(task, party, account, now)
            self._unrefuse(task, account)
        draft = answer.get("draft") if isinstance(answer.get("draft"), dict) else None
        # (review of b737566 #3: what follows applies the result; each of its final writes checks again, under
        # ``_lock``, that no answer came meanwhile (``_current``): one that did leaves the result unused)
        if draft is not None and not gaps:
            if self.shadow:                            # (a trial order's 对图单 go right after its notice, 2026-11-28)
                self._trial_sheets[int(job["id"])] = self._job_sheets(job, draft.get("operator_files"))
            try:
                self._ready(task, party, draft, job, now, gen=gen)
            finally:                                   # (not told: deleted, her photo is on them)
                self._drop_pictures(self._trial_sheets.pop(int(job["id"]), []))
            return
        # (the 对图单 of its question about her pictures, 2026-11-28: kept for that notice; any other file goes)
        self._gaps(task, party, gaps, now, sheets=self._job_sheets(job, answer.get(SHEETS_KEY)), gen=gen)

    def _taken_account(self, task: dict, account: dict) -> bool:
        """Is the account a preparation found by itself (TAKEN_SOURCES: never the admin's, nor one her deal knows) one the
        bot knows as another active creator's (``AccountFind._taken``: her link, her card's checked / confirmed row, her
        row of the 达人名单, her sample order)?  False when it cannot be told."""
        if not isinstance(account, dict) or account.get("source") not in TAKEN_SOURCES or not account.get("account"):
            return False
        finder = getattr(self._service, "account_find", None)
        try:
            return bool(finder is not None and finder._taken(
                {"platform": "XHS" if account.get("platform") == "XHS" else "DY", "account": str(account["account"])},
                int(task["party_id"])))
        except Exception:
            logger.exception("PRM: 「做事」: whose account task %s found could not be told", task.get("id"))
            return False

    def _unrefuse(self, task: dict, account: dict) -> None:
        """The admin gave (or picked) this account and 聚水潭 found it (review 2026-12-04 L-a): his own answer wins over
        an earlier 「不是这个号」 of it (找平台号's refusal, the card's ``rejected`` row): those go."""
        finder = getattr(self._service, "account_find", None)
        card = card_use.reader(self._service)
        try:
            if finder is not None and callable(getattr(finder, "unrefuse", None)):
                finder.unrefuse(task["deal_id"], account)
            if card is not None:
                card.unrefuse(int(task["party_id"]), account)
        except Exception:
            logger.exception("PRM: 「做事」: the refusals of task %s's account could not be cleared", task.get("id"))

    def _current(self, task_id: int, gen, now: float) -> Optional[dict]:
        """Under ``_lock``, right before a preparation's result is written (review of b737566 #3: an answer of the admin's,
        or a line of hers, landing while a result was applied was swallowed, the draft runnable without it): the task as
        it is now, or None when the result must not be applied: the task is over, its answers moved since the
        preparation was given them (``fields.gen``: the preparation they set due follows), or the order it had was
        dropped meanwhile (「不发」: the task ends as for a ready order's, ``_end_dropped``)."""
        task = self._service.store.task(int(task_id))
        if task is None or task["state"] not in LIVE:
            return None
        if gen is not None and int((task.get("fields") or {}).get("gen") or 0) != int(gen):
            logger.info("PRM: 「做事」: task %d: its answers moved while a result was used; that result is not applied",
                        task["id"])
            return None
        if self._dropped_order(task):
            self._end_dropped(task, now)
            return None
        return task

    def _dropped_order(self, task: dict) -> bool:
        """Was the order the task made (not its question to her) dropped (「不发」)?"""
        if not task.get("packet_id"):
            return False
        packet = self._service.store.packet(int(task["packet_id"]))
        return (packet is not None and packet["status"] == DROPPED and packet.get("tool") == "jst.sample_order"
                and not (packet.get("meta") or {}).get(ASK_KEY))

    def _end_dropped(self, task: dict, now: float) -> None:
        """The admin dropped the task's order while it was being prepared again (review of b737566): the preparation in
        flight is cancelled and the task ends as it does for a 「不发」 on a ready order (``dropped``); no new draft."""
        with self._lock:
            self._cancel_prep(self._load(), task["id"], now)
            self._save()
        self._close(task, "dropped", now, why="不发")

    def _took(self, fields: dict, answer: dict, account: dict, items: list, gaps: list, sold: dict, couriers,
              task: Optional[dict] = None) -> None:
        """What a preparation's answer leaves on its task's ``fields`` (in place; under ``_lock``): the fields, notes, the
        pictures it could not tell (their candidates' letters kept, ``_marked``), the look-up, the couriers this PC may
        use (``couriers``, 2026-12-01: 「任务 T 顺丰」 is checked against them)."""
        fields.update(extracted=dict(answer.get("fields") or {}) if isinstance(answer.get("fields"), dict) else {},
                      notes=[str(n)[:120] for n in answer.get("notes") or []][:20],
                      unresolved=self._marked(fields, [u for u in answer.get("unresolved") or []
                                                       if isinstance(u, dict)][:UNRESOLVED_KEPT]),
                      candidates=[c for c in answer.get("candidates") or [] if isinstance(c, dict)][:5],
                      account_why=str(answer.get("account_why") or "")[:80],
                      # (where the look-up for her account stopped, and whether it stopped at a wall: ``_forget_given``)
                      account_how=str(answer.get("account_how") or "")[:10],
                      find_stopped=answer.get("find_stopped") is True,
                      searched=[str(s)[:40] for s in answer.get("searched") or []][:12],
                      lost=int(answer.get("lost") or 0), offline=str(answer.get("offline") or "")[:60],
                      ask_her=str(answer.get("ask_her") or "")[:120],
                      # (2026-12-01: why the preparation is not certain, the 要注意 of its draft: lines of theirs that
                      # had to go, ``kept_lines``; "" when none)
                      caution=" ".join(str(answer.get("caution") or "").split())[:120],
                      titles={str(k): str(v)[:30] for k, v in (answer.get("titles") or {}).items()} if isinstance(
                          answer.get("titles"), dict) else {},
                      # (how many colours the shop sells of each style: a notice says 「寄了 4/13 色」)
                      sold={str(k)[:20]: v for k, v in list(sold.items())[:20]
                            if isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 200})
        # (2026-12-03: the pictures that are no hat of the order and why, and ours she took: ``_pictures_point``)
        fields["pictures_said"] = [
            {"no": int(p["no"]), "text": " ".join(str(p.get("text") or "").split())[:80], "kept": p.get("kept") is True}
            for p in answer.get("picture_notes") or [] if isinstance(p, dict) and isinstance(p.get("no"), int)
            and not isinstance(p.get("no"), bool) and str(p.get("text") or "").strip()][:20]
        before = fields.get("looked") if isinstance(fields.get("looked"), dict) else {}
        if (fields["account_how"] == "name" and not account and before.get("how") == "taken"
                and [c.get("account") for c in fields["candidates"]]
                == [c.get("account") for c in before.get("candidates") or [] if isinstance(c, dict)]):
            fields["account_how"] = "taken"            # (review 2026-12-05 L6: an older worker says "name" of it)
        if isinstance(couriers, list):                 # (an older worker says nothing of them: not known, as before)
            fields["couriers"] = [str(c).upper() for c in couriers if isinstance(c, str) and c.strip()][:10]
        if not account and answer.get("find_stopped") is not True and (fields["searched"] or fields["candidates"]):
            # (the names looked up and what they found: the next preparations of this task do not ask 聚水潭 the same
            # again, ``_prepare_meta``; a look-up that stopped at a wall or a login is no finding; 2026-12-04: ``how``,
            # a question of which of hers stands as such)
            fields["looked"] = {"names": fields["searched"], "candidates": fields["candidates"],
                                "why": fields["account_why"],
                                # (review 2026-12-04: a question of a number read or of a boss's card that is not sure
                                # stands as such in the next preparation, its reason with it)
                                # (review 2026-12-05 L6: and of an account another active creator has, ``taken``)
                                **({"how": fields["account_how"]}
                                   if fields["account_how"] in (HERS, "read", "boss_name", "taken") else {})}
        # (PRM_ACCOUNT_CARD, 2026-12-04: her last order's receiver went again: its province and city for the notice)
        reused = answer.get("receiver_reused") if isinstance(answer.get("receiver_reused"), dict) else {}
        _keep(fields, "receiver_reused", {k: " ".join(str(reused.get(k) or "").split())[:12]
                                          for k in ("province", "city") if reused.get(k)})
        # (2026-12-04: several namesakes, one of them her name exactly as she writes it: that one first, asked alone)
        fields.pop("written", None)
        if task is not None and fields["account_how"] == "name" and not account and len(fields["candidates"]) > 1:
            one = self._written_one(task, fields["candidates"], fields["searched"])
            if one is not None:
                fields["candidates"] = [fields["candidates"][one], *(c for i, c in enumerate(fields["candidates"])
                                                                     if i != one)]
                fields["written"] = True

    def _written_one(self, task: dict, cands: list, searched: list) -> Optional[int]:
        """(2026-12-04) Among several candidates of a search by name, the place of the only one whose nickname is
        exactly the name searched (as written, case and width too), that name one her groups' names or her 称呼 give
        (``_names``), and which no other active creator has (a link of hers, a number on her card checked or confirmed);
        None for none or several."""
        store = self._service.store
        deal, party = store.deal(task["deal_id"]), store.party(task["party_id"]) or {}
        mine = {n.strip() for n in self._names(deal, party)} & {str(s).strip() for s in searched}
        hits = [i for i, c in enumerate(cands) if isinstance(c, dict)
                and str(c.get("nickname") or "").strip() in mine]
        if len(hits) != 1:
            return None
        c = cands[hits[0]]
        account, platform = str(c.get("account") or ""), "xhs" if c.get("platform") == "XHS" else "dy"
        for link in store.creator_links(account=account) if account else []:
            if (link.get("platform") or "dy") == platform and int(link["party_id"]) != int(task["party_id"]):
                other = store.party(int(link["party_id"]))
                if other and other.get("active"):
                    return None
        kind = "xhs_no" if platform == "xhs" else "dy_no"
        for fact in store.facts(kind=kind, value=account, states=("checked", "confirmed")) if account else []:
            other = store.party(int(fact["party_id"]))
            if int(fact["party_id"]) != int(task["party_id"]) and other and other.get("active"):
                return None
        return hits[0]

    def _marked(self, fields: dict, unresolved: list) -> list:
        """The pictures a preparation could not tell, their candidates' letters (the worker's ``top[].mark``) checked
        against every letter each picture was offered before (``fields.marks``, ``{"N": {letter: style}}``: a letter
        names one style for the task's life; ``fields.offered``: the letters of the newest question, by picture).  A
        picture whose letters are not one each a-z, or name another style than before, has none (its notice line says
        codes only); an older worker's: none, as before.  Returns ``unresolved``; ``fields`` written in place."""
        table = {str(k): {str(m): str(s) for m, s in v.items()} for k, v in (fields.get("marks") or {}).items()
                 if isinstance(v, dict)} if isinstance(fields.get("marks"), dict) else {}
        offered, out = {}, []
        for u in unresolved:
            top = [t for t in u.get("top") or [] if isinstance(t, dict)]
            letters = [t.get("mark") for t in top]
            no = u.get("no")
            key = str(no) if isinstance(no, int) and not isinstance(no, bool) and no > 0 else ""
            if not top or not any(letters):
                out.append(u)
                continue
            merged = dict(table.get(key) or {})
            ok = (bool(key) and len(set(letters)) == len(letters)
                  and all(isinstance(m, str) and len(m) == 1 and m in MARK_LETTERS for m in letters)
                  and all(_STYLE_OK.match(str(t.get("style") or "")) for t in top))
            for letter, t in zip(letters, top) if ok else ():
                style = str(t["style"])
                if merged.get(letter, style) != style or any(s == style and m != letter for m, s in merged.items()):
                    ok = False
                    break
                merged[letter] = style
            if not ok:
                logger.warning("PRM: 「做事」: the letters of a picture's candidates did not fit (picture %s): codes only",
                               key or "?")
                out.append({**u, "top": [{k: v for k, v in t.items() if k != "mark"} for t in top]})
                continue
            table[key] = merged
            offered[key] = letters
            out.append(u)
        _keep(fields, "marks", table)
        _keep(fields, "offered", offered)
        return out

    def _link(self, task: dict, party: dict, account: dict, now: float) -> None:
        """An account the admin picked (or gave, checked in 聚水潭) is hers: a creator link (SOURCE), so the next task
        needs no look-up."""
        store = self._service.store
        platform = "xhs" if account.get("platform") == "XHS" else "dy"
        if any(str(l.get("account") or "").casefold() == str(account["account"]).casefold()
               and l.get("platform") == platform for l in store.creator_links(party["id"])):
            return
        store.add_creator_link(party["id"], str(account["account"]), platform=platform, uid=str(account.get("uid") or ""),
                               uid_source="jst_find" if account.get("uid") else "",
                               nickname=str(account.get("nickname") or ""), source=SOURCE, confirmed_by="admin",
                               now=now)
        store.add_event(task["deal_id"], task["party_id"], "account_found",
                        {"platform": platform, "tail": tail(account["account"]), "task": task["id"]}, actor="admin",
                        now=now)

    def _name(self, task: dict, party: Optional[dict] = None) -> str:
        party = party or self._service.store.party(task["party_id"]) or {}
        return self._service.wechat_review.creator_name(party, task["deal_id"])

    def _quote(self, text, task: dict, party: Optional[dict] = None, limit: int = 20) -> str:
        """Words of hers (a line, a note made of them) as a notice may quote them: an address cut to its province and
        city and every number masked first (``retention.scrub``, with the receiver this task read and her deal's own
        addresses: the draft notices' rule), her platform ids by their last characters (``wechat_review.shown``), and
        only then ``limit`` characters (cut first, half an address would pass)."""
        from . import retention
        party = party or self._service.store.party(task["party_id"])
        known = []
        rec = ((task.get("fields") or {}).get("extracted") or {}).get("receiver") or {}
        street = str(rec.get("address") or "").strip() if isinstance(rec, dict) else ""
        if street:
            known += [f"{rec.get('province') or ''}{rec.get('city') or ''}{rec.get('district') or ''}{street}", street]
        try:
            known += retention.address_values((self._service.store.deal(task["deal_id"]) or {}).get("slots") or {})
        except Exception:
            logger.exception("PRM: 「做事」: the addresses of deal %s could not be read", task.get("deal_id"))
        text = retention.scrub(" ".join(str(text or "").split()), known)
        return self._service.wechat_review.shown(text, party, task["deal_id"])[:limit]

    def _asked_point(self, task: dict) -> str:
        asked = (task.get("fields") or {}).get("asked") or {}
        who = WHO.get(asked.get("who"), "她")
        quote = self._quote(asked.get("quote"), task, limit=20)
        return f"谁要的：{who} {hm(asked.get('at'))}" + (f"「{quote}」" if quote else "")

    def _items_text(self, task: dict) -> tuple:
        items = [i for i in task["items"] if i.get("code") and not i.get("missing")]
        sure = [i for i in items if not i.get("held")]
        held = [i for i in items if i.get("held")]
        names = "、".join(f"{i['code']}" for i in items[:8]) + ("……" if len(items) > 8 else "")
        return items, sure, held, names

    def _hat_lines(self, task: dict) -> list:
        """The hats of the task's last preparation as the 「认不准」 gap notice lists the ones it is sure of (2026-11-27):
        each with its code, its colour's name and how it was chosen (``_hat_line``), the hats of one picture chosen alike
        on one line; one the shop does not sell is said so (not sent).  At most HATS_SHOWN hats on HAT_LINES lines, then
        「……还有 N 顶」.  A ready notice lists them compactly (``_hats_compact``)."""
        items = [i for i in task["items"] if isinstance(i, dict) and i.get("code")]
        groups: list = []
        for item in items:
            same = (item.get("no"), item.get("style"), item.get("how"), item.get("colour"), bool(item.get("held")),
                    bool(item.get("missing")))
            if groups and groups[-1][0] == same:
                groups[-1][1].append(item)
            else:
                groups.append((same, [item]))
        lines, shown = [], 0
        for _, group in groups:
            if len(lines) >= HAT_LINES or shown >= HATS_SHOWN:
                break
            part = group[:HATS_SHOWN - shown]
            lines.append(self._hat_line(part))
            shown += len(part)
        if shown < len(items):
            lines.append(f"……还有 {len(items) - shown} 顶")
        return lines

    @staticmethod
    def _hat_line(group: list) -> str:
        """「A7…A-F 米白、A7…B-F 咖啡（第 1 张图，对图有把握，她要齐色）」: the codes and colours of hats chosen alike."""
        first = group[0]
        named = "、".join(str(i["code"]) + (f" {colour}" if colour else "") for i in group
                         for colour in [" ".join(str(i.get("colour_name") or "").split())[:10]])
        why = []
        try:
            if int(first.get("no") or 0) > 0:
                why.append(f"第 {int(first['no'])} 张图")
        except (TypeError, ValueError):
            pass
        how = str(first.get("how") or "")
        if HOW_WORDS.get(how, how[:12]):
            why.append(HOW_WORDS.get(how, how[:12]))
        if COLOUR_WORDS.get(str(first.get("colour") or "")):
            why.append(COLOUR_WORDS[str(first["colour"])])
        if first.get("ours"):
            why.append("我们发的图，她说要")
        if first.get("missing"):
            why.append("店里没在卖，不寄")
        elif first.get("held"):
            why.append("要你看一眼")
        return named + (f"（{'，'.join(why)}）" if why else "")

    def _colour_point(self, task: dict) -> str:
        """One line when the colours may not be all she wants (2026-11-27): she asked 齐色 and a style has fewer of its
        colours than the shop sells (``fields.sold``, the worker's count); else when a style's colours were read off her
        picture and the shop sells more of it.  It says how to add one: 「任务 T 加 编码」.  "" otherwise."""
        fields = task.get("fields") or {}
        sold = fields.get("sold") if isinstance(fields.get("sold"), dict) else {}
        items = [i for i in task["items"] if isinstance(i, dict) and i.get("code") and not i.get("missing")]
        taken: dict = {}
        for i in items:
            letter = _COLOUR_LETTER.match(str(i["code"]))
            taken.setdefault(str(i.get("style") or ""), set()).add(letter.group(1) if letter else str(i["code"]))
        taken.pop("", None)

        def counted(style: str) -> int:
            n = sold.get(style)
            return n if isinstance(n, int) and not isinstance(n, bool) and n > 0 else 0

        def said(styles: list) -> str:
            return "；".join(f"{s} 寄了 {len(taken[s])}/{counted(s)} 色" if counted(s) else f"{s} 寄了 {len(taken[s])} 色"
                            for s in styles[:2]) + ("……" if len(styles) > 2 else "")

        add = f"要加颜色回「任务 {task['id']} 加 编码」"
        if ((fields.get("extracted") or {}).get("all_colours")) is True:
            short = [s for s in taken if counted(s) and len(taken[s]) < counted(s)]
            if short:
                return f"她说要齐色，{said(short)}：{add}"
        pictured = [s for s in taken if any(i.get("style") == s and i.get("colour") in ("index", "grid") for i in items)
                    and not (counted(s) and len(taken[s]) >= counted(s))]
        if pictured:
            return f"颜色是照她的图认的，{said(pictured)}：{add}"
        return ""

    def _ready_head(self, task: dict, name: str, action: dict) -> str:
        """A ready notice's first words (2026-11-28): 「小美的寄样单：9 顶 · 小红书 …7731 · 中通 · 北京」: how many hats go,
        her platform and account by its last characters, the courier (「默认快递」: the one this PC's worker has), the
        receiver's city (``city_of``; 「寄到她名下的地址」: 聚水潭's own address of hers); never a phone, a street, a whole
        account.  How many: the pieces of the action that runs (2026-12-01: the hats' list may be cut, a SKU may go
        twice)."""
        count = pieces(action)
        acct = task.get("account") or {}
        label = (ACCOUNT_LABELS.get(acct.get("platform"))
                 or {"xhs": "小红书", "dy": "抖音"}.get(str(action.get("creator_platform") or ""), ""))
        number = str(acct.get("account") or acct.get("uid") or action.get("creator_account")
                     or action.get("creator_uid") or "")
        receiver = action.get("receiver")
        parts = [f"{count} 顶", " ".join(x for x in (label, tail(number) if number else "") if x),
                 _courier(action.get("logistics")) if action.get("logistics") else "默认快递",
                 city_of(receiver) if isinstance(receiver, dict) else "寄到她名下的地址"]
        return f"{name}的寄样单：" + " · ".join(p for p in parts if p)

    def _hats_compact(self, task: dict, qty: Optional[dict] = None, most: int = COMPACT_HATS) -> tuple:
        """The hats of a ready order as its notice lists them (2026-11-28, the user: the notice was far too long):
        ``(lines, codes, left)``.  By style, each hat by its colour part and its colour's name (``_style_segment``:
        「A7260727023：A-F 白色、C-F 米白」, 「× 2」 when the order makes two of it (``qty``: ``order_codes``), the admin's own
        hats marked 「你给的编码」 / 「你加的」, never a 对图 line of theirs; one the shop does not sell said so), the
        styles on one line, on two when longer than COMPACT_LINE_CHARS, on more of about COMPACT_WIDE_CHARS each when
        two would be longer (2026-12-01: up to COMPACT_HATS hats, every one of an order that size listed); ``codes`` the
        codes of the hats it lists that the order makes (not the ones not sold), ``left`` how many it does not list
        (then 「……还有 N 顶」)."""
        items = [i for i in task["items"] if isinstance(i, dict) and i.get("code")]
        styles: dict = {}
        for item in items:
            style, rest = style_parts(str(item["code"]), str(item.get("style") or ""))
            styles.setdefault(style, []).append((rest, item))
        segments, shown, codes = [], 0, []
        for style, hats in styles.items():
            part = hats[:max(0, most - shown)]
            if not part:
                break
            shown += len(part)
            codes += [str(item["code"]).upper() for _, item in part if not item.get("missing")]
            segments.append(_style_segment(style, part, qty or {}))
        if not segments:
            return [], [], len(items)
        lines = ["；".join(segments)]
        if len(lines[0]) > COMPACT_LINE_CHARS and len(segments) > 1:
            count = min(len(segments), max(2, -(-len(lines[0]) // COMPACT_WIDE_CHARS)))
            lines = _balanced(segments, count)
        if shown < len(items):
            lines[-1] += f"……还有 {len(items) - shown} 顶"
        return lines, codes, len(items) - shown

    def _account_line(self, task: dict) -> str:
        """How her account was found when the preparation looked it up (the head says which, by its last characters):
        「这个号：按「小美」在聚水潭查到，粉丝 12000」 (its followers say at a glance whether it can be hers; a wrong one is
        answered 「任务 T 小红书 号码」, the gap notice's own words); "" for one her deal knew."""
        acct = task.get("account") or {}
        source = acct.get("source")
        how = SOURCE_WORDS.get(source, "")
        if not how or source == "deal":
            return ""
        if source == "name":
            how = how.format(name=self._service.wechat_review.shown(str(acct.get("name") or ""),
                                                                    self._service.store.party(task["party_id"]),
                                                                    task["deal_id"]))
        if source == "card":                           # (PRM_ACCOUNT_CARD: 「这个号：她在群里发的、在聚水潭核过」)
            how = how.format(said=" ".join(str(acct.get("said") or "").split())[:30] or "机器人记着的")
        if source == "read":                           # (review 2026-12-04 N1: who wrote it; an older worker: her side)
            who = str(acct.get("said_by") or "")
            how = how.format(who=who if who in ("她", "她那边", "老板") else "她那边")
        if source == "boss_link" and acct.get("nickname"):
            how = SOURCE_WORDS["boss_link_nick"].format(nick=self._service.wechat_review.shown(
                " ".join(str(acct["nickname"]).split())[:30], self._service.store.party(task["party_id"]),
                task["deal_id"]))
        if source in NICK_SOURCES and acct.get("nickname"):
            nick = self._service.wechat_review.shown(" ".join(str(acct["nickname"]).split())[:30],
                                                     self._service.store.party(task["party_id"]), task["deal_id"])
            if f"「{nick}」" not in how:               # (a card's words may say it already)
                how += NICK_POINT.format(nick=nick)
        if source in ("name", "typed", "premise", "card", "boss_link", "read") and acct.get("fans") is not None:
            how += f"，粉丝 {acct['fans']}"
        return f"这个号：{how}"

    @staticmethod
    def _receiver_point(task: dict) -> str:
        """PRM_ACCOUNT_CARD (2026-12-04): the line of a ready notice whose receiver is her last order's (province and
        city only); "" else."""
        reused = (task.get("fields") or {}).get("receiver_reused") or {}
        if not isinstance(reused, dict) or not reused:
            return ""
        where = city_of(reused) if reused.get("city") else str(reused.get("province") or "")
        prov = re.sub(r"(?<=.)[省市]$", "", str(reused.get("province") or ""))
        shown = where if not prov or prov == where else prov + where
        # (review 2026-12-04 L-g: the worker reuses it when the TASK's lines say no receiver; an address she gave
        # elsewhere, before this task's window, is not seen: the line says so, the admin sees province and city only)
        return (f"收件沿用她上一张单的（{shown}）：不对就让她再发收件（她之前在别处发过新地址的话也请让她再发，发了我重新准备），"
                f"或者回「任务 {task['id']} 不办」")

    def _extra_point(self, task: dict, now: float) -> str:
        at = self._recent_order(task["deal_id"], EXTRA_DAYS, now)
        return f"注意：她 {hm(at)[:5]} 已经寄过一单，这是加寄" if at else ""

    def _ready_lines(self, task: dict, now: float, qty: Optional[dict] = None, action: Optional[dict] = None) -> tuple:
        """A ready notice's lines from the task (``meta.task.lines``; wechat_review adds the held hats, the reply, where
        it goes and the commands): the hats (``_hats_compact``), the colour line (``_colour_point``), the courier line
        (``_courier_point``, 2026-12-01), how her account was found (``_account_line``), 「这是加寄」 (``_extra_point``);
        and what the notice checks the order against (2026-12-01, ``meta.task``): ``hats`` the codes its hat lines name,
        ``hat_lines`` how many of the lines are the hats', ``left`` the hats not listed."""
        hats, codes, left = self._hats_compact(task, qty)
        lines = [*hats, *(x for x in (self._pictures_point(task), self._colour_point(task), self._pick_point(task),
                                      self._courier_point(task, action), self._account_line(task),
                                      self._receiver_point(task), self._extra_point(task, now)) if x)]
        return lines, {"hats": codes, "hat_lines": len(hats), "left": left}

    def _pictures_point(self, task: dict, limit: int = PICTURES_SAID_CHARS) -> str:
        """The pictures of the task that are no hat of the order, and why (2026-12-03: our 货盘 screenshot, her account
        screenshot, a 独享款, one we refused, one of ours she did not take), and ours she took: 「图：第 3 张是独享款的截图：
        …；第 5 张是她的账号截图（…），不是帽子…」, her words in it as a notice quotes them (``_quote``); "" for none."""
        said = [p for p in (task.get("fields") or {}).get("pictures_said") or [] if isinstance(p, dict)]
        if not said:
            return ""
        return self._quote("图：" + "；".join(f"第 {p.get('no')} 张{p.get('text')}" for p in said), task, limit=limit)

    def _pick_point(self, task: dict) -> str:
        """A style the admin picked by its letter that she had said she does not want (the worker's ``excluded``): his
        pick stands, the notice says so and how to take it out (review of b737566); "" for none."""
        styles = list(dict.fromkeys(str(i.get("style") or "") for i in task["items"] if isinstance(i, dict)
                                    and i.get("how") == PICK_HOW and i.get("excluded") and i.get("style")))
        return PICK_EXCLUDED.format(styles="、".join(styles[:3]), task=task["id"]) if styles else ""

    @staticmethod
    def _courier_known(fields: dict) -> list:
        """The couriers this PC's sample orders may use, as its worker said them (``fields.couriers``); [] when not known
        (an older worker): then nothing is said of them (review of b737566 #6)."""
        return [str(c).upper() for c in fields.get("couriers") or [] if isinstance(c, str)]

    def _courier_point(self, task: dict, action: Optional[dict]) -> str:
        """One short line about the courier, the head saying which one the order has (2026-12-01): the admin's
        (「任务 T 顺丰」) not on the order: this PC has not got it (COURIER_NOT_HERE, its worker's list) or, not known why,
        it was not changed (COURIER_UNCHANGED: never a made-up list); hers not on it (HER_COURIER, HER_COURIER_UNKNOWN);
        her side asked to hurry (加急 / 急 / 尽快, never 「不急」「不用加急」) and named no courier: how to make it 顺丰
        (URGENT; URGENT_NO_SF when this PC's list has none), the courier staying the default: the bot never upgrades it
        by itself.  "" otherwise."""
        got = str((action or {}).get("logistics") or "").upper()
        if not got:
            return ""
        fields = task.get("fields") or {}
        known = self._courier_known(fields)
        have = "、".join(dict.fromkeys(_courier(c) for c in known))
        want = str((fields.get("answered") or {}).get("courier") or "").upper()
        if want:
            if want == got:
                return ""
            if known and want not in known:
                return COURIER_NOT_HERE.format(want=_courier(want), have=have, got=_courier(got))
            return COURIER_UNCHANGED.format(want=_courier(want), got=_courier(got))
        said = str(((fields.get("extracted") or {}).get("courier")) or "")
        hers = next((code for name, code in COURIER_CODES.items() if name.casefold() in said.casefold()), "")
        if hers:
            if hers == got:
                return ""
            return (HER_COURIER.format(want=_courier(hers), have=have, got=_courier(got)) if known
                    else HER_COURIER_UNKNOWN.format(want=_courier(hers), got=_courier(got)))
        if got == "SF":
            return ""
        theirs = [_NOTE_TAIL.sub("", str(x.get("text") or "")) for x in task.get("lines") or []
                  if x.get("who") in ("her", "her_side") and float(x.get("at") or 0) >= float(task["window_from"])]
        if any(name.casefold() in t.casefold() for t in theirs for name in COURIER_CODES):
            return ""                                  # (she named one: the worker's reading of it stands)
        if not any(_URGENT.search(_NOT_URGENT.sub("", _ASKING.sub("", t))) for t in theirs):
            return ""
        return URGENT_NO_SF.format(have=have) if known and "SF" not in known else URGENT.format(task=task["id"])

    def _held_line(self, task: dict) -> str:
        """The hats a ready order holds for a look, as a notice with no numbered hats names them (the trial one, the
        console's one): 「要你看一眼：A7…B-F 粉色、…」 (HELD_SHOWN at most); "" for none."""
        held = [i for i in task["items"] if isinstance(i, dict) and i.get("code") and i.get("held")
                and not i.get("missing")]
        if not held:
            return ""
        named = "、".join(f"{i['code']} {colour}".strip() for i in held[:HELD_SHOWN]
                         for colour in [" ".join(str(i.get("colour_name") or "").split())[:10]])
        return f"要你看一眼：{named}" + (f"……还有 {len(held) - HELD_SHOWN} 顶" if len(held) > HELD_SHOWN else "")

    def _group_line(self, task: dict) -> str:
        """「发在群「…」里，不是她的私聊」 for an order whose reply goes to her group; "" for her private chat."""
        meta = self._group_meta(task)
        if not meta:
            return ""
        party = self._service.store.party(task["party_id"])     # (a name with a phone in it: masked, 2026-12-01)
        name = self._service.wechat_review.shown(meta.get("group_name") or "群", party, task["deal_id"])
        return f"发在群「{name}」里，不是她的私聊"

    def _ready(self, task: dict, party: dict, draft: dict, job: dict, now: float, gen=None) -> None:
        """A previewed order: ``on``: a draft of the bot's own in 待审批 (job_id None: no reply lane), the task ``ready``;
        ``shadow``: one trial notice, no draft, its sheets sent right after it (2026-11-28: ``_tell``), then deleted.
        The draft and the task's state are written in one step under ``_lock`` with ``_current`` (review of b737566 #3:
        never over an answer that came meanwhile, never the mark that answer set taken off); what is told goes after."""
        from . import draft_context, platforms
        from .result import DraftError, parse_draft
        svc, store = self._service, self._service.store
        try:
            parsed = svc._mask_draft(party["id"], parse_draft(json.dumps(draft, ensure_ascii=False)), now)
        except DraftError as e:
            logger.warning("PRM: 「做事」: task %d: the prepared draft cannot be read (%s)", task["id"], e.code)
            self._drop_files(job["id"])
            self._preview_failed(task, f"Mac 交回的草稿格式不对（{e.code}）", now, gen)
            return
        block = parsed.platform or {}
        action = block.get("action")
        if not isinstance(action, dict) or action.get("action") != "jst.sample_order":
            self._drop_files(job["id"])
            self._preview_failed(task, "；".join(block.get("problems") or []) or parsed.platform_refused or
                                 "没有寄样单", now, gen)
            return
        ready = block.get("verdict") == "ready"
        photo = bool(parsed.photo_held) or not ready and any("对图" in str(p) for p in block.get("problems") or [])
        if not ready and not photo:
            self._drop_files(job["id"])
            self._preview_failed(task, "；".join(block.get("problems") or [])[:120] or
                                 platforms.VERDICTS.get(block.get("verdict"), "没通过"), now, gen)
            return
        # (the compact notice, 2026-11-28: the head and the task's lines, the rest in the console)
        head = self._ready_head(task, self._name(task, party), action)
        lines, check = self._ready_lines(task, now, order_codes(block), action)
        if self.shadow:
            self._drop_files(job["id"])
            verdict = "预览通过" if ready else "预览扣着要对图的帽子"
            text = _lines(f"{TRIAL}任务 {task['id']} {head}",
                          [*lines, self._held_line(task), f"聚水潭预览：{verdict}",
                           *self._note_points(task, NOTES_SHOWN, NOTE_CHARS)], [TRIAL_READY])
            with self._lock:
                if self._current(task["id"], gen, now) is None:
                    return                             # (its sheets: deleted by ``_prepared``)
                store.update_task(task["id"], now, state="ready", attempts=0)
            if self._tell_once(task, "ready", text, now, files=self._trial_sheets.pop(int(job["id"]), [])):
                # (the same order again: no second notice; its 对图单 go right after it, 2026-11-28)
                store.update_task(task["id"], now, notice_at=now)
                store.add_event(task["deal_id"], task["party_id"], "task_ready",
                                {"task": task["id"], "trial": True, "verdict": block.get("verdict")}, actor="system",
                                now=now)
            return
        _, sheets, extra = draft_context.take_operator_files(svc._relay.store.operator_files(job["id"]),
                                                             parsed.operator_files, [])
        draft_context.delete_files(extra)
        # (``colours``: the colour of each held hat, for the line of the held hats the notification numbers)
        colours = {str(i["code"]): " ".join(str(i.get("colour_name") or "").split())[:10] for i in task["items"]
                   if isinstance(i, dict) and i.get("code") and i.get("held") and str(i.get("colour_name") or "").strip()}
        packet_meta = {PACKET_KEY: {"id": task["id"], "head": head, "lines": lines, **check,
                                    **({"colours": colours} if colours else {}),
                                    **({"picked": self._picked_codes(task)} if self._picked_codes(task) else {})},
                       **self._group_meta(task)}
        if sheets:
            packet_meta[draft_context.OPERATOR_FILES] = sheets
        if parsed.gated:
            packet_meta[draft_context.KEY] = draft_context.mark(True)
            for key, codes in ((draft_context.PHOTO_HELD, parsed.photo_held),
                               (draft_context.PHOTO_CONFIRMED, parsed.photo_confirmed)):
                if codes:
                    packet_meta[key] = list(codes)
            if parsed.photo_held and parsed.photo_hats is not None:
                packet_meta[draft_context.PHOTO_HATS] = list(parsed.photo_hats)
        packet_meta.update(self._given_meta(draft))    # (the admin's hats' pictures: a new preview shows them again)
        attention = not ready or bool((task["fields"] or {}).get("caution"))
        reason = (task["fields"] or {}).get("caution") or ("" if ready else HELD_REASON)
        chat = task["chat_id"] or party["wxid"]
        new_sheets = [f.get("path") for f in sheets if isinstance(f, dict)]
        tells: list = []
        with self._lock:
            fresh = self._current(task["id"], gen, now)
            if fresh is None:
                draft_context.delete_files(new_sheets)
                return
            task = fresh
            old = store.packet(int(task["packet_id"])) if task.get("packet_id") else None
            mark = self._again_done(task["id"], now)   # (this preparation's result is in, 2026-12-01)
            done = self._apply_ready(task, old, parsed, action, block, packet_meta, attention, reason, chat, mark,
                                     head, lines, new_sheets, now, tells)
        for key, text in tells:
            self._tell(key, text)
        if done:
            logger.info("PRM: 「做事」: task %d ready: packet %s (%s)", task["id"], done, block.get("verdict"))

    def _apply_ready(self, task: dict, old: Optional[dict], parsed, action: dict, block: dict, packet_meta: dict,
                     attention: bool, reason: str, chat: str, mark: dict, head: str, lines: list, new_sheets: list,
                     now: float, tells: list) -> Optional[int]:
        """``_ready``'s writes, under ``_lock`` (nothing here takes another lock than the store's): the order under way
        already (AGAIN_GONE), the same order (AGAIN_SAME, or the courier he asked for not on it: AGAIN_SAME_COURIER), the
        waiting order refilled on its number (``_refill``), or a new draft.  ``tells``: ``(key, text)`` to say after the
        lock.  Returns the draft's number when one waits now."""
        from . import draft_context
        svc, store = self._service, self._service.store
        if old is not None and old["status"] in (APPROVED, EXECUTING, SENDING, SENT):
            # (approved meanwhile: that order is under way; a second one is never prepared, 4.3).  One that differs from
            # it is never dropped without a word (2026-12-01: the admin changed its hats, the old order was made)
            draft_context.delete_files(new_sheets)
            store.update_task(task["id"], now, state="executing" if old["status"] != SENT else "ready")
            if not _same((old.get("platform") or {}).get("action"), action):
                tells.append((f"task:{task['id']}:gone:{old['id']}", AGAIN_GONE.format(
                    task=task["id"], n=old["id"], note=self._change_note({**task, "packet_id": old["id"]}))))
                logger.warning("PRM: 「做事」: task %d prepared again to another order, but packet %d is being made "
                               "already; the admin is told", task["id"], old["id"])
            return None
        if (old is not None and old["status"] == PENDING and not (old.get("meta") or {}).get(ASK_KEY)
                and _same((old.get("platform") or {}).get("action"), action)):
            # (her later lines changed nothing of the order: the draft that waits stays, no second notice; the admin
            # who changed something, or tried 「执行」 meanwhile, hears it may run: AGAIN_SAME; the courier he asked for
            # and did not get is said whoever asked, review of b737566 #6)
            draft_context.delete_files(new_sheets)
            store.update_task(task["id"], now, state="ready", attempts=0)
            fields = task.get("fields") or {}
            want = str((fields.get("answered") or {}).get("courier") or "").upper()
            got = str(action.get("logistics") or "").upper()
            known = self._courier_known(fields)
            if want and got and want != got:
                why = (f"这台电脑寄样只配了{'、'.join(dict.fromkeys(_courier(c) for c in known))}"
                       if known and want not in known else f"这台电脑的 worker 可能是旧的，或者没配{_courier(want)}")
                tells.append((f"task:{task['id']}:same:{int(now)}", AGAIN_SAME_COURIER.format(
                    task=task["id"], want=_courier(want), got=_courier(got), why=why, n=old["id"])))
            elif mark.get("admin") or mark.get("tried"):
                tells.append((f"task:{task['id']}:same:{int(now)}", AGAIN_SAME.format(task=task["id"], n=old["id"])))
            logger.info("PRM: 「做事」: task %d prepared again: the same order, packet %d still waits", task["id"],
                        old["id"])
            return int(old["id"])
        if (old is not None and old["status"] == PENDING and not (old.get("meta") or {}).get(ASK_KEY)
                and old.get("tool") == "jst.sample_order" and str(old.get("chat_id") or "") == str(chat)):
            # (2026-12-01, r2: the order the admin was told keeps its number: the same draft, the new order, a new
            # preview; 微信里审批草稿 tells it again on that number, 「第 N 次通知」, and refuses the older notice)
            previews = self._refill(task, old, parsed, action, block, packet_meta, attention, reason, mark)
            if previews:
                store.update_task(task["id"], now, state="ready", packet_id=old["id"], notice_at=now, attempts=0)
                store.add_event(task["deal_id"], task["party_id"], "task_ready",
                                {"task": task["id"], "packet": old["id"], "verdict": block.get("verdict"), "again": True},
                                actor="system", now=now)
                if not self._told_in_wechat(old):
                    # (no WeChat notice tells it: the review is off, or the draft is older than its cutoff and stays the
                    # console's: one line says it was prepared again, always; review of b737566)
                    tells.append((f"task:{task['id']}:ready:{old['id']}:{previews}",
                                  _lines(f"#{old['id']} 重新准备过了：{head}",
                                         [*lines, self._held_line(task), reply_line(parsed.reply_draft),
                                          self._group_line(task)], [CONSOLE_READY.format(n=old["id"])])))
                return int(old["id"])
            fresh = store.packet(old["id"])            # (decided meanwhile: as an order decided before this, or anew)
            if fresh is not None and fresh["status"] in (APPROVED, EXECUTING, SENDING, SENT):
                return self._apply_ready(task, fresh, parsed, action, block, packet_meta, attention, reason, chat,
                                         mark, head, lines, new_sheets, now, tells)
            old = fresh
        # (a new draft: none waited, the one that waited was her question, or it went elsewhere: superseded as before)
        replaced = old is not None and old["status"] == PENDING and store.move(old["id"], (PENDING,), SUPERSEDED,
                                                                                decided_at=now)
        if replaced and not (old.get("meta") or {}).get(ASK_KEY):
            packet_meta[PACKET_KEY]["replaced"] = old["id"]
        packet_id = store.add_packet(
            deal_id=task["deal_id"], party_id=task["party_id"], job_id=None, chat_id=chat,
            kind="other", text=parsed.reply_draft, attachments=[], intent=parsed.intent, slots={}, stage_proposal="",
            needs_attention=attention, reason=reason, status=PENDING, route="review", meta=packet_meta,
            tool="jst.sample_order", platform={"action": action, "preview": block}, now=now)
        store.update_task(task["id"], now, state="ready", packet_id=packet_id, notice_at=now, attempts=0)
        store.add_event(task["deal_id"], task["party_id"], "task_ready", {"task": task["id"], "packet": packet_id,
                                                                          "verdict": block.get("verdict")},
                        actor="system", now=now)
        if not svc.wechat_review.ready:
            tells.append((f"task:{task['id']}:ready:{packet_id}",
                          _lines(f"#{packet_id} {head}", [*lines, self._held_line(task), reply_line(parsed.reply_draft),
                                                          self._group_line(task)], [CONSOLE_READY.format(n=packet_id)])))
        return int(packet_id)

    def _told_in_wechat(self, packet: dict) -> bool:
        """Is this waiting draft told in the admin's WeChat (微信里审批草稿 on, and it has a notice there or will get its
        first: made after the review's cutoff)?  A refill of one that is not gets a line of its own."""
        review = self._service.wechat_review
        if not review.ready:
            return False
        try:
            return (self._service.store.wechat_review(int(packet["id"])) is not None
                    or float(packet.get("created_at") or 0) >= float(review._cutoff()))
        except Exception:
            logger.exception("PRM: 「做事」: whether draft %s is told in WeChat could not be read", packet.get("id"))
            return False

    def _picked_codes(self, task: dict) -> list:
        """The hats the admin's letter picks let go in this order (``PICK_HOW``, not held: the colour her picture shows
        of the style he picked; only a code of a style he did pick, ``answered.styles``): kept with the draft
        (``meta.task.picked``, draft_context ``picked_of``), never a confirmation of the deal's (review of b737566 #5)."""
        styles = {str(v).upper() for v in (((task.get("fields") or {}).get("answered") or {}).get("styles") or {}).values()
                  if isinstance(v, str)}
        return list(dict.fromkeys(
            str(i["code"]).upper() for i in task["items"] if isinstance(i, dict) and i.get("how") == PICK_HOW
            and not i.get("held") and re.fullmatch(_HAT, str(i.get("code") or ""))
            and any(str(i["code"]).upper().startswith(s) for s in styles)))

    # (the packet's meta a preparation writes: a refilled draft gets these anew, keeps any other key of its own)
    REFILLED = (PACKET_KEY, "operator_files", "draft_context", "photo_held", "photo_confirmed", "photo_hats",
                "photo_given", "photo_from", "channel", "group_name", "group_manual")

    def _refill(self, task: dict, old: dict, parsed, action: dict, block: dict, packet_meta: dict, attention: bool,
                reason: str, mark: dict) -> int:
        """The waiting order ``old`` takes the new preparation's order in place (2026-12-01, r2: 「上一条 #N 作废了」 plus
        a new number for every change was hard to follow): in ONE step while it still waits, its words, its action and
        preview (``previews`` one more: what 微信里审批草稿 shows is new, ``_shown``, so the draft is told again on its
        number, 「第 N 次通知」, and every answer to an older notice of it is stale), its sheets and photo marks
        (REFILLED; any other key of its meta kept), its 要注意; a new preview of the old order still on its way is
        forgotten (``preview_key``: its answer never lands on this one).  ``meta.task.redo``: which preview it is and why
        (the AGAIN mark's ``why``: the fresh notice says 「重新准备过了（…）」).  Its old sheets are deleted.  Returns the
        new ``previews`` (0: it did not wait any more, nothing changed)."""
        from . import draft_context
        data = {k: v for k, v in (old.get("platform") or {}).items()
                if k not in ("action", "preview", "previewing", "preview_key")}
        previews = int(data.get("previews") or 0) + 1
        why = AGAIN_WHY.get(str((mark or {}).get("why") or ""), "")
        meta = {k: v for k, v in (old.get("meta") or {}).items() if k not in self.REFILLED}
        meta.update(packet_meta)
        meta[PACKET_KEY] = {**packet_meta[PACKET_KEY], "redo": {"n": previews, **({"why": why} if why else {})}}
        if not self._service.store.refill_packet(
                old["id"], (PENDING,), text=parsed.reply_draft, intent=parsed.intent,
                platform={**data, "action": action, "preview": block, "previews": previews}, meta=meta,
                needs_attention=attention, reason=reason):
            return 0
        kept = {f.get("path") for f in packet_meta.get(draft_context.OPERATOR_FILES) or [] if isinstance(f, dict)}
        draft_context.delete_files([f["path"] for f in draft_context.files_of(old) if f["path"] not in kept])
        return previews

    @staticmethod
    def _given_meta(draft: dict) -> dict:
        """The draft's ``photo_given`` (the Mac's: the hats the admin named, each with the picture of hers he named it
        for, 2026-11-28) as the packet keeps it (``draft_context.given_of``): ``PrmService._repreview`` sends it with a new
        preview, whose held hats' sheet shows those pictures again; {} for none."""
        from . import draft_context
        given = draft_context.given_of((draft or {}).get(draft_context.PHOTO_GIVEN))
        # (2026-12-05: every other hat with the picture of hers the stage took it from and how, ``photo_from``)
        staged = draft_context.from_of((draft or {}).get(draft_context.PHOTO_FROM))
        return {**({draft_context.PHOTO_GIVEN: given} if given else {}),
                **({draft_context.PHOTO_FROM: staged} if staged else {})}

    def _group_meta(self, task: dict) -> dict:
        """A draft for her group goes as the group's drafts go (``channel``, the group's name for the console and the
        notice); her private chat's: nothing."""
        chat = str(task.get("chat_id") or "")
        if not chat.endswith("@chatroom"):
            return {}
        row = self._service.store.boss_group(chat) or {}
        return {"channel": "group", "group_name": str(row.get("name") or "")[:60],
                **({"group_manual": True} if row.get("manual") else {})}

    def _note_points(self, task: dict, most: int = 3, limit: int = 120) -> list:
        """The worker's notes of a preparation as a notice shows them (they quote her words: ``_quote``)."""
        return [self._quote(n, task, limit=limit) for n in ((task.get("fields") or {}).get("notes") or [])[:most]]

    def _tell_once(self, task: dict, what: str, text: str, now: float, files=()) -> bool:
        """A notice about a task (``what``: ready, a gap's name) goes to the admin unless these very words were the last
        ones told about it: every line of hers about the same thing prepares again, and a preparation that changed
        nothing says nothing twice.  ``files``: the 对图单 that go right after it (``_tell``; not told: deleted).  True
        when it was queued."""
        if not text:
            self._drop_pictures(files)
            return False
        digest = hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]
        with self._lock:
            fresh = self._service.store.task(task["id"]) or task
            fields = dict(fresh.get("fields") or {})
            told = dict(fields.get("told") or {})
            if told.get(what) == digest:
                again = True
            else:
                again = False
                fields["told"] = {**told, what: digest}
                self._service.store.update_task(task["id"], now, fields=fields)
        if again:
            self._drop_pictures(files)                 # (the admin has the sheets of these very words already)
            return False
        self._tell(f"task:{task['id']}:{what}:{int(now)}", text, files=files, task=task)
        return True

    def _preview_failed(self, task: dict, why: str, now: float, gen=None) -> None:
        store = self._service.store
        with self._lock:                               # (never over an answer that came meanwhile: ``_current``)
            fresh = self._current(task["id"], gen, now)
            if fresh is None:
                return
            task = fresh
            attempts = int(task["attempts"]) + 1
            store.update_task(task["id"], now, attempts=attempts, state="waiting_admin")
        if attempts >= MAX_ATTEMPTS:
            self._end(task, "preview", now, why=why[:80])
            return
        self._tell(f"task:{task['id']}:preview:{attempts}",
                   _lines(f"{self._trial()}任务 {task['id']} {self._name(task)}的寄样单预览没通过", [
                       self._asked_point(task), f"预览说：{why[:120]}"],
                       [f"回「任务 {task['id']} 不办」：这件事不办了；她再说话我会重新准备"]))

    def _trial(self) -> str:
        return TRIAL if self.shadow else ""

    def _gaps(self, task: dict, party: dict, gaps: list, now: float, sheets=(), gen=None) -> None:
        """What is missing: a question to the admin (ADMIN_GAPS, one notice), or one to her (HER_GAPS: ``on``, not in a
        takeover: an ordinary draft to her chat, pending; else the admin is told).  ``sheets``: the 对图单 the worker made
        for the question about her pictures (``SHEETS_KEY``): they go right after that notice (2026-11-28), with any
        other notice they are deleted.  The task's state is written under ``_lock`` with ``_current`` (review of
        b737566 #3); the question about her pictures is remembered with the pictures it asks about (``_remember``)."""
        svc, store = self._service, self._service.store
        admin = [g for g in gaps if g in ADMIN_GAPS]
        her = [g for g in gaps if g in HER_GAPS]
        state = "waiting_admin" if admin else "waiting_creator" if her else "waiting_admin"
        with self._lock:
            if self._current(task["id"], gen, now) is None:
                self._drop_pictures(sheets)
                return
            store.update_task(task["id"], now, state=state)
            store.add_event(task["deal_id"], task["party_id"], "task_gap", {"task": task["id"], "gaps": gaps},
                            actor="system", now=now)
        task = store.task(task["id"])
        if admin:
            if admin == ["account"] and self._account_busy(task):
                self._drop_pictures(sheets)
                logger.info("PRM: 「做事」: task %d waits for 达人的平台号自己找's question (no question of its own)",
                            task["id"])
                return
            if admin == ["account"] and self._card_untried(task):
                self._drop_pictures(sheets)
                logger.info("PRM: 「做事」: task %d: her card holds an account its preparation was not told; prepared "
                            "again (``_wake_accounts``), nobody asked", task["id"])
                return
            text = self._gap_text(task, party, admin[0])
            files = list(sheets) if admin[0] == "pictures" else []
            if not files:
                self._drop_pictures(sheets)
            if admin[0] == "pictures":
                self._remember(task["id"], text, now)
            if self._tell_once(task, admin[0], text, now, files=files):
                store.update_task(task["id"], now, notice_at=now)
            return
        self._drop_pictures(sheets)
        if her:
            ask = str((task.get("fields") or {}).get("ask_her") or "")
            deal = store.deal(task["deal_id"])
            in_takeover = deal is not None and svc._mode(deal, now) != "copilot"
            if self.mode == "on" and ask and not in_takeover:
                with self._lock:
                    if self._current(task["id"], gen, now) is not None:
                        self._ask_her(task, party, ask, her[0], now)
            else:
                self._tell_once(task, her[0], _lines(
                    f"{self._trial()}任务 {task['id']} {self._name(task, party)}要寄样，还差{GAP_WORDS[her[0]]}"
                    "（要她答）", [self._asked_point(task), "她在人工接管：要问她请你直接在微信里问" if in_takeover else
                                  f"正式开着时会起草一句问她：「{ask}」" if ask else ""],
                    [f"回「任务 {task['id']} 不办」：这件事不办了"]), now)

    def _remember(self, task_id: int, text: str, now: float) -> None:
        """The question about her pictures as told (its words, no white space) and the pictures it offers letters for
        (``fields.offered``): a lone 「a」 quoting it is resolved by what it asked, never by the quote's own words (review
        of b737566: a quote WeChat cut could show one of two pictures).  The newest NOTICES_KEPT."""
        with self._lock:
            task = self._service.store.task(int(task_id))
            if task is None:
                return
            fields = dict(task.get("fields") or {})
            offered = fields.get("offered") if isinstance(fields.get("offered"), dict) else {}
            pics = sorted(int(k) for k in offered if str(k).isdigit())
            flat = _flat(text)[:2000]
            kept = [n for n in fields.get("notices") or [] if isinstance(n, dict) and n.get("text") != flat]
            fields["notices"] = [*kept, {"text": flat, "pics": pics}][-NOTICES_KEPT:]
            self._service.store.update_task(task["id"], now, fields=fields)

    def _card_untried(self, task: dict) -> bool:
        """PRM_ACCOUNT_CARD on: does her card hold a usable account the task's last preparation was not told (it came
        while that ran)?  Then the admin is not asked for her account: ``_wake_accounts`` prepares it again with it."""
        if not card_use.usable(card_use.entries(self._service, task["party_id"]) or []):
            return False
        store = self._service.store
        deal, party = store.deal(task["deal_id"]), store.party(task["party_id"]) or {}
        seen = (task.get("fields") or {}).get("known")
        if deal is None or not party or not isinstance(seen, list):
            return False
        return bool(set(self._known(self._deal_accounts(deal, party), *self._told_accounts(task))) - set(seen))

    def _account_busy(self, task: dict) -> bool:
        finder = getattr(self._service, "account_find", None)
        try:
            return bool(finder is not None and finder.on and finder.busy(task["deal_id"]))
        except Exception:
            return False

    def _ask_her(self, task: dict, party: dict, ask: str, gap: str, now: float) -> None:
        store = self._service.store
        old = store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        if old is not None and old["status"] == PENDING and (old.get("meta") or {}).get(ASK_KEY) == gap \
                and old["text"] == ask:
            return                                     # (the same question waits already)
        if old is not None and old["status"] == PENDING:
            store.move(old["id"], (PENDING,), SUPERSEDED, decided_at=now)
        packet_id = store.add_packet(
            deal_id=task["deal_id"], party_id=task["party_id"], job_id=None, chat_id=task["chat_id"] or party["wxid"],
            kind="other", text=ask, attachments=[], intent=f"「做事」任务 {task['id']}：问她{GAP_WORDS[gap]}", slots={},
            stage_proposal="", needs_attention=False, reason="", status=PENDING, route="review",
            meta={ASK_KEY: gap, PACKET_KEY: {"id": task["id"], "ask": True}, **self._group_meta(task)}, now=now)
        store.update_task(task["id"], now, packet_id=packet_id)
        logger.info("PRM: 「做事」: task %d asks her one thing (%s): packet %d", task["id"], gap, packet_id)

    def _gap_text(self, task: dict, party: dict, gap: str) -> str:
        fields = task.get("fields") or {}
        name, n, trial = self._name(task, party), task["id"], self._trial()
        items, sure, held, names = self._items_text(task)
        done = []
        if (fields.get("extracted") or {}).get("receiver"):
            rec = fields["extracted"]["receiver"]
            done.append(f"收件（{rec.get('province') or ''}{rec.get('city') or ''}）")
        if items:
            done.append(f"{len(items)} 顶（{names}）")
        stop = f"回「任务 {n} 不办」：这件事不办了"
        if gap == "account" and fields.get("account_how") == HERS and fields.get("candidates"):
            # (2026-12-04: several accounts, each hers and found once in 聚水潭: a sample order needs one)
            cands = fields["candidates"]
            riders = any(c.get("rider") is True for c in cands)
            points = [self._asked_point(task), f"已经准备好：{'、'.join(done)}" if done else "",
                      " ".join(str(fields.get("account_why") or "").split())[:60] + "：" if fields.get("account_why")
                      else ""]
            for i, c in enumerate(cands, 1):
                # (第四次复查 2026-12-05: a number read in the same line as the one her name ties is no proof of hers:
                # said so (the card's wording); picking it is the admin's own choice)
                said = (RIDER_NOTE if c.get("rider") is True else TIED_NOTE) if riders else ""
                points.append(f"{i}. {ACCOUNT_LABELS.get(c.get('platform'), '')}号 {tail(c.get('account') or c.get('uid'))}"
                              f"（{self._service.wechat_review.shown(str(c.get('nickname') or ''), party, task['deal_id'])}"
                              + (f"，粉丝 {c['fans']}" if c.get("fans") is not None else "") + said + "）")
            head = (f"同一句里发了 {len(cands)} 个号" if riders else f"她有 {len(cands)} 个号") + "，这一单用哪个"
            return _lines(f"{trial}任务 {n} {name}要寄样，{head}", points,
                          [f"回「任务 {n} 1」：用第 1 个号建单（第 2 个回「任务 {n} 2」）",
                           f"回「任务 {n} 小红书 号码」或「任务 {n} 抖音 号码」：用别的号", stop])
        if gap == "account" and fields.get("written") and len(fields.get("candidates") or []) > 1:
            # (2026-12-04: several namesakes, only one her name exactly as she writes it: asked alone, the shortest form;
            # review 2026-12-04 L-f: never 「就是她」, the others are named by their count and one answer away)
            c = fields["candidates"][0]
            others = len(fields["candidates"]) - 1
            nick = self._service.wechat_review.shown(str(c.get("nickname") or ""), party, task["deal_id"])
            points = [self._asked_point(task), f"已经准备好：{'、'.join(done)}" if done else "",
                      f"在聚水潭查到同名的，昵称一字不差的只有这一位（另有 {others} 位同名的）：",
                      f"1. {ACCOUNT_LABELS.get(c.get('platform'), '')}号 {tail(c.get('account') or c.get('uid'))}（{nick}"
                      + (f"，粉丝 {c['fans']}" if c.get("fans") is not None else "") + "）"]
            return _lines(f"{trial}任务 {n} {name}要寄样，只差她的平台号", points,
                          [f"回「任务 {n} 1」：用这个号建单（看过粉丝数，是她再回）",
                           f"回「任务 {n} {SAME_NAME_WORD}」：看另外 {others} 位同名的",
                           f"回「任务 {n} 小红书 号码」或「任务 {n} 抖音 号码」：用这个号", stop])
        if gap == "account":
            cands = fields.get("candidates") or []
            searched = "、".join(f"「{self._service.wechat_review.shown(s, party, task['deal_id'])}」"
                                for s in (fields.get("searched") or [])[:4])
            why = str(fields.get("account_why") or "")
            if fields.get("account_how") in WHY_HOWS and why and cands:
                searched = ""                          # (review 2026-12-04: its reason says what was found and why)
            points = [self._asked_point(task), f"已经准备好：{'、'.join(done)}" if done else "",
                      (f"在聚水潭按{searched}查了：" + (f"有 {len(cands)} 位：" if cands else "没有完全一样的"))
                      if searched else (f"{why}：" if fields.get("account_how") in WHY_HOWS and why and cands
                                        else f"在聚水潭查：{why}" if why else "")]
            for i, c in enumerate(cands, 1):
                points.append(f"{i}. {ACCOUNT_LABELS.get(c.get('platform'), '')}号 {tail(c.get('account') or c.get('uid'))}"
                              f"（{self._service.wechat_review.shown(str(c.get('nickname') or ''), party, task['deal_id'])}"
                              + (f"，粉丝 {c['fans']}" if c.get("fans") is not None else "") + "）")
            finder = getattr(self._service, "account_find", None)
            if cands and finder is not None and getattr(finder, "on", False):
                try:
                    finder.note_asked(task["deal_id"], cands)
                except Exception:
                    logger.exception("PRM: 「做事」: the candidates could not be noted for 达人的平台号自己找")
            answers = ([f"回「任务 {n} 1」：就是第 1 位"] if cands else []) + [
                f"回「任务 {n} 小红书 号码」或「任务 {n} 抖音 号码」：用这个号（我在聚水潭核一下再预览）",
                f"回「任务 {n} 线下」：她没有带货号，老板同意建线下单（这一版要你手动建）", stop]
            return _lines(f"{trial}任务 {n} {name}要寄样，只差她的平台号", points, answers)
        if gap == "pictures":
            unresolved = fields.get("unresolved") or []
            points = self._hat_lines(task)             # (the hats it is sure of: code, colour, how; 2026-11-27)
            marked = []                                # (pictures whose candidates have letters: (no, first letter))
            huopan = []                                # (our 货盘 screenshots: the numbers they show, 2026-12-03)
            watched = self._watched(task)              # (not on this PC, looked for again by itself: LOOK_WHY)
            watched_kept = self._watched_kept(task)    # (a record's, looked for again by itself: RECORD_LOOK_WHY)
            for u in unresolved:
                top = [t for t in u.get("top") or [] if isinstance(t, dict)][:3]
                why = " ".join(str(u.get("why") or "").split())[:60]
                if u.get("lost") and not top and u.get("no") in watched:
                    why = LOOK_WHY
                elif u.get("lost") and not top and u.get("no") in watched_kept:
                    why = RECORD_LOOK_WHY
                letters = [str(t.get("mark") or "") for t in top]
                shown = [h for h in u.get("huopan") or []
                         if isinstance(h, dict) and re.fullmatch(r"\d{2}", str(h.get("no")))]
                if shown or u.get("huopan") == []:
                    huopan.append(shown)
                    seen = "、".join(f"{h['no']}" + (f"「{' '.join(str(h.get('name') or '').split())[:10]}」"
                                                      if h.get("name") else "") for h in shown[:12])
                    points.append(f"她的第 {u.get('no')} 张图是我们发的货盘截图"
                                  + (f"（截图里有 {seen}）" if seen else "") + "，她圈的是哪几款我认不准")
                elif top and all(letters):               # (2026-12-01, r2: 「a 像 …，b 也像 …」, answered 「任务 T 3 a」)
                    marked.append((u.get("no"), letters[0]))
                    points.append(f"第 {u.get('no')} 顶：她的第 {u.get('no')} 张图，" + (f"{why}，" if why else "")
                                  + "，".join(f"{m} {'像' if k == 0 else '也像'} {t.get('style')}「{t.get('name')}」"
                                             for k, (m, t) in enumerate(zip(letters, top))))
                elif top:                              # (2026-12-01: why too, when there is one: 没来得及比, the price)
                    points.append(f"第 {u.get('no')} 顶：她的第 {u.get('no')} 张图，" + (f"{why}，" if why else "")
                                  + "像 " + "，也像 ".join(f"{t.get('style')}「{t.get('name')}」" for t in top))
                else:                                  # (2026-11-28: one the index did not match, or left out: why)
                    points.append(f"第 {u.get('no')} 顶：她的第 {u.get('no')} 张图，" + (why or "图库里没有像的"))
            points.append(self._colour_point(task))
            points.append(self._pictures_point(task))
            j = next((u.get("no") for u in unresolved), 1)
            lost = any(u.get("lost") for u in unresolved)    # (2026-12-01: a picture not on this PC, by its number)
            picks = []
            if len(marked) == 1:
                (k, m), = marked
                picks = [f"回「任务 {n} {k} {m}」：第 {k} 张图就是 {m} 那款（引用这条只回「{m}」也行）"]
            elif marked:
                said = " ".join(f"{k} {m}" for k, m in marked[:2])
                picks = [f"回「任务 {n} {said}」：第 {marked[0][0]} 张图是 {marked[0][1]}、第 {marked[1][0]} 张图是 "
                         f"{marked[1][1]}（引用这条回「{said}」也行）"]
            if huopan:                                 # (「任务 T 货盘 01 04」: the styles of those numbers)
                example = " ".join(h["no"] for h in huopan[0][:2]) or "序号"
                picks.insert(0, f"回「任务 {n} 货盘 {example}」：寄货盘上她圈的这几款（照你看到的写序号；颜色照她说的，"
                                "没说就问她）")
            return _lines(f"{trial}任务 {n} {name}要寄 {len(items) + len(unresolved)} 顶，{len(unresolved)} 顶我认不准，"
                          "别的都准备好了", points,
                          [*picks,
                           f"回「任务 {n} {j} 编码」：第 {j} 张图寄这个编码（几个颜色写几个编码，空格隔开；一张图发一条）",
                           f"回「任务 {n} 加 编码」：再加一顶（不跟图）",
                           f"回「任务 {n} 去掉 {j}」：这张图的都不寄",
                           *([f"回「任务 {n} 好了」：没到电脑上的那几张你在电脑微信里点开过了，我再认一次"] if lost else []),
                           stop])
        if gap == "picture_lost":
            kept = self._record_lost_text(task, party)     # (老板私聊交代的事: the pictures are a 聊天记录's)
            if kept:
                return kept
            return _lines(f"{trial}任务 {n} {name}发的 {fields.get('lost') or 1} 张图没到电脑上，认不了款",
                          [self._asked_point(task), LOOK_POINT if self._watched(task) else ""],
                          [f"回「任务 {n} 好了」：你在电脑微信里点开过那几张图了，我再认一次", stop])
        if gap == "items":
            return _lines(f"{trial}任务 {n} {name}要寄样，我不知道寄哪几款", [
                self._asked_point(task), f"已经准备好：{'、'.join(done)}" if done else "",
                self._pictures_point(task), *self._note_points(task, 0 if self._pictures_point(task) else 2)],
                [f"回「任务 {n} 加 编码」：寄这几个编码（几个颜色写几个编码，空格隔开）", stop])
        if gap == "boss_word" and str(fields.get("offline") or "") == LOAN_GUESS:
            # (2026-12-04: a styling / shoot loan the boss asked for, no selling account anywhere: no 「只差她的平台号」)
            return _lines(f"{trial}任务 {n} {name}要寄样，看着是借样", [
                self._asked_point(task),
                f"{LOAN_GUESS}：回「任务 {n} 线下」按线下借样单办；是带货达人就回「任务 {n} 小红书 号码」或「任务 {n} 抖音 号码」",
                f"已经准备好：{'、'.join(done)}" if done else ""], [stop])
        if gap == "boss_word":
            why = str(fields.get("offline") or "")
            return _lines(f"{trial}任务 {n} {name}要寄样，这一单要手动建成线下单", [
                self._asked_point(task), f"为什么是线下：{why}（聚水潭里没查到她的平台号）" if why else "",
                f"已经准备好：{'、'.join(done)}" if done else "",
                "机器人这一版不建线下单：请在聚水潭手动建（建好以后机器人会把单挂到她的合作单上）"],
                [f"她其实有平台号：回「任务 {n} 小红书 号码」或「任务 {n} 抖音 号码」", stop])
        return ""

    def _same_names(self, task: dict, party: dict) -> str:
        """「任务 T 同名」 (review 2026-12-04 L-f): the other namesakes of a question that named the one written exactly as
        she goes by first (``fields.written``), numbered as the task keeps them (「任务 T N」 picks one); nothing changes."""
        fields, n = task.get("fields") or {}, task["id"]
        cands = [c for c in fields.get("candidates") or [] if isinstance(c, dict)]
        if not fields.get("written") or len(cands) < 2:
            return f"任务 {n} 现在没有要看的同名的号"
        points = [f"{i}. {ACCOUNT_LABELS.get(c.get('platform'), '')}号 {tail(c.get('account') or c.get('uid'))}"
                  f"（{self._service.wechat_review.shown(str(c.get('nickname') or ''), party, task['deal_id'])}"
                  + (f"，粉丝 {c['fans']}" if c.get("fans") is not None else "") + "）"
                  for i, c in enumerate(cands, 1) if i > 1]
        return _lines(f"{self._trial()}任务 {n} 另外 {len(cands) - 1} 位同名的（昵称不是一字不差）", points,
                      [f"回「任务 {n} 2」：用第 2 位建单（别的照编号回）", f"回「任务 {n} 1」：还是用昵称一字不差的那一位"])

    def _record_lost_text(self, task: dict, party: dict) -> str:
        """The picture_lost notice when the pictures not on this PC are in a 聊天记录 the boss forwarded privately
        (老板私聊交代的事, PRM_BOSS_DM: its line carries premise.MARK; WeChat downloads a record's pictures only when
        someone opens it): how many, and that the admin opens that record in WeChat on this PC; "" for any other."""
        from .premise import MARK
        lines = [x for x in task["lines"] if float(x.get("at") or 0) >= float(task["window_from"])]
        kept = sum(int(x.get("lost") or 0) for x in lines if MARK in str(x.get("text") or ""))
        if not kept:
            return ""
        n = task["id"]
        others = max(0, int((task.get("fields") or {}).get("lost") or 0) - kept)
        # (2026-12-07: the bot looks for them again by itself once they are here, RECORD_LOOK_WHY's comment)
        return _lines(f"{self._trial()}任务 {n} {self._name(task, party)}要寄样：老板私聊转来的聊天记录里 {kept} 张图"
                      "没到这台电脑上，认不了款", [self._asked_point(task), f"另外 {others} 张图也没到电脑上" if others else ""],
                      ["在这台电脑的微信里打开老板私聊里的那份聊天记录、点开那几张图：机器人几分钟内会自己再找到它们、重新认一次"
                       f"（等不及就回「任务 {n} 好了」）",
                       f"回「任务 {n} 不办」：这件事不办了"])

    # ── what the prepared drafts did (the sweep) ──────────────────────────

    def _follow(self, now: float) -> None:
        """A task's prepared draft moved on: executing → ``executing``; the order made and verified (its reply sent, or
        not: the order is there) → ``done``; 「不发」 → ``dropped``; executed and not verified → ``ended`` without a line of
        its own (the platform flow told the admin what happened and what to do with that draft; the task's part, an
        order ready for 「执行」, is over).  ``shadow``: a trial order nobody can execute is over END_SEC after its
        notice (quietly: her next request, weeks later, is a task of its own and not this one's lines again)."""
        store = self._service.store
        for task in store.tasks(("open", "preparing", "waiting_admin"), kind="sample_order", limit=200):
            # (its order dropped while it was being prepared again: over, as for a ready order's 「不发」; the
            # preparation in flight cancelled, no new draft from it: review of b737566)
            if self._dropped_order(task):
                self._end_dropped(task, now)
        for task in store.tasks(("ready", "executing", "waiting_creator"), limit=200):
            if not task.get("packet_id"):
                if self.shadow and task["state"] == "ready" and now - float(task["updated_at"]) >= END_SEC:
                    self._close(task, "ended", now, why="trial")
                continue
            packet = store.packet(int(task["packet_id"]))
            if packet is None:
                continue
            asking = bool((packet.get("meta") or {}).get(ASK_KEY))
            status = packet["status"]
            if asking:
                continue                               # (a question to her: her answer joins the task)
            if status in (SENT, SENDING, APPROVED, FAILED) and _verified(packet):
                self._close(task, "done", now, why="executed")
            elif status == EXECUTING:
                if task["state"] != "executing":
                    store.update_task(task["id"], now, state="executing")
            elif status == DROPPED:
                self._close(task, "dropped", now, why="不发")
            elif status == FAILED:
                self._close(task, "ended", now, why="execution")

    def _end_waiting(self, now: float) -> None:
        """END_SEC without an answer ends a waiting task: ``on`` with one honest line (``_end``); ``shadow`` quietly (a
        trial question nobody had to answer: the person did the job by hand long ago)."""
        for task in self._service.store.tasks(("waiting_admin", "waiting_creator"), limit=200):
            if now - float(task["updated_at"]) >= END_SEC:
                reason = "timeout_her" if task["state"] == "waiting_creator" else "timeout_admin"
                if self.shadow:
                    self._close(task, "ended", now, why=reason)
                else:
                    self._end(task, reason, now)

    def _close(self, task: dict, state: str, now: float, why: str = "") -> None:
        store = self._service.store
        store.update_task(task["id"], now, state=state, closed_at=now, close_why=why[:60])
        store.add_event(task["deal_id"], task["party_id"], "task_done" if state in ("done", "done_by_hand") else
                        "task_end", {"task": task["id"], "state": state}, actor="system", now=now)
        with self._lock:
            self._load()["due"].pop(str(task["id"]), None)
            self._load().setdefault("batch", {}).pop(str(task["id"]), None)
            self._save()
        logger.info("PRM: 「做事」: task %d %s", task["id"], state)

    def _end(self, task: dict, reason: str, now: float, why: str = "") -> None:
        """4.6: the task cannot be done: ``ended``, one honest line to the admin (once)."""
        task = self._service.store.task(task["id"]) or task
        if task["state"] not in LIVE:
            return
        self._close(task, "ended", now, why=reason)
        text = END_REASONS.get(reason, reason).format(why=why or "没说原因")
        last = next((x for x in reversed(task["lines"]) if x.get("who") != "us"), None)
        party = self._service.store.party(task["party_id"]) or {}
        points = []
        if last is not None:
            quote = self._quote(last.get("text"), task, party, 20)
            points.append(f"她最后一句：{hm(last.get('at'))}「{quote}」，{int((now - float(last['at'])) // 60)} 分钟了还没人回她")
        items, _, _, _ = self._items_text(task)
        did = [x for x in ("收件齐了" if not any(g.get("name") == "receiver" for g in task["gaps"]) else "",
                           f"认出 {len(items)} 顶" if items else "",
                           "账号没查到" if not (task.get("account") or {}).get("platform") else "") if x]
        if did:
            points.append("我做到了哪：" + " / ".join(did))
        self._tell(f"task:{task['id']}:end", _lines(f"{self._trial()}任务 {task['id']} {self._name(task, party)}的寄样我办不了：{text}",
                                                    points, ["这件事交给你了：回她请直接在微信里回（不用回我）"]))

    # ── a hand-made order (PrmService._hand_answer) ───────────────────────

    def hand_order(self, number: str, info: dict, index: dict, now: float) -> None:
        """The sync read one of our hand-made orders (4.2): it is for a live sample-order task when its platform number
        is the task's account, or names her (``_hand_index``) and it was applied while the task was open: the task is
        ``done_by_hand``, the order attached to her deal, the prepared draft dropped, the admin told once."""
        if not self.on:
            return
        try:
            daren = info.get("daren") or {}
            platform, account = str(daren.get("platform") or "").upper(), str(daren.get("platform_no") or "").strip()
            applied = info.get("applied_at")
            store = self._service.store
            for task in store.tasks(LIVE, kind="sample_order", limit=200):
                if applied is None or float(applied) < float(task["window_from"]) - 600:
                    continue                           # (an order made before she asked is not this task's)
                mine = str((task.get("account") or {}).get("account") or "").casefold()
                party = store.party(task["party_id"]) or {}
                wxids = set((index or {}).get("keys", {}).get((platform, account.lower()), ())) if account else set()
                if not ((mine and account and mine == account.casefold()) or party.get("wxid") in wxids):
                    continue
                self._close(task, "done_by_hand", now, why="hand")
                row = store.hand_sample(number)
                if row is not None and not row.get("deal_id"):
                    store.update_hand_sample(number, now, party_id=task["party_id"], deal_id=task["deal_id"])
                self._drop_draft(task)
                count = len(info.get("items") or []) if isinstance(info.get("items"), list) else 0
                self._tell(f"task:{task['id']}:hand", f"{self._trial()}任务 {task['id']} {self._name(task, party)}的寄样单你已经在"
                           f"聚水潭建好了（{hm(applied or now)}" + (f"，{count} 顶" if count else "") +
                           "），我把它挂到她的合作单上了，发货通知照常")
                logger.info("PRM: 「做事」: task %d done by hand (a hand-made order of hers)", task["id"])
        except Exception:
            logger.exception("PRM: 「做事」: a hand-made order could not be matched to a task")

    def site_order(self, deal_id: int, now: float) -> None:
        """4.5: a 选款网站 order of hers became a draft (``SampleSite.on_order``: prepared already, no task): her live
        sample-order task is done (its own prepared draft, if one waits, is dropped)."""
        if not self.on:
            return
        try:
            task = self._live(deal_id, "sample_order")
            if task is None:
                return
            self._drop_draft(task)
            self._close(task, "done", now, why="site_order")
        except Exception:
            logger.exception("PRM: 「做事」: a 选款网站 order could not close its task")

    # ── owed_tell (说了「稍等」以后没下文) ─────────────────────────────────

    def owed_point(self, deal_id) -> str:
        """「任务 T 在准备：差 …」 for the 没下文 reminder of a deal with a live task (a ready one waits for 「执行」:
        owed_tell's own words say so); "" otherwise."""
        if not self.on:
            return ""
        try:
            task = next((t for t in self._service.store.tasks(LIVE, deal_id=int(deal_id), limit=5)
                         if t["state"] != "ready"), None)
        except Exception:
            return ""
        if task is None:
            return ""
        missing = "、".join(GAP_WORDS[g["name"]] for g in task["gaps"] if g.get("name") in GAP_WORDS)
        return f"{self._trial()}任务 {task['id']} 在准备" + (f"：差{missing}" if missing else "")

    # ── the admin's answers (src/admin.py, wechat_review) ─────────────────

    def quoted(self, msg: dict, is_command=None) -> Optional[str]:
        """An answer quoting a 「任务 T」 notice (or, ``shadow``, the trial one): its reply, or None when the quote is no
        such notice.  ``shadow``: 「执行」 on it answers TRIAL_EXECUTE.  2026-12-01: quoting the ready order's own draft
        notice (「#N 草稿 · …」 of an order a task prepared), a courier alone (「顺丰」) is that task's answer
        (``_draft_quoted``); any other word there stays the draft's.  PRM_TASK_WORDS (src/prm/task_words.py): quoting one
        of its 「我理解为」 lines, the reply is that line's alone (before the fixed answers: 「确认」 applies it, 「不对」 drops
        it, anything else, a bare 「1」 too, is one line saying so: never a pick, never new words); words quoting a 「任务 T」
        notice that no fixed answer takes are understood (``is_command``: the admin handler's, such a line never is), else
        as before."""
        if not self.on:
            return None
        quote = _QUOTE_PREFIX.sub("", str((msg or {}).get("quoted_content") or "")).strip()
        m = _QUOTED_HEAD.match(quote)
        if not m:
            return self._draft_quoted(msg, quote)
        content = str((msg or {}).get("content") or "")
        mine = self.words.on_mine(int(m.group(1)), quote, content, msg) if self.words.on else None
        if mine is not None:
            return mine
        bare = parse_bare(content)
        whole = parse_answer(content) if bare is None else None
        if bare is None and whole is None:
            words = self.words.on_notice(int(m.group(1)), content, msg, is_command) if self.words.on else None
            return words if words is not None else QUOTED_HELP.format(task=m.group(1))
        # (the whole 「任务 T …」 typed while quoting it is that answer: it names its task itself)
        task_id, verb, args = (int(m.group(1)), *bare) if bare is not None else (whole[1], whole[0], whole[2])
        old = self._too_old(msg, task_id)
        if old:
            return old
        return self._run(lambda: self._answer(task_id, verb, args, quote=quote if bare is not None else ""))

    def _draft_quoted(self, msg: dict, quote: str) -> Optional[str]:
        """A courier alone (「顺丰」 / 「中通」 …) quoting the draft notice of an order a task prepared: that task's
        「任务 T 顺丰」; None for anything else (the draft's own answers, wechat_review)."""
        d = _DRAFT_HEAD.match(quote)
        bare = parse_bare(str((msg or {}).get("content") or "")) if d else None
        if bare is None or bare[0] != "courier":
            return None
        packet = self._service.store.packet(int(d.group(1)))
        mine = ((packet or {}).get("meta") or {}).get(PACKET_KEY)
        if not isinstance(mine, dict) or mine.get("ask") or not isinstance(mine.get("id"), int):
            return None
        task_id = int(mine["id"])
        old = self._too_old(msg, task_id)
        if old:
            return old
        return self._run(lambda: self._answer(task_id, "courier", bare[1]))

    def _too_old(self, msg: Optional[dict], task_id: int) -> str:
        """An answer WeChat handed over long after it was written (a re-login, a restart: ``admin_commands.message_age``,
        as every other answer of the admin's): not acted on, TOO_OLD_TEXT; "" for one written just now."""
        from .admin_commands import message_age
        age = message_age(msg, self._clock(), getattr(self._service, "_local", None))
        if age is None:
            return ""
        logger.info("PRM: 「做事」: an answer read %.0f s after it was written; not acted on", age)
        return TOO_OLD_TEXT.format(task=task_id, minutes=max(1, int(round(age / 60))))

    def admin_command(self, text, msg: Optional[dict] = None, is_command=None) -> Optional[Callable[[], str]]:
        """The command ``text`` is (``run()`` answers it), or None: a typed 「任务 T …」 in the admin's own chat, or the
        second half of one quoting a 「任务 T」 notice; without ``msg`` (the relay asking) only the words count.  A whole
        「任务 T …」 typed while quoting another message (2026-11-27: the ready order's draft notice, whose colour line
        says 「任务 T 加 编码」) is typed text all the same: it names its task itself.  PRM_TASK_WORDS: 「任务 T <words>」
        that no fixed answer takes is understood (``TaskWords.on_typed``); ``is_command`` (the admin handler's): what a
        quote's words may not be."""
        if not self.on:
            return None
        from .admin_commands import message_how
        how = message_how(msg, self._admin, self._service.store)
        if how is None:
            return None
        if how == "quote":
            reply = self.quoted(msg, is_command)
            if reply is not None:
                return lambda: reply
            how = ""
        parsed = parse_answer(text)
        if parsed is None:
            heard = re.sub(r"^\[语音\]\s*", "", str(text or "").strip()) if how == "voice" else text
            named = self.words.on_typed(heard) if self.words.on else None
            if named is None:
                return None
            if how:
                return lambda: f"「任务 {named[0]} …」要打字发（语音不算，免得听错）"
            old = self._too_old(msg, named[0])
            if old:
                return lambda: old
            return lambda: self._run(lambda: self.words.start(named[0], named[1], msg))
        if how:
            return lambda: f"「任务 {parsed[1]} …」要打字发（语音不算，免得听错）"
        verb, task_id, args = parsed
        old = self._too_old(msg, task_id)
        if old:
            return lambda: old
        return lambda: self._run(lambda: self._answer(task_id, verb, args))

    def _run(self, fn: Callable[[], str]) -> str:
        try:
            return fn()
        except Exception:
            logger.exception("PRM: 「做事」: the admin's answer failed")
            return "处理「任务 …」的时候出错了（详见日志）：请到控制台看一下她的合作单"

    def _drop_draft(self, task: dict) -> None:
        """The draft a task made that still waits is not sent (the console's 「不发」).  Never called under ``_lock``:
        ``decide`` is the service's, and the service holds its own lock around ``heard`` (which takes ours)."""
        if not task.get("packet_id"):
            return
        packet = self._service.store.packet(int(task["packet_id"]))
        if packet is not None and packet["status"] == PENDING:
            self._service.decide(packet["id"], "drop")

    def _answer(self, task_id: int, verb: str, args: tuple, quote: str = "") -> str:
        store, now = self._service.store, self._clock()
        task = store.task(task_id)
        if task is None:
            return f"没有任务 {task_id}"
        if verb == "word" and args[-1] == "执行":
            if self.shadow:
                return TRIAL_EXECUTE
            return (f"任务 {task_id} 的寄样单是草稿 #{task['packet_id']}：回「执行 {task['packet_id']}」"
                    if task.get("packet_id") else f"任务 {task_id} 还没有准备好的寄样单")
        closed = f"任务 {task_id} 已经{'办完' if task['state'] in ('done', 'done_by_hand') else '结束'}了"
        if task["state"] not in LIVE:
            return closed
        party = store.party(task["party_id"]) or {}
        if verb == "word" and args[-1] == SAME_NAME_WORD:
            return self._same_names(task, party)   # (review 2026-12-04 L-f: the namesakes the question left out)
        if verb == "word" and args[-1] in ("不办", "线下"):
            self._drop_draft(task)                     # (before ``_lock``: see ``_drop_draft``)
            if args[-1] == "不办":
                self._close(task, "dropped", now, why="admin")
                return f"好的，任务 {task_id} 不办了"
            # (phase 1 builds no offline order: a person makes it; the sync attaches it to her deal when it can)
            self._close(task, "ended", now, why="offline")
            return (f"好的。线下单这一版机器人不建：请在聚水潭手动建一张线下寄样单；任务 {task_id} 交给你了"
                    f"（{self._name(task, party)}那边我不回）")
        if task["state"] == "executing":               # (its order is being made: a change would prepare nothing, 4.3)
            return f"任务 {task_id} 的寄样单 #{task.get('packet_id')} 已经在建了，这一单不再改：{self._change_note(task)}"
        # (「好了」: the pictures fetched again and their words read before ``_lock``, review 2026-12-03)
        # (2026-12-04: one still not here is opened in the window as a draft's is, PRM_OPEN_PICTURES on)
        with ledger_steps.during(ledger_steps.ADMIN_DONE):        # (图片台账: the looks of 「好了」, 2026-12-08)
            fetched = self._fetch_again(task, now, window=True) if verb == "word" else {}
        if verb in HAT_VERBS and len(args) - (verb == "code") > CODES_MAX:
            return f"任务 {task_id}：一次最多给 {CODES_MAX} 个编码，分几次发"
        with self._lock:                               # (a preparation's answer writes ``fields`` too: one at a time)
            task = store.task(task_id)
            if task is None or task["state"] not in LIVE:
                return closed
            fields = dict(task["fields"] or {})
            answered = dict(fields.get("answered") or {})
            reply, again = "", True
            if verb == "word":                         # 「好了」
                with ledger_steps.during(ledger_steps.ADMIN_DONE):
                    self._recollect(task, now, fetched)
                reply = f"好的，任务 {task_id} 我再认一次图"
            elif verb == "pick":
                n = int(args[0])
                cands = fields.get("candidates") or []
                if not 1 <= n <= len(cands):
                    return f"任务 {task_id} 没有第 {n} 位：回「任务 {task_id} 小红书 号码」直接给号"
                answered["candidate"] = cands[n - 1]
                answered["candidate_at"] = now         # (review 2026-12-05 M4: a refusal after it wins; the fourth:
                answered["candidate_seq"] = store.next_seq()    # in the store's own order, whatever the clock says)
                for gone in ("account", "account_at", "account_seq"):
                    answered.pop(gone, None)
                c = cands[n - 1]
                reply = (f"好的，任务 {task_id} 用第 {n} 位（{ACCOUNT_LABELS.get(c.get('platform'), '')}号 "
                         f"{tail(c.get('account') or c.get('uid'))}），记到她的合作单上")
                if c.get("account"):
                    self._link(task, party, {**c, "source": "admin"}, now)
            elif verb == "given":
                label, number = args
                kind = "uid" if label.lower() == "uid" else "xhs" if label == "小红书" else "douyin"
                answered["account"] = {"kind": kind, "no": number}
                answered["account_at"] = now
                answered["account_seq"] = store.next_seq()
                for gone in ("candidate", "candidate_at", "candidate_seq"):
                    answered.pop(gone, None)
                reply = f"好的，任务 {task_id} 用{label} {tail(number)}（我在聚水潭核一下）"
            elif verb == "drop":
                j = int(args[0])
                answered["drop"] = sorted(set(answered.get("drop") or []) | {j})
                _keep(answered, "codes", {k: v for k, v in (answered.get("codes") or {}).items() if str(k) != str(j)})
                _keep(answered, "styles", {k: v for k, v in (answered.get("styles") or {}).items() if str(k) != str(j)})
                reply = f"好的，任务 {task_id} 第 {j} 顶不寄了"
            elif verb == "mark":
                picked = self._marks_of(task, fields, args, quote)
                if isinstance(picked, str):
                    return picked                      # (a letter that names nothing: nothing changed)
                reply = self._picked(task, answered, picked)
            elif verb == "courier":
                said = self._courier_answer(task, fields, answered, args[0])
                if isinstance(said, str):
                    return said                        # (a courier this PC does not have: nothing changed)
                reply, again = said
            elif verb in HAT_VERBS:
                reply = self._hats_answered(task, answered, verb, args, now)
            elif verb == "huopan":
                nos = [x for x in args if x != "00"]
                if not nos or len(nos) > HUOPAN_MAX:
                    return f"任务 {task_id}：货盘的序号写两位数，空格隔开，比如「任务 {task_id} 货盘 01 04」"
                answered["huopan"] = nos               # (the last answer wins: the whole list again)
                reply = f"好的，任务 {task_id} 寄货盘上的 {'、'.join(nos)}（颜色照她说的，没说就问她）"
            fields["answered"] = answered
            if not again:                              # (kept for the next preparation; nothing to prepare now)
                store.update_task(task_id, now, fields=fields)
                return reply
            # (its order waiting: not run until this preparation's result is in, 2026-12-01)
            fields = self._again_fields(task, fields, "hats" if verb in (*HAT_VERBS, "drop", "mark", "huopan")
                                        else "pictures" if verb == "word" else "courier" if verb == "courier"
                                        else "account", now, admin=True)
            # (``gen``: a preparation of the answers before this one is outdated, its result never a draft, 12-01)
            fields["gen"] = int(fields.get("gen") or 0) + 1
            fields.pop("told", None)                   # (the admin answered: what the next preparation finds is told,
            #                                            the same words as before too: never 「我核一下」 and then silence)
            store.update_task(task_id, now, fields=fields, state="open")
            reply += self._settle(task_id, now, at_once=verb == "word")
            self._save()
        store.add_event(task["deal_id"], task["party_id"], "task_line", {"task": task_id, "admin": verb},
                        actor="admin", now=now)
        return reply

    def _settle(self, task_id: int, now: float, at_once: bool = False) -> str:
        """The admin answered (2026-12-01, r2: four answers in a minute were four preparations and two drafts): the
        task is prepared ANSWER_SETTLE_SEC after his LAST answer, every answer in it (「好了」: at once); a preparation of
        it already queued or running is cancelled (``_cancel_prep``: its result would be of the answers before).  What
        the reply adds: the first answer of a batch says it once (AGAIN_SOON), the others nothing.  Under ``_lock``."""
        state = self._load()
        key = str(int(task_id))
        self._cancel_prep(state, task_id, now)
        batch = state.setdefault("batch", {})
        said = batch.get(key)
        if at_once or said == "now":
            state["due"][key] = now
            batch[key] = "now"
            return ""
        state["due"][key] = now + ANSWER_SETTLE_SEC
        batch[key] = "soon"
        return "" if said else AGAIN_SOON.format(sec=ANSWER_SETTLE_SEC)

    def _cancel_prep(self, state: dict, task_id: int, now: float) -> None:
        """The task's preparation that is queued or running, cancelled (2026-12-01): a queued one at once, a running one
        asked to stop (the worker stops at its next heartbeat); its answer, if one still comes, is no one's
        (``_on_prepare``: ``prep`` is not it) and its sheets go.  Under ``_lock``."""
        prep = state.get("prep")
        if not prep or int(prep.get("task") or 0) != int(task_id):
            return
        state["prep"] = None
        try:
            what = self._service._relay.store.cancel(int(prep["id"]), now)
        except Exception:
            logger.exception("PRM: 「做事」: job #%s could not be cancelled", prep.get("id"))
            what = ""
        if what == "cancelled":                        # (cancelled while queued: no answer will come, ``_forget``)
            try:
                self._service._relay.store.replace_meta(int(prep["id"]), {"op": PREPARE_OP,
                                                                          "summary": {"cancelled": True}})
            except Exception:
                logger.exception("PRM: 「做事」: what job #%s held could not be cut", prep.get("id"))
        self._drop_files(prep["id"])
        logger.info("PRM: 「做事」: task %d: the admin answered again; job #%s cancelled (%s), prepared again with every "
                    "answer", task_id, prep.get("id"), what or "?")

    def _marks_of(self, task: dict, fields: dict, pairs: tuple, quote: str):
        """The candidates an answer's letters name (「任务 T 3 a」, 「1 b 3 a」, 「a」 quoting a question about one
        picture): ``[(picture, letter, style)]``, or the one line that refuses it (nothing changed).  A letter means what
        it meant in the notice it answers: every letter a picture was offered keeps its style for the task's life
        (``fields.marks``, ``_marked``), so an older notice's letter never picks another style; one never offered is
        refused with the newest question's letters.  「a」 alone (only ever quoting): the picture the quoted question
        asked about as the bot told it (``_quoted_pictures``), when it asked about exactly one."""
        n = task["id"]
        table = fields.get("marks") if isinstance(fields.get("marks"), dict) else {}
        offered = fields.get("offered") if isinstance(fields.get("offered"), dict) else {}
        if not table:
            return NO_MARKS.format(task=n)
        out, seen = [], set()
        for no, letter in pairs:
            if not no:
                asked = self._quoted_pictures(fields, quote)
                if asked is None:
                    return NOTICE_UNKNOWN.format(task=n)
                if len(asked) != 1:
                    return (WHICH_PICTURE.format(task=n, count=len(asked), example=f"{asked[0]} {letter}") if asked
                            else NOTHING_ASKED.format(task=n))
                no = str(asked[0])
            if no in seen:
                return TWICE_MARK.format(task=n, no=no)
            seen.add(no)
            options = table.get(str(no)) if isinstance(table.get(str(no)), dict) else {}
            if not options:
                return NO_CHOICE.format(task=n, no=no)
            if letter not in options:
                letters = [m for m in offered.get(str(no)) or sorted(options) if m in options]
                return BAD_MARK.format(task=n, no=no, mark=letter, marks="、".join(letters))
            out.append((int(no), letter, str(options[letter])))
        return out

    @staticmethod
    def _quoted_pictures(fields: dict, quote: str) -> Optional[list]:
        """The pictures the question a quote is of asked about with letters, as the bot remembered that question when
        it told it (``_remember``): the notice whose words the quote's are the start of (WeChat may cut a quote) or
        start with (it may carry the line about its pictures); None when no remembered question is it, or several that
        asked about other pictures are (a quote too short to tell)."""
        q = _flat(quote)
        if not q:
            return None
        hits = {tuple(n.get("pics") or []) for n in fields.get("notices") or [] if isinstance(n, dict)
                and isinstance(n.get("text"), str) and n["text"] and (n["text"].startswith(q) or q.startswith(n["text"]))}
        return list(hits.pop()) if len(hits) == 1 else None

    @staticmethod
    def _picked(task: dict, answered: dict, picked: list) -> str:
        """The candidates the admin picked: picture N's hat is that style (``answered.styles``; the next preparation
        gives it its colour by the rules), the last answer winning over a code given or a 「去掉」 of that picture.
        Under ``_lock``; the reply."""
        styles = {str(k): v for k, v in (answered.get("styles") or {}).items() if str(k).isdigit()}
        codes = {str(k): v for k, v in (answered.get("codes") or {}).items()}
        drop = list(answered.get("drop") or [])
        for no, _, style in picked:
            styles[str(no)] = style
            codes.pop(str(no), None)
            drop = [x for x in drop if x != no]
        _keep(answered, "styles", styles)
        _keep(answered, "codes", codes)
        _keep(answered, "drop", drop)
        return f"好的，任务 {task['id']} " + "，".join(f"第 {no} 张图是 {letter}：{style}" for no, letter, style in picked)

    def _courier_answer(self, task: dict, fields: dict, answered: dict, code: str):
        """「任务 T 顺丰」 (2026-12-01): the task's courier from now on (``answered.courier``: it wins over her words and
        stays), checked against the couriers this PC may use when its worker said them (``fields.couriers``:
        COURIER_MISSING, nothing changed; not said, an older worker: tried, COURIER_TRY, the result says).  ``(reply,
        prepare again)``: again when an order waits or a preparation is settling, queued or running (review of b737566
        #2: whatever it was given is not what he wants now, it is cancelled and prepared again); the courier the waiting
        order has already with nothing in flight, or no order yet (a question waits): kept, nothing prepared.  Under
        ``_lock``."""
        n, name = task["id"], _courier(code)
        known = self._courier_known(fields)
        if not code or (known and code not in known):
            return COURIER_MISSING.format(task=n, have="、".join(dict.fromkeys(_courier(c) for c in known)),
                                          want=name, code=code or "?")
        answered["courier"] = code
        packet = self._service.store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        waiting = (packet is not None and packet["status"] == PENDING and not (packet.get("meta") or {}).get(ASK_KEY))
        current = str((((packet or {}).get("platform") or {}).get("action") or {}).get("logistics") or "").upper() \
            if waiting else ""
        state = self._load()
        flight = (str(n) in state["due"] or int((state.get("prep") or {}).get("task") or 0) == n
                  or task["state"] in ("open", "preparing"))
        tryout = "" if known else COURIER_TRY.format(name=name)
        if current == code and not flight:
            return f"好的，任务 {n} 就用{name}（现在这一单已经是{name}）", False
        if not waiting and not flight and task["state"] != "ready":
            return f"好的，任务 {n} 建单时用{name}{tryout}", False
        return f"好的，任务 {n} 改发{name}{tryout}", True

    def _hats_answered(self, task: dict, answered: dict, verb: str, args: tuple, now: float) -> str:
        """The admin's hats (2026-11-27), kept in ``answered`` for every next preparation, the last answer winning:
        ``code`` (「任务 T N 编码 …」: picture N's hats are exactly these codes, ``codes[N]``; the picture no longer
        dropped, nor a candidate picked for it), ``add`` (「任务 T 加 编码 …」: hats tied to no picture, ``added``),
        ``remove`` (「任务 T 去掉 编码」: never this hat, ``removed``; given or added before, it goes there too).  A code
        given or added is confirmed for the deal's photo gate (a person named it, as ever); none of them is held by the
        worker.  Under ``_lock``; the reply."""
        n = task["id"]
        codes = list(args[1:] if verb == "code" else args)
        given = {str(k): _codes_of(v) for k, v in (answered.get("codes") or {}).items() if str(k).isdigit()}
        added, removed = _codes_of(answered.get("added")), _codes_of(answered.get("removed"))
        if verb == "remove":
            removed = list(dict.fromkeys([*removed, *codes]))[-ANSWERED_MAX:]
            added = [c for c in added if c not in codes]
            given = {k: [c for c in v if c not in codes] for k, v in given.items()}
            had = {str(i.get("code")) for i in task["items"] if isinstance(i, dict) and i.get("code")}
            reply = (f"好的，任务 {n} 不寄 {'、'.join(codes)} 了" + (
                "（上次准备的单里本来就没有它）" if had and not set(codes) & had else ""))
        else:
            removed = [c for c in removed if c not in codes]
            for code in codes:                         # (a person named it: the photo gate takes it)
                self._service.store.confirm_photo(task["deal_id"], code, None, now)
            if verb == "code":
                j = int(args[0])
                given[str(j)] = codes
                _keep(answered, "drop", [x for x in answered.get("drop") or [] if x != j])
                _keep(answered, "styles", {k: v for k, v in (answered.get("styles") or {}).items() if str(k) != str(j)})
                reply = (f"好的，任务 {n} 第 {j} 顶用 {codes[0]}" if len(codes) == 1 else
                         f"好的，任务 {n} 第 {j} 张图寄这 {len(codes)} 顶：{'、'.join(codes)}")
            else:
                added = list(dict.fromkeys([*added, *codes]))[-ANSWERED_MAX:]
                reply = f"好的，任务 {n} 加上 {'、'.join(codes)}（不跟图）"
        _keep(answered, "codes", {k: v for k, v in given.items() if v})
        _keep(answered, "added", added)
        _keep(answered, "removed", removed)
        return reply

    def _change_note(self, task: dict) -> str:
        """What the admin can still do about an order being made: an order a task prepared is audited right after it is
        made (its preview's plan ``("create", "audit")``, 2026-11-27): no time to change it while it waits for an audit."""
        packet = self._service.store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        run = (((packet or {}).get("platform") or {}).get("preview") or {}).get("run") or {}
        if "audit" in (run.get("steps") or []):
            return "要改请马上到聚水潭看（建好接着就审核，审过仓库就发货）"
        return "要改请到聚水潭改（待审核的单能改）"

    def _fetch_again(self, task: dict, now: float, window: bool = False, only: Optional[set] = None) -> dict:
        """「任务 T 好了」, the slow part, never under ``_lock`` (review 2026-12-03): the pictures that did not reach this PC
        fetched again from their messages (only one whose message names its file, MSG_KEPT's ``media_names``: found by
        that name or not at all, never by its time), and PRM_PICTURE_TEXT's words of each read as her line has them when
        it came in time (``PrmService._picture_words``: 「（图里的字：…）」, masked), all of them within one reader's
        budget (picture_text's JOB_SEC): ``{line n: (files, words)}``.  Never raises.  ``window`` (2026-12-04,
        PRM_OPEN_PICTURES on): one still not found is opened in the WeChat window as a draft's is (``PrmService.
        _held_of``: off, as before); ``only``: these lines' only (``_open_lost``)."""
        from ..relay.attachments import Held
        from .picture_text import HER_NOTE
        svc = self._service
        reader = getattr(svc, "picture_text", None)
        budget = None
        out: dict = {}
        held_of = getattr(svc, "_held_of", None) if window else None
        for x in task.get("lines") or []:
            msg = x.get("msg")
            if not isinstance(msg, dict) or x.get("files") or not msg.get("media_names"):
                continue
            if attachment_kind(msg) != "image" or (only is not None and int(x.get("n") or 0) not in only):
                continue
            try:
                held = held_of("image", msg, now) if callable(held_of) else Held("image", msg, now)
                collected, problems = svc._relay.collect([held])
            except Exception:
                logger.exception("PRM: 「做事」: a picture of task %d could not be fetched again", task["id"])
                continue
            if not collected:
                opener = getattr(svc, "open_pictures", None) if callable(held_of) else None
                try:                                   # (the window opened for it and still no file: said, 12-04)
                    if opener is not None and opener.window_opened(str(msg.get("chat_id") or ""),
                                                                   str(msg.get("message_id") or "")):
                        self._tried.add((int(task["id"]), int(x.get("n") or 0)))
                except Exception:
                    pass
                continue
            words = ""
            if reader is not None and HER_NOTE.split("{")[0] not in str(x.get("text") or ""):
                try:
                    budget = budget or reader.budget()
                    party = svc.store.party(task["party_id"]) or {"id": task["party_id"]}
                    hidden = str(x.get("chat") or "").endswith("@chatroom")      # (a group's: bosses' names hidden)
                    words = svc._picture_words("image", tuple(collected), party, hidden, now, budget)[0]
                except Exception:
                    logger.exception("PRM: 「做事」: the words of a picture of task %d fetched again could not be read",
                                     task["id"])
            out[int(x.get("n") or 0)] = ([list(f) for f in collected][:TASK_FILES], words)
        return out

    def _recollect(self, task: dict, now: float, fetched: Optional[dict] = None) -> None:
        """「任务 T 好了」 under ``_lock``: what ``_fetch_again`` found (outside the lock) written on the lines still without
        their picture, by line; a 聊天记录's pictures looked for again (``_recollect_kept``)."""
        lines = task["lines"]
        self._apply_fetched(lines, fetched)
        self._recollect_kept(task, lines, now)        # (老板私聊交代的事: a 聊天记录's pictures, the service looks again)
        self._service.store.update_task(task["id"], now, lines=lines)

    @staticmethod
    def _apply_fetched(lines: list, fetched: Optional[dict]) -> None:
        """What ``_fetch_again`` found written on the lines still without their picture (in place), by line."""
        for x in lines:
            got = (fetched or {}).get(int(x.get("n") or 0))
            if got is None or x.get("files"):
                continue
            files, words = got                         # (its number stays: ``pics``, 2026-12-01)
            x["files"] = files
            x["lost"] = 0
            x["text"] = _LOST.sub("）", x["text"]) + words

    def _recollect_kept(self, task: dict, lines: list, now: float) -> None:
        """「任务 T 好了」 for a boss's line whose pictures the service knows where to look for again (老板私聊交代的事,
        PRM_BOSS_DM: a 聊天记录 he forwarded privately, ``PrmService.task_pictures_again``): the files found now join the
        line, its words lose the notes of those pictures, its lost ones are counted again."""
        again = getattr(self._service, "task_pictures_again", None)
        if not callable(again):
            return
        for x in lines:
            if not int(x.get("lost") or 0) or x.get("who") != "boss":
                continue
            try:
                got = again(task, x, now)
            except Exception:
                logger.exception("PRM: 「做事」: the pictures of a line of task %d could not be looked for again",
                                 task["id"])
                continue
            if got:
                self._apply_kept(x, got)

    @staticmethod
    def _apply_kept(x: dict, got: tuple) -> int:
        """A record line's pictures found again (``task_pictures_again``'s ``(files, words)``) joined to it (in place):
        its files, its words without the notes of those pictures, its lost ones counted again; how many joined."""
        files, text = got
        had = len(x.get("files") or [])
        x["files"] = [*(x.get("files") or []), *(list(f) for f in files)][:TASK_FILES]
        x["text"] = str(text)[:LINE_CHARS]
        # (the pictures found are some of the ones that were not here: counted as data, never read off the words;
        # the line keeps its numbers, the files found taking the numbers of the ones not here, in order)
        joined = len(x["files"]) - had
        x["lost"] = max(0, int(x.get("lost") or 0) - joined)
        return joined

    # ── the admin's chat ──────────────────────────────────────────────────

    def _tell(self, key: str, text: str, files=(), task: Optional[dict] = None) -> None:
        """One notice to the admin's chat (BossGroups ``owe``, TAG).  ``files``: 对图单 (``[{"name", "path", "why"}]``)
        that go right after it (``told``), the notice saying so (PICTURES_LINE); only a picture among the relay's files
        that is on this PC and small enough (wechat_review's checks) goes, the notice says when none can (PICTURES_NONE);
        the rest are deleted.  A notice with pictures has a key of its own (two in one second never share their
        pictures, 2026-12-01)."""
        files = [f for f in files or [] if isinstance(f, dict) and f.get("path")]
        if not text or not self._service.admin_chat_ok():
            self._drop_pictures(files)
            return
        if files:
            key = f"{key}:{uuid.uuid4().hex[:8]}"
            text = self._with_pictures(key, text, files, task)
        self._service.boss_groups.owe(key, text, TAG)

    # ── a notice's pictures (2026-11-28) ──────────────────────────────────

    def _pics(self) -> dict:
        """The notices' pictures owed, ``{key: {"task", "deal", "trial", "files", "at", "told", "sent", "tries",
        "next"}}`` (prm_meta PICS_STATE).  Only under ``_pics_lock``."""
        if self._pics_state is None:
            try:
                raw = json.loads(self._service.store.meta_value(PICS_STATE) or "{}")
            except ValueError:
                raw = {}
            raw = raw if isinstance(raw, dict) else {}
            self._pics_state = {str(k): v for k, v in raw.items() if isinstance(v, dict)
                                and isinstance(v.get("files"), list)}
        return self._pics_state

    def _pics_save(self) -> None:
        """Only under ``_pics_lock``."""
        state = self._pics_state or {}
        self._service.store.set_meta_value(PICS_STATE, json.dumps(state, ensure_ascii=False, sort_keys=True)
                                           if state else "")

    def _with_pictures(self, key: str, text: str, files: list, task: Optional[dict]) -> str:
        """``text`` with its line about the pictures, the ones that can go kept for ``told`` (PICS_STATE: the notice's
        key, its task, the files, how many went, the tries); the others deleted."""
        svc = self._service
        review = svc.wechat_review
        able = [f for f in files if review._relay_picture(f["path"]) and review._sendable(f["path"])]
        self._drop_pictures([f for f in files if f not in able])
        if getattr(svc, "_send_file", None) is None or not able:
            self._drop_pictures(able)
            why = "这台电脑发不了图" if getattr(svc, "_send_file", None) is None else "图不在这台电脑上"
            return f"{text}\n{PICTURES_NONE.format(why=why)}"
        whys = list(dict.fromkeys(_cut_why(f.get("why")) for f in able))
        with self._pics_lock:
            self._pics()[key] = {"task": int((task or {}).get("id") or 0), "deal": int((task or {}).get("deal_id") or 0),
                                 "trial": self.shadow, "files": [{k: str(f.get(k) or "") for k in ("name", "path", "why")}
                                                                 for f in able],
                                 "at": self._clock(), "told": False, "sent": 0, "tries": 0, "next": 0.0}
            self._pics_save()
        return f"{text}\n{PICTURES_LINE.format(n=len(able), what='；'.join(w for w in whys if w) or '她的图和店里的图并排')}"

    def told(self, key: str, went: bool) -> None:
        """BossGroups' ``told_hook``: a line owed left the queue (``went``: the admin's chat took it).  A 「任务 T」 notice
        with pictures (PICS_STATE): they go now, right after it (``_send_pictures``); its line dropped (never taken, or no
        admin's chat): they are deleted.  Any other line: nothing.  It may run under the BossGroups lock (a scan's
        ``_auto_tell``): it takes ``_pics_lock`` alone, never the Tasks lock (PICS_STATE).  Never raises.  PRM_TASK_WORDS:
        an understanding's line (「任务 T 我理解为：」) is confirmable from when it reached the chat, never when it did not
        (``TaskWords.told``: its own lock alone, too)."""
        if self.words.on:
            self.words.told(key, went)
        try:
            with self._pics_lock:
                entry = self._pics().get(str(key)) if self.on else None
                if entry is None:
                    return
                if not went:
                    self._pics().pop(str(key), None)
                else:
                    entry["told"] = True
                self._pics_save()
            if not went:
                self._drop_pictures(entry.get("files") or [])
                logger.info("PRM: 「做事」: task %s: its notice did not go; its %d sheet(s) deleted", entry.get("task"),
                            len(entry.get("files") or []))
                return
            self._send_pictures(str(key), self._clock(), first=True)
        except Exception:
            logger.exception("PRM: 「做事」: the pictures after a notice failed")

    def _send_pictures(self, key: str, now: float, first: bool = False) -> None:
        """The pictures of a notice that went, in order, from the first not sent yet: all went: deleted, and when an
        earlier try had failed one line says they came (PICTURES_LATE); one WeChat did not take: tried again 10 s later,
        doubling, at most 2 minutes apart (wechat_review RETRY_SEC), SEND_TRIES times, then given up with one line
        (PICTURES_FAILED); no admin's chat any more, or its task over (「任务 T 不办」, done, ended: 2026-12-01): deleted,
        nothing said.  ``first`` (right after the notice, ``told``: maybe under the BossGroups lock): never gives up nor
        says a line, the sweep does (``_tell`` takes the BossGroups lock).  Takes no lock but ``_pics_lock``."""
        from .wechat_review import RETRY_SEC, SEND_TRIES
        with self._pics_lock:
            entry = self._pics().get(key)
            if entry is None or key in self._pics_busy:
                return
            self._pics_busy.add(key)
            files = list(entry.get("files") or [])
            start = int(entry.get("sent") or 0)
        try:
            task = self._service.store.task(int(entry.get("task") or 0)) if entry.get("task") else None
            if entry.get("task") and (task is None or task.get("state") not in LIVE):
                self._forget_pictures(key, files)
                logger.info("PRM: 「做事」: task %s is over: its sheet(s) not sent, deleted", entry.get("task"))
                return
            for n, picture in enumerate(files[start:], start):
                went = self._picture_to_admin(picture["path"])
                if went is True:
                    with self._pics_lock:
                        current = self._pics().get(key)
                        if current is not None:
                            current["sent"] = n + 1
                            self._pics_save()
                    continue
                with self._pics_lock:
                    current = self._pics().get(key)
                    tries = int((current or {}).get("tries") or 0) + 1
                    done = went is None or (tries >= SEND_TRIES and not first)
                    if current is not None and not done:
                        current.update(tries=tries, next=now + min(RETRY_SEC[0] * 2 ** (tries - 1), RETRY_SEC[1]))
                        self._pics_save()
                if not done:
                    logger.warning("PRM: 「做事」: task %s: a sheet was not taken by the admin's chat (try %d)",
                                   entry.get("task"), tries)
                    return
                self._forget_pictures(key, files)
                logger.warning("PRM: 「做事」: task %s: its sheet(s) did not reach the admin's chat%s; given up",
                               entry.get("task"), "" if went is None else f" after {tries} tries")
                if went is False:
                    self._tell(self._sheets_key(entry), PICTURES_FAILED.format(trial=TRIAL if entry.get("trial") else "",
                                                                               task=entry.get("task")))
                return
            self._forget_pictures(key, files)
            logger.info("PRM: 「做事」: task %s: %d sheet(s) sent after its notice", entry.get("task"), len(files))
            if int(entry.get("tries") or 0) > 0 and not first:
                self._tell(self._sheets_key(entry), PICTURES_LATE.format(trial=TRIAL if entry.get("trial") else "",
                                                                         task=entry.get("task")))
        finally:
            with self._pics_lock:
                self._pics_busy.discard(key)

    def _forget_pictures(self, key: str, files) -> None:
        with self._pics_lock:
            if self._pics().pop(key, None) is not None:
                self._pics_save()
        self._drop_pictures(files)

    @staticmethod
    def _sheets_key(entry: dict) -> str:
        """The key of a line about a notice's pictures (PICTURES_LATE / PICTURES_FAILED): one of its own, never a
        notice's (2026-12-01: 「task:T:pictures:<秒>」 was the question's notice's too)."""
        return f"task:{entry.get('task')}:sheets-said:{uuid.uuid4().hex[:8]}"

    def _pictures_due(self, now: float) -> None:
        """The sweep's part (no lock held): a notice's pictures WeChat did not take, again when due
        (``_send_pictures``); pictures whose notice never left the queue in PICS_STALE_SEC (a round lost): deleted."""
        with self._pics_lock:
            pics = dict(self._pics())
        for key, entry in pics.items():
            if entry.get("told") and now >= float(entry.get("next") or 0):
                self._send_pictures(key, now)
            elif not entry.get("told") and now - float(entry.get("at") or now) >= PICS_STALE_SEC:
                self._forget_pictures(key, entry.get("files") or [])
                logger.info("PRM: 「做事」: task %s: its notice never went; its sheet(s) deleted", entry.get("task"))

    def _picture_to_admin(self, path: str) -> Optional[bool]:
        """One picture to the admin's chat (the service's file sender): True when it went, False when WeChat did not take
        it now, None when there is no admin's chat or no file sender any more."""
        svc = self._service
        sender = getattr(svc, "_send_file", None)
        if sender is None or not svc.admin_chat_ok():
            return None
        try:
            return bool(sender(svc.wechat_review.admin, str(path)))
        except Exception:
            logger.exception("PRM: 「做事」: a sheet could not be sent to the admin's chat")
            return False

    @staticmethod
    def _drop_pictures(files) -> None:
        """Delete these 对图单 (her photo is on them); a list of ``{"path"}`` or of paths."""
        paths = [f.get("path") if isinstance(f, dict) else f for f in files or []]
        if not any(paths):
            return
        try:
            from . import draft_context
            draft_context.delete_files([p for p in paths if p])
        except Exception:
            logger.exception("PRM: 「做事」: a sheet could not be deleted")

    def _executing_text(self, task: dict, line: dict) -> str:
        party = self._service.store.party(task["party_id"]) or {}
        quote = self._quote(line.get("text"), task, party, 30)
        return (f"#{task.get('packet_id')} 已经在建了，{self._name(task, party)}刚才又说了：「{quote}」。"
                + self._change_note(task))

    # ── clean-up, status ──────────────────────────────────────────────────

    def purge(self, deal_id: int) -> int:
        """8.2 clean-up of a deal: its lines kept here and its tasks' lines, fields, account and items."""
        dropped = self._service.store.scrub_tasks(int(deal_id), self._clock())
        self.words.purge(int(deal_id))                 # (PRM_TASK_WORDS: its understandings of her tasks)
        if self._service.store.meta_value(STATE):
            with self._lock:
                if self._load()["deals"].pop(str(int(deal_id)), None) is not None:
                    dropped += 1
                    self._save()
        files: list = []
        with self._pics_lock:                          # (her photo is on the sheets owed)
            gone = [k for k, e in self._pics().items() if int(e.get("deal") or 0) == int(deal_id)]
            files = [f for k in gone for f in self._pics().pop(k).get("files") or []]
            if gone:
                self._pics_save()
        self._drop_pictures(files)
        return dropped

    def status(self) -> dict:
        with self._lock:
            state = self._load() if self.on else {"spot": None, "prep": None, "pause": 0}
            return {"mode": self.mode, "spot": (state.get("spot") or {}).get("id"),
                    "prep": (state.get("prep") or {}).get("id"), "pause": state.get("pause") or 0}


def _flat(text) -> str:
    """Words with no white space (a quote and the notice it is of compared: WeChat may change line breaks)."""
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(text or "")))


def _lines(head: str, points=(), answers=()) -> str:
    from .service import notice_lines                  # (the service imports this module)
    return notice_lines(head, points, answers)


def _cut_why(why) -> str:
    """A sheet's reason as a notice's pictures line names it: up to its first 「；」 (「只给运营看…」 is said by the line
    itself), at most 40 characters."""
    text = " ".join(str(why or "").split()).split("；")[0]
    return text if len(text) <= 40 else text[:39] + "…"


def _codes_of(value) -> list:
    """The codes an answer kept: a list (an older bot's one code of a picture: a string), each of _HAT's shape, upper
    case, each once."""
    values = value if isinstance(value, list) else [value]
    return list(dict.fromkeys(str(v).strip().upper() for v in values
                              if isinstance(v, str) and re.fullmatch(_HAT, v.strip(), re.I)))


def _keep(answered: dict, key: str, value) -> None:
    """``answered[key] = value``, the key left out when it is empty (a preparation is told what the admin said only)."""
    if value:
        answered[key] = value
    else:
        answered.pop(key, None)


def _courier(code) -> str:
    return {"ZTO": "中通", "SF": "顺丰", "YTO": "圆通", "STO": "申通", "YUNDA": "韵达", "JD": "京东", "EMS": "邮政",
            "JTSD": "极兔", "DBL": "德邦"}.get(str(code or "").upper(), str(code or "") or "照这台电脑配的")


def reply_line(text, files: int = 0) -> str:
    """A ready notice's line of what goes to her once the order is made and verified: the reply, whole (what the admin
    approves); or, for an empty one, that nothing goes (2026-11-28, the user: 「批准并执行」 with no words makes and audits
    the order and sends her nothing); an empty one with ``files``: only they go (2026-12-01)."""
    from .platforms import blank_reply
    if blank_reply(text):
        return f"建好以后只发 {files} 个文件给她（没有文字）" if files else "建好以后什么都不发给她（回复是空的）"
    return f"建好以后发给她：「{str(text).strip()}」"


def style_parts(code: str, style: str = "") -> tuple:
    """``(style, rest)`` of a hat's code as a ready notice groups it (``_hats_compact``): the style the worker named when
    the code starts with it, else the code's own (A7 and its digits), the rest its colour letter and size
    (「A7260727023C-F」: ``("A7260727023", "C-F")``); a code of no such shape is a style of its own, with no rest."""
    code, style = str(code or "").strip(), str(style or "").strip()
    if style and code.startswith(style) and len(code) > len(style):
        return style, code[len(style):]
    m = _STYLE_CODE.match(code)
    return (m.group(1), m.group(2)) if m else (code, "")


def _style_segment(style: str, hats: list, qty: Optional[dict] = None) -> str:
    """「A7260727023：A-F 白色、C-F 米白（你给的编码）」: one style's hats (``[(rest, item)]``) by their colour part and
    colour, 「× 2」 when the order makes more than one of it (``qty``: ``order_codes``); the admin's own marked once for
    the style when all of them are his, else each (「（你给的）」); one the shop does not sell said so."""
    hows = {str(item.get("how") or "") for _, item in hats}
    whole = next(iter(hows)) if len(hows) == 1 and next(iter(hows)) in ADMIN_HOWS else ""
    words = []
    for rest, item in hats:
        colour = " ".join(str(item.get("colour_name") or "").split())[:10]
        word = " ".join(x for x in (rest, colour) if x) or str(item["code"])
        many = int((qty or {}).get(str(item["code"]).upper()) or 1)
        if many > 1 and not item.get("missing"):
            word += f" × {many}"
        if item.get("missing"):
            word += "（没在卖，不寄）"
        elif not whole and str(item.get("how") or "") in ADMIN_HOWS:
            word += f"（{ADMIN_HOWS[str(item['how'])]}）"
        elif str(item.get("how") or "") == PICK_HOW:     # (a candidate the admin picked: how its colour came, 12-01)
            colour = PICK_COLOUR.get(str(item.get("colour") or ""), "")
            word += f"（{PICK_HOW}{'，' + colour if colour else ''}）"
        words.append(word)
    return f"{style}：{'、'.join(words)}" + (f"（{whole}）" if whole else "")


def _balanced(segments: list, count: int) -> list:
    """``segments`` joined with 「；」 on ``count`` lines of about the same length, in their order (two: the cut that
    leaves the two closest, as since 2026-11-28)."""
    if count <= 2:
        cut = min(range(1, len(segments)),
                  key=lambda k: abs(len("；".join(segments[:k])) - len("；".join(segments[k:]))))
        return ["；".join(segments[:cut]), "；".join(segments[cut:])]
    lines, left = [], list(segments)
    for k in range(count, 0, -1):
        if k == 1 or len(left) <= 1:
            lines.append("；".join(left))
            break
        goal = len("；".join(left)) / k

        def off(n: int) -> float:
            return abs(len("；".join(left[:n])) - goal)

        take = 1
        while take < len(left) - (k - 1) and off(take + 1) <= off(take):
            take += 1
        lines.append("；".join(left[:take]))
        left = left[take:]
    return [line for line in lines if line]


def pieces(action) -> int:
    """How many pieces a jst.sample_order makes: the sum of its SKUs' quantities (2026-12-01: what a ready notice's head
    says, 「9 顶」)."""
    action = action if isinstance(action, dict) else {}
    items = action.get("items") or [{"skus": action.get("skus") or []}]
    total = 0
    for item in items if isinstance(items, list) else []:
        for sku in (item.get("skus") or []) if isinstance(item, dict) else []:
            qty = sku.get("qty", 1) if isinstance(sku, dict) else 0
            total += qty if isinstance(qty, int) and not isinstance(qty, bool) else 0
    return total


def order_codes(block) -> Optional[dict]:
    """``{code: pieces}`` of the order a sample order's preview says it makes (2026-12-01, review of f93a683: the
    compact notice told the worker's list of hats and nothing checked it against the order that runs): the 聚水潭
    preview's own answer (its ``preview`` step's JSON, ``goods[].skus[]``: ``itemCode``, ``qty``), when it reads whole,
    every SKU with a code and a quantity, and its pieces are the action's.  None otherwise: the notice cannot say it
    lists the order."""
    if not isinstance(block, dict):
        return None
    step = next((x for x in block.get("steps") or [] if isinstance(x, dict) and x.get("name") == "preview"), None)
    try:
        data = json.loads(str((step or {}).get("raw") or ""))
    except ValueError:
        return None
    goods = data.get("goods") if isinstance(data, dict) else None
    if not isinstance(goods, list) or not goods:
        return None
    out: dict = {}
    for g in goods:
        skus = g.get("skus") if isinstance(g, dict) else None
        if not isinstance(skus, list) or not skus:
            return None
        for k in skus:
            code = str(k.get("itemCode") or "").strip().upper() if isinstance(k, dict) else ""
            qty = k.get("qty") if isinstance(k, dict) else None
            if not code or not isinstance(qty, int) or isinstance(qty, bool) or qty < 1:
                return None
            out[code] = out.get(code, 0) + qty
    return out if sum(out.values()) == pieces(block.get("action")) else None


def city_of(receiver: dict) -> str:
    """Where a receiver is, as a ready notice's head says it: her city without 「市」 (「北京市」: 北京, 「佛山市」: 佛山),
    else her province; never more of an address."""
    city = " ".join(str(receiver.get("city") or "").split())
    if not city or city in _NO_CITY:
        city = " ".join(str(receiver.get("province") or "").split())
    return re.sub(r"(?<=.)[市省]$", "", city)[:12]


def _same(a, b) -> bool:
    try:
        return json.dumps(a, sort_keys=True, ensure_ascii=False) == json.dumps(b, sort_keys=True, ensure_ascii=False)
    except (TypeError, ValueError):
        return False


def _verified(packet: dict) -> bool:
    from . import platforms
    execution = (packet.get("platform") or {}).get("execution") or {}
    return execution.get("outcome") == platforms.VERIFIED
