"""达人的平台号自己找 (PRM_ACCOUNT_FIND, default off; 2026-11-26; Windows copilot only, never on the Mac's edge side).

Why (measured): the production database held 156 drafts and not one platform action.  A sample order needs her
platform, 小红书号 / 抖音号 and UID (src/prm/platforms.py ``jst.sample_order``), the kb tells the model not to ask for the
account early, and the account usually arrives in a form the bot threw away (an agency shares her profile as a link
inside a forwarded 聊天记录: 「[链接]」).  Nothing in the bot ever obtained it; 13 of the 16 creators holding samples were
linked to no account.  This module looks it up and asks the admin ONE question; nothing is ever sent to her or a group.

1. When (``job_meta``, from ``PrmService._reply_meta``: every draft job of hers notes her deal; ``sweep`` looks at the
   noted ones): her deal has no account the bot knows (``known``: no ``creator_links`` row, no premise number, no number
   in the 达人名单 row of her wxid, no verified sample order with one, no hand-made order of ours in her deal), she is an
   active creator drafted for within NOTED_DAYS, there is an admin's own chat to ask (``PrmService.admin_chat_ok``), and
   a usable name (``names``): (a) the name a group linked to her deal gives her by its name (``BossGroups.title_names``);
   (b) the title of a creator-profile link she or her side shared (a plain link, or a link item of a 聊天记录:
   src/edge/profile_links.py; ``heard``); (c) only when there is neither, her WeChat display name (or her 称呼), if it
   is at least 2 characters and no generic word (``usable_name``: GENERIC_NAMES, a phone placeholder, digits or signs
   only).  Each name at most once per AGAIN_SEC (7 days) for her deal; a stop of 聚水潭's: again after RETRY_SEC, and
   one that holds for all (77 / 76 / 79 / no CLI …) pauses every look-up that long.  A takeover changes nothing (the
   look-up does not talk to her).

2. The look-up job (``OP``, chat id CHAT, no model; ``meta`` = ``{"op", "searches": [{"platform", "query", "by"}]}``:
   nothing of her but the name or number searched): the worker (tools/claude_relay/worker.py ``do_account_find_job``)
   runs ``platforms.daren_find``: `jst find --platform=XHS --query=<name>` and `--platform=DY`, the exact matches only;
   ``on_result`` reads it (``platforms.check_find_result``).  One job at a time, GAP_SEC between two; a job nobody
   answers in WAIT_SEC is cancelled and tried again later; a failed look-up never blocks a draft.

3. The question (``_ask``; queued for the admin's own chat with the bot's other lines: BossGroups ``owe``, TAG): the
   candidates not asked about before, not refused, not another active creator's (her own links aside), at most
   NOTICE_MAX, each with a number of its own (``next``): one → ``ask_text``'s one-candidate notice, several → the list.
   「是这个号 N」 (``admin_yes``): the account (and UID) is hers: ``creator_links`` (platform ``xhs`` / ``dy``, source
   SOURCE, ``confirmed_by`` the admin), an EVENT on her deal (the account's last characters only); from then on every
   draft job carries it (``job_meta``: ``found``; the worker's line), ``draft_context`` and ``_creator_ids`` read the link
   as every link.  「不是这个号 N …」 (``admin_no``): remembered, never asked again.  No answer: nothing; the question is
   never repeated.  Nothing found (every search answered, no candidate but refused ones or another active creator's,
   no other name of hers still to search, no question open): no notice; her next draft jobs carry ``wanted`` and the
   worker adds one line (ask her once, politely, when her message asks us for something concrete; never in a 开场白),
   until a draft that asks it is sent (``sent``: kept on her deal, ``ASKED_EVENT``).  A question that opens later takes
   ``wanted`` away again (the admin first; she is asked when every candidate is refused).

4. What she or her side types (``heard``: 「小红书号 12345678」, 「抖音号：abc_123」, 「UID 1234567890」; premise's
   patterns, ``premise.accounts_in``): kept with its source (``typed``), told to the model as typed and not verified
   (``job_meta``: ``typed``), looked up by that number (``by`` no / uid) and put to the admin with the same question,
   saying it was typed in the chat.  A refused one is no longer told.

With the 达人资料卡 on (PRM_ACCOUNT_CARD, src/prm/card_use.py, 2026-12-02): no ``wanted`` while her card holds any
entry (its own line says what may be asked), no new by-name search on a platform it has a usable entry for; a question
already open stays.  And (2026-12-03; the real case: the boss's first message in the new group was her 抖音 QR card, and
10 minutes later this still searched by her name and asked about 4 namesakes, one of them the number on his picture) a
number of hers read off a picture (``AccountCard.picture_ids``: the boss's, her side's, her own, a record's, one a boss
sent privately; heard or checked, nobody settled it) comes first, before any name (``_picture_due``): looked up by the
number (``how`` ``{"card", "no", "said"}``) and put to the admin as HEAD_CARD (「老板在群里发的图上的抖音号 …1234」); no
search by name while such a number is unsettled (its look-up to be tried again, its question open) or a picture of a
chat of hers is still being read (``PrmService.card_pictures_pending``: not on this PC yet, a group linked a moment ago
whose earlier lines are not handed on yet); the sweep holds her deal (WAIT) instead of resting it.  Its question takes
over a by-name question of hers still open (DROPPED, DROPPED_LINE); 「不是这个号」 to every candidate takes the number off
her card (``AccountCard.refuse``).  A by-name question that ran anyway lists a candidate whose 号 / UID is on her card
first, marked (SAME_AS_CARD 「（和老板在群里发的图上的号一样）」, SAME_AS_CARD_OTHER), and a number off a picture it names
is not asked about again on its own.

5. 主页链接里的编号认号 (2026-12-02; the owner: a profile an agency shared found five same-name accounts, and he had to open
   it by hand to tell which): a profile link's 小红书 user id (24 hex, lower case: a full profile address, a 小红书 mini
   program card, src/edge/profile_links.py; a full profile address pasted in her words; a short link's, when
   PRM_LINK_RESOLVE asks it where it goes, src/prm/link_resolve.py) is kept with the name it came with (``names``'
   ``id`` / ``ids``), or without one (``ids``: a pasted address, a title of no usable name).  聚水潭's ``uid`` of a 小红书
   row is that id: a 小红书 candidate whose UID is one of them (any case) is "the link's account" (``_linked``).
   - A search by a name that came from such a link with an id (``_by_link``): one candidate the link's account → the
     other 小红书 candidates of that search are other people: never asked about, nor kept as asked or refused; none of
     them the link's account and every one's UID of the id's shape → none is asked about (same-name strangers), the rest
     as if they had not been found (``wanted`` and the other rules as for nothing found).  Its 抖音 candidates as before.
   - A search by another name of hers: the link's account is marked and asked about first; nobody is left out.
   - The question (``ask_text``) says the link proves which ACCOUNT the profile is (HEAD_LINK / HEAD_LINK_OTHER), lists
     it first, the rest under OTHERS_HEAD; never that it is hers (the profile may be another creator she introduces):
     the bot still asks, and never links by itself.  A question whose name came from a profile link she shared (with or
     without an id) offers the 「她介绍的别的达人」 answer (NO_LINK, NO_ONE_SHARED, NO_MANY_SHARED); every question ends
     with FANS_NOTE (the figures are 聚水潭's, the profile may show others now).
   A 小红书 mini program card none of this recognises: one diagnostic line, shapes only (``profile_links.card_shape``).

6. 老板在群里发的主页链接 (2026-12-04; the real case, names invented: the boss made a group 「<牌子>✖️aaa.bbb」 and his FIRST
   message there was her 小红书 profile card 「@aaa.bbb的个人主页」; a day later her side asked for samples and the bot asked
   the admin to pick among four namesakes 「aaa」, as the boss's line had been dropped: ``heard`` ignores a boss's line):
   - ``boss_heard`` / ``boss_line``: a profile link a BOSS posts in a group linked to her deal (PrmService
     ``_group_message``; the lines a take-over reads, ``_link_catch_up``; 达人资料卡's back-fill, ``AccountCard._fill_line``:
     a group's earlier lines) is kept on her deal as hers is (``_keep_links``; a short link asked where it goes), marked
     ``boss`` (no plan holds it: the boss introduces her), the id of his link a name's ``bid``; his own card (not an item
     of a record he forwards) whose name is the group's name for her as a whole (``BossGroups.title_whole``: 「aaa.bbb」)
     also ``sure``.  Her deal is noted (looked up without waiting for a draft of hers).  Its names are searched first
     (FROM_BOSS); while his short link is still being asked where it goes (RESOLVE_WAIT_SEC at most) no search by name
     runs.
   - Certain (``_boss_auto``): a search by a ``sure`` name finds exactly one 小红书 candidate whose UID is that link's id
     (not refused, nobody else's, her account not known yet): it is recorded on her deal without a question
     (``creator_links`` source BOSS_SOURCE, an EVENT with ``auto``: tails only) and the admin is told ONE line (AUTO_TEXT:
     the tails, how it was known, 「不是这个号 N」 takes it off again: ``admin_no``, UNDO_EVENT).  The other candidates of
     that search are not asked about (her account is known now).
   - Every other case (no id, a short link not resolved, a name that is not the group's, the link's account not found):
     the question as for her links, but it says the profile is the boss's (HEAD_BOSS_LINK / HEAD_BOSS_LINK_OTHER, the
     link's account first), never the 「她介绍的别的达人」 answer.
   - 「做事」 (PRM_TASKS, src/prm/tasks.py): ``boss_links`` hands the task's preparation these names and ids whatever its
     window of lines (``meta.boss_links``; tools/claude_relay/task_stage.py ``find_account``).
   Her own and her side's links stay as above (they may introduce another creator).
   Review of 0fc1231 (2026-12-04): ``sure`` is only her nickname as the group's name WRITES it (``title_whole(written=
   True)``), never a name with an agency's word (AGENCY_WORDS), never when the name has an id of hers (or another of his)
   besides his: only then recorded by itself and, in a task, proof (``boss_links``' ``sure``; a refused or undone
   account's UID left out, ``refused``: the task never takes those); ``named`` (the group's 称呼 as a whole too) is the
   boss's wording of a question, never a record; a card of any other name is asked about as perhaps another creator he
   recommends (HEAD_BOSS_UNSURE, NO_BOSS_OTHER), its name searched after the group's, evicted before any of hers
   (``_trim``); ``_taken`` sees another creator's account on her card, the 达人名单 and her orders too; the admin's line is
   made before anything is recorded.

Switch off: nothing kept, looked up, asked or added to a job (a state kept by an earlier run is dropped at the start,
and its lines queued for the admin's chat with it).  The admin's chat and the log never hold an account whole
(``tail``: its last TAIL characters), nor her name in the log.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
import unicodedata
from typing import Callable, Optional

from ..edge import profile_links
from ..edge import text as edge_text
from . import card_use, link_resolve, platforms, premise

logger = logging.getLogger(__name__)

SWITCH = "prm_account_find"          # the config's field (PRM_ACCOUNT_FIND)
STATE = "account_find"               # prm_meta: what is kept (``_load``)
TAG = "account_find"                 # BossGroups ``owe``: the lines of this feature (kept while it is on)
OP = platforms.FIND_OP               # the job's ``meta.op``
CHAT = "prm:account-find"            # its chat id: no WeChat chat, no creator, never a draft
META = "account_find"                # a draft job's meta (the worker's ACCOUNT_FIND_KEY: a test keeps them in step)
WANTED = "account_wanted"            # a packet's meta: its job carried ``wanted`` (``sent``)
SOURCE = "account_find"              # creator_links.source of an account confirmed here
UID_SOURCE = "jst_find"              # creator_links.uid_source: the UID 聚水潭's 达人广场 gave
EVENT = "account_found"              # the deal's record: the admin confirmed an account (its tail)
TYPED_EVENT = "account_typed"        # ... she typed one (its tail)
ASKED_EVENT = "account_asked"        # ... a draft that asks her for it was sent
BOSS_SOURCE = "boss_link"            # creator_links.source of an account a boss's own profile link proved (6.)
UNDO_EVENT = "account_undone"        # the deal's record: the admin took such an account off again (its tail)
RESOLVE_WAIT_SEC = 300               # a boss's short profile link being asked where it goes holds the search this long
ACTOR = "admin"
ROUND_SEC = 30                       # the sweep looks this often
GAP_SEC = 60                         # one look-up job this often at most
AGAIN_SEC = 7 * 86400                # a name (a number) of a deal looked up again only after this long
RETRY_SEC = 3600                     # a search that stopped: again after this long; one that holds for all pauses all
WAIT_SEC = 600                       # a job nobody answered this long is cancelled (tried again after RETRY_SEC)
NOTED_DAYS = 7                       # a deal drafted for is looked at this long after its latest draft job
IDLE_SEC = 600                       # a deal with nothing to look up is looked at again this long after (or a new job)
NOTICE_MAX = 5                       # candidates of one question
SOON = "soon"                        # a deal's entry: the plan asked it to be looked up (``look_now``): first next round
HELD = "held"                        # a deal's entry: profile links waiting for her burst's plan (``heard``'s ``planned``)
HELD_KEPT = 20                       # ... at most this many lines' of them
PLAN_HOLD_SEC = 15 * 60              # ... kept as ever when no plan settled them this long after they were heard
QUESTION_DAYS = 60                   # an answered (or unanswered) question is forgotten after this long
NAMES_KEPT = 5                       # names of profile links kept a deal
TAIL = 4
KINDS = premise.KINDS                # "xhs", "douyin", "uid"
KIND_PLATFORM = {"xhs": "XHS", "douyin": "DY", "uid": "DY"}
KIND_BY = {"xhs": "no", "douyin": "no", "uid": "uid"}
KIND_LABELS = {"xhs": "小红书号", "douyin": "抖音号", "uid": "抖音 UID"}
PLATFORM_LABELS = {"XHS": "小红书", "DY": "抖音"}
LINK_PLATFORM = {"XHS": "xhs", "DY": "dy"}           # creator_links.platform
FROM_TITLE, FROM_LINK, FROM_NAME = "title", "link", "name"
FROM_BOSS = "boss_link"              # a name from a boss's profile link in her group (6.)
# A job with no words of hers to answer (a 开场白, 补发货盘, 做手卡, 签收后问一句, 选款链接, a 专属佣金 step): never asks her
NO_ASK_KEYS = ("opening", "huopan", "handcards", "signed", "site_link", "step")
# (c) a WeChat name that is no name to search by: these words (white space, case and width aside), a placeholder the
# bot gave (「新好友 …」, 「群里的达人 …」, 「（没有名字）」), a masked number, digits or signs only
GENERIC_NAMES = ("微信用户", "用户", "新好友", "好友", "群里的达人", "达人", "主播", "博主", "老师", "助理", "小助理", "助手",
                 "客服", "商务", "运营", "经纪人", "宝宝", "亲", "亲亲", "美女", "小姐姐", "姐姐", "姐妹", "老板", "店主",
                 "店长", "官方", "品牌", "未命名", "没有名字", "（没有名字）", "unknown", "test")
_GENERIC_START = ("新好友", "群里的达人", "（没有名字）")
_PLACEHOLDER = re.compile(r"〈[^〉]*〉|\*{3,}")
# the words a draft asks her account with (``sent``)
ASK_WORDS = ("小红书号", "抖音号", "平台号", "小红书账号", "抖音账号")
YES, NO = "是这个号", "不是这个号"
_COMMAND = re.compile(r"^(不是这个号|是这个号)\s*((?:[#＃]?\s*\d{1,9}\s*[、,，]?\s*)+)$")
_VOICE = re.compile(r"^\[语音\]\s*(.*)$", re.S)

HEAD_ONE = "{who}的平台号机器人还不知道：{how}在聚水潭里找到 1 个号，是她的吗？"
HEAD_MANY = "{who}的平台号机器人还不知道：{how}在聚水潭里找到 {n} 个号，哪个是她的？"
HEAD_TYPED = "{who}在聊天里打了{label} {tail}（还没核实）：在聚水潭里找到了这个号，是她的吗？"
# 资料卡上图里认出来的号 (PRM_ACCOUNT_CARD + PRM_PICTURE_TEXT, 2026-12-03): a number read off a picture (the boss's QR card in
# her group, a 聚水潭 card screenshot he sent privately) is looked up by the number and asked about first
HEAD_CARD = "{who}的平台号机器人还不知道：{said}图上的{label} {tail}（图上认出来的，还没核实）：在聚水潭里找到了这个号，是她的吗？"
HEAD_CARD_MANY = ("{who}的平台号机器人还不知道：{said}图上的{label} {tail}（图上认出来的，还没核实）：在聚水潭里找到 {n} 个号，"
                  "哪个是她的？")
DROPPED_LINE = "之前按名字问的 {nums} 不用回了：先看这条（图上的号）"
SAME_AS_CARD = "（和{said}图上的号一样）"
SAME_AS_CARD_OTHER = "（资料卡上也有这个号：{said}）"
CARD_KINDS = {"dy_no": ("DY", "no", "抖音号"), "dy_uid": ("DY", "uid", "抖音 UID"), "xhs_no": ("XHS", "no", "小红书号")}
WAIT = "wait"                        # a deal's entry: a number read off a picture (or a picture still being read) holds
#                                      the search by name back this round (``_due``); never kept
DROPPED = "dropped"                  # a question's state: a by-name question a number off a picture took over
YES_ONE = "是她的号就回「是这个号 {n}」：记到她的合作单上，以后寄样单、口令直接用"
NO_ONE = "不是就回「不是这个号 {n}」：以后不再问这个号"
YES_MANY = "是哪个就回「是这个号 编号」，比如「是这个号 {n}」：记到她的合作单上（两个平台的号都是她的就分开回）"
NO_MANY = "都不是就回「不是这个号 {nums}」：以后不再问这几个号"
# 主页链接里的编号认号 (2026-12-02): a candidate whose UID is the user id of a profile link of hers (``_link_ids``)
HEAD_LINK = "{who}的平台号机器人还不知道：她分享的主页「{name}」就是聚水潭里的{this}（主页链接里的编号对上了）："
HEAD_LINK_OTHER = "{who}的平台号机器人还不知道：{how}在聚水潭里找到 {n} 个号，{this}就是她分享的主页（主页链接里的编号对上了）："
OTHERS_HEAD = "同名的{label}还有 {n} 个（链接证明不了，只是同名）："
YES_LINK = "是她自己的号就回「是这个号 {n}」：记到她的合作单上"
NO_LINK = "主页是她介绍的别的达人、不是她自己的号：回「不是这个号 {nums}」，以后不再问{these}"
# ... a question whose name came from a profile link she shared (with or without an id): she may be introducing another
YES_ONE_SHARED = "是她自己的号就回「是这个号 {n}」：记到她的合作单上，以后寄样单、口令直接用"
NO_ONE_SHARED = "不是她自己的号（主页是她介绍的别的达人，或者只是同名）就回「不是这个号 {n}」：以后不再问这个号"
YES_MANY_SHARED = "是她自己的号就回「是这个号 编号」，比如「是这个号 {n}」：记到她的合作单上（两个平台的号都是她的就分开回）"
NO_MANY_SHARED = "都不是她自己的号（主页是她介绍的别的达人，或者只是同名）就回「不是这个号 {nums}」：以后不再问这几个号"
# 老板在群里发的主页链接 (2026-12-04, 6.): the profile is the boss's: the account it proves is listed first, no 「她介绍的」
HEAD_BOSS_LINK = "{who}的平台号机器人还不知道：老板在群里发的主页「{name}」就是聚水潭里的{this}（主页链接里的编号对上了）："
HEAD_BOSS_LINK_OTHER = ("{who}的平台号机器人还不知道：{how}在聚水潭里找到 {n} 个号，{this}就是老板在群里发的主页"
                        "（主页链接里的编号对上了）：")
YES_BOSS_LINK = "是她的号就回「是这个号 {n}」：记到她的合作单上，以后寄样单、口令直接用"
NO_BOSS_LINK = "不是她的号就回「不是这个号 {nums}」：以后不再问{these}"
# ... (review of 0fc1231, 2026-12-04) a boss's link whose name is NOT the group's name for her as written (not ``sure``): it
# may be another creator he recommends there; the account it proves is listed first, the 「别的达人」 answer kept
HEAD_BOSS_UNSURE = ("{who}的平台号机器人还不知道：老板在群里发的主页「{name}」就是聚水潭里的{this}（主页链接里的编号对上了），"
                    "可主页的名字和群名对不上，不一定是她：")
NO_BOSS_OTHER = "主页是老板推荐的别的达人、不是她自己的号：回「不是这个号 {nums}」，以后不再问{these}"
# A group's name that names an agency (an MCN, a studio …) names no creator: a boss's card of that name is never ``sure``
AGENCY_WORDS = ("mcn", "传媒", "文化", "机构", "工作室", "经纪", "公司", "商务", "团队", "studio", "网络", "科技", "官方",
                "旗舰", "品牌", "集团", "娱乐", "影视")
# ... certain: recorded without a question, one line (``_boss_auto``); 「不是这个号 N」 takes it off again
AUTO_TEXT = ("{who}的小红书号自己记到合作单上了：号 {no}（UID {uid}）。怎么知道的：老板在群里发了她的主页「{name}」，和群名一样，"
             "主页链接里的编号就是聚水潭里这个号的 UID。不是她的号就回「不是这个号 {n}」：从合作单上去掉，以后不再问这个号")
UNDONE_TEXT = "{nums} 不是她的号：已经从她的合作单上去掉了，以后不再问"
# the last line of every question: the figures are 聚水潭's
FANS_NOTE = "粉丝数和等级是聚水潭库里记的，可能和主页上现在显示的不一样"
HELP_LINE = "\n  是这个号 <编号> / 不是这个号 <编号>   机器人在聚水潭里找到的平台号是不是她的（是 = 记到她的合作单上）"
RELAY_LINE = "\n是这个号 编号 / 不是这个号 编号（机器人在聚水潭里找到的平台号是不是她的）"
VOICE_TEXT = "「是这个号」「不是这个号」要打字发（语音不算，免得听错）：比如「{example}」"
QUOTE_TEXT = "引用的消息不算：不引用，直接打字发「{example}」"
OTHER_TEXT = "只认打字发的「是这个号 编号」「不是这个号 编号」：比如「{example}」"
TOO_OLD_TEXT = "这条「{example}」是 {minutes} 分钟前写的（微信这会儿才读到），太久了，没做：要做的话请再发一次"
MORE_TEXT = "一条消息只放一个「是这个号」或「不是这个号」、一行写完：都没处理，请分开发"
ONE_YES_TEXT = "「是这个号」一次只回一个编号（两个都是她的就分开回）：都没处理"
ERROR_TEXT = "处理「是这个号」「不是这个号」的时候出错了（详见日志）：请到控制台看一下她的合作单"


def switch_on(config) -> bool:
    """PRM_ACCOUNT_FIND on, the copilot on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "prm_copilot", "on") or "on").strip().lower() != "off"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def tail(value) -> str:
    """An account as the admin's chat and the log may show it: 「…」 and its last TAIL characters."""
    value = str(value or "").strip()
    return value if len(value) <= TAIL else "…" + value[-TAIL:]


def queue_find(relay, chat: str, searches: list) -> int:
    """One look-up job (OP, no model; ``chat``: its own chat id, no WeChat chat, no creator): ``meta`` is ``{"op",
    "searches"}`` and nothing else of her (the worker's ``do_account_find_job``).  Also 达人资料卡's check of a number
    heard (src/prm/account_card.py, its own CHAT).  Returns the job's id."""
    _, job_id = relay.submit(chat, chat, "找达人的平台号", kind="prm", meta={"op": OP, "searches": searches}, fresh=True,
                             input_closed=True)
    return int(job_id)


def read_find(job: dict, searches: list) -> tuple:
    """The worker's answer to a look-up job that ended: ``(result, "")`` (``platforms.check_find_result``: each search's
    exact matches or its stop), or ``(None, verdict)`` when there is none to read ("old_worker": a worker without the op,
    its 「达人编号」 complaint; else "error": unreadable, failed, lost, cancelled)."""
    status = job["status"]
    if status == "done":
        try:
            return platforms.check_find_result(json.loads(job.get("result_text") or ""), searches), ""
        except (ValueError, TypeError, platforms.ActionError):
            why = "worker 交回的结果读不出来"
    else:
        from .service import _job_error           # (the service imports this module)
        why = {"lost": "worker 失联了", "cancelled": "任务被取消了"}.get(status) or _job_error(job)
    return None, ("old_worker" if "达人编号" in why else "error")


def usable_name(name) -> str:
    """A name to search 聚水潭 by (``platforms.find_query``: a 「抖音-」-style prefix off), "" for none: under two
    characters, a generic word (GENERIC_NAMES), a placeholder the bot gave, a masked number, no letter at all (digits,
    signs, emoji only)."""
    query = platforms.find_query(name)
    if not query:
        return ""
    key = platforms.find_key(query)
    generic = {platforms.find_key(g) for g in GENERIC_NAMES}
    if key in generic or any(key.startswith(platforms.find_key(g)) for g in _GENERIC_START):
        return ""
    if _PLACEHOLDER.search(query) or not any(ch.isalpha() for ch in key):
        return ""
    return query


def _kept_entry(store, deal_id) -> dict:
    """A deal's entry as this feature last saved it (prm_meta STATE), read without its lock (review 2026-12-04 N1: the
    card asks it under its own lock; this one takes the card's in ``_picture_due``: never the two the other way round);
    {} for none (the switch off clears the state at start)."""
    try:
        raw = json.loads(store.meta_value(STATE) or "{}")
        deals = raw.get("deals") if isinstance(raw, dict) else None
        entry = deals.get(str(int(deal_id))) if isinstance(deals, dict) else None
    except (ValueError, TypeError):
        return {}
    return entry if isinstance(entry, dict) else {}


def refused_in(store, deal_id) -> dict:
    """The accounts the admin said are not hers here (「不是这个号 N」, an account a boss's link recorded and taken off
    again) as kept: ``{"keys": ["XHS:<号>", …], "uids": [...]}`` (达人资料卡's ``_taken``, review 2026-12-04 N1)."""
    entry = _kept_entry(store, deal_id)
    return {"keys": [str(k) for k in entry.get("no") or [] if isinstance(k, str)],
            "uids": [str(u).lower() for u in entry.get("no_uids") or [] if isinstance(u, str)]}


def sure_boss_in(store, deal_id) -> tuple:
    """Review 2026-12-05 (the fourth review, H1): what this feature keeps of her that TIES a number a model read to her
    (达人资料卡's ``her_name_list`` / ``_tie``): only a boss's ``sure`` profile link (his own card, its name her
    nickname as the group's name writes it, ``_boss_keep``): ``(names, ids)``, its name and its user id (lower case;
    none the admin refused).  Never a profile link she or her side shared (a creator shares OTHER creators' profiles:
    「这个达人可以合作啵」, the real case of 2026-12-02), never her WeChat name: those are names to SEARCH her by."""
    entry = _kept_entry(store, deal_id)
    names, ids = [], set()
    for item in entry.get("names") or []:
        if isinstance(item, dict) and item.get("boss") and item.get("sure"):
            names.append(str(item.get("name") or ""))
            if item.get("bid"):
                ids.add(str(item["bid"]).lower())
    refused = {str(u).lower() for u in entry.get("no_uids") or []}
    return ([n for n in names if n.strip()],
            {i for i in ids if profile_links.XHS_USER_ID.match(i)} - refused)


def refused_times(store, deal_id) -> dict:
    """Review 2026-12-05 M4: when the admin refused an account here (「不是这个号 N」), as kept: ``{"XHS:<号>" or
    "uid:<UID>" (case folded): time}``; a refusal kept before its time was (``no`` / ``no_uids`` without one) has none
    (``None``): it is older than any answer that has one."""
    entry = _kept_entry(store, deal_id)
    at = entry.get("no_at") if isinstance(entry.get("no_at"), dict) else {}
    out: dict = {}
    for key in entry.get("no") or []:
        if isinstance(key, str):
            out[key.casefold()] = _at(at.get(key.casefold()))
    for uid in entry.get("no_uids") or []:
        if isinstance(uid, str):
            out["uid:" + uid.lower()] = _at(at.get("uid:" + uid.lower()))
    return out


# 第四次复查 2026-12-05 (M4): a refusal of an account must really stop it.  The links the bot's own flows made for a
# number (「任务 T 1」 / 「任务 T 抖音 号码」: tasks' "task"; 「是这个号 N」: SOURCE; a boss's sure link: BOSS_SOURCE) go when
# the admin refuses that number afterwards (「不是这个号 N」, 「号 名字 不对」 or a conflict's other numbers, the console's
# 取消关联); a link a person makes later stands (its ``seq`` is newer).  Order: the store's own counter (``next_seq``)
# where both sides have one, this PC's clock only as the fallback (a link or a refusal of before it).
BOT_LINK_SOURCES = ("task", SOURCE, BOSS_SOURCE)
REFUSED_EVENT = "account_refused"    # the deal's record: a refusal of an account and the bot's links it took off (tails)
_CARD_KINDS = {("xhs", "no"): "xhs_no", ("dy", "no"): "dy_no", ("dy", "uid"): "dy_uid"}


def refuse_account(store, party_id: int, *, platform: str, account: str = "", uid: str = "", how: str, now: float,
                   card: bool = False, seq: Optional[int] = None) -> tuple:
    """The admin refused this account of hers (``platform`` "xhs" / "dy"; its 号 ``account`` and / or ``uid``): the
    links of it the bot's own flows made (BOT_LINK_SOURCES) go, her card's rows of it are ``rejected`` (``card``: the
    switch PRM_ACCOUNT_CARD on; a row he confirmed before too: the newer word wins), one deal event (REFUSED_EVENT, tails
    only).  ``seq``: the refusal's place in the store's order (``next_seq`` when None).  Returns ``(seq, links gone)``."""
    platform = "xhs" if str(platform).lower() == "xhs" else "dy"
    account, uid = str(account or "").strip(), str(uid or "").strip()
    seq = store.next_seq() if seq is None else int(seq)
    gone = 0
    for link in store.creator_links(int(party_id)):
        if (link.get("platform") or "dy") != platform or str(link.get("source") or "") not in BOT_LINK_SOURCES:
            continue
        same = (account and str(link.get("account") or "").casefold() == account.casefold()) or (
            uid and str(link.get("uid") or "").strip().casefold() == uid.casefold())
        if same and store.delete_creator_link(int(party_id), link["account"], platform=platform):
            gone += 1
    if card:
        for by, value in (("no", account), ("uid", uid if platform == "dy" else "")):
            row = store.fact(int(party_id), _CARD_KINDS[(platform, by)], value) if value else None
            if row is not None and row["state"] != "rejected":
                store.update_fact(row["id"], state="rejected", detail={
                    **(row["detail"] or {}), "rejected_at": now, "rejected_seq": seq})
    deal = store.deal_of(int(party_id), now)
    store.add_event(deal["id"], int(party_id), REFUSED_EVENT,
                    {"platform": platform, "tail": tail(account or uid), "how": str(how), "removed": gone, "seq": seq},
                    actor=ACTOR, now=now)
    if gone:
        logger.info("PRM: 找平台号: party %d: %s %s refused (%s); %d link(s) the bot made taken off", int(party_id),
                    platform, tail(account or uid), how, gone)
    return seq, gone


def refusals(store, party_id: int, *, card: bool = True, find: bool = True, console: bool = True) -> dict:
    """Every refusal of an account of hers as kept, the newest of each: ``{("xhs" | "dy", 号 case folded) or ("uid",
    UID case folded): (at, seq)}`` (``at`` this PC's clock or None when not kept, ``seq`` the store's order or 0): her
    card's ``rejected`` rows (``card``), 找平台号's 「不是这个号 N」 (``find``), the console's 取消关联 (``console``)."""
    out: dict = {}

    def put(key, at, seq) -> None:
        at = _at(at)
        try:
            seq = int(seq or 0)
        except (TypeError, ValueError):
            seq = 0
        was = out.get(key)
        if was is None or (seq and was[1] and seq > was[1]) or (not (seq and was[1]) and (at or 0) > (was[0] or 0)):
            out[key] = (at, seq)

    if card:
        for fact in store.facts(int(party_id), states=("rejected",)):
            detail = fact["detail"] or {}
            value = str(fact["value"] or "").strip().casefold()
            key = ("uid", value) if fact["kind"] == "dy_uid" else ("xhs" if fact["kind"] == "xhs_no" else "dy", value)
            put(key, detail.get("rejected_at"), detail.get("rejected_seq"))
    for deal in store.party_deals(int(party_id)):
        if find:
            entry = _kept_entry(store, deal["id"])
            at = entry.get("no_at") if isinstance(entry.get("no_at"), dict) else {}
            seqs = entry.get("no_seq") if isinstance(entry.get("no_seq"), dict) else {}
            for key in entry.get("no") or []:
                if isinstance(key, str) and ":" in key:
                    label, no = key.split(":", 1)
                    put(("xhs" if label.upper() == "XHS" else "dy", no.strip().casefold()), at.get(key.casefold()),
                        seqs.get(key.casefold()))
            for u in entry.get("no_uids") or []:
                if isinstance(u, str) and u.strip():
                    put(("uid", u.strip().casefold()), at.get("uid:" + u.lower()), seqs.get("uid:" + u.lower()))
        if console:
            for ev in store.events(int(deal["id"]), limit=200, kinds=("creator_unlinked",)):
                detail = ev.get("detail") or {}
                if str(detail.get("account") or "").strip():
                    put(("dy", str(detail["account"]).strip().casefold()), ev.get("at"), detail.get("seq"))
    return out


def refused_after(mark: tuple, link: dict) -> bool:
    """Is this refusal (``refusals``' ``(at, seq)``) newer than ``link`` (a ``creator_links`` row)?  By the store's
    order when both have one; else by this PC's clock.  A refusal kept without its time (every one made before the
    times were kept, 2026-12-05) is the OLDER one (closing review 2026-12-05): a link that still exists was made after
    it (the old flows never linked a number refused before, and an unlink deleted the link), so a person's later
    confirmation stands and is not hidden by it."""
    at, seq = mark
    made = int(link.get("seq") or 0)
    if seq and made:
        return seq > made
    if at is None:
        return False
    return float(at) >= float(link.get("created_at") or 0)


def link_keys(link: dict) -> list:
    """The ``refusals`` keys a link answers to: its 号 on its platform and its UID."""
    platform = "xhs" if link.get("platform") == "xhs" else "dy"
    keys = [(platform, str(link.get("account") or "").strip().casefold())]
    if str(link.get("uid") or "").strip():
        keys.append(("uid", str(link["uid"]).strip().casefold()))
    return [k for k in keys if k[1]]


def link_refused(link: dict, marks: dict) -> bool:
    """Has this link a refusal newer than it (``marks``: ``refusals``)?"""
    return any(k in marks and refused_after(marks[k], link) for k in link_keys(link))


def _at(value) -> Optional[float]:
    try:
        return float(value) if value is not None and not isinstance(value, bool) else None
    except (TypeError, ValueError):
        return None


def _fans(value) -> str:
    if not isinstance(value, int) or isinstance(value, bool):
        return ""
    if value >= 10000:
        return f"{value / 10000:.1f}".rstrip("0").rstrip(".") + "万"
    return str(value)


def candidate_line(n: int, c: dict) -> str:
    """One candidate as the admin's chat shows it: its number, the platform, the nickname (numbers in it masked), the
    account and UID by their last characters, fans, level, the band, whether it is in 我的达人 already."""
    from . import contact                               # (light: no import cycle)
    bits = [f"号 {tail(c.get('account'))}"]
    if c.get("uid"):
        bits.append(f"UID {tail(c['uid'])}")
    if _fans(c.get("fans")):
        bits.append(f"粉丝 {_fans(c.get('fans'))}")
    if isinstance(c.get("level"), int):
        bits.append(f"LV{c['level']}")
    if c.get("band"):
        bits.append(f"{platforms.FIND_BANDS.get(c.get('platform'), ('', '销售额'))[1]} {c['band']}")
    if c.get("added") is True:
        bits.append("已在我的达人里")
    elif c.get("added") is False:
        bits.append("还没加进我的达人")
    nick = contact.clean_name(c.get("nickname"), 30) or "（没有昵称）"
    return f"{n}：{PLATFORM_LABELS.get(c.get('platform'), '')}「{nick}」，" + "，".join(bits)


def parse(text) -> Optional[tuple]:
    """``(verb, numbers, more)`` of a typed 「是这个号 N」 / 「不是这个号 N M …」 (one 「。」 and any 「！!～~」 after it; a
    question or a hesitation is none), or None.  ``more``: the message has more lines (refused whole)."""
    from .admin_commands import _ended                 # (admin_commands → wechat_review → boss_groups → this module)
    lines = str(text or "").replace("　", " ").strip().split("\n")
    bare = _ended(lines[0].strip())
    if bare is None:
        return None
    m = _COMMAND.fullmatch(unicodedata.normalize("NFKC", bare).replace("＃", "#"))
    if m is None:
        return None
    numbers = [int(x) for x in re.findall(r"\d{1,9}", m.group(2))]
    return m.group(1), list(dict.fromkeys(numbers)), any(line.strip() for line in lines[1:])


class AccountFind:
    """达人的平台号自己找 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay,
    ``boss_groups`` (titles, the queue), ``wechat_review`` (names as the admin's chat shows them), ``admin_chat_ok``,
    ``_verified_accounts``, ``_local``)."""

    help_line = HELP_LINE                          # the admin's 「帮助」 names the commands in it (src/admin.py)

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.on = switch_on(config)
        self._admin = str(getattr(config, "admin_wxid", "") or "").strip()
        self._lock = threading.RLock()
        self._state: Optional[dict] = None
        self._last = 0.0
        self._said: set = set()
        self._shapes: list = []                    # (the unrecognised mini program cards logged: their message ids)
        # 主页短链接认号 (PRM_LINK_RESOLVE, src/prm/link_resolve.py): a 小红书 short link asked where it goes; off: None
        self.resolver = (link_resolve.Resolver(self._resolved, clock=clock)
                         if self.on and link_resolve.switch_on(config) else None)
        store = service.store
        if store.meta_value(STATE) and not self.on:
            store.set_meta_value(STATE, "")            # (switched off: what an earlier run kept goes)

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
        questions = raw.get("questions") if isinstance(raw.get("questions"), dict) else {}
        self._state = {"deals": {str(k): v for k, v in deals.items() if str(k).isdigit() and isinstance(v, dict)},
                       "questions": {str(k): v for k, v in questions.items()
                                     if str(k).isdigit() and isinstance(v, dict)},
                       "next": int(raw.get("next") or 1) if str(raw.get("next") or "1").isdigit() else 1,
                       "pause": float(raw.get("pause") or 0), "job": raw.get("job") if isinstance(raw.get("job"),
                                                                                                    dict) else None}
        return self._state

    def _save(self) -> None:
        state = self._state or {}
        empty = not state.get("deals") and not state.get("questions") and not state.get("job")
        self._service.store.set_meta_value(STATE, "" if empty else json.dumps(state, ensure_ascii=False,
                                                                              sort_keys=True))

    def _entry(self, deal_id, make: bool = True) -> Optional[dict]:
        deals = self._load()["deals"]
        key = str(int(deal_id))
        if key not in deals and make:
            deals[key] = {}
        return deals.get(key)

    # ── what the bot knows of her ─────────────────────────────────────────

    def known(self, deal: dict, party: dict) -> bool:
        """Does the bot know an account of hers from a source it trusts: a link (``creator_links``, this feature's
        included), a verified sample order, the 达人名单's row of her wxid (``PrmService._verified_accounts``), a premise
        number (PRM_BOSS_PREMISE kept on her deal), a hand-made order of ours whose waybill went into her deal?"""
        svc = self._service
        try:
            if any(svc._verified_accounts(deal, party).values()):
                return True
        except Exception:
            logger.exception("PRM: 找平台号: the accounts of deal %s could not be read", deal.get("id"))
            return True                                # (unsure: no look-up, no question)
        if ((deal.get("premise") or {}).get("accounts") or {}):
            return True
        return any(row.get("deal_id") == deal["id"] and str(row.get("account") or "").strip()
                   for row in svc.store.hand_samples(limit=500))

    def found_links(self, party_id: int) -> list:
        """Her accounts confirmed here (``creator_links`` of SOURCE): ``[{"kind", "no", "uid"}]``."""
        out = []
        for link in self._service.store.creator_links(int(party_id)):
            if link.get("source") != SOURCE:
                continue
            kind = "xhs" if link.get("platform") == "xhs" else "douyin"
            out.append({"kind": kind, "no": str(link.get("account") or ""), "uid": str(link.get("uid") or "")})
        return out

    # ── a draft job of hers (PrmService._reply_meta) ──────────────────────

    def job_meta(self, meta: dict) -> dict:
        """A draft job of hers: her deal is noted (the sweep looks at it), and ``meta.account_find`` says what this
        feature knows: ``found`` (confirmed here), ``typed`` (typed in a chat, not verified), ``wanted`` (nothing found:
        ask her once; never for a job without words of hers to answer, NO_ASK_KEYS).  No key when there is nothing to
        say.  Never raises.  The same dict."""
        if not self.on:
            return meta
        try:
            deal = self._service.store.deal(int(meta.get("deal_id")))
            party = self._service.store.party(deal["party_id"]) if deal else None
            if not party:
                return meta
            now = self._clock()
            with self._lock:
                entry = self._entry(deal["id"])
                entry["noted"] = now
                typed = {k: v for k, v in (entry.get("typed") or {}).items() if k in KINDS and isinstance(v, dict)}
                wanted = bool(entry.get("wanted")) and not entry.get("asked_her")
                self._save()
            info: dict = {}
            found = self.found_links(party["id"])
            if found:
                info["found"] = found
            if typed and not found:
                info["typed"] = [{"kind": k, "no": typed[k]["no"]} for k in KINDS if k in typed]
            if (wanted and not found and not typed and not any(isinstance(meta.get(k), dict) for k in NO_ASK_KEYS)
                    and not self.known(deal, party)
                    # (PRM_ACCOUNT_CARD: her card says something of her: its own line says what may be asked, 2026-12-02)
                    and not card_use.entries(self._service, party["id"])):
                info["wanted"] = True
            if info:
                meta[META] = info
        except Exception:
            logger.exception("PRM: 找平台号: a draft job's part could not be put together")
        return meta

    def typed_accounts(self, deal_id) -> list:
        """PRM_DRAFT_CONTEXT (``PrmService._draft_context_meta``): the numbers she typed, not verified yet,
        ``[(platform, number)]`` (XHS / DY; a UID is none)."""
        if not self.on:
            return []
        with self._lock:
            typed = dict(((self._entry(deal_id, make=False) or {}).get("typed")) or {})
        return [(KIND_PLATFORM[k], str(v["no"])) for k, v in typed.items()
                if k in ("xhs", "douyin") and isinstance(v, dict) and v.get("no")]

    @staticmethod
    def wanted_of(meta: dict) -> bool:
        info = (meta or {}).get(META)
        return isinstance(info, dict) and info.get("wanted") is True

    def sent(self, packet: dict, text: str, now: float) -> None:
        """A draft was sent: one whose job carried ``wanted`` and that asks her for an account (ASK_WORDS) marks her
        deal asked (``asked_her``, ASKED_EVENT): no job asks again.  Never raises."""
        if not self.on or not (packet.get("meta") or {}).get(WANTED):
            return
        try:
            if not any(word in str(text or "") for word in ASK_WORDS):
                return
            with self._lock:
                entry = self._entry(packet["deal_id"])
                if entry.get("asked_her"):
                    return
                entry["asked_her"] = now
                self._save()
            self._service.store.add_event(packet["deal_id"], packet["party_id"], ASKED_EVENT, {"packet": packet["id"]},
                                          actor="system", now=now)
            logger.info("PRM: 找平台号: deal %d: a draft that asks her for her account went out (not asked again)",
                        packet["deal_id"])
        except Exception:
            logger.exception("PRM: 找平台号: a sent draft could not be noted")

    # ── her lines (PrmService._take) ──────────────────────────────────────

    def heard(self, msg: dict, party: dict, line: str, *, side: bool = False, boss: bool = False,
              planned: bool = False) -> None:
        """A line of hers (or her side's) in a chat the bot drafts for: the accounts she typed (``premise.accounts_in``)
        kept with their source (``typed``; only while the bot knows none of hers), the profile links in it (a plain
        shared link, or the link items of a 聊天记录: their platform, title, a 小红书 user id) and her WeChat name kept
        as names to search by.  A boss's line: nothing (his @ of us, PRM_BOSS_ASKS; the profile links of every boss line
        in her group are ``boss_heard``'s, 2026-12-04).  ``planned`` (大脑, PRM_PLAN=on, 2026-12-02): her burst's plan
        decides whether the profile links of this line are hers to search by: they wait (``HELD``) until the plan
        settles them (``plan_done``); her typed numbers and her WeChat name as ever.  Never raises."""
        if not self.on or boss:
            return
        try:
            store = self._service.store
            now = self._clock()
            deal = store.deal_of(party["id"], now)
            profiles = []                              # (profile, the short link's address when it is one of 小红书)
            plain = edge_text.profile_of(msg)
            if plain is not None:
                profiles.append((plain, edge_text._url(msg)))
            else:
                self._card_shape(msg)
            record = edge_text.record_of(msg)
            for item in (record or {}).get("items") or []:
                if isinstance(item, dict) and isinstance(item.get("profile"), dict):
                    profiles.append((item["profile"], profile_links.short_url(item["profile"].get("ref"))))
            words = str(msg.get("content") or "") if edge_text.msg_type_of(msg) == 1 else ""
            pasted = profile_links.profile_ids_in(words)                      # (full profile addresses in her words)
            shorts = profile_links.short_links_in(words) if self.resolver is not None else []
            accounts = premise.accounts_in(line) if not self.known(deal, party) else {}
            shown = "" if side else " ".join(str(msg.get("sender_name") or "").split())[:40]
            asks: list = []                            # (PRM_LINK_RESOLVE: short links to ask, with their name)
            with self._lock:
                entry = self._entry(deal["id"])
                if planned and (profiles or pasted or shorts):
                    # (大脑: whether these links are hers to search by is the plan's to say, ``plan_done``)
                    entry[HELD] = [*(entry.get(HELD) or []), {
                        "heard": now, "pasted": list(pasted), "shorts": list(shorts),
                        "profiles": [{**{k: p.get(k) for k in ("title", "platform", "id", "short")}, "url": url or ""}
                                     for p, url in profiles]}][-HELD_KEPT:]
                else:
                    asks = self._keep_links(entry, profiles, pasted, shorts, now)
                if shown:
                    entry["shown"] = shown
                typed = dict(entry.get("typed") or {})
                new = []
                for kind, values in accounts.items():
                    value = values[-1]
                    if not platforms.creator_account_ok(value) or str((typed.get(kind) or {}).get("no")) == value:
                        continue
                    typed[kind] = {"no": value, "at": now, "side": bool(side)}
                    new.append(kind)
                if typed:
                    entry["typed"] = typed
                self._save()
            for kind in new:
                store.add_event(deal["id"], party["id"], TYPED_EVENT,
                                {"kind": kind, "tail": tail(typed[kind]["no"]), "side": bool(side)}, actor="system",
                                now=now)
            if new or profiles or pasted:
                logger.info("PRM: 找平台号: deal %d: %d account(s) typed, %d profile link(s) in her line%s", deal["id"],
                            len(new), len(profiles) + len(pasted),
                            " (waiting for the plan)" if planned and (profiles or pasted or shorts) else "")
            self._ask_links(int(deal["id"]), asks)
        except Exception:
            logger.exception("PRM: 找平台号: her line could not be looked at")

    def _keep_links(self, entry: dict, profiles: list, pasted: list, shorts: list, now: float, *, boss: bool = False,
                    whole=(), named=()) -> list:
        """(under ``_lock``) The profile links of a line of hers kept on her deal as names (and ids) to search her by;
        returns the short links to ask where they go (PRM_LINK_RESOLVE).  ``boss`` (2026-12-04, 6.): a boss's line in
        her group: each name and id kept is marked ``boss``, a name's id from his link is its ``bid`` (a short link's,
        once it is known: ``_resolved``; meanwhile ``resolving``); a profile given as ``(profile, url, True)`` (his own
        card, not an item of a record) whose name is one of ``whole`` (her nickname as the group's name writes it,
        ``find_key``s) is ``sure`` too; one of ``named`` (the group's name for her as a whole, its 称呼 too) ``named``
        (review of 0fc1231: only ``sure`` proves her account, recorded without a question; ``named`` is the boss's
        wording of the question; never an agency's name).  Review 2026-12-05, the fourth: a link she or her side shared
        is a name to search her by only, never proof of her account (``sure_boss_in``: a boss's ``sure`` one only)."""
        asks: list = []
        names = [n for n in entry.get("names") or [] if isinstance(n, dict)]
        for item in profiles:
            p, url = item[0], item[1]
            name = usable_name(profile_links.title_name(p.get("title")))
            same = [n for n in names if name and platforms.find_key(n.get("name")) == platforms.find_key(name)]
            own = boss and len(item) > 2 and bool(item[2]) and bool(name)
            sure = own and platforms.find_key(name) in whole
            called = own and (sure or platforms.find_key(name) in named)
            if name and not same:
                names.append({"name": name, "platform": str(p.get("platform") or ""), "at": now,
                              **({"id": p["id"]} if p.get("id") else {})})
                same = [names[-1]]
            elif p.get("id") and same:
                self._name_id(same[0], p["id"])
            elif p.get("id"):
                self._add_id(entry, p["id"], now, boss=boss)    # (an id without a usable name)
            short = (self.resolver is not None and url and p.get("short") and p.get("platform") == profile_links.XHS)
            if boss and name and same:
                same[0]["boss"] = True
                if sure:
                    same[0]["sure"] = True
                if called:
                    same[0]["named"] = True
                if p.get("id") and profile_links.XHS_USER_ID.match(str(p["id"]).lower()):
                    same[0].setdefault("bid", str(p["id"]).lower())
                elif short and not same[0].get("bid"):
                    same[0]["resolving"] = now
            if short:
                asks.append((url, name, True) if boss else (url, name))
        entry["names"] = self._trim(names)
        for pid in pasted:
            self._add_id(entry, pid, now, boss=boss)
        asks += [((url, "", True) if boss else (url, "")) for url in shorts]
        return asks

    @staticmethod
    def _trim(names: list) -> list:
        """At most NAMES_KEPT names: a boss's go first, his oldest not ``sure`` before a ``sure`` one; her own only when
        none of his is left (review of 0fc1231: her own names were evicted for a boss's)."""
        names = list(names)
        while len(names) > NAMES_KEPT:
            unsure = [n for n in names if n.get("boss") and not n.get("sure") and not n.get("named")]
            boss = [n for n in names if n.get("boss")]
            names.remove(unsure[0] if unsure else boss[0] if boss else names[0])
        return names

    def _ask_links(self, deal_id: int, asks: list) -> None:
        for ask in asks:                               # (PRM_LINK_RESOLVE: known now, or queued for the thread)
            url, token = ask[0], (int(deal_id), *ask[1:])
            got = self.resolver.ask(url, token)
            if got:
                self._resolved(token, got)
            elif got == "" and len(token) > 2 and token[1]:
                self._unresolving(int(deal_id), token[1])    # (known to give no id: nothing to wait for)
        if asks:
            self.resolver.pump()

    def _unresolving(self, deal_id: int, name: str) -> None:
        with self._lock:
            for item in self._link_names(self._entry(deal_id, make=False), name):
                if item.pop("resolving", None) is not None:
                    self._save()

    # ── a boss's profile link in her group (6., 2026-12-04) ───────────────

    def boss_heard(self, msg: dict, party: dict, chat_id: str, *, at: Optional[float] = None) -> None:
        """A boss's line in a group linked to her deal (PrmService ``_group_message``; the lines a take-over or 接群 reads
        once, ``_link_catch_up``): the profile links in it (his own card: a plain shared link or a 小红书 mini program
        card; the link items of a 聊天记录 he forwards; full profile addresses and 小红书 short links in his words) kept on
        her deal as a boss's (``_boss_keep``).  ``at``: when it was written, this PC's clock.  Never raises."""
        if not self.on:
            return
        try:
            profiles = []
            plain = edge_text.profile_of(msg)
            if plain is not None:
                profiles.append((plain, edge_text._url(msg), True))
            record = edge_text.record_of(msg)
            for item in (record or {}).get("items") or []:
                if isinstance(item, dict) and isinstance(item.get("profile"), dict):
                    profiles.append((item["profile"], profile_links.short_url(item["profile"].get("ref")), False))
            words = str(msg.get("content") or "") if edge_text.msg_type_of(msg) == 1 else ""
            self._boss_keep(party, chat_id, profiles, words, at)
        except Exception:
            logger.exception("PRM: 找平台号: a boss's line in her group could not be looked at")

    def boss_line(self, line: dict, party: dict, chat_id: str) -> None:
        """A boss's line of her group read back (达人资料卡's back-fill, ``AccountCard._fill_line``: the backend's
        ``chat_lines`` with ``senders``: a profile link's ``profile``, a short one by its ``ref``; a 聊天记录's
        ``parsed``), as ``boss_heard``.  Never raises."""
        if not self.on:
            return
        try:
            mine = line.get("profile") if isinstance(line.get("profile"), dict) else None
            profiles = [(mine, profile_links.short_url(mine.get("ref")), True)] if mine and mine.get("platform") else []
            for item in (premise.record_of_line(line) or {}).get("items") or []:
                if isinstance(item, dict) and isinstance(item.get("profile"), dict):
                    profiles.append((item["profile"], profile_links.short_url(item["profile"].get("ref")), False))
            words = str(line.get("text") or "") if line.get("kind") == "text" else ""
            self._boss_keep(party, chat_id, profiles, words, float(line.get("at") or 0) or None)
        except Exception:
            logger.exception("PRM: 找平台号: a boss's line read back could not be looked at")

    def _boss_keep(self, party: dict, chat_id: str, profiles: list, words: str, at: Optional[float]) -> None:
        pasted = profile_links.profile_ids_in(words) if words else []
        shorts = profile_links.short_links_in(words) if words and self.resolver is not None else []
        if not (profiles or pasted or shorts):
            return
        now = self._clock()
        deal = self._service.store.deal_of(party["id"], now)
        try:
            # (review of 0fc1231: only her nickname as the group's name WRITES it, never the 称呼 of the whole name, nor a
            # name with an agency's word in it: a boss's card of an agency's own account in a group named after it is
            # no proof of her account)
            whole = {platforms.find_key(n) for n in self._service.boss_groups.title_whole(chat_id, written=True)
                     if not any(w in str(n).casefold() for w in AGENCY_WORDS)} - {""}
            named = {platforms.find_key(n) for n in self._service.boss_groups.title_whole(chat_id)
                     if not any(w in str(n).casefold() for w in AGENCY_WORDS)} - {""}
            # (review 2026-12-05 M2: every creator's name of the title counts, not only those written with 「. _ - ·」:
            # 「<牌子>&小美&mumu.qq」 names two as well; an agency's name is none)
            creators = {platforms.find_key(n) for n in self._service.boss_groups.title_creators(chat_id)
                        if not any(w in str(n).casefold() for w in AGENCY_WORDS)} - {""}
            if len(whole) >= 2 or (whole and creators - whole):
                # (review 2026-12-04 M2a: 「aaa.x&bbb.y」 names two creators: the title alone proves neither; a card of
                # one is ``sure`` only when that name is also her deal's 称呼 / her own name; else asked, its account
                # first, as a ``named`` one)
                own = {platforms.find_key(party.get("name")),
                       platforms.find_key(self._service.wechat_review.creator_name(party, deal["id"]))} - {""}
                whole = whole & own
        except Exception:
            logger.exception("PRM: 找平台号: the name of a group of deal %d could not be read", deal["id"])
            whole, named = set(), set()
        with self._lock:
            entry = self._entry(deal["id"])
            asks = self._keep_links(entry, profiles, pasted, shorts, now, boss=True, whole=whole, named=named)
            heard = min(float(at), now) if at else now
            if now - heard <= NOTED_DAYS * 86400 and heard > float(entry.get("noted") or 0):
                entry["noted"] = heard                 # (the boss introduces her: looked up without a draft of hers)
                entry.pop("idle", None)
            sure = any(n.get("sure") for n in entry.get("names") or [] if isinstance(n, dict))
            self._save()
        logger.info("PRM: 找平台号: deal %d: %d profile link(s) a boss posted in her group kept%s", deal["id"],
                    len(profiles) + len(pasted) + len(shorts), " (a name the group's name gives her)" if sure else "")
        self._ask_links(int(deal["id"]), asks)

    # ── 大脑 (PRM_PLAN=on, src/prm/plan.py, 2026-12-02) ──────────────────

    def plan_done(self, deal_id, until: Optional[float] = None, *, keep: bool, now: Optional[float] = None) -> int:
        """The profile links of her lines the plan answered (``heard``'s ``planned``; heard at ``until`` or before, every
        one when None) are settled: ``keep`` (the plan starts something that needs her account, or it did not bind:
        failed, no answer in time, a person had her deal) — kept as ``heard`` keeps them today; else dropped (the
        real case 2026-12-02: 「这个达人可以合作啵」 with ANOTHER creator's profile: never searched as hers, never asked
        「哪个是她的」).  How many lines' links.  Never raises."""
        if not self.on:
            return 0
        now = self._clock() if now is None else now
        try:
            asks: list = []
            with self._lock:
                entry = self._entry(deal_id, make=False)
                held = [h for h in (entry or {}).get(HELD) or [] if isinstance(h, dict)]
                due = [h for h in held if until is None or float(h.get("heard") or 0) <= float(until)]
                if not due:
                    return 0
                entry[HELD] = [h for h in held if h not in due]
                if not entry[HELD]:
                    entry.pop(HELD, None)
                if keep:
                    for h in due:
                        profiles = [({k: p.get(k) for k in ("title", "platform", "id", "short")}, p.get("url") or "")
                                    for p in h.get("profiles") or [] if isinstance(p, dict)]
                        asks += self._keep_links(entry, profiles, list(h.get("pasted") or []),
                                                 list(h.get("shorts") or []) if self.resolver is not None else [],
                                                 float(h.get("heard") or now))
                self._save()
            logger.info("PRM: 找平台号: deal %s: the profile links of %d line(s) %s (the plan)", deal_id, len(due),
                        "kept" if keep else "dropped: not hers to search by")
            self._ask_links(int(deal_id), asks)
            return len(due)
        except Exception:
            logger.exception("PRM: 找平台号: the plan's profile links of deal %s could not be settled", deal_id)
            return 0

    def unplan_all(self, older: Optional[float] = None) -> int:
        """Every profile link waiting for a plan (``older``: only those heard before then: PLAN_HOLD_SEC passed) is kept
        as ``heard`` keeps it today (PRM_PLAN no longer ``on``, or a plan that never settled them).  How many deals."""
        if not self.on:
            return 0
        with self._lock:
            deals = [k for k, e in self._load()["deals"].items()
                     if any(isinstance(h, dict) and (older is None or float(h.get("heard") or 0) < older)
                            for h in e.get(HELD) or [])]
        for key in deals:
            if older is None:
                self.plan_done(int(key), None, keep=True)
            else:
                self.plan_done(int(key), older, keep=True)
        return len(deals)

    # ── the ids of her profile links (主页链接里的编号认号, 2026-12-02) ─────────

    @staticmethod
    def _item_ids(item: dict) -> list:
        """The user ids a name of hers came with (``id``, then ``ids``), lower case."""
        out = [str(item.get("id") or "").lower()] + [str(i or "").lower() for i in item.get("ids") or []]
        return [i for i in dict.fromkeys(out) if profile_links.XHS_USER_ID.match(i)]

    def _name_id(self, item: dict, pid: str) -> None:
        """Another user id for a name of hers (the first is ``id``, the rest ``ids``)."""
        pid = str(pid or "").lower()
        if not profile_links.XHS_USER_ID.match(pid) or pid in self._item_ids(item):
            return
        if not item.get("id"):
            item["id"] = pid
        else:
            item["ids"] = [*(item.get("ids") or []), pid][-NAMES_KEPT:]

    def _add_id(self, entry: dict, pid: str, now: float, *, boss: bool = False) -> None:
        """A user id of a profile link of hers without a usable name (``ids``), unless she has it already (``boss``: a
        boss's link, 6.: marked so, one kept already too)."""
        pid = str(pid or "").lower()
        if not profile_links.XHS_USER_ID.match(pid):
            return
        if pid in self._link_ids(entry):
            for item in entry.get("ids") or [] if boss else ():
                if isinstance(item, dict) and str(item.get("id") or "").lower() == pid:
                    item["boss"] = True
            return
        entry["ids"] = [*[i for i in entry.get("ids") or [] if isinstance(i, dict)],
                        {"id": pid, "at": now, **({"boss": True} if boss else {})}][-NAMES_KEPT:]

    def _boss_ids(self, entry: dict, *, sure: bool = False) -> set:
        """The user ids of a boss's profile links in her group (6.): a name's ``bid``, an id without a name marked so;
        ``sure``: only a ``sure`` or ``named`` name's (his card, its name the group's name for her)."""
        out = set()
        for item in (entry or {}).get("names") or []:
            if isinstance(item, dict) and item.get("boss") and (item.get("sure") or item.get("named") or not sure):
                out.add(str(item.get("bid") or "").lower())
        for item in (entry or {}).get("ids") or [] if not sure else ():
            if isinstance(item, dict) and item.get("boss"):
                out.add(str(item.get("id") or "").lower())
        return {i for i in out if profile_links.XHS_USER_ID.match(i)}

    def _link_ids(self, entry: dict) -> set:
        """Every user id of her profile links (with a name or without), lower case."""
        out = set()
        for item in (entry or {}).get("names") or []:
            if isinstance(item, dict):
                out.update(self._item_ids(item))
        for item in (entry or {}).get("ids") or []:
            if isinstance(item, dict) and profile_links.XHS_USER_ID.match(str(item.get("id") or "").lower()):
                out.add(str(item["id"]).lower())
        return out

    @staticmethod
    def _link_names(entry: dict, name) -> list:
        """Her profile links' names that are ``name`` (``find_key``)."""
        key = platforms.find_key(name)
        return [n for n in (entry or {}).get("names") or []
                if isinstance(n, dict) and key and platforms.find_key(n.get("name")) == key]

    @staticmethod
    def _linked(c: dict, ids: set) -> bool:
        """Is this candidate the account of a profile link of hers (a 小红书 one whose UID is one of ``ids``)?"""
        return c.get("platform") == "XHS" and bool(ids) and str(c.get("uid") or "").strip().lower() in ids

    def _resolved(self, token, pid) -> None:
        """PRM_LINK_RESOLVE (src/prm/link_resolve.py, its thread): a short link of hers (``token``: her deal, the name it
        came with or "") is a profile with this user id: kept with that name, else without one.  Never raises.  A boss's
        short link (6.: ``token`` ``(deal, name, True)``): the id is the name's ``bid``, the search it held goes on."""
        try:
            deal_id, name = token[0], token[1]
            boss = len(token) > 2 and bool(token[2])
            with self._lock:
                entry = self._entry(deal_id)
                same = self._link_names(entry, name) if name else []
                if same:
                    self._name_id(same[0], pid)
                    if boss and same[0].get("boss"):
                        same[0].setdefault("bid", str(pid or "").lower())
                        same[0].pop("resolving", None)
                else:
                    self._add_id(entry, pid, self._clock(), boss=boss)
                self._save()
            logger.info("PRM: 找平台号: deal %d: a short link of hers is a profile: its id kept", int(deal_id))
        except Exception:
            logger.exception("PRM: 找平台号: a short link's id could not be kept")

    def _card_shape(self, msg: dict) -> None:
        """A 小红书-or-not mini program card (appmsg 33 / 36) not recognised as a profile: ONE diagnostic line of its shape
        (``profile_links.card_shape``: no title, name, id nor query value), once a message."""
        if edge_text.msg_type_of(msg) != edge_text.APPMSG_TYPE or edge_text.is_reply(msg):
            return
        special = msg.get("special") if isinstance(msg.get("special"), dict) else {}
        if str(special.get("type") or "") not in edge_text.MINI_KINDS:
            return
        key = str(msg.get("message_id") or "") or str(id(msg))
        if key in self._shapes:
            return
        self._shapes = [*self._shapes, key][-50:]
        logger.info("PRM: 找平台号: a mini program card (kind %s) is no profile the bot knows: %s",
                    str(special.get("type")), profile_links.card_shape(special))

    def _by_link(self, entry: dict, how: dict, candidates: list) -> tuple:
        """``(candidates, how many set aside)``: a search by a name that came from a profile link of hers with an id:
        one 小红书 candidate the link's account → the other 小红书 ones set aside; none of them and every one's UID of the
        id's shape → all set aside (same-name strangers).  Any other search: as they are."""
        if how.get("typed") or not how.get("name"):
            return candidates, 0
        own = set()
        for item in self._link_names(entry, how["name"]):
            own.update(self._item_ids(item))
        xhs = [c for c in candidates if c.get("platform") == "XHS"]
        if not own or not xhs:
            return candidates, 0
        ids = self._link_ids(entry)
        linked = [c for c in xhs if self._linked(c, ids)]
        if not linked and not all(profile_links.XHS_USER_ID.match(str(c.get("uid") or "").strip().lower())
                                  for c in xhs):
            return candidates, 0
        out = [c for c in candidates if c.get("platform") != "XHS" or any(c is x for x in linked)]
        return out, len(candidates) - len(out)

    # ── the sweep (PrmService.tick) ───────────────────────────────────────

    def names(self, deal: dict, party: dict, entry: dict) -> list:
        """The names to search her by, in order, ``[(from, name)]``: (a) the groups linked to her deal by their name
        (``BossGroups.title_names``), (b) her profile links' titles, (c) only without either, her WeChat display name,
        else her 称呼; each usable (``usable_name``) and once.  Before all (6., 2026-12-04): the names of a boss's profile
        links in her group (FROM_BOSS)."""
        out: list = []

        def add(source: str, name) -> None:
            name = usable_name(name)
            if name and all(platforms.find_key(n) != platforms.find_key(name) for _, n in out):
                out.append((source, name))

        for item in entry.get("names") or []:
            if isinstance(item, dict) and item.get("boss") and (item.get("sure") or item.get("named")):
                add(FROM_BOSS, item.get("name"))
        try:
            for name in self._service.boss_groups.title_names(deal["id"]):
                add(FROM_TITLE, name)
        except Exception:
            logger.exception("PRM: 找平台号: the names of deal %d's groups could not be read", deal["id"])
        for item in entry.get("names") or []:              # (review of 0fc1231: a boss's link whose name is not the
            if (isinstance(item, dict) and item.get("boss") and not item.get("sure")   # group's: after the group's)
                    and not item.get("named")):
                add(FROM_BOSS, item.get("name"))
        for item in entry.get("names") or []:
            if isinstance(item, dict) and not item.get("boss"):
                add(FROM_LINK, item.get("name"))
        if not out:
            add(FROM_NAME, entry.get("shown") or party.get("name"))
        return out

    def _due(self, deal_id: str, entry: dict, now: float) -> Optional[dict]:
        """What to look up for this deal now: ``{"searches", "key", "how"}``, or None (nothing: her account known, she
        is not an active creator, no usable name, every name looked up lately)."""
        store = self._service.store
        deal = store.deal(int(deal_id))
        party = store.party(deal["party_id"]) if deal else None
        if not deal or not party or not party.get("active"):
            return None
        if now - float(entry.get("noted") or 0) > NOTED_DAYS * 86400:
            return None
        if self.known(deal, party):
            return None
        looked, retry = entry.get("looked") or {}, entry.get("retry") or {}

        def free(key: str) -> bool:
            return (now - float(looked.get(key) or -AGAIN_SEC) >= AGAIN_SEC
                    and float(retry.get(key) or 0) <= now)

        typed = entry.get("typed") or {}
        for kind in KINDS:
            item = typed.get(kind)
            if not isinstance(item, dict):
                continue
            key = f"{kind}:{str(item.get('no') or '').casefold()}"
            if free(key):
                return {"searches": [{"platform": KIND_PLATFORM[kind], "query": str(item["no"]),
                                      "by": KIND_BY[kind]}], "key": key, "how": {"typed": kind}}
        if typed:
            return None                                # (a number she typed: no search by name)
        # (PRM_ACCOUNT_CARD, 2026-12-03: a number of hers read off a picture is looked up by the number first, and no
        # search by name runs while one is unsettled or a picture of a chat of hers is still being read)
        pictures = self._card_pictures(party)
        if pictures is not None:
            due, hold = self._picture_due(deal, party, entry, pictures, free)
            if due is not None:
                return due
            if hold:
                entry[WAIT] = now
                return None
        # (PRM_ACCOUNT_CARD, 2026-12-02: no new search by name on a platform her card has a usable entry for)
        card = card_use.covered(card_use.entries(self._service, party["id"]) or [])
        wanted = [p for p in platforms.FIND_PLATFORMS if LINK_PLATFORM.get(p) not in card]
        if not wanted:
            return None
        # (6., 2026-12-04: a boss's short profile link still being asked where it goes: its id may settle her account;
        # no search by name meanwhile, RESOLVE_WAIT_SEC at most)
        if any(isinstance(n, dict) and n.get("boss") and n.get("resolving")
               and now - float(n["resolving"]) < RESOLVE_WAIT_SEC for n in entry.get("names") or []):
            entry[WAIT] = now
            return None
        for source, name in self.names(deal, party, entry):
            key = "name:" + platforms.find_key(name) + ("" if len(wanted) == len(platforms.FIND_PLATFORMS)
                                                         else ":" + "+".join(wanted))
            if free(key):
                return {"searches": [{"platform": p, "query": name, "by": "name"} for p in wanted],
                        "key": key, "how": {"from": source, "name": name}}
        return None

    # ── the numbers read off a picture on her card (PRM_ACCOUNT_CARD, 2026-12-03) ──

    def _card_pictures(self, party: dict) -> Optional[list]:
        """None while 达人资料卡 is off (or its reader has no ``picture_ids``: everything as before); else the numbers of
        hers read off a picture nobody settled yet (``AccountCard.picture_ids``), each of a kind it knows."""
        card = card_use.reader(self._service)
        look = getattr(card, "picture_ids", None) if card is not None else None
        if not callable(look):
            return None
        try:
            got = look(party["id"])
        except Exception:
            logger.exception("PRM: 找平台号: the card's numbers off pictures could not be read")
            return []
        return [p for p in got if isinstance(p, dict) and p.get("kind") in CARD_KINDS and str(p.get("value") or "")
                ] if isinstance(got, list) else []

    @staticmethod
    def _card_key(kind: str, value) -> str:
        return f"card:{kind}:{str(value or '').strip().casefold()}"

    def _picture_due(self, deal: dict, party: dict, entry: dict, pictures: list, free: Callable) -> tuple:
        """``(due, hold)``: the look-up of the first number off a picture not looked up lately (by the number; ``how``
        ``{"card", "no", "said"}``), or None; ``hold``: none due, but one is still unsettled (its look-up waits to be
        tried again, its question is open) or a picture of a chat of hers is still being read
        (``PrmService.card_pictures_pending``: a picture not on this PC yet, a group whose catch-up has not run): no
        search by name this round."""
        refused = set(entry.get("no") or [])
        state = self._load()
        questions = self._open_of(state, deal["id"])
        open_nos = {str(q["how"].get("no") or "").casefold() for q in questions if (q.get("how") or {}).get("card")}
        # (an open question of any kind that lists the account of a number off a picture holds the search too)
        open_nos |= {str((q.get("c") or {}).get(f) or "").strip().casefold() for q in questions
                     for f in ("account", "uid")} - {""}
        hold = False
        for p in pictures:
            platform, by, _ = CARD_KINDS[p["kind"]]
            value = str(p["value"]).strip()
            if by == "no" and f"{platform}:{value.casefold()}" in refused:
                continue
            key = self._card_key(p["kind"], value)
            if free(key):
                return {"searches": [{"platform": platform, "query": value, "by": by}], "key": key,
                        "how": {"card": p["kind"], "no": value, "said": str(p.get("said") or "")}}, False
            if not (entry.get("looked") or {}).get(key) or value.casefold() in open_nos:
                hold = True
        pending = getattr(self._service, "card_pictures_pending", None)
        if not hold and callable(pending):
            try:
                hold = bool(pending(party["id"]))
            except Exception:
                logger.exception("PRM: 找平台号: whether her pictures are still being read could not be asked")
        # (读号, 2026-12-04: a line of hers still being read for numbers, or a number it found still waiting for its
        # check in 聚水潭: no search by name meanwhile, the card's READ_HOLD_SEC at most)
        reading = getattr(card_use.reader(self._service), "reading", None)
        if not hold and callable(reading):
            try:
                hold = bool(reading(party["id"]))
            except Exception:
                logger.exception("PRM: 找平台号: whether her lines are still being read could not be asked")
        return None, hold

    def _card_marks(self, party: dict) -> dict:
        """The numbers on her card (PRM_ACCOUNT_CARD), each with what a candidate of a by-name question that has it says
        (SAME_AS_CARD for one read off a picture, with its look-up's key; SAME_AS_CARD_OTHER else, two sayings of one
        platform included: that platform is searched): ``{(platform, by, key): (mark, card key or "")}``, platform XHS /
        DY, by no / uid, key a 号 (case aside) or a UID.  {} while the card is off."""
        marks: dict = {}
        for p in self._card_pictures(party) or []:
            platform, by, _ = CARD_KINDS[p["kind"]]
            marks.setdefault((platform, by, str(p["value"]).strip().casefold()),
                             (SAME_AS_CARD.format(said=str(p.get("said") or "")), self._card_key(p["kind"], p["value"])))
        for e in card_use.entries(self._service, party["id"]) or []:
            platform = "XHS" if e["platform"] == "xhs" else "DY"
            mark = (SAME_AS_CARD_OTHER.format(said=e["from"] or "机器人记着的"), "")
            if e["no"]:
                marks.setdefault((platform, "no", e["no"].casefold()), mark)
            if e["uid"]:
                marks.setdefault((platform, "uid", e["uid"].casefold()), mark)
        return marks

    @staticmethod
    def _mark_of(c: dict, marks: dict) -> tuple:
        """``(mark, card key)`` of a candidate (``_card_marks``), ``("", "")`` for none."""
        platform = c.get("platform")
        return (marks.get((platform, "no", str(c.get("account") or "").strip().casefold()))
                or (marks.get((platform, "uid", str(c.get("uid") or "").strip().casefold())) if c.get("uid") else None)
                or ("", ""))

    def sweep(self, now: Optional[float] = None) -> Optional[int]:
        """One round when due (ROUND_SEC): a job nobody answered in WAIT_SEC cancelled; then, at most one job a GAP_SEC
        and never while one is in flight or after a stop that holds for all (``pause``), one look-up for the first noted
        deal that has one due (``_due``).  Old deals' notes and old questions forgotten.  Returns the job's id when one
        was queued.  Never raises."""
        if not self.on:
            return None
        if self.resolver is not None:                  # (PRM_LINK_RESOLVE: short links the hour held back; no request
            self.resolver.pump()                       # here, only its thread started)
        now = self._clock() if now is None else now
        if self._last and now - self._last < ROUND_SEC:
            return None
        self._last = now
        try:
            self.unplan_all(older=now - PLAN_HOLD_SEC)   # (大脑: links no plan settled in time: kept as ever)
            if not self._service.admin_chat_ok():
                if "admin" not in self._said:
                    self._said.add("admin")
                    logger.info("PRM: 找平台号: there is no admin's own chat to ask (ADMIN_WXID): nothing is looked up")
                return None
            with self._lock:
                state = self._load()
                self._forget(state, now)
                job = state.get("job")
                if job:
                    if now - float(job.get("at") or now) < WAIT_SEC:
                        return None
                    self._service._relay.store.cancel(int(job["id"]), now)
                    self._stopped(state, job, "error", now)
                    state["job"] = None
                    self._save()
                    logger.warning("PRM: 找平台号: job #%s had no answer in %d s; cancelled, tried again later",
                                   job.get("id"), WAIT_SEC)
                    return None
                if now < float(state.get("pause") or 0) or now - float(state.get("queued_at") or 0) < GAP_SEC:
                    return None
                # (大脑, ``look_now``: a deal the plan asked to look up goes first)
                order = sorted(state["deals"].items(), key=lambda kv: (0 if kv[1].get(SOON) else 1,
                                                                       float(kv[1].get("noted") or 0)))
                idle = False
                for deal_id, entry in order:
                    if (not entry.get(SOON) and float(entry.get("idle") or 0) >= float(entry.get("noted") or 0)
                            and now - float(entry["idle"]) < IDLE_SEC):
                        continue                       # (nothing to look up a moment ago, no job of hers since)
                    due = self._due(deal_id, entry, now)
                    entry.pop(SOON, None)
                    if due is not None:
                        entry.pop("idle", None)
                        return self._queue(state, int(deal_id), due, now)
                    if entry.pop(WAIT, None):          # (PRM_ACCOUNT_CARD: a number off a picture holds it: next round)
                        continue
                    entry["idle"] = now
                    idle = True
                if idle:
                    self._save()
        except Exception:
            logger.exception("PRM: 找平台号: the round failed; again in %d s", ROUND_SEC)
        return None

    def look_now(self, deal_id, now: Optional[float] = None) -> bool:
        """大脑 (PRM_PLAN=on, src/prm/plan.py, 2026-12-02): the deciding step says her account is to be found: her deal is
        looked at now, not at its own next occasion: one look-up queued at once when nothing holds it (a job in flight,
        a stop that holds for all, GAP_SEC since the last), else her deal goes first at the next round (``SOON``).  The
        same rules decide what is looked up (``_due``: her account known, no usable name, every name looked up lately:
        nothing).  True when a look-up was queued or will be; False when there is nothing to look up (or the switch is
        off, there is no admin's own chat to ask).  Never raises."""
        if not self.on:
            return False
        now = self._clock() if now is None else now
        try:
            if not self._service.admin_chat_ok():
                return False
            with self._lock:
                state = self._load()
                entry = self._entry(deal_id)
                entry["noted"] = now
                entry.pop("idle", None)
                due = self._due(str(int(deal_id)), entry, now)
                if due is None and entry.pop(WAIT, None):
                    entry[SOON] = now                  # (PRM_ACCOUNT_CARD: held by a number off a picture: next round)
                    self._save()
                    return True
                if due is None:
                    entry.pop(SOON, None)
                    self._save()
                    return False
                if (state.get("job") or now < float(state.get("pause") or 0)
                        or now - float(state.get("queued_at") or 0) < GAP_SEC):
                    entry[SOON] = now
                    self._save()
                    return True
                entry.pop(SOON, None)
                self._queue(state, int(deal_id), due, now)
                return True
        except Exception:
            logger.exception("PRM: 找平台号: deal %s could not be looked up now", deal_id)
            return False

    def wake(self, party_id) -> None:
        """PRM_ACCOUNT_CARD (PrmService ``_card_picture_read``, 2026-12-03): a number of hers was just read off a picture:
        her deal noted here is looked at again at the next round (not rested for IDLE_SEC).  Never raises."""
        if not self.on:
            return
        try:
            deal = self._service.store.deal_of(int(party_id), self._clock())
            with self._lock:
                entry = self._entry(deal["id"], make=False)
                if entry is not None and entry.pop("idle", None) is not None:
                    self._save()
        except Exception:
            logger.exception("PRM: 找平台号: party %s could not be woken", party_id)

    def _forget(self, state: dict, now: float) -> None:
        for key in [k for k, e in state["deals"].items()
                    if now - float(e.get("noted") or 0) > max(AGAIN_SEC, NOTED_DAYS * 86400) * 4
                    and not e.get("asked") and not e.get("no")]:
            del state["deals"][key]
        for key in [k for k, q in state["questions"].items() if now - float(q.get("at") or 0) > QUESTION_DAYS * 86400]:
            del state["questions"][key]

    def _queue(self, state: dict, deal_id: int, due: dict, now: float) -> int:
        job_id = queue_find(self._service._relay, CHAT, due["searches"])
        state["job"] = {"id": int(job_id), "deal": deal_id, "key": due["key"], "how": due["how"],
                        "searches": due["searches"], "at": now}
        state["queued_at"] = now
        self._save()
        logger.info("PRM: 找平台号: job #%d looks deal %d up in 聚水潭 (%s, %d search(es))", job_id, deal_id,
                    "a number she typed" if "typed" in due["how"] else
                    "a number read off a picture" if "card" in due["how"] else f"by name, {due['how']['from']}",
                    len(due["searches"]))
        return int(job_id)

    def _stopped(self, state: dict, job: dict, verdict: str, now: float) -> None:
        entry = self._entry(job["deal"])
        if entry is None:
            return
        entry.setdefault("retry", {})[job["key"]] = now + RETRY_SEC
        if verdict in platforms.FIND_HALTS or verdict == "old_worker":
            state["pause"] = now + RETRY_SEC

    # ── the worker's answer (PrmService.on_result) ────────────────────────

    def on_result(self, job: dict, meta: dict) -> bool:
        """The worker's answer to a look-up: every search answered → looked (AGAIN_SEC); one stopped → tried again after
        RETRY_SEC (one that holds for all pauses every look-up); the candidates not asked about yet → the admin's
        question (``_ask``); nothing found → ``wanted``.  An earlier job's late answer counts for nothing.  The admin's
        line is queued (BossGroups ``owe``, its own lock) once this lock is let go (2026-12-04: a take-over holds that one
        while it reads a group's earlier lines, which come here: never the two the other way round)."""
        status = job["status"]
        if status in ("pending", "running"):
            return True
        if not self.on:
            return True
        now = self._clock()
        owed: list = []
        # (review 2026-12-04 L-k: what ``_taken`` reads of every sample order and the 达人名单 is read here, before the
        # lock, not once a candidate under it)
        others = self._others()
        try:
            return self._on_result(job, now, owed, others)
        finally:
            for key, text in owed:
                self._service.boss_groups.owe(key, text, TAG)

    def _on_result(self, job: dict, now: float, owed: list, others: Optional[dict] = None) -> bool:
        with self._lock:
            state = self._load()
            mine = state.get("job")
            if not mine or int(mine.get("id") or 0) != int(job["id"]):
                return True
            state["job"] = None
            result, verdict = read_find(job, mine["searches"])
            if result is None:
                self._stopped(state, mine, verdict, now)
                self._save()
                logger.warning("PRM: 找平台号: job #%d found nothing (%s); tried again in %d s", job["id"], verdict,
                               RETRY_SEC)
                return True
            stops = [s["stopped"]["verdict"] for s in result["searches"] if s.get("stopped")]
            entry = self._entry(mine["deal"])
            if stops:
                self._stopped(state, mine, next((v for v in stops if v in platforms.FIND_HALTS), stops[0]), now)
            else:
                entry.setdefault("looked", {})[mine["key"]] = now
                entry.get("retry", {}).pop(mine["key"], None)
            candidates = [c for s in result["searches"] for c in s["candidates"]]
            # (主页链接里的编号认号: same-name 小红书 accounts the profile link's id proves to be other people: never asked)
            candidates, aside = self._by_link(entry, mine["how"], candidates)
            if aside:
                logger.info("PRM: 找平台号: job #%d: %d same-name 小红书 account(s) set aside by her profile link's id",
                            job["id"], aside)
            # (6., 2026-12-04: the account a boss's own profile link in her group proves: recorded, one line, no question)
            try:
                auto = self._boss_auto(entry, mine, candidates, others)
            except Exception:
                logger.exception("PRM: 找平台号: job #%d: whether the boss's link proves an account could not be told",
                                 job["id"])
                auto = None
            asked = (self._auto_link(state, mine, auto, now, owed) if auto is not None
                     else self._ask(state, mine, candidates, now, owed))
            if asked:
                entry.pop("wanted", None)              # (a question is open: the admin first, she is not asked meanwhile)
            elif not stops and not mine["how"].get("typed") and not mine["how"].get("card"):
                deal = self._service.store.deal(int(mine["deal"]))
                refused = set(entry.get("no") or [])
                left = [c for c in candidates if self._key(c) not in refused
                        and not (deal and self._taken(c, deal["party_id"], others))]
                # nothing of hers left to ask about (none found, every one refused or another creator's), no question
                # open and no other name of hers still to search: her next draft asks her
                if (not left and not self._open_of(state, mine["deal"])
                        and self._due(str(int(mine["deal"])), entry, now) is None
                        and not entry.pop(WAIT, None)):
                    entry["wanted"] = entry.get("wanted") or now
            self._save()
        logger.info("PRM: 找平台号: job #%d: %d match(es), %d asked about, %s", job["id"], len(candidates), asked,
                    f"stopped ({', '.join(stops)})" if stops else "every search answered")
        return True

    @staticmethod
    def _key(c: dict) -> str:
        return f"{c.get('platform')}:{str(c.get('account') or '').casefold()}"

    def _open_of(self, state: dict, deal_id) -> list:
        return [q for q in state["questions"].values() if q.get("deal") == int(deal_id) and q.get("state") == "open"]

    def _ask(self, state: dict, job: dict, candidates: list, now: float, owed: list) -> int:
        """The candidates worth a question (not asked about before for her, not refused, not linked to another active
        creator nor to her already), at most NOTICE_MAX, each numbered; one line for the admin's chat put on ``owed``
        (``on_result`` queues it once its lock is let go).  Returns how many were asked about."""
        store = self._service.store
        deal = store.deal(int(job["deal"]))
        party = store.party(deal["party_id"]) if deal else None
        if not deal or not party:
            return 0
        entry = self._entry(deal["id"])
        card = bool(job["how"].get("card"))
        # (a number off a picture: asked about even when a by-name question named the same account; never twice)
        seen = set((entry.get("card_asked") if card else entry.get("asked")) or []) | set(entry.get("no") or [])
        fresh = []
        for c in candidates:
            key = self._key(c)
            if key in seen or any(self._key(f) == key for f in fresh):
                continue
            links = store.creator_links(account=c["account"])
            platform = LINK_PLATFORM.get(c["platform"], "")
            if any(l.get("platform") == platform and (l["party_id"] == party["id"] or self._active(l["party_id"]))
                   for l in links):
                continue
            fresh.append(c)
        ids = self._link_ids(entry)
        if ids:                                        # (the account of a profile link of hers first)
            fresh.sort(key=lambda c: not self._linked(c, ids))
        marks = self._card_marks(party) if not card else {}
        if marks:                                      # (PRM_ACCOUNT_CARD: the account a number on her card names first)
            fresh.sort(key=lambda c: not self._mark_of(c, marks)[0])
        fresh = fresh[:NOTICE_MAX]
        if not fresh:
            return 0
        numbers = []
        for c in fresh:
            n = int(state.get("next") or 1)
            state["next"] = n + 1
            numbers.append(n)
            state["questions"][str(n)] = {"deal": deal["id"], "c": c, "state": "open", "at": now,
                                          "first": None, "how": job["how"],
                                          **({"link": True} if self._linked(c, ids) else {})}
        for n in numbers:
            state["questions"][str(n)]["first"] = numbers[0]
        entry["asked"] = [*(entry.get("asked") or []), *(self._key(c) for c in fresh)][-200:]
        dropped: list = []
        # (a number off a picture this by-name question names already: asked here, never asked about again on its own)
        keys = [self._mark_of(c, marks)[1] for c in fresh if marks]
        for key in [k for k in keys if k]:
            entry.setdefault("looked", {})[key] = now
            entry["card_asked"] = [*(entry.get("card_asked") or []),
                                   *(self._key(c) for c in fresh if self._mark_of(c, marks)[1] == key)][-200:]
        if card:
            entry["card_asked"] = [*(entry.get("card_asked") or []), *(self._key(c) for c in fresh)][-200:]
            # (a by-name question of hers still open: the number off the picture takes it over)
            for key, q in sorted(state["questions"].items(), key=lambda kv: int(kv[0])):
                if (q.get("deal") == deal["id"] and q.get("state") == "open" and int(key) not in numbers
                        and not (q.get("how") or {}).get("typed") and not (q.get("how") or {}).get("card")):
                    q["state"] = DROPPED
                    dropped.append(int(key))
        owed.append((f"account_find:{numbers[0]}", self.ask_text(
            deal, party, job["how"], list(zip(numbers, fresh)), marks=marks, dropped=dropped)))
        if dropped:
            logger.info("PRM: 找平台号: deal %d: %d by-name question(s) taken over by a number off a picture", deal["id"],
                        len(dropped))
        return len(fresh)

    def _boss_auto(self, entry: dict, job: dict, candidates: list, others: Optional[dict] = None) -> Optional[dict]:
        """(under ``_lock``; 6.) The candidate a boss's own profile link in her group proves to be hers, or None: the
        search was by a name of a ``sure`` boss's link (his card, its name the group's name for her) that has its id
        (``bid``), and exactly one 小红书 candidate's UID is that id; it is not refused nor another active creator's, and
        her account is not known yet."""
        how = job.get("how") or {}
        if how.get("typed") or how.get("card") or not how.get("name"):
            return None
        items = self._link_names(entry, how["name"])
        ids = {str(i.get("bid") or "").lower() for i in items if i.get("boss") and i.get("sure") and i.get("bid")}
        hits = [c for c in candidates if self._linked(c, ids)]
        if len(hits) != 1 or not str(hits[0].get("account") or "").strip():
            return None
        # (review of 0fc1231: an id of that name that is not the boss's (her own card's, another card of his) is other
        # evidence: never recorded by itself, asked instead)
        if any(set(self._item_ids(i)) - ids for i in items):
            return None
        if str(hits[0].get("uid") or "").lower() in set(entry.get("no_uids") or []):
            return None
        c = hits[0]
        store = self._service.store
        deal = store.deal(int(job["deal"]))
        party = store.party(deal["party_id"]) if deal else None
        if not deal or not party or not party.get("active") or self._key(c) in set(entry.get("no") or []):
            return None
        if self._taken(c, party["id"], others) or self.known(deal, party):
            return None
        return c

    def _auto_link(self, state: dict, job: dict, c: dict, now: float, owed: list) -> int:
        """(under ``_lock``; 6.) The account ``_boss_auto`` found recorded on her deal without a question: a creator link
        (BOSS_SOURCE, the UID 聚水潭 gave), an EVENT (``auto``, tails only), an answered question of its own (「不是这个号
        N」 takes it off: ``admin_no``), the admin told one line (AUTO_TEXT).  Returns 1."""
        store = self._service.store
        deal = store.deal(int(job["deal"]))
        party = store.party(deal["party_id"])
        entry = self._entry(deal["id"])
        n = int(state.get("next") or 1)
        # (review of 0fc1231, L6: the admin's line is made first: nothing is recorded without it and its undo number)
        name = self._service.wechat_review.shown(str(job["how"].get("name") or ""), party, deal["id"])
        text = AUTO_TEXT.format(who=self._who(deal, party), no=tail(c["account"]), uid=tail(c.get("uid")), name=name, n=n)
        state["next"] = n + 1
        state["questions"][str(n)] = {"deal": deal["id"], "c": c, "state": "yes", "at": now, "answered_at": now,
                                      "first": n, "how": job["how"], "link": True, "auto": True}
        entry["asked"] = [*(entry.get("asked") or []), self._key(c)][-200:]
        store.add_creator_link(party["id"], c["account"], platform="xhs", uid=c.get("uid") or "",
                               uid_source=UID_SOURCE if c.get("uid") else "", nickname=c.get("nickname") or "",
                               source=BOSS_SOURCE, confirmed_by="system", now=now)
        store.add_event(deal["id"], party["id"], EVENT,
                        {"platform": "xhs", "tail": tail(c["account"]), "uid_tail": tail(c.get("uid")),
                         "question": n, "from": str(job["how"].get("from") or ""), "link": True, "boss_link": True,
                         "auto": True}, actor="system", now=now)
        entry.pop("wanted", None)
        entry.pop("typed", None)
        owed.append((f"account_find:{n}", text))
        logger.info("PRM: 找平台号: deal %d: %s recorded by the boss's own profile link in her group (question %d)",
                    deal["id"], tail(c["account"]), n)
        return 1

    def _active(self, party_id) -> bool:
        party = self._service.store.party(int(party_id))
        return bool(party and party.get("active"))

    def _others(self) -> dict:
        """What ``_taken`` reads besides the links and the card's rows (review 2026-12-04 L-k: read once, outside the
        lock): ``{"rows": the 达人名单, "orders": [(party id, platform, {account, …})]}`` of the bot's sample orders."""
        store = self._service.store
        directory = getattr(self._service, "creator_directory", None)
        try:
            rows = list(directory() or []) if directory is not None else []
        except Exception:
            logger.exception("PRM: 找平台号: the creator list could not be read")
            rows = []
        orders = []
        for order in store.sample_orders():
            packet = store.packet(int(order["packet_id"])) if order.get("packet_id") else None
            data = (packet or {}).get("platform") or {}
            action, created = data.get("action") or {}, (data.get("execution") or {}).get("created") or {}
            orders.append((int(order["party_id"]), str(action.get("creator_platform") or ""),
                           {str(created.get("creator_account") or "").casefold(),
                            str(action.get("creator_account") or "").casefold()} - {""}))
        return {"rows": rows, "orders": orders}

    def _taken(self, c: dict, party_id, others: Optional[dict] = None) -> bool:
        """Is this candidate's account another active creator's (never asked about for her: ``_ask``; never recorded
        for her: ``_boss_auto``): linked to her, on her card checked or confirmed (达人资料卡: her sample orders in
        聚水潭 too), her row of the 达人名单, her verified sample order (review of 0fc1231: the links only before)?
        ``others``: ``_others`` read before (L-k), else read now."""
        store = self._service.store
        platform = LINK_PLATFORM.get(c.get("platform"), "")
        account = str(c.get("account") or "").strip()
        if any(l.get("platform") == platform and l["party_id"] != int(party_id) and self._active(l["party_id"])
               for l in store.creator_links(account=account)):
            return True
        if not account:
            return False
        kind = "xhs_no" if platform == "xhs" else "dy_no"
        if any(int(f["party_id"]) != int(party_id) and self._active(f["party_id"])
               for f in store.facts(kind=kind, value=account, states=("checked", "confirmed"))):
            return True
        others = self._others() if others is None else others
        for row in others["rows"]:
            if (isinstance(row, dict) and str(row.get("platform") or "").strip().upper() == c.get("platform")
                    and str(row.get("platform_no") or "").strip().casefold() == account.casefold()):
                other = store.party_by_wxid(str(row.get("wxid") or ""))
                if other is not None and int(other["id"]) != int(party_id) and other.get("active"):
                    return True
        for pid, where, accounts in others["orders"]:
            if (pid != int(party_id) and where == platform and account.casefold() in accounts
                    and self._active(pid)):
                return True
        return False

    # ── what the admin's chat is told ─────────────────────────────────────

    def _who(self, deal: dict, party: dict) -> str:
        svc = self._service
        name = svc.wechat_review.creator_name(party, deal["id"])
        groups = [r for r in svc.store.boss_groups(("linked",), deal_id=deal["id"]) if str(r.get("name") or "").strip()]
        if groups:
            group = svc.wechat_review.shown(" ".join(str(groups[0]["name"]).split())[:40], party, deal["id"])
            return f"{name}（群「{group}」）"
        return name

    def ask_text(self, deal: dict, party: dict, how: dict, numbered: list, *, marks: Optional[dict] = None,
                 dropped: tuple = ()) -> str:
        """The question (``service.notice_lines``): who she is (her 称呼 as the admin's chat shows it, the group linked
        to her deal), what was searched, the candidates, one line an answer.  PRM_ACCOUNT_CARD: a number read off a
        picture says whose picture it was (HEAD_CARD) and which by-name questions it took over (``dropped``,
        DROPPED_LINE); a candidate of a by-name question whose account is on her card says so (``marks``)."""
        from .service import notice_lines               # (the service imports this module)
        who = self._who(deal, party)

        def line(n: int, c: dict) -> str:
            return candidate_line(n, c) + (self._mark_of(c, marks)[0] if marks else "")

        points = [line(n, c) for n, c in numbered]
        first = numbered[0][0]
        nums = " ".join(str(n) for n, _ in numbered)
        entry = self._entry(deal["id"], make=False) or {}
        if how.get("card"):
            label = CARD_KINDS.get(how["card"], ("", "", "平台号"))[2]
            head = (HEAD_CARD if len(numbered) == 1 else HEAD_CARD_MANY).format(
                who=who, said=str(how.get("said") or ""), label=label, tail=tail(how.get("no")), n=len(numbered))
            if len(numbered) == 1:
                answers = (YES_ONE.format(n=first), NO_ONE.format(n=first))
            else:
                answers = (YES_MANY.format(n=first), NO_MANY.format(nums=nums))
            gone = DROPPED_LINE.format(nums="、".join(str(n) for n in dropped)) if dropped else ""
            return notice_lines(head, points, (*answers, gone, FANS_NOTE))
        if how.get("typed"):
            kind = how["typed"]
            typed = (entry.get("typed") or {}).get(kind) or {}
            head = HEAD_TYPED.format(who=who, label=KIND_LABELS.get(kind, "平台号"), tail=tail(typed.get("no")))
            shared, linked, by_boss, boss_ids = False, [], False, set()
        else:
            name = self._service.wechat_review.shown(str(how.get("name") or ""), party, deal["id"])
            said = {FROM_TITLE: f"按群名里她的名字「{name}」", FROM_LINK: f"按她分享的主页的名字「{name}」",
                    FROM_BOSS: f"按老板在群里发的主页的名字「{name}」"}.get(how.get("from"), f"按她的微信名「{name}」")
            head = (HEAD_ONE if len(numbered) == 1 else HEAD_MANY).format(who=who, how=said, n=len(numbered))
            # (主页链接里的编号认号: the name came from a profile link she shared; the account of one of her links.  6.: or
            # from a boss's link in her group: his, so never 「她介绍的别的达人」)
            items = self._link_names(entry, how.get("name"))
            # (review of 0fc1231: the boss's wording only for his ``sure`` card; a card of his of another name may be
            # another creator he recommends: the 「别的达人」 answer stays)
            by_boss = any(i.get("boss") and (i.get("sure") or i.get("named")) for i in items)
            shared = not by_boss and (how.get("from") in (FROM_LINK, FROM_BOSS) or bool(items))
            ids = self._link_ids(entry)
            boss_ids = self._boss_ids(entry, sure=True)
            unsure_ids = self._boss_ids(entry) - boss_ids
            linked = [(n, c) for n, c in numbered if self._linked(c, ids)]
        these = "这个号" if len(numbered) == 1 else "这几个号"
        if linked:
            others = [(n, c) for n, c in numbered if all(n != m for m, _ in linked)]
            this = "这个号" if len(linked) == 1 else f"这 {len(linked)} 个号"
            boss = bool(boss_ids) and all(self._linked(c, boss_ids) for _, c in linked)
            unsure = not boss and bool(unsure_ids) and all(self._linked(c, unsure_ids) for _, c in linked)
            if unsure:
                uids = {str(c.get("uid") or "").strip().lower() for _, c in linked}
                card = next((str(i.get("name") or "") for i in entry.get("names") or [] if isinstance(i, dict)
                             and i.get("boss") and str(i.get("bid") or "").lower() in uids), "")
                head = HEAD_BOSS_UNSURE.format(who=who, this=this,
                                               name=self._service.wechat_review.shown(card, party, deal["id"]))
            elif boss and by_boss:
                head = HEAD_BOSS_LINK.format(who=who, name=name, this=this)
            elif boss:
                head = HEAD_BOSS_LINK_OTHER.format(who=who, how=said, n=len(numbered), this=this)
            elif shared:
                head = HEAD_LINK.format(who=who, name=name, this=this)
            else:
                head = HEAD_LINK_OTHER.format(who=who, how=said, n=len(numbered), this=this)
            text = notice_lines(head, [line(n, c) for n, c in linked])
            if others:
                platforms_of = {c.get("platform") for _, c in others}
                label = f"{PLATFORM_LABELS.get(platforms_of.pop(), '')}号" if len(platforms_of) == 1 else "号"
                text += "\n" + notice_lines(OTHERS_HEAD.format(label=label, n=len(others)),
                                            [line(n, c) for n, c in others])
            yes, no = ((YES_BOSS_LINK, NO_BOSS_LINK) if boss else (YES_LINK, NO_BOSS_OTHER) if unsure
                       else (YES_LINK, NO_LINK))
            return text + "\n" + notice_lines(yes.format(n=linked[0][0]),
                                              answers=(no.format(nums=nums, these=these), FANS_NOTE))
        if len(numbered) == 1:
            answers = ((YES_ONE_SHARED, NO_ONE_SHARED) if shared else (YES_ONE, NO_ONE))
            answers = (answers[0].format(n=first), answers[1].format(n=first))
        else:
            answers = ((YES_MANY_SHARED, NO_MANY_SHARED) if shared else (YES_MANY, NO_MANY))
            answers = (answers[0].format(n=first), answers[1].format(nums=nums))
        return notice_lines(head, points, (*answers, FANS_NOTE))

    # ── the admin's answers (src/admin.py ``_command``) ───────────────────

    def admin_command(self, text, msg: Optional[dict] = None) -> Optional[Callable[[], str]]:
        """The command ``text`` is (``run()`` answers it), or None (it goes on as it is): only typed text in the admin's
        own one-to-one chat, written lately, runs one (a voice message or a quote is told to type it, an old line that
        it was too old; anybody else's: nothing); without ``msg`` (the relay asking whether a line is a command) only the
        words count."""
        if not self.on:
            return None
        from .admin_commands import message_age, message_how
        how = message_how(msg, self._admin, self._service.store)
        if how is None:
            return None
        content = str(text or "")
        if how == "voice":
            heard = _VOICE.match(content.strip())
            content = heard.group(1).strip().rstrip("。.！!，,、 ") if heard else content
        typed = parse(content)
        if typed is None:
            return None
        verb, numbers, more = typed
        example = f"{verb} {' '.join(str(n) for n in numbers)}"
        age = message_age(msg, self._clock(), getattr(self._service, "_local", None))
        if age is not None:
            logger.info("PRM: 找平台号: an answer read %.0f s after it was written; not acted on", age)
            return lambda: TOO_OLD_TEXT.format(example=example, minutes=max(1, int(round(age / 60))))
        if how:
            template = {"voice": VOICE_TEXT, "quote": QUOTE_TEXT}.get(how, OTHER_TEXT)
            return lambda: template.format(example=example)
        if more:
            return lambda: MORE_TEXT
        if verb == YES and len(numbers) != 1:
            return lambda: ONE_YES_TEXT
        return lambda: self._run(lambda: self.admin_yes(numbers[0]) if verb == YES else self.admin_no(numbers))

    def _run(self, fn: Callable[[], str]) -> str:
        try:
            with self._lock:
                return fn()
        except Exception:
            logger.exception("PRM: 找平台号: the admin's answer failed")
            return ERROR_TEXT

    def _question(self, n: int) -> tuple:
        """``(question, deal, party)`` of a number, or Nones."""
        q = self._load()["questions"].get(str(int(n)))
        if not q:
            return None, None, None
        store = self._service.store
        deal = store.deal(int(q.get("deal") or 0))
        party = store.party(deal["party_id"]) if deal else None
        return q, deal, party

    def admin_yes(self, n: int) -> str:
        """「是这个号 N」: the candidate is her account: ``creator_links`` (SOURCE, the admin), the deal's EVENT, ``typed`` /
        ``wanted`` dropped."""
        q, deal, party = self._question(n)
        if q is None or deal is None or party is None:
            return f"没有编号 {n} 的平台号问题（过了 {QUESTION_DAYS} 天的也不在了）"
        c = q["c"]
        label = f"{PLATFORM_LABELS.get(c['platform'], '')}号 {tail(c['account'])}" + (
            f"（UID {tail(c['uid'])}）" if c.get("uid") else "")
        name = self._service.wechat_review.creator_name(party, deal["id"])
        if q.get("state") == "yes":
            return f"{n} 已经记到{name}的合作单上了"
        if not party.get("active"):
            return f"没记：达人「{name}」已经停用了"
        store = self._service.store
        platform = LINK_PLATFORM.get(c["platform"], "dy")
        others = [l for l in store.creator_links(account=c["account"])
                  if l.get("platform") == platform and l["party_id"] != party["id"] and self._active(l["party_id"])]
        if others:
            owner = store.party(others[0]["party_id"]) or {}
            return (f"没记：{label} 已经关联在达人「{self._service.wechat_review.creator_name(owner)}」上了："
                    "要改请到控制台")
        now = self._clock()
        store.add_creator_link(party["id"], c["account"], platform=platform, uid=c.get("uid") or "",
                               uid_source=UID_SOURCE if c.get("uid") else "", nickname=c.get("nickname") or "",
                               source=SOURCE, confirmed_by=ACTOR, now=now)
        store.add_event(deal["id"], party["id"], EVENT,
                        {"platform": platform, "tail": tail(c["account"]), "uid_tail": tail(c.get("uid")),
                         "question": int(n), "typed": bool(q["how"].get("typed")),
                         "from": str(q["how"].get("from") or ""), **({"link": True} if q.get("link") else {}),
                         **({"card": True} if q["how"].get("card") else {})},
                        actor=ACTOR, now=now)
        q["state"], q["answered_at"] = "yes", now
        entry = self._entry(deal["id"])
        entry.pop("wanted", None)
        entry.pop("typed", None)
        no = set(entry.get("no") or [])
        no.discard(self._key(c))
        entry["no"] = sorted(no)
        self._save()
        if platform == "dy":
            from .service import creator_ids_notice      # (her sample order's 抖音号 another one: the deal says so)
            creator_ids_notice(store, deal["id"], now)
        logger.info("PRM: 找平台号: question %d: the admin says %s is hers; linked to deal %d", n, tail(c["account"]),
                    deal["id"])
        return f"好的，记到{name}的合作单上了：{label}。以后起草、建寄样单、口令都用这个号"

    def admin_no(self, numbers: list) -> str:
        """「不是这个号 N …」: each candidate remembered as not hers (never asked again); one she typed is no longer told.
        One a boss's profile link recorded without a question (6., ``auto``) is taken off her deal again (UNDO_EVENT).
        第四次复查 2026-12-05 (M4): every refusal takes off the links the bot's own flows made of that account
        (``refuse_account``: 「任务 T 1」's, an earlier 「是这个号」's, a boss link's) and, the card on, rejects her card's
        rows of it; his own earlier 「是这个号 N」 to the same question is undone the same way (the newer word wins)."""
        state = self._load()
        store = self._service.store
        card = card_use.reader(self._service) is not None
        missing, done, undone, whose = [], [], [], []
        for n in numbers:
            q, deal, party = self._question(n)
            if q is None or deal is None:
                missing.append(str(n))
                continue
            if q.get("state") == "yes" and q.get("auto") and party is not None:
                self._undo(q, deal, party, int(n))
                undone.append(str(n))
            elif q.get("state") == "yes":
                # (第四次复查 2026-12-05 M4: his 「是这个号」 then 「不是这个号」: the newer word wins, the link goes)
                undone.append(str(n))
            if str(n) in undone and party is not None:  # (closing review: whose deal lost an account, said back)
                name = self._service.wechat_review.shown(str(party.get("name") or ""), party, deal["id"])
                if name and name not in whose:
                    whose.append(name)
            entry = self._entry(deal["id"])
            key = self._key(q["c"])
            entry["no"] = sorted(set(entry.get("no") or []) | {key})
            uid = str(q["c"].get("uid") or "").strip().lower()
            if uid:                                    # (review of 0fc1231: its UID too, a boss's link's id is no proof)
                entry["no_uids"] = sorted(set(entry.get("no_uids") or []) | {uid})[-200:]
            # (review 2026-12-05 M4: when, so a 「任务 T …」 answer older than this refusal never undoes it; the fourth
            # review: in the store's own order too, ``no_seq``, and the links the bot made of it go: ``refuse_account``)
            seq = 0
            if party is not None:
                seq, _ = refuse_account(store, party["id"], platform=LINK_PLATFORM.get(q["c"].get("platform"), "dy"),
                                        account=str(q["c"].get("account") or ""), uid=uid, how="find",
                                        now=self._clock(), card=card)
            at, seqs = dict(entry.get("no_at") or {}), dict(entry.get("no_seq") or {})
            at[key.casefold()] = self._clock()
            seqs[key.casefold()] = seq
            if uid:
                at["uid:" + uid] = self._clock()
                seqs["uid:" + uid] = seq
            entry["no_at"] = dict(sorted(at.items(), key=lambda kv: float(kv[1] or 0))[-300:])
            entry["no_seq"] = {k: v for k, v in seqs.items() if k in entry["no_at"]}
            kind = q["how"].get("typed")
            if kind and str(((entry.get("typed") or {}).get(kind) or {}).get("no") or "").casefold() == str(
                    q["c"]["account"] if kind != "uid" else q["c"].get("uid")).casefold():
                (entry.get("typed") or {}).pop(kind, None)
                if not entry.get("typed"):
                    entry.pop("typed", None)
            q["state"], q["answered_at"] = "no", self._clock()
            if str(n) not in undone:
                done.append(str(n))
            siblings = [x for x in state["questions"].values() if x.get("first") == q.get("first")]
            if q["how"].get("card"):
                # (PRM_ACCOUNT_CARD: the number off the picture names nobody of hers: off her card, no by-name hold)
                if party is not None and all(x.get("state") == "no" for x in siblings):
                    refuse = getattr(card_use.reader(self._service), "refuse", None)
                    if callable(refuse):
                        refuse(party["id"], q["how"]["card"], q["how"].get("no"))
                continue
            if (not q["how"].get("typed") and siblings and all(x.get("state") == "no" for x in siblings)
                    and party is not None and not self.known(deal, party)):
                entry["wanted"] = entry.get("wanted") or self._clock()
        self._save()
        bits = []
        if done:
            bits.append(f"好的：{'、'.join(done)} 不是她的号，以后不再问" + ("这个号" if len(done) == 1 else "这几个号"))
        if undone:                                     # (6.: recorded by a boss's link, taken off again)
            bits.append(("" if done else "好的：") + UNDONE_TEXT.format(nums="、".join(undone))
                        + ("这个号" if len(undone) == 1 else "这几个号")
                        + (f"（去掉的是 {'、'.join(whose)} 的）" if whose else ""))
        if missing:
            bits.append(f"没有编号 {'、'.join(missing)} 的平台号问题")
        if done or undone:
            logger.info("PRM: 找平台号: %d candidate(s) are not hers (the admin), %d of them taken off her deal",
                        len(done) + len(undone), len(undone))
        return "；".join(bits)

    def _undo(self, q: dict, deal: dict, party: dict, n: int) -> None:
        """(under ``_lock``; 6.) 「不是这个号 N」 to an account a boss's profile link recorded without a question: its
        creator link (BOSS_SOURCE only: one a person made since stays) deleted, UNDO_EVENT (tails only)."""
        c = q["c"]
        store = self._service.store
        gone = False
        for link in store.creator_links(party["id"], account=c["account"]):
            if link.get("platform") == "xhs" and link.get("source") == BOSS_SOURCE:
                gone = store.delete_creator_link(party["id"], link["account"], platform="xhs") or gone
        store.add_event(deal["id"], party["id"], UNDO_EVENT,
                        {"platform": "xhs", "tail": tail(c["account"]), "question": int(n), "removed": bool(gone)},
                        actor=ACTOR, now=self._clock())
        logger.info("PRM: 找平台号: question %d: the admin says %s is not hers; %s", n, tail(c["account"]),
                    "taken off her deal" if gone else "no such link any more")

    # ── 「做事」这一段 (PRM_TASKS, src/prm/tasks.py): one question about her account, not two ──

    def busy(self, deal_id) -> bool:
        """Is a question about her account open here, or a look-up of hers in flight?  A task then waits for it instead
        of asking its own (its answer is a known account at the task's next round)."""
        if not self.on:
            return False
        with self._lock:
            state = self._load()
            job = state.get("job") or {}
            return bool(self._open_of(state, deal_id)) or int(job.get("deal") or 0) == int(deal_id)

    def boss_links(self, deal_id) -> list:
        """「做事」's preparation (src/prm/tasks.py ``_prepare_meta``, 6.): the profile links a boss posted in her group,
        whatever the task's window of lines: ``[{"name", "ids"}]`` (a name ""-less one: ids only), each id of his link
        (``bid``; an id without a name), the newest NAMES_KEPT.  [] when off or none."""
        if not self.on:
            return []
        with self._lock:
            entry = self._entry(deal_id, make=False) or {}
            refused = set(entry.get("no_uids") or [])
            out = []
            for item in entry.get("names") or []:
                if isinstance(item, dict) and item.get("boss") and usable_name(item.get("name")):
                    bid = str(item.get("bid") or "").lower()
                    # (review of 0fc1231: ``sure`` says whether his id may prove her account in the worker; an id whose
                    # account the admin refused, or took off again, is left out; her own evidence for the name too)
                    sure = bool(item.get("sure")) and not set(self._item_ids(item)) - {bid}
                    out.append({"name": usable_name(item.get("name")),
                                "ids": [bid] if profile_links.XHS_USER_ID.match(bid) and bid not in refused else [],
                                **({"sure": True} if sure else {})})
            for item in entry.get("ids") or []:
                pid = str(item.get("id") or "").lower() if isinstance(item, dict) and item.get("boss") else ""
                if profile_links.XHS_USER_ID.match(pid) and pid not in refused:
                    out.append({"name": "", "ids": [pid]})
            return out[-NAMES_KEPT:]

    def refused(self, deal_id) -> dict:
        """「做事」's preparation (review of 0fc1231): the accounts the admin said are not hers here (「不是这个号 N」, an
        account a boss's link recorded and taken off again), ``{"keys": ["XHS:<号>", …], "uids": [...]}``: the worker never
        takes one of them; {} when off or none."""
        if not self.on:
            return {}
        with self._lock:
            entry = self._entry(deal_id, make=False) or {}
            keys, uids = list(entry.get("no") or [])[-100:], list(entry.get("no_uids") or [])[-100:]
        return {k: v for k, v in (("keys", keys), ("uids", uids)) if v}

    def unrefuse(self, deal_id, account: dict) -> bool:
        """The admin gave this account himself (「任务 T 小红书 号码」, checked in 聚水潭; review 2026-12-04 L-a): an earlier
        「不是这个号」 of it here goes (its key, its UID).  Whether one went.  Nothing while off."""
        if not self.on or not isinstance(account, dict):
            return False
        key = self._key({"platform": account.get("platform"), "account": account.get("account")})
        uid = str(account.get("uid") or "").strip().lower()
        with self._lock:
            entry = self._entry(deal_id, make=False)
            if not entry:
                return False
            no, uids = list(entry.get("no") or []), list(entry.get("no_uids") or [])
            entry["no"] = [k for k in no if str(k).casefold() != key.casefold()]
            entry["no_uids"] = [u for u in uids if not uid or str(u).lower() != uid]
            changed = (len(entry["no"]), len(entry["no_uids"])) != (len(no), len(uids))
            for field in ("no_at", "no_seq"):
                if changed and isinstance(entry.get(field), dict):
                    entry[field] = {k: v for k, v in entry[field].items()
                                    if k != key.casefold() and (not uid or k != "uid:" + uid)}
            if changed:
                self._save()
        if changed:
            logger.info("PRM: 找平台号: deal %s: an account refused before is the admin's own answer now: no longer refused",
                        deal_id)
        return changed

    def note_asked(self, deal_id, candidates: list) -> None:
        """The candidates a task asked the admin about (``tasks.Tasks._gap_text``): never asked about here again."""
        if not self.on:
            return
        with self._lock:
            entry = self._entry(deal_id)
            keys = [self._key(c) for c in candidates if isinstance(c, dict) and c.get("account")]
            entry["asked"] = [*(entry.get("asked") or []), *(k for k in keys if k not in (entry.get("asked") or []))
                              ][-200:]
            self._save()

    # ── clean-up, status ──────────────────────────────────────────────────

    def purge(self, deal_id: int) -> int:
        """8.2 clean-up of a deal: what is kept of her here (names, typed accounts, questions: their nicknames).
        Returns how many were dropped."""
        if not self._service.store.meta_value(STATE):
            return 0
        with self._lock:
            state = self._load()
            dropped = int(state["deals"].pop(str(int(deal_id)), None) is not None)
            for key in [k for k, q in state["questions"].items() if q.get("deal") == int(deal_id)]:
                del state["questions"][key]
                dropped += 1
            if dropped:
                self._save()
        return dropped

    def status(self) -> dict:
        """``{"on", "job", "pause", "questions": {n: state}}`` (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {"questions": {}, "job": None, "pause": 0}
            return {"on": self.on, "job": (state.get("job") or {}).get("id"), "pause": state.get("pause") or 0,
                    "questions": {int(k): q.get("state") for k, q in state["questions"].items()}}
