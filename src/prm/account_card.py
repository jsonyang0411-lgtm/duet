"""达人资料卡 · 平台号 (PRM_ACCOUNT_CARD, default off; 2026-12-02; Windows copilot only, never on the Mac's edge side).

Why (the owner, 2026-12-02): 「有时候达人的 ID 是在老板私信我的聊天记录里，有时候是在群里发的，有时候是在私信里发的。但是到那
一阶段，他就根本不记得这种事情，后面还是会去问达人要这些 ID 之类的，其实一般 ID 都是已经提前发过了的」.  The day before, a
creator asked for exclusive links; her private chat had never held her UID (her samples had been arranged in a group, the
order made by hand), 「建链接」 said it did not know her UID and the owner typed it into the draft note.  Every pipeline
looked for her account on its own, in the few lines in front of it; nothing kept what was said earlier, elsewhere.

This module is the recorder of her 「资料卡」 (step 1: platform accounts only; table ``creator_facts`` in prm.db, one row
a number, ``kind`` dy_no 抖音号 / dy_uid 抖音 UID / xhs_no 小红书号 / wx_id 视频号带货 ID: 2026-12-09, 微信小店's,
never looked up in 聚水潭, read apart by ``card_use.wx_ids``) and its reader (``on``, ``known``, ``uid``, ``text``,
the contract the users of the card and the owner's assistant build on).  Nothing of it is ever sent to her or a group.

1. Hearing (``heard``, PrmService's hooks): every line of a chat of hers the bot reads (her private chat; the groups linked
   to her deal: the boss's groups, those linked by hand or by the scan, her 三方群), whoever wrote it: she (她), her side
   (她那边: another member who is neither ours, a boss, the admin, a cc user nor another registered creator), a boss
   (老板), ours (我们: an operator by hand, PRM_GROUP_OURS' people; never the bot's own drafts, they only repeat).  Its own
   words, the items of a forwarded 聊天记录 (``detail.record``) and the words PRM_PICTURE_TEXT read off its pictures
   (``detail.picture``, source ``picture``); what a boss forwards to this account privately about her (the records
   PRM_BOSS_PREMISE takes, the asks PRM_BOSS_DM reads; source ``boss_dm``).  With PRM_PICTURE_TEXT (2026-12-03) also the
   words of a plain picture the boss, her side or ours posts in her linked group (PrmService ``_card_picture``: his 抖音
   QR card) and of a boss's own plain picture in his private chat sent near a record about her (or naming her side:
   ``_premise_shots``).  The numbers read off a picture nobody settled yet (``picture_ids``) are what 达人的平台号自己找
   asks the admin about first; its 「不是这个号」 rejects one (``refuse``).  A number is what the repo's tested patterns
   read (``numbers_in``): a labelled 小红书号 / 抖音号 / UID (``premise.accounts_in`` and the bot-side twin of the worker's
   ``typed_accounts``, ``tasks._LABELLED``), or a line that is nothing but one account-like token (``tasks._BARE_TOKEN``,
   as ``tasks.typed_account`` reads one: 6–30 letters and digits, one digit at least, not 1–5 digits alone).  Never a
   phone, a hat code, an item id or 抖音 order number (16+ digits), a waybill (``card_waybill``'s shapes), a 聚水潭 sample
   order number, nor any waybill or order number the bot keeps.  A bare token's platform is unknown: it is kept apart
   (prm_meta, BARE_KEPT a creator) and becomes a row only when 聚水潭 knows exactly that number on one platform (4.).

2. Back-fill (``_fill``): once, when the switch first runs, every active creator's private chat, her linked groups and
   her 三方群, and the private chats of the bosses of those groups (only the records a boss sent there that name somebody
   of her side, as PRM_BOSS_PREMISE reads them: ``premise.of_her_side``; a record naming two creators' people: nobody's);
   again for a group when it gets linked to her (a new linked row of her deal).  Through the backend's read-only reader of
   读聊天 (``chat_lines``, pages of FILL_PAGE, ``senders``): up to FILL_DAYS back and FILL_LINES lines a chat, each number
   noted with the line's own time; pictures are not read back (no OCR of history).  FILL_PER_ROUND chats a round and no
   read started after FILL_BUDGET_SEC; where each chat got to is kept in prm_meta (a restart goes on there); a chat that
   cannot be read now is tried again (FILL_TRIES in all).  A backend without the reader (the Mac's edge backend): nothing,
   one log line.

3. 聚水潭's own (``_jst``, every JST_EVERY_SEC): the platform account (and UID) on her sample orders the bot keeps
   (``sample_orders`` of the bot, ``hand_samples`` whose waybill went into her deal) are ``checked`` rows, source ``jst``,
   ``detail.order_tail``; no platform request.  A verified order of the bot's is not copied (the reader has it already).

4. Checking a number heard (``_look``): a ``heard`` 号 / UID (and an owner's number, 6.) is looked up once in 聚水潭 by the
   number, through the worker's read-only op of 达人的平台号自己找 (``account_find.queue_find`` / ``read_find``: `jst find`
   by number; whatever PRM_ACCOUNT_FIND says): exactly one creator with exactly this number → ``checked`` (``detail.uid``
   / ``nickname``; a UID's 号 becomes a ``checked`` 抖音号 row of its own paired by ``detail.uid``); none / several: it
   stays ``heard`` with ``detail.found``.  One look-up in flight, LOOK_HOUR_MAX an hour, a number never twice within
   LOOK_AGAIN_SEC; a stop (login, risk wall, another sub-account, no CLI, the lock not had: platforms.FIND_HALTS; an old
   worker) pauses every look-up PAUSE_SEC.  A number another active creator has (her ``creator_links``, her rows
   ``checked`` / ``confirmed``) is never more than ``heard`` for this one (``detail.shared``) and ``known`` leaves it out.

5. Conflict (``_ask_round``): two different ``heard`` numbers of one kind and nothing ``checked`` / ``confirmed`` on that
   platform: once their look-ups are done (or ASK_WAIT_SEC after), one line to the admin's own chat (BossGroups ``owe``:
   tried again, kept across a restart; nothing without an admin's chat), ASK_TEXT, once for that set of numbers.  The
   answers 「号 <名字> N」 (that row ``confirmed``, the others of the question ``rejected``) / 「号 <名字> 不对」 (all
   ``rejected``).

6. The owner's commands (``admin_command``; only typed text in the admin's own chat, written lately; a question or a
   hesitation is none: ``admin_commands._ended``; her name found as 合作单指令 find one, ``DealCommands._find``):
   「资料卡 <名字>」 (``text``), 「号 <名字> N」, 「号 <名字> 不对」, 「号 <名字> 抖音号|小红书号|UID <号码>」 (a row
   source ``admin``, ``confirmed``; checked in 聚水潭 like the others, its state kept).

7. Clean-up: the deal's 8.2 purge deletes her rows and what prm_meta keeps of her; a creator set inactive keeps them.

8. 读号 (2026-12-04, READ_OP): a line no tested pattern settles but with an account-like token next to an account word
   (``read_tokens``) is read by the worker's small model, a few lines of one creator a request (READ_BATCH, READ_HOUR_MAX,
   READ_DAY_MAX; never the same line twice); what it names stands only in its line as it is (``read_found``) and waits
   apart like a bare token, with its platform's hint, for its check in 聚水潭 (``_look``, ``read_searches``): a row only
   when exactly one creator has exactly it.  An older worker, one without 「做事」's model: readings paused, nothing else.
   A card that read its history before reads it once more for this (``_queue_again``).  An account a boss's link recorded
   by itself (account_find BOSS_SOURCE) is ``checked`` and says so (FROM_BOSS_LINK), never ``confirmed``.
   Review 2026-12-04 N1: the model's ``whose`` is no proof.  A number read becomes ``checked`` only when 聚水潭's
   nickname of it is the nickname written next to it (``said_nick``, ``platforms.find_key``) AND that nickname is one of
   the names that tie it to her (``_ties``; the fourth review, 2026-12-05, ends "tied to her" there, nothing else:
   (a) her 称呼 unless a placeholder or an agency's word, (b) the one creator's name of a group's name the deal was hung
   on BY that name or as its anchor, (c) an account a person confirmed for her or a verified sample order of the bot's
   was built on (its nickname, its UID), (d) a boss's ``sure`` profile link; never a profile link she or her side
   shared, her WeChat name, a member's name, the 达人名单, a hand-made order: more numbers end in the one question,
   intended).  Else the row stays ``heard`` with
   ``detail.untied``: hidden from ``known`` (no user takes it) and ONE question to the admin (``_untied_due`` /
   ``_untied_text``: its last characters, 聚水潭's nickname, who said it; 「号 名字 1」 / 「号 名字 1 2」 / 「号 名字 不对」).
   Review 2026-12-05 M3: another number of a line of hers whose number her name tied is no more than that either (her
   商务 may list another creator's beside hers): the question names it with what tied the other (UNTIED_RIDE); each
   number is asked about once only (``asked_nos``, L1); one a person linked or confirmed for her meanwhile is no
   question (L2).  The fourth review: a refusal (「号 名字 不对」, a conflict's other numbers, 找平台号's 「不是这个号
   N」, the console's 取消关联) takes off the links of that number the bot's own flows made
   (``account_find.refuse_account``) and a link it is newer than shows nowhere (``known``, ``_settled``; the store's own
   order, ``next_seq``, the clock only as the fallback); 「号 名字 N」 tells a 称呼 that ends in digits apart by the
   creators with a question open (``_resolve``; the questions write 「号 小美 25：1」); the untied questions take the
   creators in turn, a stopped one or a line still waiting for its look-ups taking no slot of the round.
   A row a model read says so wherever it is shown (``_from``: 「机器人读出来的」 and 聚水潭's nickname,
   masked: ``_shown_nick``).  Whose a number is (``_taken``) also counts the 达人名单, other creators' sample orders and
   找平台号's refusals of her (「不是这个号 N」), read once a round (``_others``, M1).  A reading's relay job keeps counts
   only once handled (``_cut_read``); its lines go masked as 「做事」's other requests (``_scrub``: phones, labelled
   WeChat ids, the bosses' and our own people's names).

Switch off: nothing is heard, read, looked up, asked or stored; the reader gives nothing (``on`` False, ``known`` [],
``uid`` "", ``text`` []); the commands are no commands.  The admin's chat and the log show a number only by its last TAIL
characters (``tail``); full numbers live in prm.db.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
import unicodedata
from typing import Callable, Optional

from ..edge import text as edge_text
from . import account_find, card_waybill, contact, picture_text, platforms, premise
from . import tasks as task_stage
from .anchor import is_anchor, made_up
from .link_cmd import _CODE as HAT_CODE

logger = logging.getLogger(__name__)

SWITCH = "prm_account_card"          # the config's field (PRM_ACCOUNT_CARD)
STATE = "account_card"               # prm_meta: the back-fill's progress, the look-ups, the questions, bare tokens
TAG = "account_card"                 # BossGroups ``owe``: this feature's admin lines (``card`` is PRM_GROUPS_WECHAT_PICK's)
CHAT = "prm:account-card"            # the look-up job's chat id (op account_find.OP): no WeChat chat, never a draft
OP = account_find.OP

DY_NO, DY_UID, XHS_NO = "dy_no", "dy_uid", "xhs_no"
# 微信小店 (2026-12-09): her 视频号「带货 ID」 (``wx`` and 16 of 0-9 a-f, weixinshop's --appid; not 聚水潭's WXSPH 视频号
# account, not a ``sph…`` 视频号 ID), a kind of its own: platform "wx", never looked up in 聚水潭 (no SEARCH_OF: it knows
# no such number; a person confirms one with 「号 <名字> 带货ID wx…」), never one of the card's dy / xhs users
# (``card_use.entries`` keeps to card_use.PLATFORMS; ``card_use.wx_ids`` reads it)
WX_ID = "wx_id"
KINDS = (DY_NO, DY_UID, XHS_NO, WX_ID)
KIND_LABELS = {DY_NO: "抖音号", DY_UID: "抖音 UID", XHS_NO: "小红书号", WX_ID: "视频号带货 ID"}
PLATFORM_OF = {DY_NO: "dy", DY_UID: "dy", XHS_NO: "xhs", WX_ID: "wx"}
SEARCH_OF = {DY_NO: ("DY", "no"), DY_UID: ("DY", "uid"), XHS_NO: ("XHS", "no")}
_FROM_PREMISE = {"douyin": DY_NO, "uid": DY_UID, "xhs": XHS_NO}
# tasks._LABELLED's patterns, in its order (the bot-side twin of the worker's task_stage.typed_accounts; a test keeps
# the order): 小红书 / 红书 号|账号|ID, 抖音 号|账号|ID, UID
_LABELLED_KINDS = (XHS_NO, DY_NO, DY_UID)

HEARD, CHECKED, CONFIRMED, REJECTED = "heard", "checked", "confirmed", "rejected"
LEVEL = {CONFIRMED: 3, CHECKED: 2, HEARD: 1}
LEVEL_STATE = {3: CONFIRMED, 2: CHECKED, 1: HEARD}
PRIVATE, GROUP, BOSS_DM, PICTURE, JST, ADMIN = "private", "group", "boss_dm", "picture", "jst", "admin"
HER, SIDE, BOSS, US = "她", "她那边", "老板", "我们"

# ``known``'s ``from`` (fixed wordings, the contract's)
FROM_ORDER, FROM_LINK, FROM_LIST, FROM_OWNER = "寄样单", "合作单上关联的", "达人名单", "你确认过的"
FROM_FOUND, FROM_JST, FROM_BOSS_RECORD, FROM_PICTURE = "聚水潭查到的", "聚水潭的寄样单上的", "老板转来的聊天记录里的", "图上认出来的"
FROM_BOSS_LINK = "老板在群里发的主页（机器人自己记的）"
CHAT_FROM = {(HER, PRIVATE): "她在私聊里发的", (HER, GROUP): "她在群里发的", (SIDE, GROUP): "她那边在群里发的",
             (SIDE, PRIVATE): "她那边的对接人在私聊里发的",    # (对接人的私聊, PRM_STAFF_CHAT: a 对接人's private chat)
             (BOSS, GROUP): "老板在群里发的", (US, GROUP): "我们在群里发的", (US, PRIVATE): "我们在私聊里发的"}
IN_RECORD, ON_PICTURE = "（聊天记录里）", "（图上认出来的）"
STATE_WORDS = {CONFIRMED: "你确认过", CHECKED: "聚水潭查到", HEARD: "聊天里说过、还没核"}

ROUND_SEC = 10                       # the sweep looks this often
FILL_PER_ROUND = 3                   # back-fill: chats read a round at most ...
FILL_BUDGET_SEC = 2.0                # ... and no read started once a round took this long (a slow database)
FILL_DAYS = 90                       # ... this far back
FILL_LINES = 400                     # ... and this many lines a chat at most
FILL_PAGE = 200                      # ... read in pages of this many (the reader's PEEK_LAST_MAX)
FILL_TRIES = 3                       # a chat the reader cannot read now: tried this often in all
FILL_RETRY_SEC = 600                 # ... this far apart
LOOK_HOUR_MAX = 4                    # look-ups in 聚水潭 an hour at most (one in flight)
LOOK_AGAIN_SEC = 7 * 86400           # a number never looked up twice within this
PAUSE_SEC = 3600                     # a stop of 聚水潭's (or a look-up that failed): no look-up (of it) this long
WAIT_SEC = 600                       # a job nobody answered this long is cancelled (tried again after PAUSE_SEC)
ASK_WAIT_SEC = 3600                  # a conflict is asked once its numbers were looked up, or this long after the newest
ASK_MAX = 3                          # numbers a question lists at most
ASK_REPLACE_SEC = 86400              # an open question unanswered this long gives way to another of hers
ASKED_KEPT = 300                     # questions remembered (never asked again)
JST_EVERY_SEC = 600                  # 聚水潭's own: her sample orders looked at this often
BARE_KEPT = 5                        # bare tokens kept a creator (the newest), waiting for their look-up
NICK_CHARS = 30
CHAT_NAME_CHARS = 40                 # a group's name kept with a number heard there (amendment 1)
NAME_MIN, NAME_MAX = 2, 20           # a name typed in a command (as 合作单指令's)
# 第四次复查 2026-12-05: a 称呼 the bot made up when it had no name for her ties nothing (``call_ties``)
PLACEHOLDER_CALLS = ("新好友", "群里的达人", "老板介绍", "（没有名字）", "(没有名字)")
TAIL = 4

_PHONE = task_stage._PHONE
_UID = re.compile(r"^[0-9]{6,25}$")
_NO = re.compile(r"^[A-Za-z0-9_.\-]{4,30}$")
_LONG_DIGITS = re.compile(r"^\d{16,}$")                 # an item id, a 抖音 order number
_ORDER_NO = re.compile(r"^YP[0-9A-Za-z]{6,30}$", re.I)  # a 聚水潭 sample order's number (draft_context._ORDER_NO)
_HAT = re.compile(HAT_CODE, re.I)
# 微信小店's 带货 ID in a line (``numbers_in``): ``wx`` and 16 hex, alone on its line or with a word that says what it is
_WX_ID_IN = re.compile(r"(?<![0-9A-Za-z])wx[0-9a-f]{16}(?![0-9A-Za-z])", re.I)
_WX_CUE = re.compile(r"带货|appid|(?<![A-Za-z])id(?![A-Za-z])|视频号", re.I)
_NOTE = re.compile(r"（(" + re.escape(picture_text.RECORD_NOTE_HEAD[1:]) + r"\d+ 条的图，)?"
                   + re.escape(picture_text.MARK) + r"(.*)）\s*$")

ASK_HEAD = "{who}的{label}有两个说法，机器人先不用："


def _spaced(label: str) -> str:
    """A kind's label before Chinese words: 「抖音 UID 有两个说法」 (a space after a Latin letter), 「抖音号有两个说法」."""
    return label + (" " if label and label[-1].isascii() else "")
ASK_POINT = "{n}. {tail}（{day} {said}）"
ASK_ANSWER = "回「号 {name}{sep}1」就用第 1 个｜都不对回「号 {name}{sep}不对」"
EMPTY_CARD = "（没有记下她的平台号）"
HELP_LINE = ("\n  资料卡 <名字> / 号 <名字> <编号>|不对 / 号 <名字> 抖音号|小红书号|UID <号码>   达人资料卡上的平台号"
             "（看 / 选 / 都不对 / 你来定）")
RELAY_LINE = "\n资料卡 名字 / 号 名字 编号|不对 / 号 名字 抖音号|小红书号|UID 号码（达人资料卡上的平台号：看、选、改）"
# 「指令」's lines (合作单指令's list, src/prm/admin_commands.py ``DealCommands._help``) while the switch is on
COMMANDS_TEXT = ("资料卡 名字 — 看她资料卡上记下的平台号（号码只显示最后 4 位）\n"
                 "号 名字 抖音号|小红书号|UID 号码 — 你来定她的号（记成你确认过的，以后就用它）\n"
                 "号 名字 编号 / 号 名字 不对 — 机器人问「有两个说法」时用第几个 / 都不对\n")
VOICE_TEXT = "资料卡的指令要打字发（语音不算，免得听错）：比如「{example}」"
QUOTE_TEXT = "引用的消息不算：不引用，直接打字发「{example}」"
OTHER_TEXT = "只认打字发的资料卡指令：比如「{example}」"
TOO_OLD_TEXT = "这条「{example}」是 {minutes} 分钟前写的（微信这会儿才读到），太久了，没做：要做的话请再发一次"
MORE_TEXT = "一条消息只放一个资料卡指令、一行写完：没处理，请分开发"
ERROR_TEXT = "处理资料卡指令的时候出错了（详见日志）：请到控制台看一下她的合作单"

_CARD = re.compile(r"^资料卡[ \t]+(\S.*)$")
_NUMBER = re.compile(r"^号[ \t]+(\S.*)$")
_ADD = re.compile(r"^(.+?)[ \t]+(抖音号|小红书号|红书号|抖音UID|抖音 UID|UID|视频号带货ID|视频号带货 ID|带货ID|带货 ID)"
                  r"[ \t]*[:：]?[ \t]*([A-Za-z0-9_.\-]+)$", re.I)
# 「号 <名字> 1」 / 「号 <名字> 1 2」 / 「号 <名字> 1、2」 / 「号 <名字> 不对」 (review 2026-12-05 M3: several); 第四次复查: a 称呼 may
# end in digits (「小美 25」, a group's name gives them): the name is told apart by the creators (``_resolve``), and
# 「号 <名字>：1」 (PICK_SEP, the questions' own example when the name ends in a digit) is always one name and its numbers
_PICKS = r"\d{1,2}(?:(?:[ \t]*[、,][ \t]*|[ \t]+)\d{1,2})*"
_PICK_SEP = re.compile(r"^(.+?)[ \t]*:[ \t]*(" + _PICKS + r"|不对)$")
_PICK_TRAIL = re.compile(r"^(.+?)([ \t]+" + _PICKS + r")$")
_PICK_NONE = re.compile(r"^(.+?)[ \t]+不对$")
_PICK_PART = re.compile(r"([ \t]*[、,][ \t]*|[ \t]+)(\d{1,2})")
PICK_SEP = "："                      # (NFKC reads it as 「:」)
AMBIGUOUS_TEXT = ("「{typed}」对得上 {n} 位达人的问题（{names}），没做：名字后面加「：」再发，"
                  "比如「{example}」")


def sep_of(name) -> str:
    """What goes between her name and the numbers in an answer the bot shows (第四次复查 2026-12-05 M3b): PICK_SEP when
    the name ends in a digit (「号 小美 25：1」, never read as 「小美」 picking 25 and 1), else a space."""
    name = str(name or "").strip()
    return PICK_SEP if name and name[-1].isdigit() else " "


def say(name, arg) -> str:
    """「号 <名字> <arg>」 as the bot writes it (``sep_of``)."""
    return f"号 {name}{sep_of(name)}{arg}"


def _pick_splits(rest: str) -> tuple:
    """The ways ``rest`` (after 「号 」, NFKC) reads as a name and the numbers picked: ``((name, picks), …)``, the longest
    name first; one only with PICK_SEP; () for none.  A name takes the leading numbers only where a space comes next."""
    m = _PICK_SEP.fullmatch(rest)
    if m is not None:
        picks = tuple(dict.fromkeys(int(d) for d in re.findall(r"\d{1,2}", m.group(2))))
        return ((m.group(1).strip(), picks),) if m.group(1).strip() else ()
    m = _PICK_TRAIL.fullmatch(rest)
    if m is None:
        return ()
    head, parts = m.group(1), _PICK_PART.findall(m.group(2))
    out = []
    for j in range(len(parts) - 1, -1, -1):
        if parts[j][0].strip():                    # (「、」 / 「,」 between two numbers: no end of a name)
            continue
        name = (head + "".join(sep + d for sep, d in parts[:j])).strip()
        if name:
            out.append((name, tuple(dict.fromkeys(int(d) for _, d in parts[j:]))))
    return tuple(out)
_VOICE = re.compile(r"^\[语音\]\s*(.*)$", re.S)
_ADD_KIND = {"抖音号": DY_NO, "小红书号": XHS_NO, "红书号": XHS_NO, "带货ID": WX_ID, "视频号带货ID": WX_ID}


def switch_on(config) -> bool:
    """PRM_ACCOUNT_CARD on, the copilot on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "prm_copilot", "on") or "on").strip().lower() != "off"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def tail(value) -> str:
    """A number as the admin's chat and the log may show it: 「…」 and its last TAIL characters."""
    value = str(value or "").strip()
    return value if len(value) <= TAIL else "…" + value[-TAIL:]


def shape_ok(kind: str, value) -> bool:
    """Is ``value`` a number of this kind as 聚水潭 takes one: a 抖音号 / 小红书号 of 4–30 letters, digits and 「_.-」
    (``platforms.creator_account_ok``), a UID of 6–25 digits; never a phone."""
    value = str(value or "").strip()
    if not value or _PHONE.match(value) or not value.strip("._-"):
        return False
    if kind == DY_UID:
        return bool(_UID.match(value))
    if kind == WX_ID:                                  # (her 带货 ID: weixinshop's shape, lower case)
        return bool(platforms._WX_APPID.match(value))
    return kind in (DY_NO, XHS_NO) and bool(_NO.match(value)) and platforms.creator_account_ok(value)


def no_account(value) -> bool:
    """Is a bare token something else by its shape: a phone, a hat code, an item id or 抖音 order number, a waybill
    (``card_waybill``'s shapes), a 聚水潭 sample order's number?"""
    value = str(value or "").strip()
    upper = value.upper()
    return bool(_PHONE.match(value) or _HAT.fullmatch(value) or _LONG_DIGITS.match(value) or _ORDER_NO.match(value)
                or card_waybill._SHAPE.match(upper) or card_waybill._OTHER.match(upper))


def numbers_in(text, *, bare: bool = True) -> list:
    """The numbers ``text`` names, ``[(kind, value)]`` in order, each once (case aside): a labelled 小红书号 / 抖音号 / UID
    anywhere (``premise.accounts_in``, ``tasks._LABELLED``), then, with ``bare``, each line that is nothing but one
    account-like token (``tasks._BARE_TOKEN`` as ``tasks.typed_account`` reads one) as kind "" (its platform unknown) unless
    it is something else by its shape (``no_account``).  Never a phone."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    out: list = []
    seen: set = set()

    def add(kind: str, value: str) -> None:
        value = str(value or "").strip()
        if not value or _PHONE.match(value) or not value.strip("._-") or value.casefold() in seen:
            return
        if kind and not shape_ok(kind, value):
            return
        seen.add(value.casefold())
        out.append((kind, value))

    for line in text.splitlines():                     # (2026-12-09: her 带货 ID, first: no other pattern takes it)
        for m in _WX_ID_IN.finditer(line):
            if _WX_CUE.search(line) or line.strip().lower() == m.group(0).lower():
                add(WX_ID, m.group(0).lower())
    for name, values in premise.accounts_in(text).items():
        for value in values:
            add(_FROM_PREMISE[name], value)
    for pattern, kind in zip(task_stage._LABELLED, _LABELLED_KINDS):
        for m in pattern.finditer(text):
            add(kind, m.group(1))
    if bare:
        for line in text.splitlines():
            m = task_stage._BARE_TOKEN.fullmatch(line.strip())
            if m is None:
                continue
            token = m.group(1)
            if re.fullmatch(r"\d{1,5}", token) or not re.search(r"\d", token) or no_account(token):
                continue
            add("", token)
    return out


# ── 读号 (2026-12-04): a number no fixed pattern settles ─────────────────────────────────────────────────────────
# The real case: her side typed 「口令绑定2个号：昵称甲(id：abc_host)、昵称乙(id：12345678)」 in the very message that opened a
# task; no label the patterns know, not a line of one token, so the card heard nothing and the task asked the admin about
# namesakes.  Such a line goes (masked, a snippet) to ONE small extraction request on the worker (READ_OP, the worker's
# task_stage.read_accounts); what it names is only a candidate (``read_found``): its value must be in the line as it is,
# of an account's shape, never a phone / hat code / waybill / order number, and hers; then it waits apart like a bare token
# (prm_meta) and becomes a row only through the check in 聚水潭 (``_look``: exactly one creator with exactly that number).
# The pre-filter (``read_tokens``; the worker's twin: task_stage.read_tokens, a test keeps them in step) is conservative:
# a token of letters, digits and 「_ . -」 (5–30; digits alone 6–25) right after an account word in its clause (id / uid /
# 账号 / 主页 / 绑定 / 抖音 / 小红书 / 红书 / 快手 / 号, READ_CUE_CHARS before it), or alone in brackets after a name
# (「昵称(abc_host)」); never one in a clause that says 微信 / 手机 / 单号 / 快递 / 订单 / 链接 … (READ_NOT), never after
# 「@ / . #」 (a mention, a link), never one the fixed patterns settle.
READ_OP = "account_read"             # the worker's task_stage.READ_OP (a test keeps them in step)
READ_CHAT = "prm:account-read"       # the extraction job's chat id: no WeChat chat, never a draft
READ_BATCH = 6                       # lines of one request at most (one creator's, the newest first)
READ_HOUR_MAX = 6                    # requests an hour at most (one in flight)
READ_DAY_MAX = 12                    # lines of one creator read a day at most
READ_QUEUE_MAX = 60                  # lines waiting at most (the newest), a creator READ_PARTY_MAX of them
READ_PARTY_MAX = 12
READ_SEEN_KEPT = 3000                # lines remembered as read (never the same line twice)
READ_TRIES = 3                       # a line whose request failed is asked again this often in all
READ_CHARS = 240                     # a line's snippet at most
READ_CUE_CHARS = 16
READ_HOLD_SEC = 1800                 # a line of hers still being read holds 达人的平台号自己找's search by name this long
READ_WHO = {HER: "她", SIDE: "她那边", BOSS: "老板", US: "我们"}
_READ_TOKEN = re.compile(r"(?<![A-Za-z0-9_.\-@/=#])([A-Za-z0-9][A-Za-z0-9_.\-]{4,29})(?![A-Za-z0-9_.\-])")
_READ_CUE = re.compile(r"(?i)(?<![a-z])u?id(?![a-z])|账号|帐号|主页|绑定|抖音|小红书|红书|快手"
                       r"|(?<![0-9一二三四五六七八九十两几楼栋室门牌])号")      # (「36号」「门牌号」: an address)
_READ_NOT = re.compile(r"(?i)微信|vx|wx|v信|威信|手机|电话|单号|运单|快递|订单|物流|货号|编码|款号|色号|型号|编号|链接|http"
                       r"|qq|邮箱|密码|顺丰|中通|圆通|申通|韵达|极兔|京东|邮政|德邦|店铺|商品|设备|验证码|远程|会议")
_READ_CLAUSE = re.compile(r"[，。；！？,;!?、\n]")
_READ_BRACKET = re.compile(r"[^\s（(：:，,。、；;]{1,20}[（(]\s*(?:[A-Za-z]{1,3}\s*[:：]\s*)?$")
# (review 2026-12-04 N1) a number a model read that is not tied to her: one question to the admin (``_untied_text``)
READ_FROM = "机器人读出来的"
UNTIED_ONE = "{who}：{said}在聊天里发的{label} {tail}（机器人读出来的，{nick}），是她的吗"
UNTIED_HEAD = "{who}：机器人读出来的号，聚水潭里的昵称对不上她的名字，是她的吗："
UNTIED_POINT = "{n}. {said}在聊天里发的{label} {tail}（{nick}）"
UNTIED_ANSWER_ONE = "是她的回「号 {name}{sep}1」｜不是回「号 {name}{sep}不对」"
UNTIED_ANSWER_MANY = ("哪个是她的回「号 {name}{sep}编号」，几个都是就写几个（比如「号 {name}{sep}1 2」）｜"
                      "都不是回「号 {name}{sep}不对」")
UNTIED_NICK = "聚水潭里叫「{nick}」"
UNTIED_NO_NICK = "聚水潭里没写昵称"
# (review 2026-12-05 M3) a number of a line of hers whose OTHER number is tied to her by name: never hers by itself,
# asked with what tied the first one
UNTIED_RIDE = ("{who}：{said}同一句里发了几个号（机器人读出来的）：{first}对得上她的名字，已记下；"
               "同一句里还有{label} {tail}（{nick}），也是她的吗")
UNTIED_RIDE_POINT = "{n}. {said}在聊天里发的{label} {tail}（{nick}；同一句里的{first}对得上她的名字，已记下）"
UNTIED_FIRST = "{label} {tail}（{nick}）"
UNTIED_ONE_ONLY = "这个问题只能选一个：回「号 {name}{sep}1」到「号 {name}{sep}{n}」，都不对回「号 {name}{sep}不对」"
ASKED_NOS_KEPT = 600                 # numbers a question about numbers a model read named (never asked about twice)
UNTIED_PER_ROUND = 6                 # creators whose untied numbers a round looks at, at most (review 2026-12-05 M1)
UNTIED_QUIET_SEC = 3600              # a creator whose untied numbers were all another's: not looked at again this long


def _read_shape(token: str) -> bool:
    """An account's shape for the pre-filter: digits alone 6–25 of them, else one letter at least."""
    if re.fullmatch(r"[0-9]+", token):
        return 6 <= len(token) <= 25
    return bool(re.search(r"[A-Za-z]", token)) and not re.fullmatch(r"[0-9._\-]+", token)


def _read_other(token: str) -> bool:
    """Something else by its shape, for the reading: a phone, a hat code, a 聚水潭 sample order's number, a courier's
    waybill (``card_waybill``'s courier shapes; a bare 12–15 digits is no waybill here: the clause names no courier, and
    the check in 聚水潭 says what it is)."""
    upper = token.upper()
    return bool(_PHONE.match(token) or _HAT.fullmatch(token) or _ORDER_NO.match(token) or card_waybill._SHAPE.match(upper))


def read_tokens(text) -> list:
    """The tokens of a line worth a reading (see READ_OP): each once, in order; none settled by ``numbers_in``, none of a
    phone's, a hat code's, a waybill's or an order number's shape."""
    line = unicodedata.normalize("NFKC", str(text or ""))
    settled = {v.casefold() for _, v in numbers_in(line)}
    out: list = []
    for m in _READ_TOKEN.finditer(line):
        token = m.group(1).rstrip("._-")
        if (len(token) < 5 or not _read_shape(token) or token.casefold() in settled or line[m.end():].startswith(":/")
                or token.casefold() in ("https", "http", "www")
                or token.casefold() in {t.casefold() for t in out} or _read_other(token)):
            continue
        before = line[max(0, m.start() - READ_CUE_CHARS):m.start()]
        clause = _READ_CLAUSE.split(before)[-1]
        if _READ_NOT.search(clause):
            continue
        bracket = _READ_BRACKET.search(line[max(0, m.start() - 30):m.start()]) and re.match(r"\s*[)）]",
                                                                                         line[m.end():])
        if _READ_CUE.search(clause) or bracket:
            out.append(token)
    return out


def read_snippet(text, tokens: list) -> str:
    """The piece of a line a reading sends (READ_CHARS at most, around its tokens; NFKC, one line)."""
    line = " ".join(unicodedata.normalize("NFKC", str(text or "")).split())
    if len(line) <= READ_CHARS:
        return line
    spots = [line.find(t) for t in tokens if line.find(t) >= 0]
    if not spots:
        return line[:READ_CHARS]
    start = max(0, min(spots) - 80)
    return line[start:start + READ_CHARS]


def read_found(items: list, found) -> list:
    """The candidates an answer of the reading names that stand (the model's word is never more than that):
    ``[(n, value, hint, nickname)]`` (``n`` the line's place in ``items``, the lines sent: ``[{"text", …}]``; ``hint``
    dy / xhs / ""): ``whose`` hers; the value in that line as it is and one of the line's tokens the pre-filter takes
    (``read_tokens``: next to an account word; review 2026-12-04 N1), of an account's shape (4–30 of letters, digits,
    「_ . -」; digits alone 6–25), never a phone, a placeholder, a hat code, a waybill or an order number (digits of a
    UID's length only as a 抖音 / unknown one); each once."""
    out, seen = [], set()
    for f in found if isinstance(found, list) else []:
        if not isinstance(f, dict) or f.get("whose") != "hers":
            continue
        n, value = f.get("line"), str(f.get("value") or "").strip()
        if not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= len(items) or value.casefold() in seen:
            continue
        text = str((items[n - 1] or {}).get("text") or "")
        if not re.search(r"(?<![A-Za-z0-9_.\-])" + re.escape(value) + r"(?![A-Za-z0-9_.\-])", text):
            continue
        if value not in read_tokens(text):
            continue
        hint = {"dy": "dy", "xhs": "xhs"}.get(str(f.get("platform") or ""), "")
        digits = re.fullmatch(r"[0-9]+", value) is not None
        if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.\-]{3,29}", value) or _read_other(value)
                or (digits and not 6 <= len(value) <= 25) or (digits and len(value) >= 16 and hint == "xhs")
                or (not digits and not platforms.creator_account_ok(value))):
            continue
        seen.add(value.casefold())
        nick = contact.clean_name(f.get("nickname"), NICK_CHARS) if f.get("nickname") else ""
        out.append((n, value, hint, nick))
    return out


def read_searches(value: str, hint: str) -> list:
    """The look-ups of a candidate the reading found (``_due``): its platform's 号 (a 抖音 one of digits also as a UID, a
    UID's length only as one), both platforms when it is not known."""
    digits = re.fullmatch(r"[0-9]+", value) is not None
    if digits and len(value) >= 16:
        return [{"platform": "DY", "query": value, "by": "uid"}]
    uid = [{"platform": "DY", "query": value, "by": "uid"}] if digits and len(value) >= 10 and hint != "xhs" else []
    if hint == "xhs":
        return [{"platform": "XHS", "query": value, "by": "no"}]
    if hint == "dy":
        return [{"platform": "DY", "query": value, "by": "no"}, *uid]
    return [{"platform": p, "query": value, "by": "no"} for p in platforms.FIND_PLATFORMS] + uid


def said_of(msg: dict) -> list:
    """What a message says for the card, ``[(text, flags)]``: the items of a forwarded 聊天记录 (``flags`` record), else its
    own words (src/edge/text.py ``message_text``: a reply's own words, never what it quotes)."""
    record = edge_text.record_of(msg)
    if record is not None:
        return [(str(i.get("text") or ""), {"record": True}) for i in record.get("items") or [] if isinstance(i, dict)]
    return [(edge_text.message_text(msg), {})]


def notes_of(text) -> list:
    """The words PRM_PICTURE_TEXT read off pictures in a line's notes (``picture_text.HER_NOTE`` after her picture,
    ``RECORD_READ`` of a record's): ``[(words, flags)]``, flags picture (and record for a record's)."""
    out = []
    for line in str(text or "").splitlines():
        m = _NOTE.search(line)
        if m is not None and m.group(2).strip():
            out.append((m.group(2), {"picture": True, **({"record": True} if m.group(1) else {})}))
    return out


def _day(at) -> str:
    try:
        return time.strftime("%m-%d", time.localtime(float(at))) if at else ""
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def _num(value) -> Optional[float]:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _order_nick(execution: dict) -> str:
    """聚水潭's nickname of the creator of a sample order the bot made, from its CLI's own answer (a step's ``raw``:
    jst sample-create's ``daren.nickName``), "" when there is none."""
    for step in execution.get("steps") or []:
        raw = step.get("raw") if isinstance(step, dict) else None
        if not isinstance(raw, str) or "nickName" not in raw:
            continue
        data = platforms.parse_json(raw)
        daren = data.get("daren") if isinstance(data, dict) and isinstance(data.get("daren"), dict) else {}
        if daren.get("nickName"):
            return contact.clean_name(daren["nickName"], NICK_CHARS)
    return ""


class AccountCard:
    """达人资料卡 · 平台号 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay,
    ``boss_groups`` (the backend, the groups, the admin's queue), ``wechat_review`` (names as the admin's chat shows them),
    ``deal_commands`` (finding her by name), ``admin_chat_ok``, ``creator_directory``, ``_reserved``, ``_own_wxid``)."""

    help_line = HELP_LINE                          # the admin's 「帮助」 names the commands in it (src/admin.py)

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time,
                 monotonic: Callable[[], float] = time.monotonic):
        self._service = service
        self._clock = clock
        self._monotonic = monotonic
        self.on = switch_on(config)
        self._admin = str(getattr(config, "admin_wxid", "") or "").strip()
        self._lock = threading.RLock()
        self._state: Optional[dict] = None
        self._last = 0.0
        self._said: set = set()
        self._noise: tuple = (0.0, frozenset())
        # (review 2026-12-05 M1: a creator whose untied numbers were all another creator's, as last looked at: not
        # looked at again while they stay the same, UNTIED_QUIET_SEC at most; this process only)
        self._untied_quiet: dict = {}
        self._untied_after = 0                      # (第四次复查: the creator looked at last; the next round goes on after)
        self._conflict_quiet: dict = {}             # (the same for two heard numbers of one kind: (pid, kind) -> …)

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}

        def of(key, kind):
            value = raw.get(key)
            return value if isinstance(value, kind) else kind()

        self._state = {"first": _num(raw.get("first")), "fill": [u for u in of("fill", list) if isinstance(u, dict)],
                       "filled": [str(k) for k in of("filled", list)], "looked": of("looked", dict),
                       "retry": of("retry", dict), "job": raw.get("job") if isinstance(raw.get("job"), dict) else None,
                       "pause": _num(raw.get("pause")) or 0.0, "jobs": [t for t in of("jobs", list) if _num(t)],
                       "bare": of("bare", dict), "ask": of("ask", dict), "asked": [str(k) for k in of("asked", list)],
                       # (review 2026-12-05 L1: each number a question about numbers a model read named, never twice)
                       "asked_nos": [str(k) for k in of("asked_nos", list)],
                       "jst_at": _num(raw.get("jst_at")) or 0.0,
                       # (读号, 2026-12-04: the lines waiting for a reading, the one in flight, what was read, the pace)
                       "read": [u for u in of("read", list) if isinstance(u, dict)],
                       "read_job": raw.get("read_job") if isinstance(raw.get("read_job"), dict) else None,
                       "read_seen": [str(k) for k in of("read_seen", list)],
                       "read_jobs": [t for t in of("read_jobs", list) if _num(t)],
                       "read_day": of("read_day", dict), "read_pause": _num(raw.get("read_pause")) or 0.0,
                       "read_fill": _num(raw.get("read_fill"))}
        return self._state

    def _save(self) -> None:
        self._service.store.set_meta_value(STATE, json.dumps(self._state or {}, ensure_ascii=False, sort_keys=True))

    # ── the reader (the contract: on / known / uid / text) ────────────────

    def known(self, party_id) -> list:
        """Her accounts, best first (confirmed > checked > heard, the newest first in one level), one entry a (platform,
        号 / UID): ``[{"platform", "no", "uid", "state", "from", "said_at", "conflict"}]``; [] when nothing is known or the
        switch is off.  Never raises."""
        if not self.on:
            return []
        try:
            return self._known(int(party_id))
        except Exception:
            logger.exception("PRM: 资料卡: the card of party %s could not be read", party_id)
            return []

    def uid(self, party_id, platform: str = "dy") -> str:
        """The best UID known for her on that platform (``known``'s first entry of it with one, not in conflict), or ""."""
        for entry in self.known(party_id):
            if entry["platform"] == platform and entry["uid"]:
                return "" if entry["conflict"] else entry["uid"]
        return ""

    def text(self, party_id) -> list:
        """The card as lines for the owner: each account by its last characters, the state in plain words, where it is
        from and the day; EMPTY_CARD when nothing is known; [] with the switch off."""
        if not self.on:
            return []
        entries = self.known(party_id)
        if not entries:
            return [EMPTY_CARD]
        lines = []
        for e in entries:
            if e["platform"] == "wx":
                what = f"视频号带货 ID {tail(e['no'])}"
            elif e["platform"] == "xhs":
                what = f"小红书号 {tail(e['no'])}" + (f"（UID {tail(e['uid'])}）" if e["uid"] else "")
            elif e["no"]:
                what = f"抖音号 {tail(e['no'])}" + (f"（UID {tail(e['uid'])}）" if e["uid"] else "")
            else:
                what = f"抖音 UID {tail(e['uid'])}"
            day, state = _day(e["said_at"]), STATE_WORDS[e["state"]]
            said = "" if e["from"] == state + "的" else e["from"]      # (「聚水潭查到（聚水潭查到的…）」: said once)
            inner = "，".join(x for x in (said, day) if x)
            line = f"{what}：{state}" + (f"（{inner}）" if inner else "")
            if e["conflict"]:
                line += "；有两个说法，机器人先不用"
            lines.append(line)
        return lines

    def _known(self, pid: int, ctx: Optional[dict] = None) -> list:
        store = self._service.store
        party = store.party(pid)
        if party is None:
            return []
        parts: list = []

        def add(platform: str, no, uid, level: int, said: str, at) -> None:
            no, uid = str(no or "").strip(), str(uid or "").strip()
            if no or uid:
                parts.append({"platform": platform, "no": no, "uid": uid, "level": level, "from": said, "at": _num(at)})

        rejected = set()
        facts = store.facts(pid)
        ctx = {} if ctx is None else ctx                # (``_others`` read once for this card, or a round: ``_taken``)
        for fact in facts:
            if fact["state"] == REJECTED:
                rejected.add((PLATFORM_OF.get(fact["kind"]), str(fact["value"]).casefold()))
        from .service import _platform_no                   # (the service imports this module)
        from .store import APPROVED, FAILED, SENDING, SENT
        for deal in store.party_deals(pid):
            for packet in store.deal_packets(deal["id"], tools=("jst.sample_order",),
                                             statuses=(APPROVED, SENDING, SENT, FAILED)):
                data = packet.get("platform") or {}
                action, execution = data.get("action") or {}, data.get("execution") or {}
                where = str(action.get("creator_platform") or "")
                if execution.get("outcome") != platforms.VERIFIED or where not in ("dy", "xhs"):
                    continue
                created = execution.get("created") or {}
                no = created.get("creator_account") or action.get("creator_account") or _platform_no(execution)
                uid = (created.get("creator_uid") or action.get("creator_uid")) if where == "dy" else ""
                add(where, no if platforms.creator_account_ok(str(no or "")) else "", uid, 3, FROM_ORDER,
                    packet.get("decided_at") or packet.get("created_at"))
            stored = deal.get("premise") or {}
            for name, kept in (stored.get("accounts") or {}).items():
                kind = _FROM_PREMISE.get(name)
                if not kind or not isinstance(kept, dict) or name in (stored.get("conflict") or {}):
                    continue
                value = str(kept.get("no") or "")
                if (PLATFORM_OF[kind], value.casefold()) in rejected or self._taken(pid, kind, value, ctx):
                    continue
                said = FROM_BOSS_RECORD + (ON_PICTURE if kept.get("source") == premise.PICTURE else "")
                add(PLATFORM_OF[kind], value if kind != DY_UID else "", value if kind == DY_UID else "", 1, said,
                    kept.get("at"))
        marks = ctx.setdefault("marks", {})
        if pid not in marks:                           # (第四次复查 M4: every refusal of hers, once a ``ctx``)
            marks[pid] = account_find.refusals(store, pid)
        for link in store.creator_links(pid):
            platform = "xhs" if link.get("platform") == "xhs" else "dy"
            if account_find.link_refused(link, marks[pid]):
                continue                               # (第四次复查 M4: refused after it was made: never hers again)
            # (review of 0fc1231: one a boss's profile link recorded by itself is no person's word: checked, said so;
            # 「不是这个号 N」 deletes the link, and with it this entry everywhere)
            boss = link.get("source") == account_find.BOSS_SOURCE
            add(platform, link.get("account"), link.get("uid"), 2 if boss else 3, FROM_BOSS_LINK if boss else FROM_LINK,
                link.get("created_at"))
        rows: list = []
        directory = getattr(self._service, "creator_directory", None)
        if directory is not None:
            try:
                rows = list(directory() or [])
            except Exception:
                logger.exception("PRM: 资料卡: the creator list could not be read")
        for row in rows:
            if not isinstance(row, dict) or str(row.get("wxid") or "") != str(party.get("wxid") or ""):
                continue
            where = str(row.get("platform") or "").strip().upper()
            if where in ("DY", "XHS"):
                add(where.lower(), row.get("platform_no"), row.get("platform_uid"), 3, FROM_LIST, None)
        for fact in facts:
            level = LEVEL.get(fact["state"])
            if level is None:
                continue
            detail = fact["detail"] or {}
            # (another active creator's number: never shown, a row checked before she got it neither; only the
            # owner's own word stands: 「号 … N」, 「号 <名字> 抖音号 …」; review 2026-12-04 N1: a number a model read
            # that nothing ties to her neither, until the admin answers its question)
            if level < 3 and (detail.get("shared") or detail.get("untied")
                              or self._taken(pid, fact["kind"], fact["value"], ctx)):
                continue
            if fact["kind"] == DY_UID:
                add("dy", "", fact["value"], level, self._from(fact), fact["said_at"])
            else:
                add(PLATFORM_OF[fact["kind"]], fact["value"], detail.get("uid"), level, self._from(fact),
                    fact["said_at"])
        return self._merged(parts)

    @staticmethod
    def _merged(parts: list) -> list:
        """One entry a (platform, 号 / UID): parts that share a 号 (any case) or a UID are one; the best part (level, then
        the newest) gives the state, ``from`` and ``said_at``, the best part with one its 号 and its UID.  Best first;
        ``conflict`` on every entry of a platform with two different heard 号 (or UIDs) and nothing checked / confirmed."""
        groups: list = []
        for part in parts:
            keys = ({("no", part["platform"], part["no"].casefold())} if part["no"] else set()) | (
                {("uid", part["platform"], part["uid"])} if part["uid"] else set())
            hit = [g for g in groups if g["keys"] & keys]
            merged = {"keys": set(keys), "parts": [part]}
            for g in hit:
                merged["keys"] |= g["keys"]
                merged["parts"] += g["parts"]
                groups.remove(g)
            groups.append(merged)

        def rank(p: dict) -> tuple:
            return p["level"], p["at"] if p["at"] is not None else float("-inf")

        entries = []
        for g in groups:
            ranked = sorted(g["parts"], key=rank, reverse=True)
            best = ranked[0]
            entries.append({"platform": best["platform"], "no": next((p["no"] for p in ranked if p["no"]), ""),
                            "uid": next((p["uid"] for p in ranked if p["uid"]), ""),
                            "state": LEVEL_STATE[best["level"]], "from": best["from"], "said_at": best["at"],
                            "conflict": False, "_rank": rank(best)})
        entries.sort(key=lambda e: e["_rank"], reverse=True)
        for platform in ("dy", "xhs", "wx"):
            mine = [e for e in entries if e["platform"] == platform]
            if any(LEVEL[e["state"]] >= 2 for e in mine):
                continue
            nos = {e["no"].casefold() for e in mine if e["no"]}
            uids = {e["uid"] for e in mine if e["uid"]}
            if len(nos) >= 2 or len(uids) >= 2:
                for e in mine:
                    e["conflict"] = True
        for e in entries:
            e.pop("_rank", None)
        return entries

    @staticmethod
    def _from(fact: dict) -> str:
        """Where a row is from (``known``'s ``from``)."""
        state, source, detail = fact["state"], fact["source"], fact.get("detail") or {}
        if state == CONFIRMED:
            return FROM_OWNER
        if detail.get("read") and source not in (JST, ADMIN):
            # (review 2026-12-04 N1: a number a model read says so, with 聚水潭's nickname of it: a wrong creator is
            # caught at a glance wherever the card's line is shown)
            where = GROUP if str(fact.get("chat_id") or "").endswith("@chatroom") else PRIVATE
            said = (CHAT_FROM.get((fact.get("who"), where)) or CHAT_FROM.get((fact.get("who"), GROUP))
                    or CHAT_FROM[(HER, where)])
            nick = AccountCard._shown_nick(fact)
            return f"{said}、{READ_FROM}" + (f"，聚水潭里叫「{nick}」" if nick else "")
        if state == CHECKED:
            return FROM_JST if source == JST else FROM_FOUND
        if source == BOSS_DM:
            return FROM_BOSS_RECORD + (ON_PICTURE if detail.get("picture") else "")
        where = GROUP if str(fact.get("chat_id") or "").endswith("@chatroom") else PRIVATE
        said = CHAT_FROM.get((fact.get("who"), where)) or CHAT_FROM.get((fact.get("who"), GROUP))
        if not said:
            return FROM_PICTURE if detail.get("picture") else CHAT_FROM[(HER, where)]
        return said + (IN_RECORD if detail.get("record") else "") + (ON_PICTURE if detail.get("picture") else "")

    @staticmethod
    def _shown_nick(fact: dict) -> str:
        """聚水潭's nickname of a row as any line may show it (review 2026-12-05 L5: masked at the source, as the admin's
        other lines mask a name, ``wechat_review._mask_ids``: the row's own number and UID by their last characters,
        an id after a label, a phone, a labelled 微信号; ``clean_name`` masked the phones and 微信号 when it was kept);
        one line, NICK_CHARS at most."""
        from .wechat_review import _mask_ids            # (wechat_review imports boss_groups, which imports this)
        detail = fact.get("detail") or {}
        nick = " ".join(str(detail.get("nickname") or "").split())
        if not nick:
            return ""
        ids = sorted({str(v) for v in (fact.get("value"), detail.get("uid")) if len(str(v or "")) > TAIL},
                     key=len, reverse=True)
        return " ".join(_mask_ids(nick, ids).split())[:NICK_CHARS]

    # ── the numbers read off a picture (达人的平台号自己找 asks about them first, 2026-12-03) ──────────────

    @staticmethod
    def picture_said(fact: dict) -> str:
        """Who sent the picture a row was read off, and where, as the admin's chat says it before 「图上的…」: 「老板在群里发的」,
        「老板私聊发来的」, 「她在私聊里发的」 …, 「…聊天记录里」 for a record's picture."""
        detail = fact.get("detail") or {}
        if fact.get("source") == BOSS_DM:
            said = "老板私聊发来的"
        else:
            where = GROUP if str(fact.get("chat_id") or "").endswith("@chatroom") else PRIVATE
            said = (CHAT_FROM.get((fact.get("who"), where)) or CHAT_FROM.get((fact.get("who"), GROUP))
                    or CHAT_FROM[(HER, where)])
        return said + ("聊天记录里" if detail.get("record") else "")

    def picture_ids(self, party_id) -> list:
        """The numbers of hers read off a picture (PRM_PICTURE_TEXT: a boss's, her side's, her own picture in a chat of
        hers, a picture of a record, one a boss sent privately) that nobody settled yet: rows ``heard`` or ``checked``
        (聚水潭 knows exactly one creator by it: still not known to be HERS) with ``detail.picture``, none another active
        creator has.  ``[{"kind", "value", "state", "said", "said_at"}]``, the newest first; [] with the switch off.
        达人的平台号自己找 looks each up by the number and asks the admin about THAT one before any search by name.
        Never raises."""
        if not self.on:
            return []
        try:
            pid = int(party_id)
            out, ctx = [], {}                              # (``_others`` read once for them all)
            for fact in self._service.store.facts(pid, states=(HEARD, CHECKED)):
                detail = fact["detail"] or {}
                if (not detail.get("picture") or detail.get("shared") or fact["kind"] not in KINDS
                        or self._taken(pid, fact["kind"], fact["value"], ctx)):
                    continue
                out.append({"kind": fact["kind"], "value": str(fact["value"]), "state": fact["state"],
                            "said": self.picture_said(fact), "said_at": _num(fact["said_at"]) or 0.0})
            out.sort(key=lambda p: p["said_at"], reverse=True)
            return out
        except Exception:
            logger.exception("PRM: 资料卡: the numbers read off pictures of party %s could not be read", party_id)
            return []

    def refuse(self, party_id, kind: str, value) -> bool:
        """The admin said a number read off a picture is not hers (达人的平台号自己找's 「不是这个号 N」): her row of it
        ``rejected`` (never one the owner confirmed).  Whether a row changed.  Never raises."""
        if not self.on:
            return False
        try:
            row = self._service.store.fact(int(party_id), kind, str(value or ""))
            if row is None or row["state"] in (REJECTED, CONFIRMED):
                return False
            self._reject(row)
            logger.info("PRM: 资料卡: party %d: %s %s rejected (the admin, 找平台号)", int(party_id), kind, tail(value))
            return True
        except Exception:
            logger.exception("PRM: 资料卡: a number of party %s could not be rejected", party_id)
            return False

    def unrefuse(self, party_id, account: dict) -> int:
        """The admin gave this account himself and 聚水潭 found it (「做事」's 「任务 T 小红书 号码」; review 2026-12-04 L-a):
        her rows of it he refused before (``rejected``) are his word now (``confirmed``, source admin).  How many rows.
        Never raises."""
        if not self.on or not isinstance(account, dict):
            return 0
        try:
            pid, n = int(party_id), 0
            platform = "xhs" if account.get("platform") == "XHS" else "dy"
            pairs = [(XHS_NO if platform == "xhs" else DY_NO, str(account.get("account") or "").strip())]
            if platform == "dy" and str(account.get("uid") or "").strip():
                pairs.append((DY_UID, str(account["uid"]).strip()))
            for kind, value in pairs:
                row = self._service.store.fact(pid, kind, value) if value else None
                if row is not None and row["state"] == REJECTED:
                    self._service.store.update_fact(row["id"], state=CONFIRMED, source=ADMIN)
                    n += 1
            if n:
                logger.info("PRM: 资料卡: party %d: %d number(s) refused before are the admin's own answer now", pid, n)
            return n
        except Exception:
            logger.exception("PRM: 资料卡: a refusal of party %s could not be cleared", party_id)
            return 0

    def _reject(self, row: dict, detail: Optional[dict] = None) -> None:
        """A row ``rejected``, with when (``detail.rejected_at``; review 2026-12-05 M4: 「做事」 lets a refusal newer than
        the admin's answer win, ``Tasks._refused_since``) and its place in the store's order (``rejected_seq``, the
        fourth review: the clock may be corrected backwards); the links of that number the bot's own flows made go
        (``account_find.refuse_account``: 「任务 T 1」's, an earlier 「是这个号」's, a boss link's)."""
        kind, value = row["kind"], str(row["value"] or "")
        now = self._clock()
        if kind == WX_ID:                              # (a 带货 ID: no link of the bot's flows is one; only the row)
            seq = self._service.store.next_seq()
        else:
            seq, _ = account_find.refuse_account(
                self._service.store, int(row["party_id"]), platform=PLATFORM_OF.get(kind, "dy"),
                account="" if kind == DY_UID else value, uid=value if kind == DY_UID else "", how="card", now=now)
        self._service.store.update_fact(row["id"], state=REJECTED, detail={
            **((row["detail"] or {}) if detail is None else detail), "rejected_at": now, "rejected_seq": seq})

    def refused_times(self, party_id) -> dict:
        """Review 2026-12-05 M4: her rows the admin refused (``rejected``) and when: ``{(kind, number case folded):
        time or None}`` (None: refused before the time was kept: older than any answer that has one).  {} with the switch
        off or when it cannot be read."""
        if not self.on:
            return {}
        try:
            return {(f["kind"], str(f["value"]).casefold()): _num((f["detail"] or {}).get("rejected_at"))
                    for f in self._service.store.facts(int(party_id), states=(REJECTED,))}
        except Exception:
            logger.exception("PRM: 资料卡: the refusals of party %s could not be read", party_id)
            return {}

    # ── whose a number is ─────────────────────────────────────────────────

    def _active(self, party_id) -> bool:
        party = self._service.store.party(int(party_id))
        return bool(party and party.get("active"))

    def _taken(self, pid: int, kind: str, value, ctx: Optional[dict] = None) -> bool:
        """Does another active creator have this number: her ``creator_links`` (a 号, or the UID of one), her rows
        ``checked`` / ``confirmed``; review 2026-12-04 N1, as 找平台号's ``_taken``: her row of the 达人名单, her sample
        orders the bot made; or did the admin say it is not THIS one's (找平台号's 「不是这个号 N」, ``no`` / ``no_uids``
        of her deals)?  ``ctx``: one dict a caller passes for several numbers (review 2026-12-05 M1: a sweep, a 聚水潭
        round, a line heard, a look-up's answer; the owners of every number read once for it all: ``_index``)."""
        store = self._service.store
        value = str(value or "").strip()
        if not value:
            return False
        platform = PLATFORM_OF.get(kind, "dy")
        if kind == DY_UID:
            links = [l for l in store.creator_links() if l.get("platform") == "dy" and str(l.get("uid") or "") == value]
        else:
            links = [l for l in store.creator_links(account=value) if (l.get("platform") or "dy") == platform]
        if any(int(l["party_id"]) != int(pid) and self._active(l["party_id"]) for l in links):
            return True
        if any(int(f["party_id"]) != int(pid) and self._active(f["party_id"])
               for f in store.facts(kind=kind, value=value, states=(CHECKED, CONFIRMED))):
            return True
        ctx = {} if ctx is None else ctx
        index = self._index(ctx)
        key = value.casefold()
        owners = index["uids"].get(key) if kind == DY_UID else index["nos"].get((platform, key))
        if owners and set(owners) - {int(pid)}:
            return True
        keys, uids = self._refusals(int(pid), ctx)
        if kind == DY_UID:
            return key in uids
        label = "XHS" if platform == "xhs" else "DY"
        return f"{label}:{key}".casefold() in keys

    def _index(self, ctx: dict) -> dict:
        """``ctx``'s owners of every number (``_others``), read the first time it is needed."""
        if "others" not in ctx:
            ctx["others"] = self._others()
        return ctx["others"]

    def _others(self) -> dict:
        """Who has which number besides the links and the card's rows (``_taken``; review 2026-12-05 M1: read ONCE for a
        sweep, a 聚水潭 round, a line heard, a look-up's answer, never once a number): ``{"nos": {(platform, 号): {party
        id}}, "uids": {UID: {party id}}}``, case folded, active creators only: the 达人名单's rows (by their wxid), the
        accounts on the sample orders the bot made."""
        store, svc = self._service.store, self._service
        out: dict = {"nos": {}, "uids": {}}
        active = {str(p.get("wxid") or ""): int(p["id"]) for p in store.parties()}
        live = set(active.values())

        def own(table: dict, key, party_id: int) -> None:
            table.setdefault(key, set()).add(int(party_id))

        rows: list = []
        directory = getattr(svc, "creator_directory", None)
        if directory is not None:
            try:
                rows = list(directory() or [])
            except Exception:
                logger.exception("PRM: 资料卡: the creator list could not be read")
        for row in rows:
            if not isinstance(row, dict):
                continue
            other = active.get(str(row.get("wxid") or ""))
            if other is None:
                continue
            where = str(row.get("platform") or "").strip().lower()
            if where in ("dy", "xhs") and str(row.get("platform_no") or "").strip():
                own(out["nos"], (where, str(row["platform_no"]).strip().casefold()), other)
            if where == "dy" and str(row.get("platform_uid") or "").strip():
                own(out["uids"], str(row["platform_uid"]).strip().casefold(), other)
        for order in store.sample_orders():
            if int(order["party_id"]) not in live:
                continue
            packet = store.packet(int(order["packet_id"])) if order.get("packet_id") else None
            data = (packet or {}).get("platform") or {}
            action, created = data.get("action") or {}, (data.get("execution") or {}).get("created") or {}
            where = str(action.get("creator_platform") or "")
            for no in (created.get("creator_account"), action.get("creator_account")):
                if where in ("dy", "xhs") and str(no or "").strip():
                    own(out["nos"], (where, str(no).strip().casefold()), order["party_id"])
            for uid in (created.get("creator_uid"), action.get("creator_uid")):
                if where == "dy" and str(uid or "").strip():
                    own(out["uids"], str(uid).strip().casefold(), order["party_id"])
        return out

    def _refusals(self, pid: int, ctx: dict) -> tuple:
        """``(keys, uids)`` 找平台号's refusals of her deals (read from its kept state: no lock of its taken here; nothing
        while it is off), case folded; read once a ``ctx``."""
        kept = ctx.setdefault("refused", {})
        if pid not in kept:
            keys, uids = set(), set()
            finder = getattr(self._service, "account_find", None)
            if finder is not None and getattr(finder, "on", False):
                for deal in self._service.store.party_deals(int(pid)):
                    refused = account_find.refused_in(self._service.store, deal["id"])
                    keys |= {str(k).casefold() for k in refused.get("keys") or []}
                    uids |= {str(u).casefold() for u in refused.get("uids") or []}
            kept[pid] = (keys, uids)
        return kept[pid]

    def her_names(self, pid: int) -> set:
        """The names she goes by (review 2026-12-04 N1: what ties a number a model read to her) as
        ``platforms.find_key``s (``her_name_list``)."""
        return {platforms.find_key(n) for n in self.her_name_list(pid)} - {""}

    @staticmethod
    def call_ties(call) -> bool:
        """第四次复查 2026-12-05 (H1, tie source a): may her 称呼 tie a number to her?  Never a placeholder the bot gave
        (PLACEHOLDER_CALLS: 「新好友 …」, 「群里的达人 …」, 「老板介绍 …」, 「（没有名字）…」), never one with an agency's word
        in it (account_find.AGENCY_WORDS: an agency's 商务 registered as a creator), never a generic word
        (``account_find.usable_name``)."""
        call = " ".join(str(call or "").split())
        if not call or call.startswith(PLACEHOLDER_CALLS):
            return False
        if any(w in call.casefold() for w in account_find.AGENCY_WORDS):
            return False
        return bool(account_find.usable_name(call))

    def her_name_list(self, pid: int) -> list:
        """The names that TIE a number a model read to her (``_tie``; 「做事」 hands them to the worker,
        ``meta.her_names``), usable ones only, each once (``_ties``)."""
        return self._ties(pid)[0]

    def _ties(self, pid: int) -> tuple:
        """第四次复查 2026-12-05 (H1: the end of "tied to her"; one more question over any cleverness): ``(names, uids)``
        that tie a number a model read to her, and nothing else:

        a. her 称呼 (her party's name), unless a placeholder or an agency's word (``call_ties``);
        b. the one creator's name of a group's name, only when the deal was hung on that group by its name or as its
           anchor (``BossGroups.title_ties``: PICK_TITLE / PICK_GROUP / PICK_ONLY); else a piece only when it is (a);
        c. the nickname (and UID) of an account a PERSON confirmed for her (the admin's 「是这个号 N」 / 「号 名字 N」 /
           「号 名字 抖音号 …」 / 「任务 T N」 answers, a console link; one he refused since never) or that a verified
           sample order of the bot's own was built on;
        d. a boss's ``sure`` profile link's name and id (``account_find.sure_boss_in``).

        Never a profile link she or her side shared, her WeChat name, a member's name in a group, the 达人名单, a
        hand-made order matched by its waybill.  Only her deals that are not closed."""
        store, svc = self._service.store, self._service
        party = store.party(int(pid)) or {}
        call = " ".join(str(party.get("name") or "").split())
        names = [call] if self.call_ties(call) else []
        uids: set = set()
        accounts: set = set()                          # (c: the numbers of hers a person or a verified order names)
        deals = [d for d in store.party_deals(int(pid)) if d.get("stage") != "closed"]
        for deal in deals:
            try:
                names += list(svc.boss_groups.title_ties(deal["id"], call if names else ""))
            except Exception:
                logger.exception("PRM: 资料卡: the names of deal %s could not be read", deal.get("id"))
            sure, ids = account_find.sure_boss_in(store, deal["id"])
            names += sure
            uids |= ids
            for packet in store.deal_packets(deal["id"], tools=("jst.sample_order",)):
                data = packet.get("platform") or {}
                action, execution = data.get("action") or {}, data.get("execution") or {}
                if execution.get("outcome") != platforms.VERIFIED:
                    continue
                created = execution.get("created") or {}
                accounts |= {str(v).strip().casefold() for v in (created.get("creator_account"),
                                                                  action.get("creator_account")) if str(v or "").strip()}
                uids |= {str(v).strip().casefold() for v in (created.get("creator_uid"), action.get("creator_uid"))
                         if str(v or "").strip()}
                names.append(_order_nick(execution))
        marks = account_find.refusals(store, int(pid))
        auto = self._auto_links(int(pid), deals)
        for link in store.creator_links(int(pid)):
            if not self._person_link(link, auto) or account_find.link_refused(link, marks):
                continue
            names.append(link.get("nickname"))
            accounts.add(str(link.get("account") or "").strip().casefold())
            if str(link.get("uid") or "").strip():
                uids.add(str(link["uid"]).strip().casefold())
        for fact in store.facts(int(pid), states=(CONFIRMED, CHECKED)):
            detail = fact["detail"] or {}
            value = str(fact["value"]).strip().casefold()
            mine = value in accounts or (fact["kind"] == DY_UID and value in uids)
            # (a row a person confirmed: his 「号 名字 N」 / 「号 名字 抖音号 …」 / answer to a question; one ``_settled``
            # confirmed only because a known entry has its number counts as that entry does)
            if (fact["state"] == CONFIRMED and detail.get("tie") != "known") or mine:
                names.append(detail.get("nickname"))
                if fact["kind"] == DY_UID:
                    uids.add(value)
                elif str(detail.get("uid") or "").strip():
                    uids.add(str(detail["uid"]).strip().casefold())
        out: list = []
        for name in names:
            usable = account_find.usable_name(name)
            if usable and platforms.find_key(usable) not in {platforms.find_key(o) for o in out}:
                out.append(usable)
        return out, {u for u in uids if u}

    def _auto_links(self, pid: int, deals: list) -> set:
        """The 抖音号 of hers PRM_FRIEND_ADD_AUTO_LINK linked by itself (its ``friend_add_link`` record says ``auto``):
        the bot's own link, no person's (case folded)."""
        out: set = set()
        for deal in deals:
            for ev in self._service.store.events(int(deal["id"]), limit=200, kinds=("friend_add_link",)):
                detail = ev.get("detail") or {}
                if detail.get("auto") and str(detail.get("account") or "").strip():
                    out.add(str(detail["account"]).strip().casefold())
        return out

    @staticmethod
    def _person_link(link: dict, auto: set) -> bool:
        """Did a person make this link (tie source c)?  The admin's answers (「是这个号 N」: account_find.SOURCE, 「任务 T
        N」: the task's) and a console link (registration, a 加微信 record's 「是她」); never a boss's link recorded by
        itself nor one PRM_FRIEND_ADD_AUTO_LINK made."""
        source, by = str(link.get("source") or ""), str(link.get("confirmed_by") or "")
        if source == account_find.BOSS_SOURCE or by == "system":
            return False
        if source in ("task", account_find.SOURCE):
            return by == account_find.ACTOR
        return str(link.get("account") or "").strip().casefold() not in auto

    def _noisy(self, value: str) -> bool:
        """Is ``value`` a waybill or an order number the bot keeps (``store.order_numbers``; read again a minute on)?"""
        now = self._clock()
        at, known = self._noise
        if now - at > 60 or not at:
            try:
                known = frozenset(v.casefold() for v in self._service.store.order_numbers())
            except Exception:
                logger.exception("PRM: 资料卡: the waybills and order numbers could not be read")
                known = frozenset()
            self._noise = (now, known)
        return str(value).casefold() in known

    # ── noting a number ───────────────────────────────────────────────────

    def _note(self, pid: int, kind: str, value: str, *, state: str, source: str, who: str = "", chat_id: str = "",
              said_at: float, detail: Optional[dict] = None, now: float, ctx: Optional[dict] = None) -> Optional[str]:
        """Her row of this number, made or bettered: a new one as given (never more than ``heard`` for a number another
        active creator has: ``detail.shared``); a ``rejected`` one stays so (but for the owner's own number); a better
        state takes the row over (its source, who, where, when; what a check found kept); a heard one read off a
        picture gives way to the same number typed.  Returns what happened ("new", "better", "") for the log.  ``ctx``:
        the caller's (``_taken``: whose numbers read once for several)."""
        store = self._service.store
        value = str(value or "").strip()
        if kind not in KINDS or not shape_ok(kind, value) or (source != ADMIN and self._noisy(value)):
            return None
        detail = dict(detail or {})
        ctx = {} if ctx is None else ctx
        if source != ADMIN and state != CONFIRMED and self._taken(pid, kind, value, ctx):
            state, detail["shared"] = HEARD, True
        row = store.fact(pid, kind, value)
        if row is None:
            made = store.add_fact(pid, kind, value, state=state, source=source, who=who, chat_id=chat_id,
                                  said_at=said_at, detail=detail, now=now)
            return "new" if made else None
        old = row["detail"] or {}
        if row["state"] == REJECTED and source != ADMIN:
            return ""
        kept = {k: old[k] for k in ("uid", "nickname", "checked_at", "found") if k in old}
        if LEVEL.get(state, 0) > LEVEL.get(row["state"], 0) or (row["state"] == REJECTED and source == ADMIN):
            store.update_fact(row["id"], state=state, source=source, who=who, chat_id=chat_id, said_at=said_at,
                              detail={**kept, **detail})
            return "better"
        if state == HEARD and row["state"] == HEARD:
            if old.get("untied") and not detail.get("read"):
                if (who not in (HER, SIDE) or source in (BOSS_DM, PICTURE) or detail.get("record")
                        or detail.get("picture")):
                    # (review 2026-12-05: a boss's word, a forwarded record, the words on a picture: no better than
                    # the reading was; it stays in the one question)
                    return ""
                # (review 2026-12-04 N1: a number a model read and nothing tied to her, now said by her or her side in a
                # way the fixed patterns read: a number heard as any other; its check in 聚水潭 stands: one creator)
                taken = self._taken(pid, kind, value, ctx)
                done = old.get("found") == 1 and bool(old.get("checked_at")) and not taken
                store.update_fact(row["id"], state=CHECKED if done else HEARD, source=source, who=who,
                                  chat_id=chat_id, said_at=said_at,
                                  detail={**kept, **detail, **({"shared": True} if taken else {})})
                return "better"
            if old.get("picture") and not detail.get("picture"):
                store.update_fact(row["id"], source=source, who=who, chat_id=chat_id, said_at=said_at,
                                  detail={**kept, **detail})
                return "better"
            if detail.get("shared") and not old.get("shared"):
                store.update_fact(row["id"], detail={**old, "shared": True})
        return ""

    def group_name(self, chat_id: str, party: Optional[dict] = None, given: str = "") -> str:
        """A group's name as the bot knows it now (amendment 1: ``detail.chat_name``): ``given`` (the message's own), else
        its 老板拉的群 / linked row's, else her 三方群's as her deal keeps it; one line, at most CHAT_NAME_CHARS; "" for
        none (and for a private chat)."""
        chat_id = str(chat_id or "")
        if not chat_id.endswith("@chatroom"):
            return ""
        name = " ".join(str(given or "").split())
        if not name:
            name = " ".join(str((self._service.store.boss_group(chat_id) or {}).get("name") or "").split())
        if not name and party:
            for deal in reversed(self._service.store.party_deals(int(party["id"]))):
                group = deal.get("three_party") or {}
                if str(group.get("chat") or "") == chat_id:
                    name = " ".join(str(group.get("name") or "").split())
                    break
        return name[:CHAT_NAME_CHARS]

    def heard(self, party: dict, said: list, *, chat_id: str, who: str, at: float, source: str = "",
              chat_name: str = "", ctx: Optional[dict] = None) -> int:
        """A line of a chat of hers (PrmService's hooks): ``said`` ``[(text, flags)]`` (``said_of``, ``notes_of``; flags
        record / picture), written at ``at`` (WeChat's clock) in ``chat_id`` by ``who`` (她 / 她那边 / 老板 / 我们);
        ``source`` boss_dm for what a boss forwarded privately, else private / group by the chat (picture for words read
        off a picture); ``chat_name``: the group's name the message gives (else ``group_name`` finds it), kept as
        ``detail.chat_name`` of a number heard in a group.  Its numbers noted (``numbers_in``: a picture's words only
        labelled ones), a bare token kept for its look-up.  Returns how many numbers were new or bettered.  ``ctx``: the
        back-fill's (whose numbers read once for every line of a round).  Never raises."""
        if not self.on or not party or not who:
            return 0
        try:
            pid = int(party["id"])
            now = self._clock()
            ctx = {} if ctx is None else ctx
            where = GROUP if str(chat_id or "").endswith("@chatroom") else PRIVATE
            named = self.group_name(chat_id, party, chat_name) if where == GROUP and source != BOSS_DM else ""
            changed, tails = 0, []
            for text, flags in said:
                picture = bool((flags or {}).get("picture"))
                detail = {**({"record": True} if (flags or {}).get("record") else {}),
                          **({"picture": True} if picture else {}), **({"chat_name": named} if named else {})}
                src = source or (PICTURE if picture else where)
                for kind, value in numbers_in(text, bare=not picture):
                    if not kind:
                        self._keep_bare(pid, value, {"said_at": float(at or now), "source": src, "who": who,
                                                     "chat": str(chat_id or ""), "detail": detail})
                        continue
                    if self._note(pid, kind, value, state=HEARD, source=src, who=who, chat_id=str(chat_id or ""),
                                  said_at=float(at or now), detail=detail, now=now, ctx=ctx):
                        changed += 1
                        tails.append(f"{kind} {tail(value)}")
                if not picture:                    # (读号: a number no fixed pattern settles; never a picture's words)
                    self._queue_read(pid, text, {"said_at": float(at or now), "source": src, "who": who,
                                                 "chat": str(chat_id or ""), "detail": detail}, now)
            if tails:
                logger.info("PRM: 资料卡: party %d: %s heard (%s, %s)", pid, ", ".join(tails), source or where, who)
            return changed
        except Exception:
            logger.exception("PRM: 资料卡: a line of party %s could not be looked at", (party or {}).get("id"))
            return 0

    def _keep_bare(self, pid: int, value: str, entry: dict) -> None:
        """A bare token (its platform unknown) kept for its look-up (BARE_KEPT a creator, the newest; none she has a row
        of already, nor a waybill or an order number the bot keeps)."""
        store = self._service.store
        if self._noisy(value) or any(store.fact(pid, kind, value) for kind in KINDS):
            return
        with self._lock:
            state = self._load()
            mine = [b for b in state["bare"].get(str(pid)) or [] if isinstance(b, dict)]
            same = [b for b in mine if str(b.get("value") or "").casefold() == value.casefold()]
            if any(b.get("read") for b in same) and not entry.get("read") and not self._hers_typed(entry):
                # (第四次复查 2026-12-05: a number waiting as a READ candidate, then a bare line of it from a boss, a
                # forwarded record, a picture's words: no better than the reading was (as a labelled re-mention,
                # ``_note``); the reading's entry stays and with it the rule that ties it to her)
                return
            kept = [b for b in mine if b not in same]
            state["bare"][str(pid)] = [*kept, {"value": value, **entry}][-BARE_KEPT:]
            self._save()

    @staticmethod
    def _hers_typed(entry: dict) -> bool:
        """Did she or her side type this (a line of theirs, not a boss's private forward, a record's item, a picture's
        words)?  The one way a number waiting untied, or as a reading's candidate, is heard as any other (``_note``,
        ``_keep_bare``)."""
        detail = entry.get("detail") or {}
        return (entry.get("who") in (HER, SIDE) and entry.get("source") not in (BOSS_DM, PICTURE)
                and not detail.get("record") and not detail.get("picture"))

    # ── 读号: the lines no fixed pattern settles, read by the worker's small model (2026-12-04) ──────────────────

    @staticmethod
    def _read_key(pid: int, text: str) -> str:
        flat = "".join(unicodedata.normalize("NFKC", str(text or "")).split()).casefold()
        return hashlib.sha256(f"{pid}|{flat}".encode("utf-8")).hexdigest()[:16]

    def _queue_read(self, pid: int, text: str, entry: dict, now: float) -> bool:
        """A line of hers worth a reading (``read_tokens``: none of its tokens a row of hers already, a waybill or an
        order number the bot keeps) queued once (never the same line twice: ``read_seen``), as its snippet with her
        phones as her placeholders; the newest READ_QUEUE_MAX (a creator READ_PARTY_MAX) wait.  Whether it was queued."""
        tokens = [t for t in read_tokens(text) if not self._noisy(t)
                  and not any(self._service.store.fact(pid, kind, t) for kind in KINDS)]
        if not tokens:
            return False
        key = self._read_key(pid, text)
        snippet = read_snippet(text, tokens)
        try:
            snippet = self._scrub(pid, snippet, now)
        except Exception:
            logger.exception("PRM: 资料卡: a line of party %d could not be masked; not read", pid)
            return False
        with self._lock:
            state = self._load()
            if key in state["read_seen"]:
                return False
            state["read_seen"] = [*state["read_seen"], key][-READ_SEEN_KEPT:]
            mine = [u for u in state["read"] if u.get("party") == pid]
            state["read"].append({"party": pid, "key": key, "text": snippet, "tries": 0, **entry})
            if len(mine) + 1 > READ_PARTY_MAX:
                oldest = min(mine, key=lambda u: float(u.get("said_at") or 0))
                state["read"].remove(oldest)
            state["read"] = sorted(state["read"], key=lambda u: float(u.get("said_at") or 0))[-READ_QUEUE_MAX:]
            self._save()
        logger.info("PRM: 资料卡: party %d: a line with %d number(s) no pattern settles waits for a reading", pid,
                    len(tokens))
        return True

    def _scrub(self, pid: int, text: str, now: float) -> str:
        """A line as a reading sends it (review 2026-12-04 L-c: as 「做事」's other DeepSeek requests mask theirs): her
        phones and ID numbers as her placeholders (PrmService ``_mask``), a labelled WeChat id masked
        (``contact.mask_contacts``), the bosses' names as PRM_BOSS_CALL (``BossGroups.hide``), our own people's
        (PRM_GROUP_OURS) as 「我们」.  Her names stay: they are what ties a number to her (``her_names``)."""
        mask = getattr(self._service, "_mask", None)
        text = mask(pid, text, now) if callable(mask) else str(text or "")
        text = contact.mask_contacts(text)
        groups = getattr(self._service, "boss_groups", None)
        hide = getattr(groups, "hide", None)
        if callable(hide):
            text = hide(text)
        ours = sorted({" ".join(str(n or "").split()) for n in getattr(groups, "_ours_names", None) or ()}
                      - {""}, key=len, reverse=True)
        for name in ours:
            if len(name) >= 2:
                text = re.sub(r"\s*".join(re.escape(ch) for ch in name if not ch.isspace()), US, text,
                              flags=re.IGNORECASE)
        return text

    def _cut_read(self, job_id) -> None:
        """A reading's relay job once it is handled (or cancelled, failed, its creator cleaned up; review 2026-12-04
        L-c): its meta and result keep counts only, never her lines nor the numbers found (the relay's shared chat
        READ_CHAT, which the 8.2 clean-up never reaches).  Never raises."""
        try:
            store = self._service._relay.store
            job = store.get(int(job_id)) or {}
            try:
                meta = json.loads(job.get("meta") or "{}") if isinstance(job.get("meta"), str) else (job.get("meta") or {})
            except ValueError:
                meta = {}
            meta = meta if isinstance(meta, dict) else {}
            op = READ_OP if meta.get("op") != OP else OP            # (a look-up of a purged creator's too, L-d)
            key = "lines" if op == READ_OP else "searches"
            if "summary" not in meta:
                store.replace_meta(int(job_id), {"op": op, "summary": {
                    key: len(meta[key]) if isinstance(meta.get(key), list) else 0}})
            if str(job.get("result_text") or "").strip() and '"summary"' not in str(job.get("result_text"))[:40]:
                try:
                    answer = json.loads(job.get("result_text") or "")
                except ValueError:
                    answer = None
                found = answer.get("found") if isinstance(answer, dict) and isinstance(answer.get("found"), list) else []
                store.replace_result(int(job_id), json.dumps({"op": op, "summary": {
                    "ok": isinstance(answer, dict) and answer.get("ok") is True, "found": len(found)}}))
        except Exception:
            logger.exception("PRM: 资料卡: what reading job #%s held could not be cut to a summary", job_id)

    def _read(self, now: float, ctx: Optional[dict] = None) -> None:
        """One reading when due (READ_OP, the worker's small model, no creator in the job): a job nobody answered in
        WAIT_SEC cancelled (its lines asked again); none while one is in flight, during a pause, after READ_HOUR_MAX in
        the last hour; the creator of the newest line first, her newest lines (READ_BATCH, within READ_DAY_MAX a day)."""
        with self._lock:
            state = self._load()
            job = state.get("read_job")
            if job:
                if now - float(job.get("at") or now) < WAIT_SEC:
                    return
                self._service._relay.store.cancel(int(job["id"]), now)
                self._cut_read(job["id"])              # (cancelled while queued: no answer will come, L-c)
                state["read_job"] = None
                self._read_again(state, job, now)
                self._save()
                logger.warning("PRM: 资料卡: reading job #%s had no answer in %d s; cancelled, its lines later",
                               job.get("id"), WAIT_SEC)
                return
            state["read_jobs"] = [t for t in state["read_jobs"] if now - float(t) < 3600]
            day = {k: [t for t in v if now - float(t) < 86400] for k, v in state["read_day"].items()
                   if isinstance(v, list)}
            state["read_day"] = {k: v for k, v in day.items() if v}
            if (not state["read"] or now < float(state.get("read_pause") or 0)
                    or len(state["read_jobs"]) >= READ_HOUR_MAX):
                return
            gone = [u for u in state["read"] if not self._active(u.get("party"))]
            state["read"] = [u for u in state["read"] if u not in gone]
            pick = None
            for u in sorted(state["read"], key=lambda u: float(u.get("said_at") or 0), reverse=True):
                room = READ_DAY_MAX - len(state["read_day"].get(str(u["party"])) or [])
                if room > 0:
                    pick = (int(u["party"]), room)
                    break
            if pick is None:
                if gone:
                    self._save()
                return
            pid, room = pick
            items = sorted([u for u in state["read"] if u.get("party") == pid],
                           key=lambda u: float(u.get("said_at") or 0), reverse=True)[:min(READ_BATCH, room)]
            lines = [{"who": READ_WHO.get(u.get("who"), "她"), "text": str(u.get("text") or "")} for u in items]
            _, job_id = self._service._relay.submit(READ_CHAT, READ_CHAT, "读达人的平台号", kind="prm",
                                                    meta={"op": READ_OP, "lines": lines}, fresh=True, input_closed=True)
            state["read"] = [u for u in state["read"] if u not in items]
            state["read_job"] = {"id": int(job_id), "at": now, "party": pid, "items": items}
            state["read_jobs"].append(now)
            state["read_day"][str(pid)] = [*(state["read_day"].get(str(pid)) or []), *([now] * len(items))]
            self._save()
        logger.info("PRM: 资料卡: job #%d reads %d line(s) of party %d for numbers", job_id, len(items), pid)

    @staticmethod
    def _read_again(state: dict, job: dict, now: float) -> None:
        """A reading that gave nothing to read: its lines back in the queue (READ_TRIES in all), the readings paused."""
        back = [{**u, "tries": int(u.get("tries") or 0) + 1} for u in job.get("items") or [] if isinstance(u, dict)
                and int(u.get("tries") or 0) + 1 < READ_TRIES]
        state["read"] = sorted([*state["read"], *back], key=lambda u: float(u.get("said_at") or 0))[-READ_QUEUE_MAX:]
        state["read_pause"] = now + PAUSE_SEC

    def on_read(self, job: dict, meta: dict) -> bool:
        """The worker's answer to a reading (PrmService.on_result, by READ_OP): an older worker without the op (its
        「达人编号」 complaint), one whose small model is off or unusable, a failure: its lines later, every reading paused
        PAUSE_SEC, nothing else (the card as before).  Else each candidate that stands (``read_found``) waits apart like a
        bare token, with its platform's hint and the nickname next to it, for its check in 聚水潭 (``_look``).  An
        earlier job's late answer counts for nothing.  Whatever it was, the job keeps counts only afterwards
        (``_cut_read``, review 2026-12-04 L-c)."""
        if job["status"] in ("pending", "running"):
            return True
        try:
            return self._on_read(job)
        finally:
            self._cut_read(job["id"])

    def _on_read(self, job: dict) -> bool:
        if not self.on:
            return True
        now = self._clock()
        with self._lock:
            state = self._load()
            mine = state.get("read_job")
            if not mine or int(mine.get("id") or 0) != int(job["id"]) or mine.get("purged"):
                if mine and int(mine.get("id") or 0) == int(job["id"]):
                    state["read_job"] = None             # (her deal was cleaned up meanwhile: nothing of it, L-d)
                    self._save()
                return True
            state["read_job"] = None
            answer = None
            if job["status"] == "done":
                try:
                    answer = json.loads(job.get("result_text") or "")
                except ValueError:
                    answer = None
            if not isinstance(answer, dict) or answer.get("op") != READ_OP or answer.get("ok") is not True:
                from .service import _job_error           # (the service imports this module)
                why = (str(answer.get("why") or "") if isinstance(answer, dict) else "") or (
                    _job_error(job) if job["status"] != "done" else "答复读不懂")
                self._read_again(state, mine, now)
                self._save()
                logger.warning("PRM: 资料卡: reading job #%d gave nothing (%s); readings again in %d s", job["id"],
                               "an older worker" if "达人编号" in why else why[:60], PAUSE_SEC)
                return True
            self._save()
        items = [u for u in mine.get("items") or [] if isinstance(u, dict)]
        found = read_found(items, answer.get("found"))
        pid = int(mine["party"])
        for n, value, hint, nick in found:
            item = items[n - 1]
            # (``line``: the line it was read in; review 2026-12-05 M3: another number of a line one of whose numbers
            # her name tied is asked about with it, ``_untied_text``)
            detail = {**(item.get("detail") or {}), "read": True, **({"said_nick": nick} if nick else {}),
                      **({"line": str(item["key"])} if item.get("key") else {})}
            self._keep_bare(pid, value, {"said_at": float(item.get("said_at") or now), "source": item.get("source"),
                                         "who": item.get("who"), "chat": str(item.get("chat") or ""), "detail": detail,
                                         "hint": hint, "read": now})
        logger.info("PRM: 资料卡: job #%d read %d line(s) of party %d: %d number(s) to check%s", job["id"], len(items),
                    pid, len(found), (" (" + ", ".join(tail(v) for _, v, _, _ in found) + ")") if found else "")
        return True

    def reading(self, party_id) -> bool:
        """Is a line of hers still being read for numbers (queued, in flight), or a number a reading found still waiting
        for its check in 聚水潭, all within READ_HOLD_SEC (达人的平台号自己找 holds its search by name meanwhile)?  False
        with the switch off.  Never raises."""
        if not self.on:
            return False
        try:
            pid, now = int(party_id), self._clock()
            with self._lock:
                state = self._load()
                job = state.get("read_job") or {}
                if job and int(job.get("party") or 0) == pid and now - float(job.get("at") or 0) < READ_HOLD_SEC:
                    return True
                if any(u.get("party") == pid and now - float(u.get("said_at") or 0) < READ_HOLD_SEC
                       and now >= float(state.get("read_pause") or 0) for u in state["read"]):
                    return True
                return any(isinstance(b, dict) and b.get("read") and now - float(b["read"]) < READ_HOLD_SEC
                           for b in state["bare"].get(str(pid)) or [])
        except Exception:
            logger.exception("PRM: 资料卡: whether party %s is being read could not be told", party_id)
            return False

    # ── the sweep (PrmService.tick) ───────────────────────────────────────

    def sweep(self, now: Optional[float] = None) -> None:
        """One round when due (ROUND_SEC): the back-fill (queued the first time, and for a group linked to her since),
        聚水潭's own (every JST_EVERY_SEC), one reading when due (读号), one look-up when due, one conflict asked when
        due.  Never raises."""
        if not self.on:
            return
        now = self._clock() if now is None else now
        if self._last and now - self._last < ROUND_SEC:
            return
        self._last = now
        ctx: dict = {}                       # (review 2026-12-05 M1: whose numbers, read once for the whole round)
        for step in (self._fill, self._jst, self._read, self._look, self._ask_round):
            try:
                step(now, ctx)
            except Exception:
                logger.exception("PRM: 资料卡: a round's %s failed; again in %d s", step.__name__.strip("_"), ROUND_SEC)

    # ── back-fill ─────────────────────────────────────────────────────────

    def _queue(self, state: dict, now: float) -> int:
        """The chats to read back: the first time, every active creator's private chat, her linked groups, her 三方群 and
        the private chats of those groups' bosses; later only a group linked to her since (a new key ``chat|party``).
        Returns how many were queued."""
        store, groups = self._service.store, self._service.boss_groups
        first = state.get("first") is None
        queued = 0
        filled = set(state["filled"])

        def put(chat: str, kind: str, pid: Optional[int]) -> None:
            nonlocal queued
            key = f"{chat}|{pid if pid is not None else ''}"
            if not chat or key in filled:
                return
            filled.add(key)
            state["filled"].append(key)
            state["fill"].append({"chat": chat, "kind": kind, "party": pid, "before": None, "lines": 0, "tries": 0})
            queued += 1

        rows = [r for r in store.boss_groups(("linked",)) if r.get("party_id")]
        active = {p["id"]: p for p in store.parties()}
        if first:
            state["first"] = now
            for pid, party in active.items():
                if not made_up(party["wxid"]):     # (合作单挂在群上 / 老板私聊交代的事: no private chat to read back)
                    put(str(party["wxid"]), "private", pid)
            for pid in active:
                chat = str((store.deal_of(pid, now).get("three_party") or {}).get("chat") or "")
                if chat.endswith("@chatroom"):
                    put(chat, "three", pid)
        for row in rows:
            pid = int(row["party_id"])
            if pid not in active:
                continue
            new = f"{row['chat']}|{pid}" not in filled
            put(str(row["chat"]), "group", pid)
            if first or new:
                for boss in sorted(groups.boss_ids(row)):
                    put(str(boss), "boss", None)
        if queued:
            logger.info("PRM: 资料卡: %d chat(s) to read back (%s)", queued,
                        "the switch's first run" if first else "a group linked since")
        return queued

    def _queue_again(self, state: dict) -> int:
        """读号 (2026-12-04): the chats the back-fill read before the reading existed, read back once more (each line heard
        again: a number noted already stays as it is; a line worth a reading is queued for it, the newest first), as the
        first time: every active creator's private chat and 三方群, her linked groups and their bosses' private chats."""
        store, groups = self._service.store, self._service.boss_groups
        active = {p["id"]: p for p in store.parties()}
        units: list = []

        def put(chat: str, kind: str, pid: Optional[int]) -> None:
            key = f"read|{chat}|{pid if pid is not None else ''}"
            if chat and key not in state["filled"] and not any(u.get("chat") == chat and u.get("party") == pid
                                                              for u in state["fill"] + units):
                state["filled"].append(key)
                units.append({"chat": chat, "kind": kind, "party": pid, "before": None, "lines": 0, "tries": 0})

        for pid, party in active.items():
            if not made_up(party["wxid"]):
                put(str(party["wxid"]), "private", pid)
            chat = str((store.deal_of(pid, self._clock()).get("three_party") or {}).get("chat") or "")
            if chat.endswith("@chatroom"):
                put(chat, "three", pid)
        for row in store.boss_groups(("linked",)):
            if row.get("party_id") and int(row["party_id"]) in active:
                put(str(row["chat"]), "group", int(row["party_id"]))
                for boss in sorted(groups.boss_ids(row)):
                    put(str(boss), "boss", None)
        state["fill"].extend(units)
        if units:
            logger.info("PRM: 资料卡: %d chat(s) read back once more for the reading of numbers (读号)", len(units))
        return len(units)

    def _fill(self, now: float, ctx: Optional[dict] = None) -> None:
        """One back-fill round: the queue brought up to date, then FILL_PER_ROUND chats at most (none started after
        FILL_BUDGET_SEC), each read back a page or two (``_fill_one``) outside the lock; where it got to kept."""
        with self._lock:
            state = self._load()
            before = json.dumps([state["fill"], state["filled"], state["first"], state["read_fill"]], sort_keys=True,
                                default=str)
            first = state.get("first") is None
            self._queue(state, now)
            if state.get("read_fill") is None:     # (读号, 2026-12-04: a card that read its history before the reading
                if not first:                      # existed reads it once more, for the lines no pattern settles)
                    self._queue_again(state)
                state["read_fill"] = now
            units = [u for u in state["fill"] if float(u.get("retry") or 0) <= now][:FILL_PER_ROUND]
            if json.dumps([state["fill"], state["filled"], state["first"], state["read_fill"]], sort_keys=True,
                          default=str) != before:
                self._save()
        if not units:
            return
        read = getattr(self._service.boss_groups.backend, "chat_lines", None)
        if not callable(read):
            if "reader" not in self._said:
                self._said.add("reader")
                logger.info("PRM: 资料卡: this WeChat backend has no chat reader (读聊天): nothing is read back")
            return
        started = self._monotonic()
        for n, unit in enumerate(units):
            if n and self._monotonic() - started > FILL_BUDGET_SEC:
                break
            self._fill_one(read, unit, now, ctx)

    def _fill_one(self, read: Callable, unit: dict, now: float, ctx: Optional[dict] = None) -> None:
        """One chat read back: up to two pages before where it got to (FILL_LINES in all, nothing older than FILL_DAYS),
        each line heard as the live hooks hear one (``_fill_line``); the chat done when the reader has no more, the limits
        are reached, or it could not be read FILL_TRIES times."""
        chat, kind = str(unit.get("chat") or ""), str(unit.get("kind") or "")
        pid = unit.get("party")
        store = self._service.store
        party = store.party(int(pid)) if pid is not None else None
        done, lines_read, oldest = False, 0, _num(unit.get("before"))
        if kind != "boss" and (party is None or not party.get("active")):
            done = True
        context = self._fill_context(kind, chat, party) if not done else None
        pages = 0
        while not done and pages < 2:
            pages += 1
            try:
                try:
                    got = read(chat, last=FILL_PAGE, before=oldest, senders=True)
                except TypeError:                      # (an older reader without ``before`` / ``senders``)
                    got = read(chat, last=FILL_PAGE)
            except Exception:
                logger.warning("PRM: 资料卡: chat %s… could not be read back", chat[:8], exc_info=True)
                got = None
            if not isinstance(got, dict) or not isinstance(got.get("lines"), list):
                tries = int(unit.get("tries") or 0) + 1
                done = tries >= FILL_TRIES
                with self._lock:
                    self._update_unit(unit, tries=tries, retry=now + FILL_RETRY_SEC, done=done)
                if done:
                    logger.info("PRM: 资料卡: chat %s… cannot be read back (%d tries); left", chat[:8], tries)
                return
            lines = [l for l in got["lines"] if isinstance(l, dict) and _num(l.get("at"))
                     and (oldest is None or float(l["at"]) < oldest)]
            lines.sort(key=lambda l: float(l["at"]), reverse=True)
            room = FILL_LINES - int(unit.get("lines") or 0) - lines_read
            for line in lines[:max(0, room)]:
                at = float(line["at"])
                if at < now - FILL_DAYS * 86400:
                    done = True
                    break
                lines_read += 1
                oldest = at
                self._fill_line(line, kind, chat, party, context, ctx)
            if (done or not lines or not got.get("more") or int(unit.get("lines") or 0) + lines_read >= FILL_LINES
                    or len(lines) > room):
                done = True
        with self._lock:
            self._update_unit(unit, lines=int(unit.get("lines") or 0) + lines_read, before=oldest, done=done)
        logger.info("PRM: 资料卡: chat %s… read back: %d line(s)%s", chat[:8], lines_read, ", done" if done else "")

    def _update_unit(self, unit: dict, *, done: bool, **fields) -> None:
        state = self._load()
        for kept in state["fill"]:
            if kept.get("chat") == unit.get("chat") and kept.get("party") == unit.get("party"):
                kept.update({k: v for k, v in fields.items()})
                unit.update(kept)
                break
        if done:
            state["fill"] = [u for u in state["fill"]
                             if not (u.get("chat") == unit.get("chat") and u.get("party") == unit.get("party"))]
        self._save()

    def _fill_context(self, kind: str, chat: str, party: Optional[dict]) -> dict:
        """What reading a chat back needs: the group's row (who is who), this account's wxid, the bot's own texts there
        (never heard as ours), for a boss's chat every active creator's people (``BossGroups.her_people``)."""
        svc = self._service
        out = {"row": (svc.store.boss_group(chat) or {}) if kind in ("group", "three") else {},
               "own": svc._own_wxid(), "sent": []}
        if kind != "boss":
            tokens = svc.store.tokens(int(party["id"])) if party else {}
            from . import pii
            for packet in svc.store.sent_since(chat, 0.0):
                final = packet["final_text"] if packet["final_text"] is not None else packet["text"]
                said = "".join(pii.unmask(str(final or ""), tokens).split())
                if said:
                    out["sent"].append(said)
            return out
        people: dict = {}
        for row in svc.store.boss_groups(("linked",)):
            if not row.get("party_id") or chat not in svc.boss_groups.boss_ids(row):
                continue
            who = svc.store.party(int(row["party_id"]))
            if who and who.get("active"):
                people.setdefault(int(who["id"]), []).extend(svc.boss_groups.her_people(row, who))
        out["people"] = people
        return out

    def _fill_line(self, line: dict, kind: str, chat: str, party: Optional[dict], context: dict,
                   ctx: Optional[dict] = None) -> None:
        """One line read back heard as the live hooks hear it: her chats by who wrote it (``_who_of``; the bot's own
        drafts never), a boss's chat only the records he sent there that name exactly one creator's people."""
        if line.get("kind") in ("system", "image", "voice", "video"):
            return
        at = float(line["at"])
        record = premise.record_of_line(line)
        if record is not None:
            said = [(w, {"record": True}) for w in premise.typed_words(record)]
        else:
            said = [(str(line.get("text") or ""), {})]
        if kind == "boss":
            sender = str(line.get("sender") or "")
            if record is None or (sender and sender != chat) or (not sender and line.get("who") in ("me", "", None)):
                return
            from .boss_groups import _hashes
            hits = [pid for pid, people in (context.get("people") or {}).items()
                    if premise.of_her_side(record, people, _hashes)]
            if len(hits) != 1:
                return
            who = self._service.store.party(hits[0])
            self.heard(who, said, chat_id=chat, who=BOSS, at=at, source=BOSS_DM, ctx=ctx)
            return
        sender = str(line.get("sender") or "")
        mine = (sender and self._is_me(sender, context.get("own"))) or (not sender and line.get("who") == "me")
        if mine:
            text = "".join(str(line.get("text") or "").split())
            if text and any(text in sent for sent in context.get("sent") or []):
                return                                 # (the bot's own draft: it only repeats)
            who = US
        elif kind == "private":
            who = HER
        else:
            who = self.who_of(sender, str(line.get("who") or ""), party, context.get("row") or {})
            finder = getattr(self._service, "account_find", None)
            if who == BOSS and finder is not None and finder.on:
                # (PRM_ACCOUNT_FIND, 2026-12-04: a profile link the boss posted in her group before it was read live)
                finder.boss_line(line, party, chat)
        self.heard(party, said, chat_id=chat, who=who, at=at, ctx=ctx)

    @staticmethod
    def _is_me(sender: str, own) -> bool:
        from ..wechat.new_friends import is_me
        return is_me(sender, str(own or ""))

    def who_of(self, sender: str, name: str, party: dict, row: dict, *, own_line: bool = False) -> str:
        """Who wrote a line in a group of hers, for the card: 她, 我们 (this account, the admin, a cc user, PRM_GROUP_OURS'
        people), 老板 (``BossGroups.who``), 她那边 (anybody else), "" for nobody's (WeChat's own, another registered
        creator: her words are never this one's; but in a group whose deal hangs on the group, 合作单挂在群上, she is of
        this creator's side there)."""
        svc = self._service
        sender = str(sender or "")
        if own_line or (sender and self._is_me(sender, svc._own_wxid())) or sender in svc._reserved:
            return US
        if sender and sender == str(party.get("wxid") or ""):
            return HER
        if not sender or sender.endswith("@chatroom"):
            return ""
        said = svc.boss_groups.who(row or {}, sender, name)
        from .boss_groups import BOSS as BOSS_WHO, US as OURS
        if said == BOSS_WHO:
            return BOSS
        if said == OURS:
            return US
        if svc.store.party_by_wxid(sender, include_inactive=True) is not None and not is_anchor(party.get("wxid")):
            return ""                          # (合作单挂在群上: in a group that is her deal's, everybody there is her side)
        return SIDE

    # ── 聚水潭's own ──────────────────────────────────────────────────────

    def _jst(self, now: float, ctx: Optional[dict] = None) -> None:
        """Her sample orders the bot keeps, as ``checked`` rows (source jst, ``order_tail``): the bot's own orders
        (``sample_orders``; but a verified 抖店 one, ``sample_creator_ids``': the reader has it as 寄样单 already, the
        contract keeps it out of the table) and our hand-made ones whose waybill went into her deal."""
        with self._lock:
            state = self._load()
            if now - float(state.get("jst_at") or 0) < JST_EVERY_SEC:
                return
            state["jst_at"] = now
            self._save()
        store = self._service.store
        noted = 0
        ctx = {} if ctx is None else ctx                # (review 2026-12-05 M1: whose numbers read once a round)
        for order in store.sample_orders():
            party = store.party(int(order["party_id"]))
            if not party or not party.get("active"):
                continue
            packet = store.packet(int(order["packet_id"])) if order.get("packet_id") else None
            data = (packet or {}).get("platform") or {}
            action, execution = data.get("action") or {}, data.get("execution") or {}
            where = str(action.get("creator_platform") or "")
            if execution.get("outcome") == platforms.VERIFIED and where == "dy":
                continue                               # (``sample_creator_ids``': the reader's 寄样单, never copied)
            created = execution.get("created") or {}
            no = created.get("creator_account") or action.get("creator_account")
            uid = created.get("creator_uid") or action.get("creator_uid")
            noted += self._jst_row(int(party["id"]), where, no, uid if where == "dy" else "", order["order_no"], now,
                                   ctx)
        for row in store.hand_samples(limit=500):
            if not row.get("deal_id") or not row.get("party_id"):
                continue
            if not self._active(row["party_id"]):
                continue
            where = {"DY": "dy", "XHS": "xhs"}.get(str(row.get("platform") or "").upper(), "")
            noted += self._jst_row(int(row["party_id"]), where, row.get("account"), "", row["order_no"], now, ctx)
        if noted:
            logger.info("PRM: 资料卡: %d number(s) of her sample orders in 聚水潭 noted", noted)

    def _jst_row(self, pid: int, where: str, no, uid, order_no, now: float, ctx: Optional[dict] = None) -> int:
        detail = {"order_tail": str(order_no or "")[-TAIL:]}
        count = 0
        no, uid = str(no or "").strip(), str(uid or "").strip()
        if where in ("dy", "xhs") and no:
            kind = DY_NO if where == "dy" else XHS_NO
            if self._note(pid, kind, no, state=CHECKED, source=JST, said_at=now,
                          detail={**detail, **({"uid": uid} if uid else {})}, now=now, ctx=ctx):
                count += 1
        if where == "dy" and uid and self._note(pid, DY_UID, uid, state=CHECKED, source=JST, said_at=now,
                                                detail=detail, now=now, ctx=ctx):
            count += 1
        return count

    # ── checking a number in 聚水潭 ───────────────────────────────────────

    @staticmethod
    def _key(kind_or_platform: str, by: str, value) -> str:
        return f"{kind_or_platform}:{by}:{str(value or '').strip().casefold()}"

    def _free(self, state: dict, key: str, now: float) -> bool:
        return (now - float(state["looked"].get(key) or -LOOK_AGAIN_SEC) >= LOOK_AGAIN_SEC
                and float(state["retry"].get(key) or 0) <= now)

    def _due(self, state: dict, now: float) -> Optional[dict]:
        """What to look up next: a row ``heard`` (not another creator's) or the owner's own not checked yet, the oldest
        first, whose number was not looked up within LOOK_AGAIN_SEC; then a bare token (on both platforms)."""
        store = self._service.store
        for fact in store.facts(states=(HEARD, CONFIRMED)):
            detail = fact["detail"] or {}
            if fact["state"] == CONFIRMED and (fact["source"] != ADMIN or detail.get("checked_at")):
                continue
            # (review 2026-12-04 N1: a number a model read and nothing ties to her waits for the admin, never checked
            # again into a row of hers)
            if detail.get("shared") or detail.get("untied") or detail.get("read") or not self._active(fact["party_id"]):
                continue
            if fact["kind"] not in SEARCH_OF:          # (a 带货 ID: 聚水潭 knows none; only a person confirms one)
                continue
            platform, by = SEARCH_OF[fact["kind"]]
            key = self._key(platform, by, fact["value"])
            if self._free(state, key, now):
                return {"searches": [{"platform": platform, "query": str(fact["value"]), "by": by}], "keys": [key],
                        "fact": int(fact["id"]), "party": int(fact["party_id"])}
        for pid, kept in sorted(state["bare"].items()):
            if not self._active(pid):
                continue
            for item in kept or []:
                value = str((item or {}).get("value") or "")
                # (读号: a number a reading found, by its platform's hint: ``read_searches``)
                searches = (read_searches(value, str(item.get("hint") or "")) if (item or {}).get("read") else
                            [{"platform": p, "query": value, "by": "no"} for p in platforms.FIND_PLATFORMS])
                keys = [self._key(s["platform"], s["by"], value) for s in searches]
                if value and all(self._free(state, k, now) for k in keys):
                    return {"searches": searches, "keys": keys, "bare": value, "entry": dict(item), "party": int(pid)}
        return None

    def _look(self, now: float, ctx: Optional[dict] = None) -> None:
        """One look-up when due: a job nobody answered in WAIT_SEC cancelled; none while one is in flight, during a pause,
        or after LOOK_HOUR_MAX in the last hour."""
        with self._lock:
            state = self._load()
            for key in [k for k, at in state["looked"].items() if now - float(at or 0) > LOOK_AGAIN_SEC]:
                del state["looked"][key]
            for key in [k for k, at in state["retry"].items() if float(at or 0) <= now]:
                del state["retry"][key]
            job = state.get("job")
            if job:
                if now - float(job.get("at") or now) < WAIT_SEC:
                    return
                self._service._relay.store.cancel(int(job["id"]), now)
                for key in job.get("keys") or []:
                    state["retry"][key] = now + PAUSE_SEC
                state["job"] = None
                self._save()
                logger.warning("PRM: 资料卡: look-up job #%s had no answer in %d s; cancelled, tried again later",
                               job.get("id"), WAIT_SEC)
                return
            state["jobs"] = [t for t in state["jobs"] if now - float(t) < 3600]
            if now < float(state.get("pause") or 0) or len(state["jobs"]) >= LOOK_HOUR_MAX:
                return
            due = self._due(state, now)
            if due is None:
                return
            job_id = account_find.queue_find(self._service._relay, CHAT, due["searches"])
            state["job"] = {"id": int(job_id), "at": now, **due}
            state["jobs"].append(now)
            self._save()
        logger.info("PRM: 资料卡: job #%d looks a number of party %d up in 聚水潭 (%s)", job_id, due["party"],
                    "its platform unknown" if due.get("bare") else due["searches"][0]["by"])

    def mine(self, job: dict) -> bool:
        """Is this finished job of op OP the card's look-up (its CHAT; or the job in flight here)?"""
        if str(job.get("chat_id") or "") == CHAT:
            return True
        with self._lock:
            mine = (self._load() if self.on else {}).get("job") or {}
        return bool(mine) and int(mine.get("id") or 0) == int(job.get("id") or 0)

    def on_result(self, job: dict, meta: dict) -> bool:
        """The worker's answer to a look-up (PrmService.on_result, by CHAT): any stop → the number again after PAUSE_SEC
        (one that holds for all, an old worker: every look-up paused that long); else looked (LOOK_AGAIN_SEC) and what
        was found noted (``_found``).  An earlier job's late answer counts for nothing."""
        if job["status"] in ("pending", "running") or not self.on:
            return True
        now = self._clock()
        with self._lock:
            state = self._load()
            mine = state.get("job")
            if not mine or int(mine.get("id") or 0) != int(job["id"]):
                return True
            state["job"] = None
            purged = bool(mine.get("purged"))          # (her deal was cleaned up meanwhile: nothing of it, L-d)
            result, verdict = account_find.read_find(job, mine["searches"])
            stops = [s["stopped"]["verdict"] for s in (result or {}).get("searches") or [] if s.get("stopped")]
            candidates: list = []
            if result is None or stops:
                verdict = verdict or next((v for v in stops if v in platforms.FIND_HALTS), stops[0])
                for key in mine.get("keys") or []:
                    state["retry"][key] = now + PAUSE_SEC
                if verdict in platforms.FIND_HALTS or verdict == "old_worker":
                    state["pause"] = now + PAUSE_SEC
                logger.warning("PRM: 资料卡: look-up job #%d stopped (%s); again in %d s", job["id"], verdict, PAUSE_SEC)
            else:
                for key in mine.get("keys") or []:
                    state["looked"][key] = now
                for s in result["searches"]:
                    for c in s["candidates"]:
                        if all(not (x["platform"] == c["platform"] and x["account"].casefold() == c["account"].casefold())
                               for x in candidates):
                            candidates.append(c)
                if mine.get("bare") and not purged:
                    state["bare"][str(mine["party"])] = [
                        b for b in state["bare"].get(str(mine["party"])) or []
                        if str((b or {}).get("value") or "").casefold() != str(mine["bare"]).casefold()]
            self._save()
        if purged:
            self._cut_read(job["id"])
            logger.info("PRM: 资料卡: job #%d answered after its creator was cleaned up; nothing kept", job["id"])
            return True
        if result is None or stops:
            return True
        said = self._found(mine, candidates, now, {})
        logger.info("PRM: 资料卡: job #%d: %d match(es) in 聚水潭%s", job["id"], len(candidates), said)
        return True

    def _found(self, mine: dict, candidates: list, now: float, ctx: Optional[dict] = None) -> str:
        """What one answered look-up means: exactly one creator with exactly this number → ``checked`` (the 号's UID, the
        UID's 号 as a row of its own, the nickname); none / several → it stays as it was with ``found``.  A bare token
        found on one platform only → a ``checked`` row of that platform."""
        store = self._service.store
        ctx = {} if ctx is None else ctx
        n = len(candidates)
        one = candidates[0] if n == 1 else None
        nick = contact.clean_name((one or {}).get("nickname"), NICK_CHARS)
        if mine.get("bare"):
            pid = int(mine["party"])
            if one is None:
                return ""
            entry = mine.get("entry") or {}
            bare = str(mine["bare"])
            kind = XHS_NO if one["platform"] == "XHS" else DY_NO
            # (读号: a 抖音 UID the reading found: the UID's row, and its 号 a row of its own paired by ``detail.uid``)
            by_uid = one["platform"] == "DY" and str(one.get("uid") or "") == bare and (
                str(one.get("account") or "").casefold() != bare.casefold())
            said = {"source": str(entry.get("source") or PRIVATE), "who": str(entry.get("who") or HER),
                    "chat_id": str(entry.get("chat") or ""), "said_at": float(entry.get("said_at") or now)}
            base = {**(entry.get("detail") or {}), "checked_at": now, "found": 1, **({"nickname": nick} if nick else {})}
            state, how = CHECKED, ""
            if entry.get("read"):
                # (review 2026-12-04 N1: the model's 「hers」 is no proof: tied to her by 聚水潭's nickname; else heard,
                # hidden, the admin asked once.  Review 2026-12-05 M3: a number of the same line of hers as a tied one
                # ("line") is never hers by itself either: asked, with what tied the other, ``_untied_text``)
                how = self._tie(pid, nick, base, said["who"], str(one.get("uid") or ""))
                if how == "name":
                    base["tie"] = how
                else:
                    state = HEARD
                    base.update(untied=True, **({"same": True} if how in ("same", "line") else {}))
            if by_uid:
                self._note(pid, DY_UID, bare, state=state, detail=base, now=now, ctx=ctx, **said)
                self._note(pid, DY_NO, str(one["account"]), state=state, detail={**base, "uid": bare}, now=now,
                           ctx=ctx, **said)
            else:
                detail = {**base, **({"uid": one["uid"]} if one.get("uid") else {})}
                self._note(pid, kind, bare, state=state, detail=detail, now=now, ctx=ctx, **said)
            what = DY_UID if by_uid else kind
            if entry.get("read"):
                return f"; a number read is a {what} ({'tied: ' + how if state == CHECKED else 'not tied to her: asked'})"
            return f"; a bare number is a {kind}"
        fact = next((f for f in store.facts(int(mine["party"])) if int(f["id"]) == int(mine["fact"])), None)
        if fact is None or fact["state"] == REJECTED:
            return ""
        detail = {**(fact["detail"] or {}), "checked_at": now, "found": n}
        if one is None:
            store.update_fact(fact["id"], detail=detail)
            return f"; {fact['kind']} {tail(fact['value'])} stays heard"
        if nick:
            detail["nickname"] = nick
        if fact["kind"] != DY_UID and one.get("uid"):
            detail["uid"] = one["uid"]
        shared = self._taken(int(fact["party_id"]), fact["kind"], fact["value"], ctx)
        state = fact["state"] if fact["state"] == CONFIRMED else (HEARD if shared else CHECKED)
        if shared:
            detail["shared"] = True
        store.update_fact(fact["id"], state=state, detail=detail)
        if fact["kind"] == DY_UID and one.get("account"):
            self._note(int(fact["party_id"]), DY_NO, one["account"], state=CHECKED, source=fact["source"],
                       who=fact["who"], chat_id=fact["chat_id"], said_at=float(fact["said_at"]),
                       detail={"uid": fact["value"], "checked_at": now, "found": 1,
                               **({"nickname": nick} if nick else {}),
                               **({"chat_name": detail["chat_name"]} if detail.get("chat_name") else {})}, now=now,
                       ctx=ctx)
        return f"; {fact['kind']} {tail(fact['value'])} {state}"

    def _tie(self, pid: int, nick: str, detail: dict, who: str, uid: str = "") -> str:
        """Whether a number a model read is hers (review 2026-12-04 N1): "name" (聚水潭's nickname of it is the one
        written next to it, ``said_nick``, and one of the names that tie it to her, ``_ties``; or that nickname matches
        and its UID is one ``_ties`` gives: a boss's ``sure`` link's id, an account a person confirmed or a verified
        order of the bot's was built on), "line" (the nickname matches what was written, the line is hers or her side's
        and another number of that very line is tied by her name: a line that lists her accounts, 「口令绑定2个号：昵称甲
        (id：…)、昵称乙(id：…)」; review 2026-12-05 M3: it may as well list another creator's, 「小美(id：a)、星星(id：b)
        都要寄样」: only a question, never checked), "same" (the nickname matches, nothing ties it to her yet), "other"
        (it does not even match what was written next to it).  第四次复查: a profile link she or her side shared, her
        WeChat name, a member's name tie nothing any more (``_ties``)."""
        said = str(detail.get("said_nick") or "")
        key = platforms.find_key(said)
        # (2026-12-07: 聚水潭's nickname may be the one written with a live's notice hung on it: ``nickname_fits``)
        if not platforms.find_key(nick) or not key or not platforms.nickname_fits(nick, said):
            return "other"
        names, uids = self._ties(pid)
        if key in {platforms.find_key(n) for n in names} - {""}:
            return "name"
        if uid and str(uid).strip().casefold() in uids:
            return "name"
        line = str(detail.get("line") or "")
        if line and who in (HER, SIDE) and any(
                str((f["detail"] or {}).get("line") or "") == line and (f["detail"] or {}).get("tie") == "name"
                for f in self._service.store.facts(int(pid), states=(CHECKED, CONFIRMED))):
            return "line"
        return "same"

    # ── a number a model read that nothing ties to her: ask the owner once (review 2026-12-04 N1) ─────────────────

    @staticmethod
    def _no_key(pid, kind: str, value) -> str:
        """A number as ``asked_nos`` keeps it (review 2026-12-05 L1: never asked about twice): her party and a short
        hash of it, never the number itself (8.2 drops hers: ``purge``)."""
        said = f"{kind}:{str(value or '').strip().casefold()}".encode("utf-8")
        return f"{int(pid)}:{hashlib.sha256(said).hexdigest()[:16]}"

    def _untied_due(self, state: dict, now: float, ctx: Optional[dict] = None,
                    heard: Optional[list] = None) -> Optional[tuple]:
        """(under ``_lock``) The creator whose numbers a model read wait untied and are all settled (no other number of
        their lines still waiting for its look-up, or ASK_WAIT_SEC after the newest), none of them asked about, no
        question of hers open: ``(pid, facts, key)``, the facts of her question (the newest ASK_MAX; a 抖音 UID's own row
        when its 号's row is among them: one number), or None.  Review 2026-12-05: a number asked about once is never
        asked about again (``asked_nos``, L1: before anything is read); a number a person or a verified source says is
        hers already (「任务 T 1」 linked it, L2) is no question: its row is ``confirmed``; whose a number is read once a
        round (``ctx``, M1); a creator whose numbers were all another's is not looked at again while they stay the same
        (UNTIED_QUIET_SEC at most), and UNTIED_PER_ROUND creators at most a round.  ``heard``: the ``heard`` rows when
        the caller read them already.  第四次复查 2026-12-05: a stopped creator, a set asked about before, a line still
        waiting for its look-ups take no slot of the round (the first two are quiet after); the creators are taken in
        turn, after the last one looked at (``_untied_after``); each row is read again under the lock before it is
        asked about (still ``heard``, untied, nobody else's)."""
        store = self._service.store
        ctx = {} if ctx is None else ctx
        asked = set(state.get("asked_nos") or [])
        by_party: dict = {}
        for fact in heard if heard is not None else store.facts(states=(HEARD,)):
            detail = fact["detail"] or {}
            if (detail.get("untied") and not detail.get("shared") and fact["kind"] in KINDS
                    and self._no_key(fact["party_id"], fact["kind"], fact["value"]) not in asked):
                by_party.setdefault(int(fact["party_id"]), []).append(fact)
        # (第四次复查 2026-12-05: the creators taken in turn, after the last one looked at (this process): never the same
        # lowest ids first every round; only the ones really looked at count against UNTIED_PER_ROUND)
        order = sorted(by_party)
        start = self._untied_after
        order = [p for p in order if p > start] + [p for p in order if p <= start]
        looked = 0
        job = state.get("job") or {}
        for pid in order:
            facts = by_party[pid]
            open_ask = state["ask"].get(str(pid))
            if open_ask and now - float(open_ask.get("at") or 0) < ASK_REPLACE_SEC:
                continue
            seen = self._seen(facts)
            if self._quiet(self._untied_quiet.get(pid), seen, now):
                continue
            if not self._active(pid):
                self._untied_quiet[pid] = (seen, now)  # (stopped: not looked at again while nothing changes)
                continue
            # (a number of a line whose other numbers still wait for their look-up: asked once they are done, or
            # ASK_WAIT_SEC after the newest; a cheap look, before anything is read, and no slot of the round)
            lines = {str((f["detail"] or {}).get("line") or "") for f in facts} - {""}
            waiting = any(isinstance(b, dict) and b.get("read")
                          and str((b.get("detail") or {}).get("line") or "") in lines
                          for b in state["bare"].get(str(pid)) or [])
            waiting = waiting or (bool(job.get("bare")) and int(job.get("party") or 0) == pid and str(
                ((job.get("entry") or {}).get("detail") or {}).get("line") or "") in lines)
            if waiting and now - max(float(f["noted_at"]) for f in facts) < ASK_WAIT_SEC:
                continue
            if looked >= UNTIED_PER_ROUND:
                break
            looked += 1
            self._untied_after = pid
            facts = self._settled(pid, facts, ctx)
            facts = [f for f in facts if not self._taken(pid, f["kind"], f["value"], ctx)]
            # (第四次复查: the rows were read before the lock; each as it is now, still a question of its own)
            facts = [f for f in (store.fact(pid, f["kind"], str(f["value"])) for f in facts)
                     if f is not None and f["state"] == HEARD and (f["detail"] or {}).get("untied")
                     and not (f["detail"] or {}).get("shared")]
            paired = {str((f["detail"] or {}).get("uid") or "") for f in facts if f["kind"] == DY_NO}
            facts = [f for f in facts if not (f["kind"] == DY_UID and str(f["value"]) in paired)]
            if not facts:
                self._untied_quiet[pid] = (seen, now)
                continue
            facts = sorted(facts, key=lambda f: float(f["said_at"]))[-ASK_MAX:]
            key = f"{pid}:untied:" + hashlib.sha256(
                "|".join(sorted(f"{f['kind']}:{str(f['value']).casefold()}" for f in facts)).encode("utf-8")
            ).hexdigest()[:16]
            if key in state["asked"]:
                self._untied_quiet[pid] = (seen, now)  # (asked once already: quiet, and no slot of the round)
                looked -= 1
                continue
            return pid, facts, key
        return None

    @staticmethod
    def _seen(facts: list) -> frozenset:
        """Rows as they are now (their ids and details): whether anything of them changed since they were looked at."""
        return frozenset((int(f["id"]), str(f["state"]), json.dumps(f["detail"] or {}, sort_keys=True, default=str))
                         for f in facts)

    @staticmethod
    def _quiet(memo: Optional[tuple], seen: frozenset, now: float) -> bool:
        """Were these very rows looked at lately (UNTIED_QUIET_SEC) with nothing to ask about them?"""
        return bool(memo) and memo[0] == seen and now - memo[1] < UNTIED_QUIET_SEC

    def _settled(self, pid: int, facts: list, ctx: dict) -> list:
        """(review 2026-12-05 L2) ``facts`` but the numbers a person or a verified source says are hers already (her
        card's ``confirmed`` entries: a link the admin made, 「任务 T 1」 too, her verified sample orders, the 达人名单's
        row of hers, a row he confirmed): such a row is ``confirmed`` now, never a question."""
        sure = [e for e in self._known(pid, ctx) if e["state"] == CONFIRMED]
        nos = {(e["platform"], e["no"].casefold()) for e in sure if e["no"]}
        uids = {e["uid"].casefold() for e in sure if e["uid"]}
        out = []
        for fact in facts:
            value = str(fact["value"]).casefold()
            if (value in uids) if fact["kind"] == DY_UID else ((PLATFORM_OF[fact["kind"]], value) in nos):
                kept = {k: v for k, v in (fact["detail"] or {}).items() if k not in ("untied", "same")}
                self._service.store.update_fact(fact["id"], state=CONFIRMED, detail={**kept, "tie": "known"})
                logger.info("PRM: 资料卡: party %d: %s %s read by a model is hers already (linked / confirmed); no "
                            "question", pid, fact["kind"], tail(fact["value"]))
                continue
            out.append(fact)
        return out

    def _anchor(self, pid: int, fact: dict) -> Optional[dict]:
        """(review 2026-12-05 M3) A row of hers tied by her name and read in the same line of hers (her side's) as this
        untied one: what the question says tied the other; None for none."""
        line = str((fact["detail"] or {}).get("line") or "")
        if not line or fact["who"] not in (HER, SIDE):
            return None
        return next((f for f in self._service.store.facts(int(pid), states=(CHECKED, CONFIRMED))
                     if str((f["detail"] or {}).get("line") or "") == line and (f["detail"] or {}).get("tie") == "name"
                     and f["id"] != fact["id"]), None)

    def _untied_text(self, party: dict, facts: list) -> str:
        """The question (fixed wording, UNTIED_*): her name, each number by its last characters with who said it and
        聚水潭's nickname of it, how to answer (「号 名字 1」 / 「号 名字 1 2」 / 「号 名字 不对」); a number of a line of hers
        whose other number her name tied says that one too (review 2026-12-05 M3, UNTIED_RIDE)."""
        name = self._name(party)
        deal = self._service.store.deal_of(party["id"], self._clock())

        def nick_of(fact: dict) -> str:
            nick = self._shown_nick(fact)
            shown = self._service.wechat_review.shown(nick, party, deal["id"]) if nick else ""
            return UNTIED_NICK.format(nick=shown) if shown else UNTIED_NO_NICK

        def said_of(fact: dict) -> str:
            return READ_WHO.get(fact["who"], "她")

        def first_of(anchor: dict) -> str:
            return UNTIED_FIRST.format(label=KIND_LABELS[anchor["kind"]], tail=tail(anchor["value"]),
                                       nick=nick_of(anchor))

        anchors = [self._anchor(int(party["id"]), f) for f in facts]
        if len(facts) == 1:
            f, anchor = facts[0], anchors[0]
            if anchor is not None:
                head = UNTIED_RIDE.format(who=name, said=said_of(f), first=first_of(anchor),
                                          label=KIND_LABELS[f["kind"]], tail=tail(f["value"]), nick=nick_of(f))
            else:
                head = UNTIED_ONE.format(who=name, said=said_of(f), label=KIND_LABELS[f["kind"]],
                                         tail=tail(f["value"]), nick=nick_of(f))
            return "\n".join([head, UNTIED_ANSWER_ONE.format(name=name, sep=sep_of(name))])
        rows = [UNTIED_HEAD.format(who=name)]
        for n, (f, anchor) in enumerate(zip(facts, anchors), 1):
            if anchor is not None:
                rows.append(UNTIED_RIDE_POINT.format(n=n, said=said_of(f), label=KIND_LABELS[f["kind"]],
                                                     tail=tail(f["value"]), nick=nick_of(f), first=first_of(anchor)))
            else:
                rows.append(UNTIED_POINT.format(n=n, said=said_of(f), label=KIND_LABELS[f["kind"]],
                                                tail=tail(f["value"]), nick=nick_of(f)))
        rows.append(UNTIED_ANSWER_MANY.format(name=name, sep=sep_of(name)))
        return "\n".join(rows)

    # ── a conflict: ask the owner once ────────────────────────────────────

    def _ask_round(self, now: float, ctx: Optional[dict] = None) -> None:
        """One question when due: a creator with two different ``heard`` numbers of one kind (not another creator's, not
        refused) and nothing checked / confirmed on that platform (``known``), their look-ups done or ASK_WAIT_SEC after
        the newest, that set of numbers never asked about, no question of hers open (one unanswered for ASK_REPLACE_SEC
        gives way): the question queued for the admin's own chat (BossGroups ``owe``, TAG; outside this lock: BossGroups
        calls PRM_BOSS_PREMISE's hook, which may hear a number here, under its own).  ``ctx``: the round's (review
        2026-12-05 M1: whose numbers are read before the lock, once)."""
        svc = self._service
        if not svc.admin_chat_ok():
            if "admin" not in self._said:
                self._said.add("admin")
                logger.info("PRM: 资料卡: there is no admin's own chat to ask (ADMIN_WXID): no conflict is asked")
            return
        ctx = {} if ctx is None else ctx
        rows = svc.store.facts(states=(HEARD,))
        heard: dict = {}
        for fact in rows:
            if (fact["detail"] or {}).get("shared") or (fact["detail"] or {}).get("untied"):
                continue                               # (an untied number a model read has a question of its own)
            heard.setdefault((int(fact["party_id"]), fact["kind"]), []).append(fact)
        with self._lock:
            state = self._load()
            asked = set(state["asked_nos"])
            busy = {k for k, a in state["ask"].items() if now - float((a or {}).get("at") or 0) < ASK_REPLACE_SEC}
        # (whose numbers are read outside the lock that ``heard`` needs too, and only when a question may come of them)
        if (any(len({str(f["value"]).casefold() for f in facts}) >= 2 and str(pid) not in busy
                and not self._quiet(self._conflict_quiet.get((pid, kind)), self._seen(facts), now)
                for (pid, kind), facts in heard.items())
                or any((f["detail"] or {}).get("untied") and not (f["detail"] or {}).get("shared")
                       and str(f["party_id"]) not in busy
                       and self._no_key(f["party_id"], f["kind"], f["value"]) not in asked for f in rows)):
            self._index(ctx)
        asking = None
        with self._lock:
            state = self._load()
            untied = self._untied_due(state, now, ctx, rows)
            if untied is not None:                     # (review 2026-12-04 N1: before any conflict, one at a time)
                pid, facts, key = untied
                text = self._untied_text(svc.store.party(pid), facts)
                paired = {f["kind"] + ":" + str(f["value"]): [
                    [o["kind"], str(o["value"])] for o in svc.store.facts(pid, kind=DY_UID, states=(HEARD,))
                    if f["kind"] == DY_NO and str(o["value"]) == str((f["detail"] or {}).get("uid") or "")
                    and (o["detail"] or {}).get("untied")] for f in facts}
                state["asked"] = [*state["asked"], key][-ASKED_KEPT:]
                # (review 2026-12-05 L1: each number of it, and the UIDs paired with them: never asked about again)
                state["asked_nos"] = [*state["asked_nos"], *(self._no_key(pid, f["kind"], f["value"]) for f in facts),
                                      *(self._no_key(pid, k, v) for f in facts
                                        for k, v in paired[f["kind"] + ":" + str(f["value"])])][-ASKED_NOS_KEPT:]
                state["ask"][str(pid)] = {"kind": facts[0]["kind"], "values": [str(f["value"]) for f in facts],
                                          "kinds": [f["kind"] for f in facts], "untied": True, "at": now,
                                          "also": [paired[f["kind"] + ":" + str(f["value"])] for f in facts]}
                self._save()
                logger.info("PRM: 资料卡: party %d: %d number(s) a model read are not tied to her (%s); the admin is "
                            "asked once", pid, len(facts), ", ".join(tail(f["value"]) for f in facts))
                asking = (f"account_card:{pid}:untied", text)
            for (pid, kind), facts in sorted(heard.items()) if asking is None else ():
                if len({str(f["value"]).casefold() for f in facts}) < 2 or not self._active(pid):
                    continue
                open_ask = state["ask"].get(str(pid))
                if open_ask and now - float(open_ask.get("at") or 0) < ASK_REPLACE_SEC:
                    continue
                seen = self._seen(facts)
                quiet = self._conflict_quiet.get((pid, kind))
                if quiet and quiet[0] == seen and now - quiet[1] < UNTIED_QUIET_SEC:
                    continue                           # (review 2026-12-05 M1: nothing new to ask about them)
                facts = [f for f in facts if not self._taken(pid, kind, f["value"], ctx)]
                # (第四次复查 2026-12-05: read before the lock; each row as it is now: still heard, nobody else's)
                facts = [f for f in (svc.store.fact(pid, kind, str(f["value"])) for f in facts)
                         if f is not None and f["state"] == HEARD and not (f["detail"] or {}).get("shared")
                         and not (f["detail"] or {}).get("untied")]
                if len(facts) < 2:
                    self._conflict_quiet[(pid, kind)] = (seen, now)
                    continue
                platform = PLATFORM_OF[kind]
                if any(e["platform"] == platform and e["state"] != HEARD for e in self._known(pid, ctx)):
                    self._conflict_quiet[(pid, kind)] = (seen, now)
                    continue
                facts = sorted(facts, key=lambda f: float(f["said_at"]))[-ASK_MAX:]
                values = [str(f["value"]) for f in facts]
                key = f"{pid}:{kind}:" + hashlib.sha256(
                    "|".join(sorted(v.casefold() for v in values)).encode("utf-8")).hexdigest()[:16]
                if key in state["asked"]:
                    self._conflict_quiet[(pid, kind)] = (seen, now)
                    continue
                search = SEARCH_OF.get(kind)               # (none for a 带货 ID: nothing to wait for, asked at once)
                waiting = [f for f in facts if search and self._free(state, self._key(search[0], search[1], f["value"]), now)
                           and int((state.get("job") or {}).get("fact") or 0) != int(f["id"])]
                looking = [f for f in facts if int((state.get("job") or {}).get("fact") or 0) == int(f["id"])]
                newest = max(float(f["noted_at"]) for f in facts)
                if (waiting or looking) and now - newest < ASK_WAIT_SEC:
                    continue
                party = svc.store.party(pid)
                text = self.ask_text(party, kind, facts)
                state["asked"] = [*state["asked"], key][-ASKED_KEPT:]
                state["ask"][str(pid)] = {"kind": kind, "values": values, "at": now}
                self._save()
                asking = (f"account_card:{pid}:{kind}", text)
                logger.info("PRM: 资料卡: party %d: %d different %s heard (%s); the admin is asked once", pid,
                            len(values), kind, ", ".join(tail(v) for v in values))
                break
        if asking is not None:
            svc.boss_groups.owe(*asking, TAG)

    def _name(self, party: dict) -> str:
        """Her 称呼 as the admin's chat shows it (``WechatReview.creator_name``: numbers masked)."""
        deal = self._service.store.deal_of(party["id"], self._clock())
        return self._service.wechat_review.creator_name(party, deal["id"])

    def ask_text(self, party: dict, kind: str, facts: list) -> str:
        """The question (fixed wording): her name, the kind, each number by its last characters with its day and where
        it is from, how to answer."""
        name = self._name(party)
        rows = [ASK_HEAD.format(who=name, label=_spaced(KIND_LABELS[kind]))]
        for n, fact in enumerate(facts, 1):
            rows.append(ASK_POINT.format(n=n, tail=tail(fact["value"]), day=_day(fact["said_at"]),
                                         said=self._from(fact)))
        rows.append(ASK_ANSWER.format(name=name, sep=sep_of(name)))
        return "\n".join(rows)

    # ── the owner's commands (src/admin.py ``_command``) ──────────────────

    @staticmethod
    def parse(text) -> Optional[tuple]:
        """``(verb, name, arg, more)`` of a typed command, or None: 「资料卡 <名字>」 (``card``), 「号 <名字> N …」
        (``pick``: name the words after 「号」 as typed, arg the ways they read as a name and its numbers, ``_pick_splits``:
        the name is told apart by the creators, ``_resolve``), 「号 <名字> 不对」 / 「号 <名字>：不对」 (``none``), 「号 <名字>
        抖音号|小红书号|UID <号码>」 (``set``, (kind, number)).  One line (``more``: the message has more), ending in nothing
        or one 「。」 (with 「！!～~」); a question or a hesitation (``admin_commands._ended``) is none."""
        from .admin_commands import _ended                 # (admin_commands → wechat_review → boss_groups → this)
        lines = str(text or "").replace("　", " ").strip().split("\n")
        first, more = lines[0].strip(), any(line.strip() for line in lines[1:])
        bare = _ended(first)
        if bare is None:
            return None
        bare = unicodedata.normalize("NFKC", bare)
        m = _CARD.fullmatch(bare)
        if m is not None:
            return "card", m.group(1).strip(), None, more
        m = _NUMBER.fullmatch(bare)
        if m is None:
            return None
        rest = m.group(1).strip()
        added = _ADD.fullmatch(rest)
        if added is not None:
            label = added.group(2).replace(" ", "")
            kind = _ADD_KIND.get(label) or _ADD_KIND.get(label.replace("id", "ID").replace("Id", "ID")) or (
                DY_UID if label.upper().endswith("UID") else "")
            return ("set", added.group(1).strip(), (kind, added.group(3)), more) if kind else None
        sep = _PICK_SEP.fullmatch(rest)
        if sep is not None and sep.group(2) == "不对":
            return "none", sep.group(1).strip(), None, more
        none = _PICK_NONE.fullmatch(rest)
        if none is not None and ":" not in none.group(1):
            return "none", none.group(1).strip(), None, more
        splits = _pick_splits(rest)
        if splits:                                     # (the name told apart by the creators: ``_resolve``)
            return "pick", rest, splits, more
        return None

    def admin_command(self, text, msg: Optional[dict] = None) -> Optional[Callable[[], str]]:
        """The command ``text`` is (``run()`` answers it), or None (it goes on as it is): only typed text in the admin's
        own one-to-one chat, written lately, runs one (a voice message or a quote is told to type it, an old line that it
        was too old; anybody else's: nothing); without ``msg`` (the relay asking whether a line is a command) only the
        words count."""
        if not self.on:
            return None
        from .admin_commands import message_age, message_how
        how = message_how(msg, self._admin, self._service.store)
        if how is None:
            return None
        content = str(text or "")
        if how == "voice":
            voiced = _VOICE.match(content.strip())
            content = voiced.group(1).strip().rstrip("。.！!，,、 ") if voiced else content
        typed = self.parse(content)
        if typed is None:
            return None
        verb, name, arg, more = typed
        example = self._example(verb, name, arg)
        age = message_age(msg, self._clock(), getattr(self._service, "_local", None))
        if age is not None:
            logger.info("PRM: 资料卡: a command read %.0f s after it was written; not run", age)
            return lambda: TOO_OLD_TEXT.format(example=example, minutes=max(1, int(round(age / 60))))
        if how:
            template = {"voice": VOICE_TEXT, "quote": QUOTE_TEXT}.get(how, OTHER_TEXT)
            return lambda: template.format(example=example)
        if more:
            return lambda: MORE_TEXT
        return lambda: self._run(verb, name, arg)

    @staticmethod
    def _example(verb: str, name: str, arg) -> str:
        """The command as an answer repeats it: the word, the name (masked), never a number whole."""
        shown = contact.clean_name(name, 20)
        if verb == "card":
            return f"资料卡 {shown}"
        if verb == "set":
            return f"号 {shown} {('UID' if arg[0] == DY_UID else KIND_LABELS[arg[0]])} {tail(arg[1])}"
        if verb == "pick":
            return f"号 {contact.clean_name(name, 30)}"
        return say(shown, "不对")

    def _run(self, verb: str, name: str, arg) -> str:
        try:
            with self._lock:
                return self._command(verb, name, arg)
        except Exception:
            logger.exception("PRM: 资料卡: the admin's command failed")
            return ERROR_TEXT

    def _command(self, verb: str, name: str, arg) -> str:
        """Her by name (``DealCommands._find``: her whole 称呼 one creator; a piece of one name only for 「资料卡」, which
        changes nothing), then the verb.  「号 <名字> N …」: the name told apart first (``_resolve``)."""
        from .admin_commands import _key
        if verb == "pick":
            got = self._resolve(name, arg)
            if isinstance(got, str):
                return got
            if got is not None:
                party, picks = got
                return self._admin_pick(party, picks if len(picks) > 1 else picks[0])
            name, arg = arg[-1]                        # (nobody answers to it: as before, said of the shortest name)
        shown = contact.clean_name(name, 20)
        size = len(_key(name))
        if size < NAME_MIN and not self._service.deal_commands.name_ok(name):     # (one character: a whole 称呼 only)
            return "名字至少写两个字（她在名单里的名字）：没做"
        if size > NAME_MAX:
            return f"名字太长了（最多 {NAME_MAX} 个字，只写她在名单里的名字）：没做"
        found = self._service.deal_commands._find(name)
        if len(found.whole) == 1:
            party, _ = found.whole[0]
        elif found.whole:
            logger.info("PRM: 资料卡: %d creators share the name typed; nothing done", len(found.whole))
            return f"有 {len(found.whole)} 位达人都叫「{shown}」：没做，请到控制台看她的合作单"
        elif found.dead_whole or (not found.piece and found.dead):
            return f"「{shown}」是停用的达人，或者合作单已经按规定清过了：没做"
        elif len(found.piece) == 1 and verb == "card":
            party, _ = found.piece[0]
        elif found.piece:
            names = "、".join(self._name(p) for p, _ in found.piece[:3])
            return f"「{shown}」只是名字的一部分（对得上：{names}）：请写全她的名字再发"
        else:
            return f"没有达人对得上「{shown}」（只找名单里在用的达人）"
        if verb == "card":
            logger.info("PRM: 资料卡: party %d's card shown in WeChat", party["id"])
            return f"{self._name(party)}的资料卡：\n" + "\n".join(self.text(party["id"]))
        if verb == "set":
            return self._admin_set(party, *arg)
        return self._admin_pick(party, None if verb == "none" else arg if isinstance(arg, tuple) else int(arg))

    def _resolve(self, typed: str, splits: tuple):
        """「号 <名字> N …」 told apart (第四次复查 2026-12-05 M3b: 「号 小美 25 1」 is 「小美 25」's first, never 「小美」's 25th
        and first): the longest name that is a creator with a question of the card open (whose numbers fit it), then the
        longest name that is a creator at all (her answer says she has none open); ``(party, picks)``, a line when two
        creators with an open question could both be meant (never a guess: AMBIGUOUS_TEXT), or None (nobody answers to
        any of the names: as before).  ``splits``: ``_pick_splits``."""
        from .admin_commands import _key
        state = self._load()
        asked: list = []
        whole: list = []
        shared = ""
        for name, picks in splits:
            if not self._service.deal_commands.name_ok(name):
                continue
            found = self._service.deal_commands._find(name)
            if len(found.whole) != 1:
                if found.whole and not shared:
                    shared = (f"有 {len(found.whole)} 位达人都叫「{contact.clean_name(name, 20)}」："
                              "没做，请到控制台看她的合作单")
                continue
            party, _ = found.whole[0]
            whole.append((party, picks))
            ask = state["ask"].get(str(party["id"]))
            if ask and all(1 <= x <= len(ask.get("values") or []) for x in picks):
                asked.append((party, picks, name))
        if len({int(p["id"]) for p, _, _ in asked}) > 1:
            names = "、".join(self._name(p) for p, _, _ in asked[:3])
            party, picks, _ = asked[0]
            logger.info("PRM: 资料卡: 「号 …」 fits the open questions of %d creators; nothing done", len(asked))
            return AMBIGUOUS_TEXT.format(typed=contact.clean_name(f"号 {typed}", 30), n=len(asked), names=names,
                                         example=say(self._name(party), " ".join(str(x) for x in picks)))
        if asked:
            return asked[0][0], asked[0][1]
        return whole[0] if whole else shared or None

    def _admin_set(self, party: dict, kind: str, value: str) -> str:
        """「号 <名字> 抖音号|小红书号|UID <号码>」: the owner's number, ``confirmed`` (source admin); checked in 聚水潭 later
        like the others, its state kept."""
        who, label = self._name(party), KIND_LABELS[kind]
        label += " " if label[-1].isascii() else ""   # (「抖音 UID 记成」, 「抖音号记成」)
        value = value.strip().lower() if kind == WX_ID else value.strip()
        if _PHONE.match(value):
            return f"「{tail(value)}」像是手机号，没记"
        if not shape_ok(kind, value):
            want = ("6 到 25 位数字" if kind == DY_UID else "wx 开头、后面 16 位数字和 a–f" if kind == WX_ID
                    else "4 到 30 位字母、数字或 _ . -")
            return f"{label}要是 {want}：没记"
        now = self._clock()
        self._note(int(party["id"]), kind, value, state=CONFIRMED, source=ADMIN, said_at=now, now=now)
        logger.info("PRM: 资料卡: party %d: the admin says her %s is %s", party["id"], kind, tail(value))
        return f"好的，{who}的{label}记成 {tail(value)}（你确认的）：机器人以后用这个"

    def _admin_pick(self, party: dict, n) -> str:
        """「号 <名字> N」 / 「号 <名字> 不对」 to her open question: that number ``confirmed`` and the others ``rejected``,
        or all ``rejected``.  ``n``: None (不对), a number, or several (「号 <名字> 1 2」: only a question about numbers a
        model read takes several, review 2026-12-05 M3)."""
        store = self._service.store
        who = self._name(party)
        state = self._load()
        asked = state["ask"].get(str(party["id"]))
        if not asked:
            return f"{who}现在没有要你选的平台号（发「资料卡 {who}」看她记下的号）"
        kind, values = asked["kind"], [str(v) for v in asked.get("values") or []]
        label = _spaced(KIND_LABELS.get(kind, "平台号"))
        picks = None if n is None else (tuple(n) if isinstance(n, tuple) else (int(n),))
        wrong = [x for x in picks or () if not 1 <= x <= len(values)]
        if wrong:
            return f"没有第 {wrong[0]} 个：回「{say(who, 1)}」到「{say(who, len(values))}」，都不对回「{say(who, '不对')}」"
        if asked.get("untied"):
            return self._untied_pick(party, asked, picks)
        if picks is not None and len(picks) > 1:
            return UNTIED_ONE_ONLY.format(name=who, n=len(values), sep=sep_of(who))
        n = picks[0] if picks else None
        for i, value in enumerate(values, 1):
            row = store.fact(int(party["id"]), kind, value)
            if row is None:
                continue
            if n == i:
                store.update_fact(row["id"], state=CONFIRMED)
            else:
                self._reject(row)
        del state["ask"][str(party["id"])]
        self._save()
        logger.info("PRM: 资料卡: party %d: the admin %s", party["id"],
                    f"picks {kind} {tail(values[n - 1])}" if n else f"refuses the {len(values)} {kind}")
        if n is None:
            return f"好的，{who}的这 {len(values)} 个{label.rstrip()}都不用了，以后也不再记"
        return f"好的，{who}的{label}用第 {n} 个：{tail(values[n - 1])}，另外的不用了"

    def _untied_pick(self, party: dict, asked: dict, picks: Optional[tuple]) -> str:
        """「号 <名字> N」 / 「号 <名字> 1 2」 / 「号 <名字> 不对」 to a question about numbers a model read (review 2026-12-04
        N1): those are hers (``confirmed``; a UID's own row with its 号), the others stay as they are (hidden, never asked
        again: ``asked_nos``); or none is (all ``rejected``: 「做事」 never takes them either, ``tasks._refused``)."""
        store = self._service.store
        who = self._name(party)
        values = [str(v) for v in asked.get("values") or []]
        kinds = [str(k) for k in asked.get("kinds") or []] or [asked["kind"]] * len(values)
        also = asked.get("also") or [[] for _ in values]
        for i, (kind, value) in enumerate(zip(kinds, values), 1):
            if picks is not None and i not in picks:
                continue
            for k, v in [[kind, value], *(also[i - 1] if i - 1 < len(also) else [])]:
                row = store.fact(int(party["id"]), k, v)
                if row is None:
                    continue
                kept = {key: val for key, val in (row["detail"] or {}).items() if key not in ("untied", "same")}
                if picks:
                    store.update_fact(row["id"], state=CONFIRMED, detail=kept)
                else:
                    self._reject(row, kept)
        state = self._load()
        state["ask"].pop(str(party["id"]), None)
        self._save()
        logger.info("PRM: 资料卡: party %d: the admin %s", party["id"],
                    f"says {', '.join(tail(values[i - 1]) for i in picks)} (read by a model) hers" if picks else
                    f"says the {len(values)} number(s) read by a model are not hers")
        if picks is None:
            return f"好的，这 {len(values)} 个号不是{who}的，以后也不再记"
        if len(picks) == 1:
            return f"好的，{tail(values[picks[0] - 1])} 记成{who}的{KIND_LABELS.get(kinds[picks[0] - 1], '平台号')}（你确认的）"
        return f"好的，{'、'.join(tail(values[i - 1]) for i in picks)} 都记成{who}的号（你确认的）"

    # ── clean-up, status ──────────────────────────────────────────────────

    def purge(self, deal: dict) -> int:
        """8.2 clean-up of a deal: her rows go, and what prm_meta keeps of her (bare tokens, her open question, her chats
        still to read back).  Whatever the switch says.  Returns how many rows went."""
        pid = int(deal["party_id"])
        dropped = self._service.store.delete_facts(pid)
        cut: list = []
        if self._service.store.meta_value(STATE):
            with self._lock:
                state = self._load()
                state["bare"].pop(str(pid), None)
                state["ask"].pop(str(pid), None)
                state["asked_nos"] = [k for k in state["asked_nos"] if not k.startswith(f"{pid}:")]
                state["fill"] = [u for u in state["fill"] if u.get("party") != pid]
                state["read"] = [u for u in state["read"] if u.get("party") != pid]     # (读号: her lines waiting)
                state["read_day"].pop(str(pid), None)
                job = state.get("read_job") or {}
                if job and int(job.get("party") or 0) == pid:
                    state["read_job"] = {**job, "items": [], "purged": True}
                    cut.append(int(job["id"]))
                # (review 2026-12-04 L-d: a look-up of hers in flight writes nothing when it answers)
                look = state.get("job") or {}
                if look and int(look.get("party") or 0) == pid:
                    state["job"] = {**look, "purged": True, "entry": {}, "bare": ""}
                    cut.append(int(look["id"]))
                self._save()
        for job_id in cut:                             # (her lines and numbers out of the relay's shared chats)
            try:
                self._service._relay.store.cancel(job_id, self._clock())
            except Exception:
                logger.exception("PRM: 资料卡: job #%d could not be cancelled at the clean-up", job_id)
            self._cut_read(job_id)
        if dropped:
            logger.info("PRM: 资料卡: deal %d cleaned up: %d number(s) of her card deleted", deal["id"], dropped)
        return dropped

    def status(self) -> dict:
        """``{"on", "job", "pause", "fill", "asks", "reading"}`` (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {"job": None, "pause": 0, "fill": [], "ask": {}}
            return {"on": self.on, "job": (state.get("job") or {}).get("id"), "pause": state.get("pause") or 0,
                    "fill": len(state.get("fill") or []), "asks": sorted(int(k) for k in state.get("ask") or {}),
                    "reading": len(state.get("read") or [])}
