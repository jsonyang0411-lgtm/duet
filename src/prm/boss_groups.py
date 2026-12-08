"""老板拉的群 (PRM_BOSS_GROUPS, default off; 2026-10-31, the user: 「老板那边也有一点人是已经加了微信的，然后老板想把他和达人还有
我们这边也拉个群，让我们来负责和达人对接」, 「全自动接手」, 「起草后人审再发到群里，像之前的加个自动模式」).

Some creators are the boss's WeChat friends, not ours.  He makes a small group: himself (a name of PRM_GROUP_WITH), the
creator and this account; from then on we handle her.  The scan (``sweep``, every BOSS_SCAN_SEC on PRM's sender thread)
asks the WeChat backend for the group chats it does not know (``boss_groups``: neither in the baseline its first run
kept, prm_meta ``boss_groups_baseline``, nor found before, nor looked at twice already with no boss in them or too many
members) that have a boss among their members and at most PRM_BOSS_GROUP_MAX members; one whose lines or members could
not be read now (``{"chat", "unreadable": True}``) is asked for again at the next scan, never taken for one without a
boss.  Is a group new for us (``_judge``: WeChat's times against the baseline's, ``BASELINE_AT``, kept on WeChat's clock,
the backend's ``wechat_now`` then; never this PC's clock)?  Certainly new only when WeChat's line that we were added
(``joined_at``) is at most NEW_MARGIN_SEC older than the baseline; begun for us more than OLD_SEC before it: kept
``ignored`` (「不是新拉的群」); no line in it yet: ``waiting`` (the backend hands it back at each scan until its lines are
there); any other (no line that we were added: an old group whose chat was deleted with its history comes back looking
new) waits for a person (``pending``, 「拿不准是不是新拉的群」).  Her ``candidates`` are the members but us, the bosses (by
wxid, and anyone named like one), the admin and the cc users:

- exactly one, the group certainly new and every boss name known: the bot takes over (``take_over``);
- one otherwise, or two or more: ``pending``: the console asks which member she is (``pick``; 「这个群不是达人」 is
  ``ignore``);
- none: ``waiting``: its members are read again each scan for BOSS_WAIT_DAYS (one comes in: as above), then it is
  ``ignored``.

A name of PRM_GROUP_WITH that is no one contact's (none, or two: ``contact_ids``) stops every automatic takeover: the
console warns which name (``warning``; ``why_not`` only says why the scan cannot run at all), and the groups found wait
for its 「是她」 (``pending``).  A deal's own 三方群 (「拉三方群」 makes her, the boss and us a group too) is never one: every
deal's ``three_party.chat`` goes into the baseline, and a group whose one candidate has a 三方群 made or unsure (「建好了」
by hand too: no group id kept) is kept ``ignored``; while 「拉三方群」 makes one for her (a 「先试一下」 makes nothing: it does
not count) the group waits and is looked at again once it is done (``waiting``); the takeover checks again right before
it links the group, under the lock 「拉三方群」 starts one under (ThreeParty ``guard``).

Taking over: she is registered (her note 「老板介绍（老板拉的群：<群名>）」) unless she is an active creator already; the group
is linked to her deal (``deals.three_party`` ``{"state": "created", "by": "boss", "chat", "name", ...}``: the 三方群 block
shows it, the Mac hears a group is made; a deal with a group made, being made or unsure keeps it when an operator picks
her, and the record says so); the backend reads the group from then on (``watch_group``: its lines from shortly before it
was found, or from its oldest line, reach the route once, the boss's introduction too); the lines the bot's message
store kept of it before (a group WECHAT_GROUPS read: the route stored them and said nothing) are handed on once
(``_replay``); once the backend says its catch-up ran (``watch_caught_up``; one that cannot say: OPENING_WAIT_SEC after
the takeover) one draft job asks for our first line in the group, the boss's introduction in its context, unless her own
words made a reply job already (PrmService ``_group_opening``: it always waits for a person; her own line in the group
outdates it).  A creator an operator stopped (停用) is never taken over by the scan: the console asks.  The scan also
reads a linked group's members: the deal says so when she is gone.  「群已经不在了」 on her deal (``gone``): the group is
not read any more, her lines there are silent again.  After a restart a linked group is read again from the second after
its last line handled, ours included (``_since``).

接手任何合作群 (2026-11-09, src/prm/group_link.py): an operator links any group to a creator by hand, from the admin's
WeChat chat (「接群」) or the console's 「是她」 on the open question (``offer``: who in it may be her; OFFER_SEC).  Such a
group (``manual``) is linked whatever PRM_BOSS_GROUPS says (that switch only rules the scan; with it off, only the groups
linked by hand are read and drafted in): ``link`` registers her unless she is a creator already (her note
「手动接的群（<群名>）」), links the group to her deal (``_link``: her own 三方群 that 「拉三方群」 made, read only till then,
is drafted in from now on, its ``by`` ``manual``; a group with a boss of PRM_GROUP_WITH in it becomes her 三方群 the same
way; one without a boss is no 三方群, kb 第 0.5 节: the console lists it with her deal), and has what was said there lately
read once (``catch_up``, PrmService._link_catch_up: context for her next job, ours and hers too; one draft when she waits
for an answer) before the watch starts after it.  No 开场白.  The other members may be her 商务, the brand's people,
anyone: their lines are context only, as the boss's are; a job of such a group says so (``job_group``: ``manual``, how
many ``others``, a boss only when one of PRM_GROUP_WITH is in it).  「不接群」, 「不接了」 (``stop``) or 「群已经不在了」
ends it as ``gone`` does.

What the bot starts itself for her (a shipping notice, a 专属佣金 step, a 开场白 from the console) goes to her private chat
when she has one (she wrote there, or the backend's quiet ``has_private_chat`` says it is there: ``knows_private``),
else to a linked group she is still in, else nowhere (PrmService ``_reach`` / ``_aim``: the deal says so).  The draft
jobs of such a creator tell where each earlier reply went (``meta.sent[].where``).

In a linked group (PrmService ``_group_message``: the route's one exception to «a group is never answered»,
src/routing/steps.py) only HER lines are drafted, as in her private chat: the job says it is the group (``meta.channel``
"group", ``meta.group``: its name, what we call the boss, the other members' lines kept and not answered yet,
``job_group``), the packet goes to the group, the gates, 下班时段 and 自动模式 apply as they are, no holding reply goes
there.  The boss's and the other members' lines are only kept for her next job (``add_context``, each with a number);
one that comes while her group draft waits in 待审批 has it drafted again with it (PrmService ``_redraft_group``); a reply
sent drops the lines its job was told, by number (``replied``).  WeChat's own lines are never drafted.  The bosses'
names never leave this PC: a job calls him PRM_BOSS_CALL (``hide``: in the group's name and the lines told too).  Names
stay in prm.db: the log has ids' first characters and counts only.

群自己接上 (PRM_GROUPS_AUTO_LINK, default off; 2026-11-11, the user: 「把所有群都读了吧」: a group her own team made was
never read, nobody sent 「接群」, and 「拉三方群」 keeps failing on the real machine, so groups are made by hand).  With it
on, ``auto_scan`` (every BOSS_SCAN_SEC, after the boss scan, on the same thread: ``sweep``) lists every group chat of
this account (the backend's ``recent_groups`` without sizes) and looks at each one that is not linked, not a deal's own
三方群 (made, being made or unsure with its id: read only), not one a person stopped (``gone``) or refused (「这个群不是
达人」, 「不接」: ``decline``), not one the boss scan still waits on, with at most PRM_BOSS_GROUP_MAX members, old groups
too (who she is comes from the list of creators, never from when the group was made).  Its members are read when it is
first seen, when something was said in it since, and every AUTO_MEMBERS_SEC (``candidates_of``; a group that cannot be
read now is asked for again at the next scan, never taken for one without a creator).  Of the ones she may be:

- exactly one is an active registered creator whose deal is not cleaned up (8.2) and who has no other linked group the
  bot reads: the group is linked to her deal as a link by hand is (``_link_offer`` with ``auto``: nobody is registered,
  no 开场白, the catch-up of what was said lately, one draft when her side waits, and that draft always waits for a
  person; the row's ``manual`` is AUTO, the deal's record says 「自动接的群…群里只有她一位登记过的达人」), and the admin is
  told once in WeChat (「已自动接群：… 不对就回「不接群 <群名>」」).  While 「拉三方群」 makes a group for her the scan waits
  (this may be that very group); a deal with a 三方群 made or unsure keeps it, as a link by hand does (``_link``);
- two or more are registered creators: never a guess: the console asks which (``asked_by_scan``: the card's ``manual``
  entries with ``by`` scan, until answered), and the admin is told once in WeChat how to choose (「接群 <群名>」);
- none (or the one creator cannot be linked by itself: she has a linked group already, her deal is cleaned up): nothing
  is done; a group that was there, and silent since, when the switch first ran stays quiet (the baseline: ``AUTO_STATE``
  ``base`` and ``at``, WeChat's clock), one that appeared or was active after it gets one WeChat line (「…还没接：回
  「接群 <群名>」」).

No notice is ever repeated for a group (``AUTO_STATE``: ``told`` / ``asked``; the lines owed, ``owed``, go AUTO_TELL_MAX
a scan and survive a restart).  With the switch off none of this runs and nothing is kept; the groups it linked stay
linked (they are groups linked by hand in every other way: PRM_LINKED_GROUPS_AUTO rules what goes out by itself).

她那边的人 (PRM_GROUP_HER_SIDE, default off; 2026-11-11): in a linked group a line of a member who is not ours (us, a
boss, the admin, a cc user) and no registered creator (``her_side``) is drafted as her own line is (PrmService
``_group_message``): her assistant, her 商务.  A job of such a group says so (``job_group``: ``her_side`` True) and each
such line is marked HER_SIDE_MARK in the job's text; that person's name never goes to the Mac.  Only in a group of at
most PRM_BOSS_GROUP_MAX members: in a bigger one (an operator may link one by hand) the others stay context.

老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK, default off, with PRM_BOSS_GROUPS and PRM_GROUP_HER_SIDE on; 2026-11-13,
the user: 「不是改为了群里所有的人都当达人吗」, 「我是觉得有点多余」, 「一个群里全是他的不同助手负责不同工作也要专门指定一个是达人吗」):
a 老板拉的群 that waits for 「是她」 only because more than one person may be her (pending, no reason of its own, certainly
new, every name known, nobody there a registered or stopped creator) is taken over by the scan itself (``_pick_pending``):
the deal hangs on the one member whose name the group's name has (``title_has``, after our brand, the bosses' and our own
people's names and TITLE_WORDS are taken out; two of them: no match), else on the first of them to speak there since we
were added (``_first_speaker``), else it waits until one speaks.  Her side is drafted alike, so that member is only the
deal's hook (its wxid: the private chat that counts, recalls, "is she still there"); the deal's 称呼 is the group's name
cleaned (``title_call``; too little left: that member's name).  The row keeps how (``picked``); until a person confirms
it (as a group the scan linked by itself: ``unconfirmed``, ``confirm``) every draft there waits (PrmService
``_hand_hold``); what was said there lately is read once as for such a group (``catch_up``); the admin is told once
(PICKED_NOTICE).  A wrong hook: ``rehook`` (「接群 <群名>」 then 「是 N」, ``rehook_offer``; the console card's 「改挂」,
``pick``): the deal's party gets that member's wxid, nothing else of the deal changes.  The hook left the group: the deal
moves to another of her side by the same rules (``_rehook_left``, REHOOKED_NOTICE), or the deal says so until one speaks.
「接群 <群名>」 of a group still waiting says why (``waiting_why``).

老板拉的群在微信里选 (PRM_GROUPS_WECHAT_PICK, default off, with PRM_BOSS_GROUPS on; 2026-11-16, a real group waited on the
card for two days): a group waiting for 「是她」 on the card is chosen in the admin's chat too (src/prm/group_link.py:
「接群 <群名>」 lists the card's people, 「是 N」 is ``pick`` with the admin as the actor, the same checks as a click), and
the admin is told once when such a group starts waiting (``_card_notices``, CARD_NOTICE).  The lines for the admin's
chat are one queue (``AUTO_STATE`` ``owed``): the scans' own, and other features' (``owe``: 加微信在微信里), each kept
across a restart while its switch is on and sent AUTO_TELL_MAX a round (``_auto_tell``, ``_tell_owed``).

没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL, default off; counts only with PRM_GROUPS_AUTO_LINK and PRM_GROUP_HER_SIDE
on, never on the Mac's edge side: ``all_on``; 2026-11-18, the operator: our own people in the groups are only them and
the boss, every other member is the creator's side).  With it on the auto scan also:

- A (``_all_group``): a group within PRM_BOSS_GROUP_MAX, not linked, refused, stopped, a deal's own 三方群 nor one the
  boss scan waits on (the card's: rule C), whose ones who may be her include no party at all (active, stopped or
  cleaned up), is taken by the scan itself once one of her side wrote there within ALL_RECENT_DAYS (WeChat's clock;
  the baseline does not keep it out: old groups too).  A group whose session time is older is not read at all; else
  its lines since then are read (``_all_speaker``: in the scan's reads, AUTO_READS_MAX / AUTO_SCAN_BUDGET_SEC, and again
  only when something was said there since).  The deal hangs on (``_all_hook``) the one of her side whose name the
  group's name has (``title_has``); else on the first of them to speak who is in no other group the scan keeps
  (``_elsewhere``: the groups it read this run and the linked groups' rows, within PRM_BOSS_GROUP_MAX: an agency's staff
  sits in several creators' groups and is never made one's hook while one of the group's own members can be:
  PICK_OWN_FIRST); else on the first member of her side who is in no other such group, though she did not speak
  (PICK_OWN); else on the first of them to speak (PICK_FIRST).  "In no other group" is "in the fewest other groups of
  her side there": when all of them are in another group too (an agency's one big group), the ones in the fewest are
  the group's own; all alike: the first to speak.  Not before every group of the list was read once this
  run (ALL_FIRST_WHY).  That member is registered (称呼 ``title_call`` of the name, else hers; note ``all_note``; no
  开场白 of her private chat), the group is the scan's own link (``_link_offer`` with ``auto`` and ``picked``: ``manual``
  AUTO, ``picked`` kept, unconfirmed until a person confirms it; a boss of PRM_GROUP_WITH in it makes it her 三方群; the
  catch-up of what was said lately, one draft when her side waits, never a 开场白), the admin is told once
  (ALL_NOTICE).  Until a person confirms the group nothing goes out by itself to that member's private chat either
  (``hook_unconfirmed``: PrmService ``_hand_hold`` ALL_HOOK_HELD: no gate, 下班时段, 自动模式, 开场白自动发, 签收后问一句, no
  「稍等」, no ``meta.night``; a bot-started packet a gate approved goes back to 待审批; 选款网站 never approves by
  itself; the WeChat notice says why).  At most ALL_TAKE_MAX a scan; none while 「拉三方群」 makes a group or a name of
  PRM_GROUP_WITH / PRM_GROUP_OURS is not known.  Such a group never gets the 「…还没接」 line; 「接群 <群名>」 of one it
  waits on says why (``all_waiting_why``).  Re-hooking (``rehook``, ``rehook_offer``, the hook left: ``_rehook_left``,
  by ``_all_hook``'s order, ``_all_rehook_choice``) and ``confirm`` work as for a picked 老板拉的群 (``hooked``).
- B: one registered creator who is a new friend the bot registered (AUTO_NEW_FRIEND_DOUBT) is linked without asking;
  two or more: the one a person treated as a creator (``_treated``), else the one whose name the group's name has, is
  linked as a group with one registered creator (``_all_choose``); the other doubts ask as before.
- C (``_pick_pending``, with PRM_BOSS_GROUP_PICK running): a 老板拉的群 on the card that waits only because it is not
  certainly new (MAYBE_WHY) is taken as the pick takes groups (one person: her, PICK_ONLY).

群还没有群名 (2026-11-21; real use 2026-11-20: the boss made a group and gave it no name).  The backend reads such a group
under its id, but a send types a chat's name into WeChat's search and is refused (GROUP_NO_NAME).  ``sweep`` looks at
the groups the bot drafts in every BOSS_SCAN_SEC (``_noname_notices``): one the backend read that WeChat gives no name
(``unnamed``: ``group_name`` "", ``watch_caught_up``) gets one line for the admin's chat, and one more once WeChat gives
it a name (the backend takes it then without a restart); each once per group (NONAME_STATE), whatever switch is on.
PrmService decides with ``group_named`` before a group draft is sent (PRM_GROUP_NAME_WAIT_HOURS: it waits for the name).

运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS, default off; counts only with the pick running: ``operators_on``;
2026-12-02, real use: the pick had hung a deal on an agency's operator as the first of her side to speak; she then
pulled a second group for another creator of the agency, and the scan left it to the owner with PICK_REGISTERED_WHY).  A
registered creator the scan itself hung a deal on as the first of her side to speak, nobody having moved it since,
is an operator hook (``operator_hook``, its rule, reasons and trade-off there).  A 老板拉的群 whose only registered people
are such operators is taken by the pick as a new deal of a new party (``_pick_one``, ``_beside``: the one the group's
name names, else the first of the others to speak, else, when only operators spoke, the first of the others in the
member list, PICK_BESIDE); nobody else of her side there: it waits on the card (OPERATORS_WHY) and is looked at again
(with the switch off again it shows PICK_REGISTERED_WHY).  With 没有登记达人的群也自己接手 running a group without the
boss whose only registered people are such operators is taken by the auto scan as one with no registered creator
(``_auto_group``, ``_all_group`` with ``ops``: the same order, PICK_BESIDE when only operators spoke); with it off, as
before.  An operator hook is of her side in every linked group of another deal (``her_side``): her lines there are
drafted (HER_SIDE_MARK); her own group and her private chat stay her deal's.

合作单挂在群上 (PRM_GROUP_ANCHOR, default off; counts only with the pick running, as ``operators_on``: ``anchor_on``;
2026-12-02, the owner: an agency's staff sit in two or three groups of its creators, the creator often in none: 「合作单
跟着达人走，不跟着微信联系人走」).  A party is the creator; its wxid is her own, or an anchor (src/prm/anchor.py
``anchor_of``: "the creator of this group", no WeChat id, ``is_anchor``).  With it on, a new group's deal hangs (the
pick, ``_pick_one`` → ``_anchor_one``; the auto scan's ``_all_group``, where it would register a new party; never a
person's 「是她」 / 「接群」+「是 N」 / console pick) on the member the group's name names (PICK_TITLE), on the one person
there besides us and the bosses who is no party yet (PICK_ONLY), else on the group itself (PICK_GROUP, the party's wxid
the anchor, its 称呼 ``title_call``; taken at once, nobody need speak first; a maybe-new card group, rule C, still once
one of her side spoke).  No usable name in the title: it waits (ANCHOR_NONAME_WHY) and is looked at again (a renamed
group is taken then).  Registered people never refuse a group by themselves: one whose deal the title names (her
party's 称呼 or her own name) makes it today's question (PICK_REGISTERED_WHY / OPERATORS_WHY); else she is of that
creator's side there.  The group is unconfirmed until a person confirms it, the admin is told once (PICKED_NOTICE /
ALL_NOTICE with PICK_GROUP).  In an anchored group everybody but us, a boss, our people, the admin and the cc users is
of her side (``her_side``, ``_side_people``): nobody there is "she".  The anchor is nobody's chat: nothing is sent,
read, watched or looked up under it (PrmService ``group_only``; ``knows_private`` never asks); "she left" never fires
(``_look_at_linked``).  From the group to a person: 「接群 <群名>」+「是 N」 / the card's 「改挂」 (``rehook``: the same
party takes that member's wxid, as ``boss_dm.adopt`` does); a member the group's name names coming in later is moved to
by the scan (``_anchor_named``, ANCHOR_MOVED_NOTICE), or, when she is a party already, the admin is told once and the
deal stays on the group (ANCHOR_STUCK_NOTICE).  Off: no anchor is made; the anchors made stay anchors (every rule above
that is about an anchor asks ``is_anchor``, never the switch; only the scan's own choices and moves need it on).
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time
import unicodedata
from collections import OrderedDict, deque
from contextlib import nullcontext
from typing import Callable, Optional

from ..edge import text as edge_text
from . import gates, pii
from . import picture_text
from .anchor import anchor_of, is_anchor, made_up
from .friend_adds import wechat_switches as friend_add_switches
from .page_alerts import ALERT_TAG, switch_on as alerts_switch
from .takeover_tell import TAG as TAKEOVER_TAG, switch_on as takeover_switch
from .boss_dm import TAG as BOSS_DM_TAG, switch_on as boss_dm_switch
from .boss_at_tell import TAG as BOSS_AT_TAG, switch_on as boss_at_switch
from .group_auto_name import NAMED as AUTO_NAMED, TYPED as AUTO_TYPED, GroupAutoName
from .owed_tell import TAG as OWED_TAG, switch_on as owed_switch
from .account_find import TAG as ACCOUNT_FIND_TAG, switch_on as account_find_switch
from .account_card import TAG as ACCOUNT_CARD_TAG, switch_on as account_card_switch
from .tasks import TAG as TASKS_TAG, mode_of as tasks_mode
from .plan import TAG as PLAN_TAG, mode_of as plan_mode
from .staff_chat import TAG as STAFF_TAG, switch_on as staff_switch
from ..wechat.new_friends import is_me, is_wecom
from .store import SENT, PartyError
from .three_party import _SPLIT as NAMES_SPLIT, CREATED, CREATING, NOTICE as GROUP_NOTICE, UNSURE, group_with

logger = logging.getLogger(__name__)

BOSS_SCAN_SEC = 60                 # the scan runs this often (PRM's sender thread)
BOSS_WAIT_DAYS = 3                 # a group with nobody but us and the boss is looked at this long
BOSS_WATCH_BACK_SEC = 300          # the watch hands on the group's lines from this long before it was found
BOSS_IDS_SEC = 3600                # the bosses' wxids (``contact_ids`` reads every group's members): read again this seldom
BOSS_IDS_RETRY_SEC = 600           # ... while a name of PRM_GROUP_WITH is no one contact's (it may be put right)
OPENING_WAIT_SEC = 90              # a backend that cannot say its watch caught up: the group 开场白 this long after the takeover
NEW_MARGIN_SEC = 600               # we were added up to this long before the baseline: still certainly a new group
OLD_SEC = 86400                    # a group begun for us (we were added, or its oldest line read) this long before it: old
NEW, MAYBE, OLD, EMPTY = "new", "maybe", "old", "empty"     # ``_judge``: is a group new for us
KNOWS_SEC = 60                     # ``knows_private``: the backend's answer for one creator is kept this long
REPLAY_MAX = 200                   # the lines stored before a takeover handed on (the newest)
SEEN_IDS = 500                     # message ids of a linked group remembered (the route and the replay hand one on once)
IGNORED_KEEP_DAYS = 30             # an ignored group's row is dropped after this long (its id stays in the baseline)
MAX_DEFAULT, MAX_LOW, MAX_HIGH = 6, 3, 20      # PRM_BOSS_GROUP_MAX
LINES_KEPT = 30                    # the boss's / other members' lines a group keeps for her next job (the newest)
LINES_TOLD = 10                    # ... and tells one job
LINE_CHARS = 300
NAME_CHARS = 60                    # a group's name as kept
# Who of a deal's events is a person (``_treated``; the console's click, the admin's command typed in WeChat: 合作单指令's
# and 「接群」's actor, src/prm/admin_commands.py ``ACTOR``); system / creator / mac / operator are not such a decision
PERSON_ACTORS = ("console", "admin")
NAME_MAX = 30                      # her 称呼 (PrmService.register)
CALL_DEFAULT, CALL_MAX = "老板", 10  # PRM_BOSS_CALL: what the Mac is told the boss is called
BASELINE = "boss_groups_baseline"  # prm_meta: the group ids there were when the feature first ran (JSON list)
# prm_meta: when, on WeChat's clock (the backend's ``wechat_now`` then: the newest session time; a backend without it:
# this PC's clock less the skew this run measured): a group we were added to before it is no certainly new one
BASELINE_AT = "boss_groups_baseline_at"
PENDING, WAITING, LINKED, IGNORED, GONE = "pending", "waiting", "linked", "ignored", "gone"
STATES = (PENDING, WAITING, LINKED, IGNORED, GONE)
CHANNEL = "group"                  # a group job's and packet's ``meta.channel``
# ... and its ``meta.reach`` when PRM_REACH_LAST_SPOKE sent what the bot started itself there (PrmService ``_reaching``:
# the latest line of her side on the deal was in that group, though she may have a private chat with us)
REACH_LAST_SPOKE = "last_spoke"
# ... and when PRM_LOGISTICS_GROUP sent a shipping notice or a 签收后问一句 there (物流消息发在她的群里, 2026-11-29: her
# linked group though she has a private chat with us)
REACH_LOGISTICS = "logistics"
OPENING_HOW = "boss_group"         # the group 开场白's ``meta.opening`` ({"how", "by"} both this)
EVENT = "boss_group"               # the deal's record 「老板拉群介绍（群名）」
LEFT_NOTICE = "boss_group_left:"   # + the group id: the deal's notice while she is not in the group
BOSS, MEMBER = "老板", "群成员"      # who said a line kept for her next job (``meta.group.lines[].who``)
FILLER = "ㅤ"                  # HANGUL FILLER, a blank-looking WeChat name (src/wechat/new_friends.py)
NO_BOSS_WHY = "先在设置里填 PRM_GROUP_WITH（老板在这个微信里的名字）"
NO_BACKEND_WHY = "这台电脑的微信读法找不到老板拉的群（要 Windows 版微信的数据库直读）"
NO_READ_WHY = "微信数据库现在读不了，认不出老板，稍后自动再找"
NOBODY_WHY = f"{BOSS_WAIT_DAYS} 天里群里一直只有老板和我们，不再看这个群"
IGNORE_WHY = "运营说这个群不是达人"
GONE_WHY = "运营说这个群已经不在了"
STOPPED_WHY = "她在达人名单里停用过：要接手的话请在这里点「是她」"
OURS_WHY = "像是合作单上「拉三方群」建的群（不确定那次建没建成），不接手"
HAS_GROUP_WHY = "她已经有三方群"
NOT_NEW_WHY = "不是新拉的群"
MAYBE_WHY = "拿不准是不是新拉的群：是的话点「是她」"
NO_LINES_WHY = "群里还没有消息：有了以后再看是不是新拉的群"
QUIET_WHY = f"{BOSS_WAIT_DAYS} 天里群里一直没有消息，不再看这个群"
MAKING_WHY = "她的三方群正在建（合作单上的「拉三方群」）：建完以后再看这个群"
UNKNOWN_WHY = "PRM_GROUP_WITH 里的{names}在这个微信里找不到 / 有重名"
# A group pending with exactly this reason (2026-11-25: a 企业微信 member's id, digits and 「@openim」, was refused by
# PrmService check_wxid then: its WXID_SHAPE_WHY after 「没登记成：」) is looked at again once with the rule of now
# (``_relook_refused``); the chats looked at so are kept in prm_meta (RELOOKED, a JSON list), never twice.
REFUSED_WHY = "没登记成：wxid 只能是字母开头的字母、数字、下划线或短横线（形如 wxid_xxx）"
RELOOKED = "boss_groups_relooked"
# A forwarded 聊天记录 where the bosses' names never go to the Mac (``record_msg``): who said each line
HER_LABEL, US_LABEL = "她", "我们"
OTHER_LABELS = "甲乙丙丁戊己庚辛壬癸"      # anybody else, in the order they first speak; past ten of them: OTHERS_LABEL
OTHERS_LABEL = "其他人"
# a kept line that is a forwarded 聊天记录 (``line_chars``; room for the names ``hide`` and the masking change)
RECORD_LINE_CHARS = edge_text.RECORD_CHARS + 100
# 接手任何合作群 (2026-11-09, src/prm/group_link.py): a group an operator links by hand
MANUAL = "manual"                  # deals.three_party.by of such a group; its record's ``manual`` (``EVENT``)
OFFER_SEC = 1800                   # the open 「接群」 question (``offer``) counts this long
LINES_TOLD_MANUAL = 20             # ... a job of such a group is told this many of the lines kept (the catch-up's too)
HER, US = "她", "我们"              # who said a line kept of such a group: her lines and ours from before the link
MANUAL_FALLBACK = "群里的达人"       # her 称呼 without a name (``her_name``)
MANUAL_WHY = "手动接的群"
MANUAL_GONE_WHY = "运营说不接这个群了"
MANUAL_LEFT_TEXT = "她已经不在这个接手的群里了：那个群里不会再有她的消息可起草，需要的话在微信里看一眼"
# 群自己接上 (PRM_GROUPS_AUTO_LINK, 2026-11-11): ``auto_scan``
AUTO = 2                           # boss_groups.manual of a group the scan linked by itself (1: an operator, by hand)
# prm_meta, JSON: {"at": when the switch first ran (WeChat's clock), "base": [the groups there were then], "told": {chat:
# when its 「还没接」 line was queued}, "asked": {chat: when its 「不止一位达人」 line was queued}, "no": {chat: when a
# person refused it}, "owed": [[chat, the line for the admin's chat]]}
AUTO_STATE = "groups_auto_link"
AUTO_MEMBERS_SEC = 3600            # a group nothing was said in is read again (its members) this seldom
# (review 2026-11-11 #8: hundreds of groups) ... each group a little later than that, by its id (they do not all fall due
# in one scan); a group over PRM_BOSS_GROUP_MAX this seldom; one that cannot be read after 1, 2, 4… scans, at most
# AUTO_BACKOFF_MAX_SEC; one scan reads at most AUTO_READS_MAX groups' members and for at most AUTO_SCAN_BUDGET_SEC (it
# runs on the sender thread before the round's sends): the others at the next scans, the most active first
AUTO_JITTER_SEC = 900
AUTO_BIG_SEC = 6 * 3600
AUTO_BACKOFF_MAX_SEC = 3600
AUTO_READS_MAX = 20
AUTO_SCAN_BUDGET_SEC = 3.0
LATER = "later"                    # ``_auto_group``: not read this scan (the scan's reads are used up): at the next
AUTO_TELL_MAX = 3                  # the lines for the admin's chat one scan sends at most
AUTO_TELL_TRIES = 6                # a line WeChat does not take is tried at this many scans, then dropped
AUTO_LINK_TRIES = 3                # a link that fails is tried at this many scans a run
AUTO_WHY = "群里只有她一位登记过的达人"
AUTO_LINK_WHY = "自动接的群"       # deals.three_party.why of such a group that is her 三方群 (a boss in it)
AUTO_GONE_WHY = "她不是在用的达人了"
AUTO_HAS_GROUP, AUTO_PURGED, AUTO_MAKING = "group", "purged", "making"   # why the one creator is not linked by itself
# ... and why the one creator is asked about instead (the console's question, one WeChat line: ``_auto_doubt``)
AUTO_OURS_DOUBT = "PRM_GROUP_OURS 里有名字还没认出来，分不清群里谁是我们自己的人"
# (review 2026-11-11 #4) her deal's 三方群 is unsure, or marked 「建好了」 by hand with no group id, and a boss is in this
# group: it may be that very group (the boss scan is as strict: ``_has_group``)
AUTO_THREE_DOUBT = "她的三方群还没认出是哪个群（「拉三方群」拿不准建没建成、或者是手动标的「建好了」），这个群里有老板，可能就是它"
# (review #5) she was registered by the bot as a new friend (PRM_AUTO_REGISTER) and nobody treated her as a creator yet
AUTO_NEW_FRIEND_DOUBT = "她是新好友自动登记的，还没人确认过她是达人（没人发过她的草稿、改过阶段、写过起草备注，也没有寄样单）"
# (review #10) a creator an operator stopped (停用) is in it too
AUTO_STOPPED_DOUBT = "群里还有一位停用过的达人"
SCAN = "scan"                      # an open question's ``by``: the scan asks (``asked_by_scan``), not the admin
LINKED_NOTICE, ASK_NOTICE, NEW_NOTICE, ACTIVE_NOTICE = "linked", "ask", "new", "active"   # ``notice``'s kinds
# 她那边的人 (PRM_GROUP_HER_SIDE, 2026-11-11): before a line of her side's other people in a job's text; who said a line
# kept of them (``meta.group.lines[].who``: the catch-up's)
HER_SIDE_MARK = "〔她那边的人〕"
HER_SIDE = "她那边"
# 我们自己的人 (PRM_GROUP_OURS, 2026-11-11): our colleagues in creators' groups, by their names in this account's contacts
# (``group_ours``; resolved as the bosses are, ``_read_bosses``): never "who is she", never her side, their lines context
# labelled US.  A name no one contact has (none, or two), or names not read yet: no group is linked or taken over by
# itself (the console asks), the console and the log say so (``ours_warning``)
OURS_MAX = 10
OURS_UNKNOWN_WHY = "PRM_GROUP_OURS 里的{names}在这个微信里找不到 / 有重名"
OURS_UNREAD_WHY = "PRM_GROUP_OURS 里的名字还没认出来（微信数据库还没读到）"
OURS_HOLD = "：认出来以前，机器人不自己接群、不自己接手老板拉的群（认得出是谁的群也先问你）"
# 老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK, 2026-11-13; the user: 「不是改为了群里所有的人都当达人吗」, 「我是觉得有点
# 多余」): a 老板拉的群 that waits for 「是她」 only because more than one person may be her (her assistant, her 商务…) is
# taken over by the scan itself (``_pick_pending``).  With PRM_GROUP_HER_SIDE on everybody of her side there is drafted
# alike: the member the deal hangs on (its wxid: her private chat, recalls, "is she still there") is only a hook, and the
# deal's 称呼 comes from the group's name (``title_call``).  ``boss_groups.picked`` says how the hook was chosen
PICK_TITLE, PICK_FIRST = "title", "first"
PICK_ONLY = "only"                 # (PRM_GROUPS_AUTO_ALL, rule C: a 老板拉的群 not certainly new, one person in it)
# (PRM_GROUPS_AUTO_ALL, rule A: the first of her side to speak was in more other groups the scan read than somebody else
# of her side, an agency's staff, say: the first speaker who is in the fewest, else the first member who is, ``_all_hook``)
PICK_OWN_FIRST, PICK_OWN = "first_own", "own"
# (运营拉的新群机器人自己接, PRM_GROUP_OPERATORS: only operators another deal hangs on spoke there, ``_beside``)
PICK_BESIDE = "beside"
# (合作单挂在群上, PRM_GROUP_ANCHOR: nobody there carries the name the group's name gives her: the deal hangs on the group,
# its party's wxid the group's anchor, src/prm/anchor.py)
PICK_GROUP = "group"
# 第四次复查 2026-12-05: the picks that hang a deal on a group BY its name (or on the group itself): the one creator's name
# that group's name holds ties a number to her (``title_ties``); any other pick (the first to speak, a person's 「是她」)
# says nothing of whose that name is
TIE_PICKS = (PICK_TITLE, PICK_GROUP, PICK_ONLY)
PICK_HOW = {PICK_TITLE: "群名里有她的名字", PICK_FIRST: "她那边第一个在群里说话的人", PICK_ONLY: "群里除了我们和老板只有她",
            PICK_OWN_FIRST: "她那边说过话的人里，在别的群里出现最少的那位",
            PICK_OWN: "她那边在别的群里出现最少的那位（说过话的人都在更多的群里）",
            PICK_BESIDE: "运营拉的群，合作单先挂在她那边的一个人身上",
            PICK_GROUP: "群里没人叫群名里的这个名字，合作单挂在群上"}
PICK_WAIT_WHY = ("群里不止一个人可能是她，群名里也认不出是谁：等她那边有人在群里说话，机器人就自己接手（合作单挂在第一个说话的人"
                 "身上）：等不及就点「是她」")
PICK_OFF_WHY = "群里不止一个人可能是她，机器人不猜（PRM_BOSS_GROUP_PICK 关着）"
PICK_SIDE_WHY = ("群里不止一个人可能是她；PRM_BOSS_GROUP_PICK 开着，但 PRM_GROUP_HER_SIDE 关着：机器人自己选人要两个都开"
                 "（不然只有挂着的那个人的话起草）")
PICK_REGISTERED_WHY = "群里有登记过（或停用过）的达人，机器人不替你选"
PICKED_NOTICE, REHOOKED_NOTICE = "picked", "rehooked"           # ``notice``'s kinds of it
# 运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS, 2026-12-02; real use: an agency's operator the scan had hung a deal on as
# the first of her side to speak pulled a second group for another creator of the agency, and the scan left it with
# PICK_REGISTERED_WHY, every further group of hers too; the owner's premise of 2026-11-18: everybody in a group who is
# not us, the boss or the admin is the creator's side).  An "operator hook" (``operator_hook``) is a registered creator
# the scan itself hung a deal on that way, nobody having moved it since.  A 老板拉的群 whose only registered people
# are such operators is taken by the pick as a new deal of a new party (``_beside``); her lines are her side's in every
# linked group of another deal (``her_side``).  OPERATOR_PICKS: the ways of choosing that make one; OPERATORS_WHY: the
# group has nobody else of her side to hang a new deal on (the card asks; the pick looks at it again, one may come in)
OPERATOR_PICKS = (PICK_FIRST, PICK_OWN_FIRST)
OPERATORS_WHY = "群里她那边只有挂着别的合作单的运营，没有能挂新合作单的人：机器人不替你选"
# 合作单挂在群上 (PRM_GROUP_ANCHOR, 2026-12-02): the one reason a group the scan would hang on itself waits (its name has
# nothing usable left: only our brand, 「群聊」…; looked at again each scan, a renamed group is taken then); what the
# card says of a group it takes at its next look (never PICK_WAIT_WHY: nobody need speak first), and of a card group not
# certainly new (rule C: taken once one of her side speaks); what the console's card and the admin's lines call the
# "member" an anchored deal hangs on; the record's reason of a group without the boss so taken; rule 4: a member the
# group's name names came in and the scan moved the deal to her (``rehook`` how), or could not (prm_meta ANCHOR_STATE
# ``stuck``: chat -> her wxid, told once)
ANCHOR_NONAME_WHY = ("群名里认不出是哪位达人（只剩品牌、「群聊」这类字），机器人不知道这张合作单该叫什么，没接手；群改了名机器人会再看："
                     "等不及就点「是她」")
ANCHOR_NEXT_WHY = "机器人下一次看群时自己接手（群里没人叫群名里的名字就挂在群上）：等不及就点「是她」"
ANCHOR_MAYBE_WHY = ("拿不准是不是新拉的群；群名里也认不出是哪个人：等她那边有人在群里说话，机器人就自己接手（合作单挂在群上）："
                    "等不及就点「是她」")
ANCHOR_HOOK = "这个群"
ANCHOR_WHY = "群里没有登记过的达人，群里也没人叫群名里的名字：合作单挂在群上"
ANCHOR_MOVED_NOTICE, ANCHOR_STUCK_NOTICE = "anchor_moved", "anchor_stuck"     # ``notice``'s kinds of it
ANCHOR_STATE = "group_anchor"
REHOOK_TITLE = "title"
# 老板拉的群在微信里选 (PRM_GROUPS_WECHAT_PICK, 2026-11-16; a real group waited two days on the card unnoticed): the admin
# is told once when a group starts waiting for 「是她」 on the console's card (``_card_notices``: CARD_NOTICE, queued with
# the lines above, tagged CARD_TAG); prm_meta CARD_STATE, JSON: {"at": when the switch first ran (WeChat's clock),
# "base": [the groups waiting then], "told": {chat: when its line was queued}}
CARD_NOTICE, CARD_TAG, CARD_STATE = "card", "card", "groups_wechat_pick"
# Lines of other features queued with these (``owe``): 加微信在微信里 (src/prm/friend_add_wechat.py), kept while its switches
# are on (``friend_adds.wechat_switches``)
FRIEND_ADD_TAG = "friend_add"
# ... the deal's notice when the member it hangs on left and nobody else of her side can be chosen yet (``_rehook_left``)
PICK_LEFT_TEXT = ("合作单挂着的那个人已经不在这个老板拉的群里了：她那边别的人说的话照常起草；机器人自己发的消息（发货通知等）先不发到"
                  "这个群。她那边有人在群里说话以后，机器人把合作单改挂到那个人身上")
REHOOK_LEFT, REHOOK_CONSOLE = "left", "console"                 # why the deal moved to another member (``rehook``)
# 没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL, 2026-11-18; the operator: our own people in the groups are only them and
# the boss, so link every group we are in, and the ones made later or the boss pulls us into, without 「接群」 + 「是 N」
# for each): with 群自己接上 and 她那边的人 on, a small group with no party at all among the
# ones who may be her is taken by the auto scan itself (``_all_group``) once one of her side spoke there within
# ALL_RECENT_DAYS (WeChat's clock); the deal hangs on one of her side as 老板拉的群里机器人自己选人's does (``picked``:
# PICK_TITLE / PICK_FIRST), the row is a group the scan linked (``manual`` AUTO), unconfirmed until a person confirms it.
# At most ALL_TAKE_MAX such takeovers a scan.  A 老板拉的群 on the card that waits only because it is not certainly new
# (MAYBE_WHY) is taken by the pick too (one person: her, PICK_ONLY)
ALL_RECENT_DAYS = 14
ALL_TAKE_MAX = 3
ALL_NOTICE = "all"                                              # ``notice``'s kind of it
ALL_WHY = "群里没有登记过的达人，合作单挂在她那边的一个人身上"     # the deal's record (with PICK_HOW's words after it)
ALL_QUIET_WHY = (f"群里没有登记过的达人；她那边 {ALL_RECENT_DAYS} 天里没人在群里说过话：她那边有人说话以后，机器人就自己接手"
                 "（合作单挂在群名里有名字的那个人、不然第一个说话的人身上）")
ALL_NEXT_WHY = f"群里没有登记过的达人，机器人自己接手；一次最多接 {ALL_TAKE_MAX} 个群，这个群下一分钟接"
ALL_MAKING_WHY = "合作单上的「拉三方群」正在建群：建完以后机器人再看这个群"
ALL_NAMES_WHY = ("PRM_GROUP_WITH 或 PRM_GROUP_OURS 里有名字在这个微信里找不到 / 有重名（或者还没读到）：认出来以前机器人不自己接手"
                 "（分不清群里谁是老板、谁是我们自己的人）")
ALL_FIRST_WHY = "机器人还在把这个号所在的群读一遍（好认出谁在别的群里也有）：读完就接，最多十几分钟"
# (the hook's private chat: every draft there waits until a person confirms the group, PrmService ``_hand_hold``)
ALL_HOOK_HELD = ("她挂着一个机器人自己接的群，那个群还没人确认：她私聊的草稿也等你看过再发（你在那个群里发出去一份、回「确认接群 群名」、"
                 "或者在合作单上点「是她的群」都算确认）")
ALL_LEFT_TEXT = ("合作单挂着的那个人已经不在这个群里了：她那边别的人说的话照常起草；机器人自己发的消息（发货通知等）先不发到这个群。"
                 "她那边有人在群里说话以后，机器人把合作单改挂到那个人身上")
# (B: two or more registered creators in a group, PRM_GROUPS_AUTO_ALL on: the one a person treated as a creator, else the
# one whose name the group's name has, is linked like a group with one registered creator; the deal's record says why)
ALL_TREATED_WHY = "群里有几位登记过的达人，只有她被当成达人对待过（发过她的草稿、改过阶段、写过起草备注或者有寄样单）"
ALL_TITLE_WHY = "群里有几位登记过的达人，群名里只有她的名字"
# (C: a 老板拉的群 on the card not certainly new, more than one person who may be her, nobody of them spoke yet)
# 群还没有群名 (2026-11-21; real use 2026-11-20: the boss made a group and gave it no name, the approved drafts failed one
# after the other, nothing had said why beforehand): a group the bot drafts in that WeChat gives no name gets one line
# for the admin's chat, and one more once it has a name (``_noname_notices``), kept per group (NONAME_STATE: ``told`` /
# ``named``), queued with the scans' lines whatever switch is on (NONAME_TAG, ``owe``); PrmService words them
NONAME_TAG = "noname"
NONAME_STATE = "groups_noname"
NONAME_NOTICE, NAMED_NOTICE = "noname", "named"               # ``notice``'s kinds of it
# 新群自动起名 (PRM_GROUP_AUTO_NAME, src/prm/group_auto_name.py, 2026-12-03): the bot named such a group itself and
# WeChat's database has the name: this line instead of NONAME_NOTICE / NAMED_NOTICE (``_noname_notices``)
AUTONAMED_NOTICE = "autonamed"
# (the backend's own words for a send to such a group, src/wechat/wcdb_backend.py GROUP_NO_NAME: a draft that waited for
# the name in vain fails with them, PrmService._still_waits)
NO_NAME_WHY = ("机器人不知道这个群在微信里叫什么（群还没有群名，或者还没读到），没法在微信里找到它，没有发：请手动发，"
               "或者在微信里给群起一个不和别的聊天重名的群名")
MAYBE_PICK_WHY = ("拿不准是不是新拉的群；群里不止一个人可能是她，群名里也认不出是谁：等她那边有人在群里说话，机器人就自己接手"
                  "（合作单挂在第一个说话的人身上）：等不及就点「是她」")
# What a group's name is cleaned of before it is compared with a member's name and becomes the deal's 称呼 (besides our
# brand, PRM_FRIEND_ADD_BRAND, and the bosses' and our own people's names): the platforms' and the cooperation's words;
# it is cut into pieces at every character that is no letter or digit and at 和 / 与 / 跟 (``title_parts``)
TITLE_WORDS = ("小红书", "视频号", "抖音", "快手", "淘宝", "天猫", "京东", "微信", "达人", "主播", "博主", "合作", "对接", "沟通",
               "交流", "商务", "带货", "直播", "选品", "寄样", "样品", "项目", "工作", "官方", "品牌", "群聊", "群")
_TITLE_SPLIT = re.compile(r"[\W_和与跟]+")
# 群名里她的昵称照原样 (2026-12-04; the real case: a group named 「<牌子>✖️aaa.bbb」, her 小红书 nickname exactly 「aaa.bbb」:
# 聚水潭 was searched by 「aaa bbb」「aaa」「bbb」 and never by the nickname as written): a 「.」「_」「-」「·」 inside a name keeps
# it whole (``title_written``); every other sign, white space and 和 / 与 / 跟 still cut as ``title_parts`` cuts
_WRITTEN_SPLIT = re.compile(r"(?:[^\w.\-·]|[和与跟])+")
_JOINERS = "._-·"


def mask_name(text) -> str:
    """A group's name as a job for the Mac carries it (review 2026-11-11 #7: a group named with a phone number went out
    whole): phone and ID numbers masked (``pii.mask_numbers``), and as the admin's chat shows names (src/prm/
    wechat_review.py ``_mask_ids``): an id after a label (UID, 抖音号…), a labelled 微信号."""
    from .wechat_review import _mask_ids          # (that module imports this one)
    return _mask_ids(pii.mask_numbers(str(text or "")), [])


def _jitter(chat: str) -> int:
    """A group's own 0..AUTO_JITTER_SEC seconds (by its id: the same each run)."""
    return int(hashlib.sha256(str(chat).encode()).hexdigest()[:8], 16) % (AUTO_JITTER_SEC + 1)


def group_ours(raw) -> list[str]:
    """PRM_GROUP_OURS as names, split as PRM_GROUP_WITH's are (``three_party.group_with``: commas 、；, white space
    collapsed, empty ones and repeats dropped), at most OURS_MAX (a longer list is the config check's to refuse)."""
    out: list[str] = []
    for part in NAMES_SPLIT.split(str(raw or "")):
        name = " ".join(part.split())
        if name and name not in out:
            out.append(name)
    return out[:OURS_MAX]


def boss_call(raw) -> str:
    """PRM_BOSS_CALL as the bot uses it: white space collapsed, at most CALL_MAX characters, 「老板」 when empty."""
    return " ".join(str(raw or "").split())[:CALL_MAX] or CALL_DEFAULT


def line_chars(text) -> int:
    """How long a kept line of the group may be: LINE_CHARS, a forwarded 聊天记录's RECORD_LINE_CHARS (and the notes of
    its pictures besides, PRM_PICTURE_TEXT: ``picture_text.notes_room``)."""
    if str(text or "").startswith(edge_text.RECORD_PREFIX):
        return RECORD_LINE_CHARS + picture_text.notes_room(text)
    return LINE_CHARS


def _hashes(wxid) -> set:
    """A wxid as a forwarded 聊天记录 may name its person (``<dataitemsource>``: the wxid itself, or a hash of it), lower
    case; empty for no wxid."""
    wxid = str(wxid or "").strip()
    if not wxid:
        return set()
    raw = wxid.encode("utf-8")
    return {wxid.lower(), hashlib.md5(raw).hexdigest(), hashlib.sha1(raw).hexdigest(), hashlib.sha256(raw).hexdigest()}


def _names_re(names) -> Optional[re.Pattern]:
    """Each of ``names`` (two characters or more, spaces and case aside) in a text, the longest first; None for none."""
    keys = sorted({"".join(str(n or "").split()) for n in names} - {""}, key=len, reverse=True)
    keys = [k for k in keys if len(k) >= 2]
    if not keys:
        return None
    return re.compile("|".join(r"\s*".join(re.escape(ch) for ch in k) for k in keys), re.IGNORECASE)


def _key(name) -> str:
    """A name as the backend compares names (src/wechat/wcdb_backend.py ``_name_key``): no spaces, no case."""
    return "".join(str(name or "").split()).casefold()


def _num(value) -> Optional[float]:
    try:
        return float(value) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _spoken_order(lines, people, since: float) -> list:
    """The ones of ``people`` who wrote a line of ``lines`` (a group's, the backend's ``group_lines``) since ``since``, in
    the order they first spoke; never our own lines nor WeChat's."""
    by_id = {m["wxid"]: m for m in people}
    out: list = []
    for msg in sorted((m for m in lines or [] if isinstance(m, dict)), key=lambda m: _num(m.get("timestamp")) or 0.0):
        sender = str(msg.get("sender_id") or "")
        written = _num(msg.get("timestamp"))
        if (written is not None and written >= since and sender in by_id and not msg.get("is_own")
                and not msg.get("is_system_join") and by_id[sender] not in out):
            out.append(by_id[sender])
    return out


def title_parts(text, drop=()) -> list[str]:
    """老板拉的群里机器人自己选人: a group's (or a member's) name as the pick reads it: NFKC (full-width letters as
    half-width), each of ``drop`` (our brand, the bosses' and our own people's names: two characters or more, spaces and
    case aside) and of TITLE_WORDS taken out, then cut at every character that is no letter or digit (& × · brackets,
    spaces, emoji…) and at 和 / 与 / 跟: the pieces left, in order (as written: case kept)."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    names = {"".join(unicodedata.normalize("NFKC", str(n or "")).split()) for n in drop or ()}
    words = sorted({n for n in names if len(n) >= 2} | set(TITLE_WORDS), key=len, reverse=True)
    pattern = "|".join(r"\s*".join(re.escape(ch) for ch in w) for w in words)
    text = re.sub(pattern, " ", text, flags=re.IGNORECASE)
    return [p for p in _TITLE_SPLIT.split(text) if p]


def title_written(text, drop=()) -> list[str]:
    """达人的平台号自己找 (2026-12-04): the nicknames a group's name gives her AS WRITTEN, before ``title_parts`` cuts them:
    cleaned as ``title_parts`` cleans one (NFKC, ``drop`` and TITLE_WORDS out), then cut only where a name cannot go on
    (white space, any sign but 「.」「_」「-」「·」, 和 / 与 / 跟), those four signs off each end, a leading 「@」 and a profile
    title's affixes off (src/edge/profile_links.py TITLE_AFFIXES: 「aaa.bbb的个人主页」 is 「aaa.bbb」).  Only the pieces
    ``title_parts`` would cut in two or more (one of the four signs inside) and that hold a letter (「12.01」 is a date):
    「<牌子>✖️aaa.bbb」 → [「aaa.bbb」]; 「<牌子> x 小美」 → [] (``title_parts`` has it whole already).  In order, each once."""
    from ..edge.profile_links import TITLE_AFFIXES          # (light: the edge package's, standard library only)
    text = unicodedata.normalize("NFKC", str(text or ""))
    # (a profile title's affixes first: 「的小红书主页」 is one, before TITLE_WORDS takes 「小红书」 out of it)
    text = re.sub("|".join(re.escape(a) for a in sorted(TITLE_AFFIXES, key=len, reverse=True)), " ", text)
    names = {"".join(unicodedata.normalize("NFKC", str(n or "")).split()) for n in drop or ()}
    words = sorted({n for n in names if len(n) >= 2} | set(TITLE_WORDS), key=len, reverse=True)
    pattern = "|".join(r"\s*".join(re.escape(ch) for ch in w) for w in words)
    text = re.sub(pattern, " ", text, flags=re.IGNORECASE)
    out: list[str] = []
    for piece in _WRITTEN_SPLIT.split(text):
        piece = piece.strip(_JOINERS)
        if (len([p for p in _TITLE_SPLIT.split(piece) if p]) >= 2 and any(ch.isalpha() for ch in piece)
                and piece not in out):
            out.append(piece)
    return out


def title_creators(text, drop=()) -> list[str]:
    """Review 2026-12-05 (H1, M2): the names of creators a group's name holds, each once: her nickname as written
    (``title_written``: 「mumu.qq」 is one name, never two) and every other piece ``title_parts`` leaves (two characters
    at least, or one that is no lone 「x」; a letter in it: 「12.01」 is a date) that is no piece of one of those.
    「<牌子>✖️mumu.qq」 → [「mumu.qq」];
    「<牌子>&小美&mumu.qq」 → [「mumu.qq」, 「小美」]; 「老板、小美、星星」 (the boss in ``drop``) → [「小美」, 「星星」]."""
    written = title_written(text, drop)
    inside = {p.casefold() for name in written for p in title_parts(name, drop)}
    # (第四次复查 2026-12-05: a piece of one character is a name too (「<牌子>×美&星星」 names two creators, never one);
    # never a lone 「x」 between two names, a letter that stands for 「×」)
    rest = [p for p in title_parts(text, drop)
            if any(ch.isalpha() for ch in p) and (len(p) >= 2 or p.casefold() != "x") and p.casefold() not in inside]
    return list(dict.fromkeys([*written, *rest]))


def title_call(parts) -> str:
    """The deal's 称呼 from a group's name (``title_parts``): its pieces with a space between, at most NAME_MAX
    characters; "" when nothing usable is left (under two characters, or digits only: the hook's own name then)."""
    joined = "".join(parts or ())
    if len(joined) < 2 or joined.isdigit():
        return ""
    return " ".join(parts)[:NAME_MAX].strip()


def _pairs(parts) -> set:
    """The two-character runs inside each piece (never across two pieces), case folded, none of digits only."""
    out = set()
    for piece in parts or ():
        piece = str(piece).casefold()
        out |= {piece[i:i + 2] for i in range(len(piece) - 1) if not piece[i:i + 2].isdigit()}
    return out


def title_has(parts, name, drop=()) -> bool:
    """Does the group's name (its ``title_parts``) have this member's ``name`` in it: a run of two characters or more
    the two share (cleaned alike: ``drop``, TITLE_WORDS), not of digits only?"""
    return bool(_pairs(parts) & _pairs(title_parts(name, drop)))


def her_name(name, wxid: str, fallback: str = "老板介绍") -> str:
    """The 称呼 she is registered with: her name as this account sees her (white space and fillers collapsed, at most 30
    characters), 「老板介绍 <wxid 前 8 位>」 without one (``fallback``: a group linked by hand, MANUAL_FALLBACK); a 企业微信
    contact's (digits and 「@openim」, ``is_wecom``: their first digits are alike) 「老板介绍 …<最后 4 位>」, as the
    admin's chat shows such an id (src/prm/group_link.py ``_nameless``)."""
    text = " ".join(str(name or "").replace(FILLER, " ").split())[:NAME_MAX].strip()
    if not text and is_wecom(wxid):
        return f"{fallback} …{str(wxid).strip().split('@')[0][-4:]}"
    return text or f"{fallback} {str(wxid or '')[:8]}"


def her_note(group_name: str) -> str:
    return f"老板介绍（老板拉的群：{str(group_name or '').strip() or '没有群名'}）"[:200]


def all_note(group_name: str) -> str:
    """The note of the member a group with no registered creator hangs on (PRM_GROUPS_AUTO_ALL): 「自动接的群（<群名>）」."""
    return f"{AUTO_LINK_WHY}（{str(group_name or '').strip() or '没有群名'}）"[:200]


def manual_note(group_name: str) -> str:
    """Her note when a group linked by hand registered her: 「手动接的群（<群名>）」."""
    return f"{MANUAL_WHY}（{str(group_name or '').strip() or '没有群名'}）"[:200]


def offer_out(offer: Optional[dict]) -> Optional[dict]:
    """The open 「接群」 question as the console shows it (``boss_groups_out``'s ``manual``): the group, how many are in
    it, when it was asked and until when it counts, whether it is a deal's own 三方群, and who may be her (each
    ``registered`` / ``stopped``, the registered first).  One the scan asks (群自己接上, ``BossGroups.asked_by_scan``)
    also has ``by`` "scan" and no ``until``."""
    if not offer:
        return None
    scan = offer.get("by") == SCAN                 # (the scan's own question: open until it is answered)
    return {"chat": offer["chat"], "name": offer["name"], "size": offer.get("size"), "asked_at": offer["at"],
            "until": None if scan else offer["at"] + OFFER_SEC, "three_party": bool(offer.get("deal_id")),
            **({"why": str(offer["why"])} if scan and offer.get("why") else {}),
            "members": [{"wxid": m["wxid"], "name": m.get("name") or "", "registered": bool(m.get("registered")),
                         "stopped": bool(m.get("stopped"))} for m in offer["members"]],
            **({"by": SCAN} if scan else {}),
            # (老板拉的群里机器人自己选人: 「接群 <群名>」 of a group the scan took over so asks 「改挂到谁」)
            **({"rehook": True} if offer.get("rehook") else {})}


def clean_members(raw, own: str = "") -> list[dict]:
    """The backend's members (``[{"wxid", "name"}]``) as kept: each wxid once, never ours (``own``)."""
    out: list[dict] = []
    for m in raw or []:
        if not isinstance(m, dict):
            continue
        wxid = str(m.get("wxid") or "").strip()
        if wxid and wxid != own and all(x["wxid"] != wxid for x in out):
            out.append({"wxid": wxid, "name": str(m.get("name") or "")[:NAME_CHARS]})
    return out


def candidates(members: list, bosses, reserved=(), names=()) -> list[dict]:
    """Who of a group's ``members`` (us left out already) may be her: not a boss (their wxids, and anyone whose name is
    one of the bosses' ``names``, PRM_GROUP_WITH: a boss whose wxid is not known), not the admin or a cc user
    (``reserved``), no group id."""
    bosses, reserved = set(bosses), set(reserved)
    keys = {_key(n) for n in names or ()} - {""}
    return [m for m in members or [] if m.get("wxid") and m["wxid"] not in bosses and m["wxid"] not in reserved
            and not str(m["wxid"]).endswith("@chatroom") and _key(m.get("name")) not in keys]


def told_lines(group) -> list[int]:
    """The numbers of the kept lines a job's ``meta.group`` was told (``job_group``)."""
    out = []
    for item in (group or {}).get("lines") or [] if isinstance(group, dict) else []:
        try:
            seq = int(item.get("seq") or 0) if isinstance(item, dict) else 0
        except (TypeError, ValueError):
            seq = 0
        if seq:
            out.append(seq)
    return out


def boss_groups_out(store, *, enabled: bool, why_not: str = "", boss=(), reserved=(),
                    boss_call: str = CALL_DEFAULT, warning: str = "", offer: Optional[dict] = None, asks=(),
                    ours=(), ours_warning: str = "", her_side: bool = False, group_max: int = MAX_DEFAULT,
                    pick: bool = False, auto_all: bool = False, operators: bool = False, anchor: bool = False) -> dict:
    """What the console shows (GET /api/prm ``boss_groups``; also the stopped bot's, from .env): on or off, why it cannot
    run at all now (``why_not``: the console's buttons are off then), what it warns of while it runs (``warning``, ""
    when nothing: a name of PRM_GROUP_WITH no one contact has, so no group is taken over by itself; the buttons stay
    on), the bosses (PRM_GROUP_WITH) and what the Mac is told they are called (``boss_call``, PRM_BOSS_CALL), the
    groups waiting for an operator to say who she is (``pending``: their name, only the members she may be (a 「是她」
    each: never us, a boss, the admin or a cc user), how many are in it (``size``), when found, why), how many wait (for
    her to come in, for their first lines, for her 三方群 being made) and how many are taken over.  接手任何合作群
    (2026-11-09): the open 「接群」 question (``offer``) is ``manual`` (``offer_out``, a list of it) and the groups linked
    by hand are ``manual_linked``, whatever ``enabled`` says, each key only when there is one (the counts above are
    the scan's groups: as before when nobody linked a group by hand).  群自己接上 (2026-11-11): the questions the scan
    asks (``asks``: a group with two or more registered creators in it) are ``manual`` entries too, after the admin's;
    the groups it linked count in ``manual_linked``.  我们自己的人 (PRM_GROUP_OURS, 2026-11-11): its names (``ours``)
    and what the bot warns of them (``ours_warning``: a name no one contact has, or not read yet), each key only when
    there is one, whatever ``enabled`` says.  她那边的人 (PRM_GROUP_HER_SIDE on): ``her_side`` True and ``max``
    (PRM_BOSS_GROUP_MAX: a bigger group's others stay context), so that the console's hints say whose lines are drafted;
    no key at all with it off.  老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK with PRM_GROUP_HER_SIDE, ``pick``):
    ``pick`` True, a pending group with no reason of its own and more people who may be her says it waits for one of
    them to speak (PICK_WAIT_WHY), and the groups the scan took over so that nobody confirmed yet are ``picked``
    (``picked_out``: whom the deal hangs on and why, the others of her side, each a 「改挂」 on the card); no key with
    it off.  没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL with PRM_GROUPS_AUTO_LINK and PRM_GROUP_HER_SIDE, ``auto_all``):
    ``auto_all`` True (the groups it takes count in ``manual_linked``); no key with it off.  运营拉的新群机器人自己接
    (PRM_GROUP_OPERATORS with the pick running, ``operators``): ``operators`` True; no key with it off, and a group
    that waits with OPERATORS_WHY shows PICK_REGISTERED_WHY again (the reason without it).  合作单挂在群上
    (PRM_GROUP_ANCHOR with the pick running, ``anchor``): ``anchor`` True; a group that would wait for one of her side to
    speak says it is taken at the next look (ANCHOR_NEXT_WHY); a group whose deal hangs on the group (an anchor) shows
    ANCHOR_HOOK as the member it hangs on (``picked_out``: the anchor itself as its ``wxid``)."""
    rows = store.boss_groups() if store is not None and enabled else []
    rows = [r for r in rows if not r.get("manual")]

    def why_of(r: dict, people: list) -> str:
        if r["why"] == OPERATORS_WHY and not operators:
            return PICK_REGISTERED_WHY         # (运营拉的新群机器人自己接 off now: the reason of before, never a stale one)
        if r["why"] or not pick or len(people) < 2:
            return r["why"]
        registered = any(store.party_by_wxid(m["wxid"], include_inactive=True) is not None for m in people)
        return "" if registered else ANCHOR_NEXT_WHY if anchor else PICK_WAIT_WHY

    pending = []
    for r in rows:
        if r["state"] != PENDING:
            continue
        people = candidates(r["members"], {b.get("wxid") for b in r["boss"]}, reserved, boss)
        pending.append({"chat": r["chat"], "name": r["name"], "found_at": r["found_at"], "why": why_of(r, people),
                        "size": len(r["members"]) + 1,
                        "members": [{"wxid": m["wxid"], "name": m.get("name") or ""} for m in people]})
    out = {"enabled": bool(enabled), "why_not": str(why_not or "") if enabled else "",
           "warning": str(warning or "") if enabled else "", "boss": list(boss),
           "boss_call": str(boss_call or CALL_DEFAULT), "pending": pending,
           "waiting": sum(1 for r in rows if r["state"] == WAITING),
           "linked": sum(1 for r in rows if r["state"] == LINKED)}
    shown = [o for o in (offer_out(offer), *(offer_out(a) for a in asks or ()
                                             if not offer or a.get("chat") != offer.get("chat"))) if o is not None]
    if shown:
        out["manual"] = shown
    by_hand = sum(1 for r in (store.boss_groups((LINKED,)) if store is not None else []) if r.get("manual"))
    if by_hand:
        out["manual_linked"] = by_hand
    if ours:
        out["ours"] = list(ours)
    if ours_warning:
        out["ours_warning"] = str(ours_warning)
    if her_side:
        out.update(her_side=True, max=int(group_max))
    if pick:
        out["pick"] = True
    if auto_all:
        out["auto_all"] = True
    if operators:
        out["operators"] = True
    if anchor:
        out["anchor"] = True
    picked = [picked_out(store, r, reserved, boss) for r in rows
              if r["state"] == LINKED and r.get("picked") and r.get("confirmed_at") is None]
    if picked:
        out["picked"] = picked
    return out


def picked_out(store, row: dict, reserved=(), boss=()) -> dict:
    """A group the scan took over by choosing whom the deal hangs on, nobody confirmed yet, as the console's card shows it:
    the group, the deal (``deal_id``, its 称呼 ``call``), the member it hangs on (``hook``: wxid, name as this account
    sees them), why (``how``: ``PICK_HOW``'s words) and the others of her side (``members``: each a 「改挂」).  A deal that
    hangs on the group (合作单挂在群上: an anchor, ``is_anchor``): ``hook`` is the anchor named ANCHOR_HOOK, every member
    of her side a 「改挂」."""
    party = store.party(int(row.get("party_id") or 0)) if row.get("party_id") else None
    her = str((party or {}).get("wxid") or "")
    people = candidates(row["members"], {b.get("wxid") for b in row["boss"]}, reserved, boss)
    hook = {"name": ANCHOR_HOOK} if is_anchor(her) else next((m for m in row["members"] if m.get("wxid") == her), None)
    return {"chat": row["chat"], "name": row["name"], "size": len(row["members"]) + 1,
            "deal_id": row.get("deal_id"), "call": str((party or {}).get("name") or ""),
            "how": PICK_HOW.get(str(row.get("picked") or ""), ""),
            "hook": {"wxid": her, "name": str((hook or {}).get("name") or "")},
            "members": [{"wxid": m["wxid"], "name": m.get("name") or ""} for m in people if m["wxid"] != her]}


def _clock_text(at) -> str:
    try:
        return time.strftime("%m-%d %H:%M", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def waits_for_lines(row: Optional[dict]) -> bool:
    """A group kept ``waiting`` because it had no line yet (``NO_LINES_WHY``): the scan asks the backend for it again
    (its times), until its lines are there or BOSS_WAIT_DAYS are over."""
    return bool(row) and row.get("state") == WAITING and row.get("why") == NO_LINES_WHY


class BossGroups:
    """The 老板拉的群 of one PRM service (see the module's doc).  ``register(wxid, name, note, opening=True)``:
    PrmService.register (a link by hand registers with ``opening`` False: her new-friend catch-up without a 开场白,
    nothing of it by itself);
    ``opening(party, chat)``: PrmService._group_opening (``(job id, "")`` or ``(None, why not)``); ``handle(msg)``:
    PrmService.handle (a line stored before the takeover, handed on once); ``reserved``: the admin and the cc users;
    ``local(at)``: a time WeChat gives on this PC's clock (PrmService._local: only the baseline's time of a backend
    without ``wechat_now`` is worked out with it, ``_wechat_clock``); ``guard()``: ThreeParty.guard (the lock 「拉三方群」
    starts a group under, yielding the deal being made now, never one only tried); ``catch_up(party, chat, since)``:
    PrmService._link_catch_up (a group linked by hand: what was said there since ``since`` read once, ``link``);
    ``on_close(chat, now)``: PrmService._close_group (a group's link ended, ``_drop``: its drafts not sent fail, its
    job not taken is cancelled); ``notice(kind, info)``: PrmService._auto_link_notice (群自己接上: the line for the
    admin's chat, names as that chat may show them) and ``tell(text)``: PrmService._tell_admin (True: sent; False: WeChat
    did not take it now; None: there is no admin's chat to tell).  ``premise(party, row)``: PrmService._premise_at_link
    (老板私聊转来的聊天记录也算前提, PRM_BOSS_PREMISE; None while it is off): told when the bot starts drafting in a group
    with a boss in it (``_premise_of``).  ``attach`` gives it the WeChat backend and the bot's message store
    (Bot._start_prm, before PrmService.start)."""

    def __init__(self, store, config=None, *, clock: Callable[[], float] = time.time, reserved=(),
                 register: Optional[Callable[..., dict]] = None,
                 opening: Optional[Callable[[dict, str], tuple]] = None,
                 handle: Optional[Callable[[dict], bool]] = None,
                 local: Optional[Callable[[float], float]] = None,
                 guard: Optional[Callable] = None,
                 catch_up: Optional[Callable[[dict, str, float], Optional[dict]]] = None,
                 on_close: Optional[Callable[[str, float], int]] = None,
                 notice: Optional[Callable[[str, dict], str]] = None,
                 tell: Optional[Callable[[str], Optional[bool]]] = None,
                 hook_busy: Optional[Callable[[dict], str]] = None,
                 parties_changed: Optional[Callable[[], None]] = None,
                 premise: Optional[Callable[[dict, dict], None]] = None):
        self._store = store
        self._premise = premise
        # 老板私聊交代的事 (PRM_BOSS_DM, src/prm/boss_dm.py; None while it is off): ``adopt(wxid, name, group name)``, right
        # before a member is registered as her (a creator the boss's private chat registered with a placeholder wxid
        # becomes that member: the same deal), ``landed(party, row)`` once a group lands on her deal (her 寄样已安排)
        self.adopt_hook: Optional[Callable[[str, str, str], Optional[dict]]] = None
        self.landed_hook: Optional[Callable[[dict, dict], None]] = None
        # 「做事」 (PRM_TASKS, src/prm/tasks.py ``Tasks.told``; None while it is off): ``told(key, went)`` once a line owed
        # (``owe``) left the queue, ``went`` True when the admin's chat took it: a 「任务 T」 notice's pictures go right
        # after it (2026-11-28), and are dropped with a line dropped.  It must never take the Tasks lock: the Tasks code
        # holds that one when it calls ``owe`` (the lock order is Tasks → BossGroups, 2026-12-01)
        self.told_hook: Optional[Callable[[str, bool], None]] = None
        # 老板拉的群里机器人自己选人 (``rehook``): why the member a deal hangs on cannot be changed now ("" = it can:
        # PrmService._hook_busy, her private chat has a draft on its way) and what is told the registered wxids changed
        self._hook_busy = hook_busy
        self._parties_changed = parties_changed
        self._config = config
        self._clock = clock
        self._local = local if local is not None else (lambda at: at)
        self._guard = guard if guard is not None else (lambda: nullcontext(None))
        self._reserved = {str(w) for w in reserved or () if str(w).strip()}
        self._register = register
        self._opening = opening
        self._handle = handle
        self._catch_up = catch_up
        self._on_close = on_close
        self._notice = notice
        self._tell = tell
        self._on = str(getattr(config, "prm_boss_groups", "off") or "off").strip().lower() == "on"
        # 群自己接上 / 她那边的人 (2026-11-11; a config object without them, an older caller's: off)
        self._auto = str(getattr(config, "prm_groups_auto_link", "off") or "off").strip().lower() == "on"
        self._her_side = str(getattr(config, "prm_group_her_side", "off") or "off").strip().lower() == "on"
        # 老板拉的群里机器人自己选人 (2026-11-13): the switch, our brand (taken out of a group's name, ``title_parts``), and
        # each pending group's session time when its lines were last read for who spoke first (``_first_speaker``)
        self._pick = str(getattr(config, "prm_boss_group_pick", "off") or "off").strip().lower() == "on"
        # 运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS, 2026-12-02; counts only with the pick running: ``operators_on``)
        self._operators = str(getattr(config, "prm_group_operators", "off") or "off").strip().lower() == "on"
        # 合作单挂在群上 (PRM_GROUP_ANCHOR, 2026-12-02; counts only with the pick running: ``anchor_on``)
        self._anchor = str(getattr(config, "prm_group_anchor", "off") or "off").strip().lower() == "on"
        # 老板拉的群在微信里选 (2026-11-16; never on the Mac's edge side: the admin's chat is read on Windows there)
        self._card_wechat = (str(getattr(config, "prm_groups_wechat_pick", "off") or "off").strip().lower() == "on"
                             and str(getattr(config, "wechat_backend", "") or "") != "edge")
        # 没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL, 2026-11-18; never on the Mac's edge side; counts only with 群自己接上
        # and 她那边的人 on: ``all_on``).  Each group the scan read for who of her side spoke (chat -> {"last_at", "retry_at",
        # "fails"}: read again when something was said there, one that could not be read after 1, 2, 4… scans), and why a
        # group it may take waits (chat -> ALL_QUIET_WHY…: 「接群 <群名>」 says so, ``all_waiting_why``)
        self._all = (str(getattr(config, "prm_groups_auto_all", "off") or "off").strip().lower() == "on"
                     and str(getattr(config, "wechat_backend", "") or "") != "edge")
        self._all_read: dict[str, dict] = {}
        self._all_wait: dict[str, str] = {}
        self._maybe_seen: dict[str, float] = {}   # (rule C: a card's group not certainly new, its session time when looked at)
        if self._all and not (self._auto and self._her_side):
            logger.info("PRM: PRM_GROUPS_AUTO_ALL is on, but it counts only with PRM_GROUPS_AUTO_LINK and "
                        "PRM_GROUP_HER_SIDE on: not used")
        self._card_kept: Optional[dict] = None    # CARD_STATE, read once a run
        self._noname_at = 0.0                     # 群还没有群名: when the groups' names were last looked at (``sweep``)
        # 新群自动起名 (PRM_GROUP_AUTO_NAME; off, the default: ``on`` False, nothing of it): ``_noname_notices`` has it
        # name such a group once a day and reads the name back
        self.auto_name = GroupAutoName(store, config, lambda: self._backend, clock=clock, blocked=self.lock_held)
        self._told_at = 0.0                       # when the lines owed were last sent (``_auto_tell``; ``sweep``)
        self._brand = " ".join(str(getattr(config, "prm_friend_add_brand", "") or "").split())
        self._pick_seen: dict[str, Optional[float]] = {}
        self._with = group_with(getattr(config, "prm_group_with", ""))
        # 我们自己的人 (PRM_GROUP_OURS): their names; their wxids as last read (``_read_bosses``, with the bosses'); the
        # names no one contact has (all of them until they are read: fail safe)
        self._ours_names = group_ours(getattr(config, "prm_group_ours", ""))
        self._ours_ids: dict[str, str] = {}
        self._ours_unknown: list[str] = list(self._ours_names)
        self._ours_read = False
        self._call = boss_call(getattr(config, "prm_boss_call", ""))
        try:
            most = int(getattr(config, "prm_boss_group_max", MAX_DEFAULT) or MAX_DEFAULT)
        except (TypeError, ValueError):
            most = MAX_DEFAULT
        self._max = min(max(most, MAX_LOW), MAX_HIGH)
        try:      # a group made while the bot was stopped is read back from when it was made, up to PRM_CATCHUP_HOURS
            back = int(getattr(config, "prm_catchup_hours", 12))
        except (TypeError, ValueError):
            back = 12
        self._back_sec = max(min(max(back, 0), 72) * 3600, BOSS_WATCH_BACK_SEC)
        self._backend = None
        self._stored: Optional[Callable] = None   # the bot's message store's get_messages_since (``_replay``)
        self._lock = threading.RLock()            # one scan, pick, ignore or opening at a time
        self._scanned = 0.0
        self._why = ""                            # why the last scan could not look (the console's why_not)
        self._warning = ""                        # what the last scan that looked warns of (the console's warning)
        self._taking: frozenset = frozenset()     # wxids being taken over now (registered, the group not linked yet)
        self._bosses: dict[str, str] = {}         # the bosses' wxids as last read (``contact_ids``) -> their names
        self._bosses_at = 0.0                     # ... when (BOSS_IDS_SEC; 0: read again at the next scan)
        self._bosses_for: tuple = ()              # ... for these names of PRM_GROUP_WITH
        self._unknown: list[str] = []             # the names of PRM_GROUP_WITH no one wxid has: no takeover by itself
        self._ids_failed = False                  # the last read of them failed (said once in the log)
        self._asked_again: set[str] = set()       # members named like a boss who is none: the bosses read again once each
        self._looked: set[str] = set()            # groups looked at twice with no boss or too many members (not again
        self._once: set[str] = set()              # until the bosses are read again) / ... looked at once
        self._knows: dict[str, tuple] = {}        # wxid -> (when, has a private chat): ``knows_private``
        self._hide_for: Optional[tuple] = None    # the names ``_hide_re`` was made of
        self._hide_re = None
        self._seen: dict[str, deque] = {}         # linked group -> the message ids handed on lately (``first_time``)
        self._said: dict[str, OrderedDict] = {}   # ... -> who wrote each of them (``sender_of``: a recall in place)
        self._seen_lock = threading.Lock()
        # chat -> party id of the linked groups the bot reads and drafts in: the scan's while PRM_BOSS_GROUPS is on, the
        # ones linked by hand always (the route asks for every group message: no database look); replaced, never
        # changed in place (the route's thread reads it while the sender thread links a group)
        self._linked: dict[str, int] = {}
        self._manual: frozenset = frozenset()    # ... of them, the ones linked by hand (接手任何合作群)
        # linked group -> when it was taken over, while its 开场白 waits for the watch's catch-up (``_openings``)
        self._due: dict[str, float] = {}
        self._offer: Optional[dict] = None       # the open 「接群」 question (``offer``; OFFER_SEC)
        self._manual_looked = 0.0                # is she still in the groups linked by hand: looked at then (``sweep``)
        # 群自己接上 (``auto_scan``): when it last looked; each group as last read this run (chat -> {"at", "last_at",
        # "found": ``candidates_of``'s answer or None, "big"}); the questions it asks (chat -> an offer, ``by`` scan:
        # replaced, never changed in place); what it keeps (``AUTO_STATE``, read once); tries of a line or a link
        self._auto_scanned = 0.0
        self._auto_seen: dict[str, dict] = {}
        self._asks: dict[str, dict] = {}
        self._auto_kept: Optional[dict] = None
        self._auto_tries: dict[tuple, int] = {}
        self._monotonic: Callable[[], float] = time.monotonic   # (the scan's time budget, AUTO_SCAN_BUDGET_SEC)
        self._auto_unsaid = False                # no admin's chat to tell: said once in the log
        # (review 2026-11-11 #10: lines queued while a switch was on are not kept once it is off.  A line's feature is its
        # tag, ``owe``: CARD_TAG PRM_GROUPS_WECHAT_PICK, FRIEND_ADD_TAG 加微信在微信里; an untagged one is 群自己接上's, or
        # 老板拉的群里机器人自己选人's about a group the boss scan took over so, PRM_BOSS_GROUP_PICK)
        try:
            raw = json.loads(store.meta_value(AUTO_STATE) or "{}")
        except ValueError:
            raw = {}
        if isinstance(raw, dict) and isinstance(raw.get("owed"), list) and raw["owed"]:
            tags = ({CARD_TAG} if self._card_wechat else set()) | (
                {FRIEND_ADD_TAG} if any(friend_add_switches(config)) else set()) | (
                {ALERT_TAG} if alerts_switch(config) else set()) | (
                {TAKEOVER_TAG} if takeover_switch(config) else set()) | (
                {BOSS_DM_TAG} if boss_dm_switch(config) else set()) | (
                {BOSS_AT_TAG} if boss_at_switch(config) else set()) | (
                {OWED_TAG} if owed_switch(config) else set()) | (
                {ACCOUNT_FIND_TAG} if account_find_switch(config) else set()) | (
                {ACCOUNT_CARD_TAG} if account_card_switch(config) else set()) | (
                {TASKS_TAG} if tasks_mode(config) != "off" else set()) | (
                {PLAN_TAG} if plan_mode(config) != "off" else set()) | (
                {STAFF_TAG} if staff_switch(config) else set()) | {NONAME_TAG}   # (掉线提醒; 人工接管期间
            #                                              她说话时提醒管理员; 老板私聊交代; 老板在群里 @ 我们没人管时提醒;
            #                                              说了「稍等」以后没下文时提醒; 达人的平台号自己找; 达人资料卡; 大脑试运行;
            #                                              对接人的私聊; 群还没有群名: no switch)
            picked = ({r["chat"] for r in store.boss_groups((LINKED,)) if r.get("picked")}
                      if self._pick and not self._auto else set())

            def wanted(item) -> bool:
                if not isinstance(item, (list, tuple)) or len(item) not in (2, 3):
                    return False
                if len(item) == 3 and item[2]:
                    return item[2] in tags
                return self._auto or item[0] in picked

            kept = [i for i in raw["owed"] if wanted(i)]
            if kept != raw["owed"]:
                store.set_meta_value(AUTO_STATE, json.dumps({**raw, "owed": kept}, ensure_ascii=False, sort_keys=True))
        rows = store.boss_groups((LINKED,))
        live = [r for r in rows if r.get("party_id") and (self._on or r.get("manual"))]
        self._linked = {r["chat"]: int(r["party_id"]) for r in live}
        self._manual = frozenset(r["chat"] for r in live if r.get("manual"))
        if self._on:
            self._due = {r["chat"]: float(r["opening_due"]) for r in rows if r.get("opening_due") is not None}

    # ── wiring and status ─────────────────────────────────────────────────

    def attach(self, backend, stored: Optional[Callable] = None) -> None:
        """The WeChat backend (spec §4: own_wxid, contact_ids, boss_groups, group_members, watch_group, unwatch_group,
        watch_caught_up, has_private_chat; group_ids, db_readable) and ``stored`` (MessageStore.get_messages_since): with
        WECHAT_GROUPS reading every group, the route kept a group's lines before the takeover and the watch skips them
        (``_replay``)."""
        self._backend = backend
        self._stored = stored

    @property
    def backend(self):
        """The WeChat backend ``attach`` gave (None before): src/prm/group_link.py lists and reads groups with it."""
        return self._backend

    @property
    def on(self) -> bool:
        """PRM_BOSS_GROUPS is on."""
        return self._on

    @property
    def max_members(self) -> int:
        """PRM_BOSS_GROUP_MAX as the scan uses it (3–20)."""
        return self._max

    @property
    def auto(self) -> bool:
        """PRM_GROUPS_AUTO_LINK is on (``auto_scan``)."""
        return self._auto

    @property
    def her_side_on(self) -> bool:
        """PRM_GROUP_HER_SIDE is on (``her_side``)."""
        return self._her_side

    @property
    def pick_on(self) -> bool:
        """老板拉的群里机器人自己选人 runs: PRM_BOSS_GROUP_PICK on, with PRM_BOSS_GROUPS and PRM_GROUP_HER_SIDE (with her
        side off only the one member the deal hangs on would be drafted: a wrong choice would silence the group)."""
        return self._pick and self._on and self._her_side

    @property
    def operators_on(self) -> bool:
        """运营拉的新群机器人自己接 runs: PRM_GROUP_OPERATORS on with 老板拉的群里机器人自己选人 running (``pick_on``:
        PRM_BOSS_GROUPS, PRM_BOSS_GROUP_PICK and PRM_GROUP_HER_SIDE on)."""
        return self._operators and self.pick_on

    @property
    def anchor_on(self) -> bool:
        """合作单挂在群上 runs: PRM_GROUP_ANCHOR on with 老板拉的群里机器人自己选人 running (``pick_on``: PRM_BOSS_GROUPS,
        PRM_BOSS_GROUP_PICK and PRM_GROUP_HER_SIDE on).  Only the scan's own choices and moves ask it; an anchor made
        stays one whatever it says (``is_anchor``)."""
        return self._anchor and self.pick_on

    @property
    def all_on(self) -> bool:
        """没有登记达人的群也自己接手 runs: PRM_GROUPS_AUTO_ALL on (never on the Mac's edge side) with PRM_GROUPS_AUTO_LINK
        (the scan that does it) and PRM_GROUP_HER_SIDE (everybody of her side is drafted alike: the member the deal hangs
        on is only its hook) on.  The scan is the copilot's (a PRM service runs only with PRM_COPILOT on)."""
        return self._all and self._auto and self._her_side

    @property
    def call(self) -> str:
        """What the Mac is told the boss is called (PRM_BOSS_CALL)."""
        return self._call

    def _can_scan(self) -> bool:
        return all(callable(getattr(self._backend, name, None))
                   for name in ("boss_groups", "group_ids", "own_wxid", "contact_ids"))

    def why_not(self) -> str:
        """Why the scan cannot run at all now ("" = it can): no boss named, a backend that cannot, the database, no
        boss known (the console's buttons are off while it says so)."""
        if not self._with:
            return NO_BOSS_WHY
        if not self._can_scan():
            return NO_BACKEND_WHY
        return self._why

    def warning(self) -> str:
        """What the scan warns of while it runs ("" = nothing): a name of PRM_GROUP_WITH no one contact has (none, or
        two): no group is taken over by itself, the groups found wait for the console's 「是她」, whose buttons stay on
        (second review 2026-10-31 F3: before, it was ``why_not`` and the console turned them off)."""
        return self._warning if self._on and not self.why_not() else ""

    def ours_unknown(self) -> list:
        """The names of PRM_GROUP_OURS that are no one contact's now (all of them while they were never read): while
        there is one, nothing is linked or taken over by itself (``_decide``, ``_auto_group``)."""
        return list(self._ours_unknown)

    def ours_warning(self) -> str:
        """What the console (and the log, ``_read_bosses``) says of PRM_GROUP_OURS ("" = nothing): names not read yet,
        or a name no one contact has (none, or two); else (re-review 2026-11-11 N6) a name that is a registered
        creator's too (her 称呼 on the list: only the contact it resolved to is ours, she stays a creator), and a
        resolved contact that is a registered creator (ours wins: never "who is she")."""
        if not self._ours_names:
            return ""
        if self._ours_unknown:
            if not self._ours_read:
                return OURS_UNREAD_WHY + OURS_HOLD
            return (OURS_UNKNOWN_WHY.format(names=self._quoted(self._ours_unknown))
                    + "（要和这个微信号里他的备注或名字一样，而且只有一个人叫这个名字）" + OURS_HOLD)
        bits = []
        parties = self._store.parties(include_inactive=True)
        both = [n for w, n in self._ours_ids.items() if any(p["wxid"] == w for p in parties)]
        if both:
            bits.append(f"PRM_GROUP_OURS 里的{self._quoted(both)}也是登记过的达人：机器人把他当我们自己的人，群里不当达人")
        keys = {_key(p.get("name")) for p in parties if p["wxid"] not in self._ours_ids} - {""}
        same = [n for n in self._ours_names if _key(n) in keys]
        if same:
            bits.append(f"PRM_GROUP_OURS 里的{self._quoted(same)}和登记过的达人同名：只有通讯录里认出的那个人算我们自己的人，"
                        "同名的达人照旧是达人")
        return "；".join(bits)

    def _not_her(self, row: Optional[dict] = None) -> tuple:
        """Who is never her (``candidates``): the bosses' and our people's wxids as last read (and the row's bosses), and
        the names the bosses go by (PRM_GROUP_WITH: a member named like one).  Our people (PRM_GROUP_OURS) only by the
        contact their name resolved to (re-review 2026-11-11 N6: a creator who carries the same name stays a creator)."""
        ids = set(self._bosses) | set(self._ours_ids) | {str(b.get("wxid") or "") for b in (row or {}).get("boss") or []}
        return ids - {""}, list(self._with)

    def status(self) -> dict:
        return boss_groups_out(self._store, enabled=self._on, why_not=self.why_not() if self._on else "",
                               boss=self._with, reserved=self._reserved, boss_call=self._call, warning=self.warning(),
                               offer=self.offered(), asks=list(self._asks.values()), ours=self._ours_names,
                               ours_warning=self.ours_warning(), her_side=self._her_side, group_max=self._max,
                               pick=self.pick_on, auto_all=self.all_on, operators=self.operators_on,
                               anchor=self.anchor_on)

    # ── what the PRM service asks (any thread; no lock of this class is taken) ──

    def linked_party(self, chat: str) -> Optional[int]:
        """The creator a group the bot reads and drafts in now is linked to (``is_linked``), or None: a draft of another
        creator's (the group linked again to her 商务, say) is no draft of this group's any more (PrmService
        ``_group_closed``, review 2026-11-09)."""
        return self._linked.get(str(chat or ""))

    def is_linked(self, chat: str) -> bool:
        """Is this a group the bot reads and drafts in: one the scan took over (the feature on), or one an operator
        linked by hand (接手任何合作群: whatever the switch says)?"""
        return str(chat or "") in self._linked

    def linked_chats(self) -> set:
        """The groups ``is_linked`` says yes to (「接群」 does not list them)."""
        return set(self._linked)

    def by_hand(self, chat: str) -> bool:
        """Was this group linked by hand (接手任何合作群, its row's ``manual``; linked now or gone since)?  Only words hang on
        it: its drafts and the Mac say 群 instead of 老板拉的群.  Whether a draft goes out is ``is_linked``'s (linked by
        hand: whatever PRM_BOSS_GROUPS says; gone: never, PrmService._group_closed)."""
        chat = str(chat or "")
        if not chat.endswith("@chatroom"):
            return False
        if chat in self._manual:
            return True
        row = self._store.boss_group(chat)
        return bool(row and row.get("manual"))

    def by_scan(self, chat: str) -> bool:
        """Did the scan link this group by itself (群自己接上, its row's ``manual`` AUTO; linked now or gone since)?  It
        is a group linked by hand in every other way (``by_hand`` is True too): only words hang on it."""
        chat = str(chat or "")
        if not chat.endswith("@chatroom"):
            return False
        row = self._store.boss_group(chat)
        return bool(row and row.get("manual") == AUTO)

    def unconfirmed(self, chat: str) -> bool:
        """群自己接上 (review 2026-11-11 #2): is this a group the scan linked by itself that the bot drafts in and nobody
        confirmed yet (its row's ``confirmed_at``: a draft there sent by a person, 「确认接群」, the console's 「是她的群」)?
        Every draft there waits for a person then, PRM_LINKED_GROUPS_AUTO or not (PrmService ``_hand_hold``).
        老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK): a 老板拉的群 the scan took over by choosing whom the deal hangs on
        (its row's ``picked``) is one too, until a person confirms it the same ways."""
        chat = str(chat or "")
        if not chat.endswith("@chatroom") or chat not in self._linked:
            return False
        row = self._store.boss_group(chat)
        return bool(row and (row.get("manual") == AUTO or (row.get("picked") and not row.get("manual")))
                    and row.get("confirmed_at") is None)

    def picked(self, chat: str) -> str:
        """How the scan chose whom the deal of this 老板拉的群 hangs on (PICK_TITLE / PICK_FIRST; "" when it did not:
        one person there, a person's 「是她」, a group linked by hand)."""
        chat = str(chat or "")
        row = self._store.boss_group(chat) if chat.endswith("@chatroom") else None
        return str(row.get("picked") or "") if row and not row.get("manual") else ""

    def hooked(self, chat: str) -> str:
        """How the scan chose whom the deal of this group hangs on ("" when it did not): ``picked``'s 老板拉的群, and (没有
        登记达人的群也自己接手, PRM_GROUPS_AUTO_ALL) a group the scan linked by itself with no registered creator in it (its
        row's ``manual`` AUTO and ``picked``).  「接群 <群名>」 asks 「改挂到谁」 of either (``rehook_offer``)."""
        chat = str(chat or "")
        row = self._store.boss_group(chat) if chat.endswith("@chatroom") else None
        if not row or (row.get("manual") and row.get("manual") != AUTO):
            return ""
        return str(row.get("picked") or "")

    def hook_unconfirmed(self, wxid: str) -> str:
        """没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL): the group ("" = none) a creator hangs on that the scan linked by
        itself with no registered creator in it (its row's ``manual`` AUTO and ``picked``) and nobody confirmed yet: while
        it is so, every draft of her private chat waits for a person too (PrmService ``_hand_hold``: ALL_HOOK_HELD).  A
        confirmed group (``confirm``: a person's re-hook, 「确认接群」, a group draft a person sent, 「是她的群」) ends it.
        Only a creator's private chat (``wxid``); none of a 老板拉的群's hooks (PRM_BOSS_GROUP_PICK: as before)."""
        wxid = str(wxid or "")
        if not wxid or wxid.endswith("@chatroom") or not self._manual:
            return ""                          # (no group linked by hand or by the scan at all: no look in prm.db)
        party = self._store.party_by_wxid(wxid)
        if party is None or int(party["id"]) not in self._linked.values():
            return ""
        for chat, party_id in self._linked.items():
            if party_id != int(party["id"]) or chat not in self._manual:
                continue
            row = self._store.boss_group(chat)
            if (row is not None and row["state"] == LINKED and row.get("manual") == AUTO and row.get("picked")
                    and row.get("confirmed_at") is None):
                return chat
        return ""

    def all_waiting_why(self, chat: str) -> str:
        """没有登记达人的群也自己接手: why the scan has not taken this group yet ("" = it is not one it waits on): nobody of
        her side spoke there within ALL_RECENT_DAYS, the takeovers of a scan used up, 「拉三方群」 making a group
        (「接群 <群名>」 says so, src/prm/group_link.py)."""
        return self._all_wait.get(str(chat or ""), "") if self.all_on else ""

    def unconfirmed_of(self, deal_id) -> list:
        """The groups of this deal the scan linked by itself that nobody confirmed yet (``unconfirmed``):
        ``[{"chat", "name"}]`` (the console's 「是她的群」); one the scan took over by choosing whom the deal hangs on
        (老板拉的群里机器人自己选人) has ``picked`` too (PICK_TITLE / PICK_FIRST)."""
        return [{"chat": r["chat"], "name": r["name"],
                 **({"picked": str(r["picked"])} if r.get("picked") and not r.get("manual") else {})}
                for r in self._store.boss_groups((LINKED,), deal_id=deal_id) if self.unconfirmed(r["chat"])]

    def confirm(self, chat, *, actor: str = "console", how: str = "") -> dict:
        """A person says a group the scan linked by itself is hers (``how``: "sent", a draft of it a person sent; else
        the admin's 「确认接群」 or the console's 「是她的群」): kept in its row (``confirmed_at``, a restart keeps it), the
        deal's record says so.  ``{"ok": True, "chat", "name", "party_id", "deal_id"}`` or ``{"ok": False, "error"}``."""
        chat = str(chat or "")
        row = self._store.boss_group(chat)
        picked = bool(row and row.get("picked") and not row.get("manual"))
        if (row is None or row.get("state") != LINKED or chat not in self._linked
                or (row.get("manual") != AUTO and not picked)):
            return {"ok": False, "error": "这个群不是机器人自动接的群（或者已经不接了）"}
        out = {"ok": True, "chat": chat, "name": row["name"], "party_id": row.get("party_id"),
               "deal_id": row.get("deal_id"), **({"picked": True} if picked else {})}
        if row.get("confirmed_at") is not None:
            return {**out, "already": True}
        now = self._clock()
        self._store.update_boss_group(chat, now, states=(LINKED,), confirmed_at=now)
        if row.get("deal_id"):
            # (老板拉的群里机器人自己选人: ``picked`` instead of ``manual`` / ``auto``: it is a 老板拉的群, PrmService.event_out)
            what = {"picked": str(row["picked"])} if picked else {"manual": True, "auto": True}
            self._store.add_event(int(row["deal_id"]), int(row.get("party_id") or 0), EVENT,
                                  {"name": row["name"], "chat": chat, **what, "confirmed": True,
                                   **({"how": how} if how else {})},
                                  actor=actor if actor in ("console", "admin") else "system", now=now)
        logger.info("PRM: group %s… the scan linked: confirmed (%s)", chat[:8], how or actor)
        return out

    def _own(self) -> str:
        """This account's wxid as the backend says it now ("" when it cannot)."""
        ask = getattr(self._backend, "own_wxid", None)
        if not callable(ask):
            return ""
        try:
            return str(ask() or "")
        except Exception:
            return ""

    def her_side(self, row: dict, party: dict, sender: str, name: str = "") -> bool:
        """她那边的人 (PRM_GROUP_HER_SIDE on): is ``sender``, who wrote a line in her linked group, somebody of her side
        who is not the registered account (her assistant, her 商务)?  Anybody but her, us (``is_me``: this account's
        lines carry its wxid without the data folder's suffix), a boss (``who``: his wxid, or a member named like one),
        the admin, a cc user, and a registered creator (a stopped one too: another creator's words are never hers).
        Only in a group of at most PRM_BOSS_GROUP_MAX members (the row's, as last read: a big group an operator linked
        by hand keeps everybody else's lines as context, never a Mac job per member).  False with the switch off, and
        for a line without a sender (WeChat's own).  运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS, ``operators_on``): an
        agency's operator another deal hangs on (``operator_hook``) is of her side here too (``_side_member``).
        合作单挂在群上 (a deal that hangs on the group: its party's wxid an anchor, ``is_anchor``): nobody there is she,
        everybody but us, a boss, one of ours, the admin and a cc user is of her side, a registered creator of another deal
        (a stopped one, an operator hook) too: there she speaks for this creator; whatever PRM_GROUP_HER_SIDE says now
        (nobody else there could be drafted)."""
        sender = str(sender or "").strip()
        anchored = is_anchor((party or {}).get("wxid"))
        if ((not self._her_side and not anchored) or not sender or sender.endswith("@chatroom")
                or sender == str((party or {}).get("wxid") or "") or sender in self._reserved
                or is_me(sender, self._own()) or len((row or {}).get("members") or []) + 1 > self._max):
            return False
        if self.who(row or {}, sender, name) in (BOSS, US):
            return False                       # (a boss, one of ours: PRM_GROUP_OURS)
        if anchored:
            return True                        # (合作单挂在群上: everybody of her side speaks for this creator)
        return self._side_member(sender)

    def _side_member(self, wxid: str) -> bool:
        """May this member of a linked group (not the group's own party, not ours, not a boss) be of her side: no party
        at all (active or stopped: another creator's words are never hers), or (PRM_GROUP_OPERATORS) an operator another
        deal hangs on (``operator_hook``)."""
        return (self._store.party_by_wxid(wxid, include_inactive=True) is None
                or self.operator_hook(wxid) is not None)

    def operator_hook(self, wxid) -> Optional[dict]:
        """运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS on, ``operators_on``; else None): the registered creator with this
        wxid when she is an "operator hook": somebody the bot itself hung a deal on as the first of her side to speak,
        taken for an agency's operator.  None otherwise.  All of these, for the reasons each gives:

        - an active party: a creator a person stopped (停用) is never one (as before, the console asks);
        - a linked group of hers whose deal the scan hung on her as the first of her side to speak there (its row's
          ``picked`` in OPERATOR_PICKS: PICK_FIRST of 老板拉的群里机器人自己选人 / 没有登记达人的群也自己接手, and
          PICK_OWN_FIRST, the same choice made among the ones in the fewest other groups): no name, no being alone
          there told she is the creator, only that she spoke first, which an operator does.  PICK_TITLE (the group's
          name has her name), PICK_ONLY (nobody else there), PICK_OWN (she never spoke) and PICK_BESIDE (hung beside an
          operator) never make one;
        - the scan registered her right then (the deal's takeover record, EVENT for that group, ``new`` by the system)
          and nobody moved the deal since (no ``rehooked`` record: the card's 「改挂」 or 「接群」+「是 N」 is a person's
          word for that member; the scan's own move after the hook left chose by other rules).  A person's 「是她」,
          「接群」+「是 N」, a console registration, a creator the boss's private chat registered (PRM_BOSS_DM, adopted:
          ``new`` false): a person's word, never one.

        Nothing of her deal counts against it (2026-12-02, the coordinator: no ``creator_links`` row, no verified sample
        order, no 达人资料卡 or premise account is asked for): those say who the creator of the deal is, never who the
        member it hangs on is, and every healthy deal gets an account sooner or later (「是这个号 N」 links one to the
        hook's party), so an operator would stop being one and her next group would wait again.  The trade-off: a real
        creator who happened to be the first speaker of her own group counts as one too; a second group with her is then
        a new deal, unconfirmed (every draft waits), that a person moves (「接群 <群名>」 + 「是 N」, 「改挂」) or drops
        (「不接群 <群名>」).  Read from prm.db each time (a person's re-hook counts at once)."""
        if not self.operators_on:
            return None
        wxid = str(wxid or "").strip()
        party = self._store.party_by_wxid(wxid) if wxid and not wxid.endswith("@chatroom") else None
        if party is None:
            return None
        pid = int(party["id"])
        for row in self._store.boss_groups((LINKED,)):
            if (int(row.get("party_id") or 0) != pid or str(row.get("picked") or "") not in OPERATOR_PICKS
                    or row.get("manual") not in (None, 0, False, AUTO)):
                continue
            records = [ev for ev in reversed(self._store.events(int(row.get("deal_id") or 0), limit=None,
                                                                 kinds=(EVENT,)))
                       if str((ev.get("detail") or {}).get("chat") or "") == row["chat"]]
            if (records and records[0]["detail"].get("new") is True and records[0].get("actor") == "system"
                    and not any("rehooked" in (ev.get("detail") or {}) for ev in records)):
                return party
        return None

    def side_ids(self, row: dict, party: dict) -> set:
        """The members of her linked group who are of her side (``her_side``, by the row's members as last read)."""
        if not self._her_side and not is_anchor((party or {}).get("wxid")):
            return set()
        return {str(m.get("wxid") or "") for m in (row or {}).get("members") or []
                if self.her_side(row, party, str(m.get("wxid") or ""), str(m.get("name") or ""))}

    def linked(self, chat: str) -> Optional[dict]:
        """The row of a group the bot took over, or None (not one, or the feature off)."""
        if not self.is_linked(chat):
            return None
        row = self._store.boss_group(str(chat))
        return row if row is not None and row["state"] == LINKED else None

    def party_of(self, chat: str) -> Optional[dict]:
        """Her party, when this is a group the bot took over and she is still on the list (active)."""
        row = self.linked(chat)
        party = self._store.party(int(row["party_id"])) if row is not None and row.get("party_id") else None
        return party if party is not None and party.get("active") else None

    def party_has_group(self, party_id) -> bool:
        """Is a group the bot took over (or one linked by hand) linked to this creator (her drafts go to the chat she
        wrote in)?"""
        try:
            return int(party_id) in self._linked.values()
        except (TypeError, ValueError):
            return False

    def masks(self, party: Optional[dict]) -> bool:
        """Do her words go to the Mac with the bosses' names hidden (``hide``)?  A creator with a group the bot took
        over, or one being taken over right now (registered, her group not linked yet: her new-friend catch-up may be
        read meanwhile, second review 2026-10-31 F9; ``_taking`` only holds one while the scan, a 「是她」 or a link by
        hand takes her)."""
        party = party or {}
        return self.party_has_group(party.get("id")) or str(party.get("wxid") or "") in self._taking

    def reach_group(self, party_id) -> Optional[dict]:
        """The newest group the bot took over for this creator that she is still in (``reach_groups``' first), or None:
        where a packet the bot starts itself goes when she has no private chat with us (PrmService ``_reaching``)."""
        groups = self.reach_groups(party_id)
        return groups[0] if groups else None

    def reach_groups(self, party_id) -> list:
        """The groups the bot took over for this creator that she is still in (no ``LEFT_NOTICE`` on her deal), the
        newest first: the ones a packet the bot starts itself may go to (PrmService ``_reaching``; PRM_REACH_LAST_SPOKE:
        the one where her side last spoke).  Only a group the bot reads and drafts in now (``is_linked``: a row the scan
        took over while PRM_BOSS_GROUPS was on is none while it is off, review 2026-11-09; a deal's read-only 三方群 has no
        such row)."""
        if not self.party_has_group(party_id):
            return []
        out = []
        for row in self._store.boss_groups((LINKED,)):
            if int(row.get("party_id") or 0) != int(party_id) or row["chat"] not in self._linked:
                continue
            deal = self._store.deal(int(row.get("deal_id") or 0)) or {}
            if not any(n.get("key") == LEFT_NOTICE + row["chat"] for n in deal.get("notices") or []):
                out.append(row)
        return out

    def knows_private(self, wxid: str) -> Optional[bool]:
        """Does the backend have her private chat (she is our friend)?  Its quiet ``has_private_chat`` (no log), its
        answer kept KNOWS_SEC per creator (the sender thread asks every round for a step owed); False for a backend
        without it (as before).  None (re-review 2026-11-11 N1): it could not answer now (it raised, the database is
        not readable, this account's wxid is not known yet): not kept, asked again next time; never taken for "she has
        no private chat".  Never the send path's ``chat_target`` (it logs an error with her wxid for a chat it cannot
        name).  A wxid that is no WeChat id (an anchor, 老板私聊交代的事's placeholder: ``anchor.made_up``): False, the
        backend never asked."""
        wxid = str(wxid or "")
        if made_up(wxid):
            return False
        now = self._clock()
        kept = self._knows.get(wxid)
        if kept is not None and now - kept[0] < KNOWS_SEC:
            return kept[1]
        ask = getattr(self._backend, "has_private_chat", None)
        if not callable(ask) or not wxid:
            return False
        if not self._readable() or (callable(getattr(self._backend, "own_wxid", None)) and not self._own()):
            return None
        try:
            known = bool(ask(wxid))
        except Exception:
            logger.debug("PRM: boss groups: a private chat could not be looked up", exc_info=True)
            return None
        self._knows[wxid] = (now, known)
        return known

    def who(self, row: dict, sender: str, name: str = "") -> str:
        """Who wrote a line of the group that is not hers: 老板 (a boss of PRM_GROUP_WITH: his wxid, or a member named like
        him), 我们 (one of our people, PRM_GROUP_OURS: the same way) or 群成员.  ``name``: the sender's name as the message
        gives it."""
        sender = str(sender or "")
        if sender in {str(b.get("wxid") or "") for b in row.get("boss") or []} | set(self._bosses):
            return BOSS
        keys = {_key(n) for n in self._with} - {""}
        names = [name, *(m.get("name") for m in row.get("members") or [] if m.get("wxid") == sender)]
        if keys and any(_key(n) in keys for n in names if n):
            return BOSS
        if sender in self._ours_ids:           # (re-review 2026-11-11 N6: our people by their resolved contact only)
            return US
        return MEMBER

    def is_boss(self, chat: str, sender: str, name: str = "") -> Optional[bool]:
        """老板在群里 @ 我们没人管时提醒管理员 (PRM_BOSS_AT_TELL, src/prm/boss_at_tell.py): is ``sender`` (``name``: as the
        message gives it) who wrote in this group a boss, as ``who`` tells one (his wxid as last read, a member named like
        a boss of PRM_GROUP_WITH; the group's row, linked or not, when there is one)?  None: not known yet (PRM_GROUP_WITH
        names bosses whose wxids were never read: ``boss_wxids`` reads them).  False with no boss named, or no sender."""
        sender = str(sender or "")
        if not sender or not self._with:
            return False
        if self.who(self._store.boss_group(str(chat or "")) or {}, sender, name) == BOSS:
            return True
        return False if self._bosses_at else None

    def boss_said(self, row: dict, line: str) -> bool:
        """Does one of WeChat's own lines of the group name a boss (「"老板测试" 撤回了一条消息」: not hers)?"""
        names = {str(b.get("name") or "") for b in row.get("boss") or []} | set(self._with)
        return any(n and n in str(line or "") for n in names)

    def recall_is_hers(self, row: dict, party: dict, line: str, sender: str = "", recent: bool = True,
                       side=()) -> bool:
        """Is one of WeChat's lines of a linked group somebody's recall (``edge.text.recall_by`` "them": not ours) that
        is hers (PrmService ``_system_line``: every draft of hers not sent waits for a person)?  ``sender``: who wrote
        the line WeChat took back, when it rewrote that line in place (the backend's ``recalled_id``, ``sender_of``):
        hers only when it was hers.  Else by the name in it: hers when it is her name (as this account sees her in the
        group, or her 称呼; spaces and case aside); never when it is a boss's (``boss_said``: PRM_GROUP_WITH, the bosses'
        names kept) or another member's we know (review 2026-11-09).  Any other name: in a 老板拉的群 hers (she is the
        one there besides us and the boss); in a group linked by hand only when she wrote there lately (``recent``:
        within HER_RECALL_SEC, PrmService; second check 2026-11-09: a stranger's recall, the boss's under his nickname,
        held all her drafts, her private ones too).  ``side`` (她那边的人, ``side_ids``): the members whose lines are
        drafted as hers: a recall of theirs is hers too."""
        if edge_text.recall_by(line) != "them":
            return False
        her = str(party.get("wxid") or "")
        hers = {her} | {str(w) for w in side or ()}
        if sender:
            return sender in hers
        if self.boss_said(row, line):
            return False
        said = " ".join(str(line or "").split()).split(edge_text.RECALL_MARK, 1)[0]
        who = _key(said.strip().strip('"“”「」\'').strip())
        members = row.get("members") or []
        if who and who in {_key(m.get("name")) for m in members if m.get("wxid") in hers} | {_key(party.get("name"))}:
            return True
        known = {_key(m.get("name")) for m in members if m.get("wxid") not in hers}
        known |= {_key(b.get("name")) for b in row.get("boss") or []} | {_key(n) for n in self._with}
        if who and who in known - {""}:
            return False
        return recent if row.get("manual") else True

    def hide(self, text) -> str:
        """``text`` with each boss's name (PRM_GROUP_WITH: spaces and case aside) as PRM_BOSS_CALL: what goes to the Mac
        (a group job's name, the lines it is told, her words and ours there) never has the bosses' names."""
        text = str(text or "")
        if not text:
            return text
        names = tuple(sorted({n for n in self._with if _key(n)}, key=len, reverse=True))
        if names != self._hide_for:
            self._hide_re = re.compile("|".join(r"\s*".join(re.escape(ch) for ch in n if not ch.isspace())
                                                for n in names), re.IGNORECASE) if names else None
            self._hide_for = names
        pattern = self._hide_re
        return pattern.sub(lambda m: self._call, text) if pattern is not None else text

    def record_msg(self, msg: dict, party: Optional[dict] = None, row: Optional[dict] = None) -> dict:
        """A forwarded 聊天记录 (src/edge/text.py ``record_of``) told where the bosses' names never go to the Mac (a 老板拉的
        群 and her lines there, her 三方群, a creator the boss introduced: ``hide``'s places): a copy of ``msg`` whose
        record calls each person 老板 [PRM_BOSS_CALL] (a boss: his wxid, or a hash of it, among the ids WeChat wrote of
        the line, or a name of PRM_GROUP_WITH, or his name in this account), 她 (``party``: her wxid or its hash, her
        称呼, her name as a member of ``row``), 我们 (this account), and anybody else 甲, 乙 … in the order they first
        speak (OTHER_LABELS; then OTHERS_LABEL).  Forwarded by one of the bosses or by her, with two people in it of
        whom the other is known: the one left is who forwarded it.  The names of the people found are their labels in
        the words too (two characters or more), and the record's title (it may name anybody) is left out.  Any other
        message: ``msg`` itself."""
        record = edge_text.record_of(msg)
        if record is None:
            return msg
        party, row = party or {}, row or {}
        items, roles, spoken, _ = self._record_people(msg, record, party, row)
        labels, others = {"boss": self._call, "her": HER_LABEL, "us": US_LABEL}, iter(OTHER_LABELS)
        called = {key: labels[r] if r else next(others, OTHERS_LABEL) for key, r in roles.items()}
        by_name = {n: called[key] for key, names in spoken.items() for n in names}
        pattern = _names_re(by_name)
        lookup = {"".join(n.split()).casefold(): label for n, label in by_name.items()}

        def unnamed(words: str) -> str:
            if pattern is None:
                return words
            return pattern.sub(lambda m: lookup.get("".join(m.group(0).split()).casefold(), m.group(0)), words)

        told = [{"name": called.get(_key(i.get("name")), "") if _key(i.get("name")) else "",
                 "text": unnamed(str(i.get("text") or "")), "ids": []} for i in items]
        special = dict(msg.get("special") or {})
        special["record"] = {**record, "title": "", "items": told}
        return {**msg, "special": special}

    def _record_people(self, msg: dict, record: dict, party: dict, row: dict) -> tuple:
        """Who the people of a forwarded 聊天记录 are, as ``record_msg`` tells them: ``(items, roles, spoken, role)``: its
        items (the dicts), each person's role by the key of the name the record gives ("boss", "her", "us", or "" for
        anybody else; with two people of whom the other is known, one forwarded by a boss or by her: the one left is
        who forwarded it), the names the record gives each, and ``role(item)``: one item's role by itself."""
        her = str(party.get("wxid") or "")
        bosses = ({str(b.get("wxid") or "") for b in row.get("boss") or []} | set(self._bosses)) - {""}
        boss_ids = set().union(*(_hashes(w) for w in bosses)) if bosses else set()
        own = ""
        if callable(getattr(self._backend, "own_wxid", None)):
            try:
                own = str(self._backend.own_wxid() or "")
            except Exception:
                own = ""
        boss_keys = ({_key(n) for n in self._with} | {_key(b.get("name")) for b in row.get("boss") or []}
                     | {_key(n) for n in self._bosses.values()}) - {""}
        her_keys = ({_key(party.get("name"))} | {_key(m.get("name")) for m in row.get("members") or []
                                                 if her and m.get("wxid") == her}) - {""}
        sender = str(msg.get("sender_id") or "")
        if her and sender == her:
            her_keys = (her_keys | {_key(msg.get("sender_name"))}) - {""}
        own_keys = {_key(getattr(self._config, "bot_display_name", ""))} - {""}

        def role(item: dict) -> str:
            ids = {str(i).lower() for i in item.get("ids") or []}
            key = _key(item.get("name"))
            if ids & boss_ids or key in boss_keys:
                return "boss"
            if ids & _hashes(her) or key in her_keys:
                return "her"
            if ids & _hashes(own) or key in own_keys:
                return "us"
            return ""

        items = [i for i in record.get("items") or [] if isinstance(i, dict)]
        roles: dict[str, str] = {}                     # each person by the key of the name the record gives
        spoken: dict[str, set] = {}                    # ... and the names it gives them
        for item in items:
            key = _key(item.get("name"))
            if not key:
                continue
            spoken.setdefault(key, set()).add(" ".join(str(item.get("name") or "").split()))
            roles[key] = roles.get(key) or role(item)
        forwarded = ("boss" if sender in bosses or self.who(row, sender, str(msg.get("sender_name") or "")) == BOSS
                     else "her" if her and sender == her else "")
        unknown = [k for k, r in roles.items() if not r]
        if forwarded and len(roles) == 2 and len(unknown) == 1 and forwarded not in roles.values():
            roles[unknown[0]] = forwarded               # (her chat with him, forwarded by one of the two)
        return items, roles, spoken, role

    def record_writers(self, msg: dict, party: Optional[dict] = None, row: Optional[dict] = None) -> dict:
        """聊天记录里的图也交给起草 (PRM_RECORD_PICTURES): who wrote each item of a forwarded 聊天记录, by its place (1, 2 … in
        the record's items, as PRM_PICTURE_TEXT's notes number them): "her", "boss", "us" as ``record_msg`` tells them
        (one of our people of PRM_GROUP_OURS too), "side" (another member of ``row`` who is of her side, ``_side_people``:
        by the name the record gives, or an id WeChat wrote of the line; or, with two people in it of whom the other is
        known, the one left when one of her side forwarded it), or "" (anybody else); {} for any other message."""
        record = edge_text.record_of(msg)
        if record is None:
            return {}
        party, row = party or {}, row or {}
        _, roles, _, role = self._record_people(msg, record, party, row)
        side = self._side_people(row, party)
        side_keys = {_key(m.get("name")) for m in side} - {""}
        side_ids = set().union(*(_hashes(m.get("wxid")) for m in side)) if side else set()
        ours_keys = {_key(n) for n in self._ours_ids.values()} - {""}
        ours_ids = set().union(*(_hashes(w) for w in self._ours_ids)) if self._ours_ids else set()
        unknown = [k for k, r in roles.items() if not r]
        sender = str(msg.get("sender_id") or "")
        if sender and any(m.get("wxid") == sender for m in side) and len(roles) == 2 and len(unknown) == 1:
            roles[unknown[0]] = "side"                  # (her side's chat with her or a boss, forwarded by that one)
        out: dict = {}
        for n, item in enumerate(record.get("items") or [], 1):
            if not isinstance(item, dict):
                continue
            key = _key(item.get("name"))
            got = (roles.get(key) if key else "") or role(item)
            ids = {str(i).lower() for i in item.get("ids") or []}
            if not got and (ids & ours_ids or (key and key in ours_keys)):
                got = "us"
            if not got and (ids & side_ids or (key and key in side_keys)):
                got = "side"
            out[str(n)] = got
        return out

    def _side_people(self, row: dict, party: dict) -> list:
        """The members of ``row`` of her side besides her (``her_people``), none of them a registered creator (a stopped
        one too: another creator's words are never hers) but an operator another deal hangs on (PRM_GROUP_OPERATORS,
        ``_side_member``).  合作单挂在群上 (an anchor): every one of them (``her_side``)."""
        her = str((party or {}).get("wxid") or "")
        return [m for m in self.her_people(row, party)
                if m.get("wxid") and m["wxid"] != her and (is_anchor(her) or self._side_member(m["wxid"]))]

    def note_line(self, chat: str, written: float) -> None:
        """A line of the group was handled, ours too (where the watch starts after a restart: ``_since``)."""
        self._store.note_boss_group_line(chat, written)

    def add_context(self, chat: str, who: str, text: str, at: float, ask: bool = False,
                    pictures: Optional[list] = None) -> Optional[int]:
        """The boss's (or another member's) line, masked, for her next job (``job_group``); its number.  At most LINE_CHARS
        (a forwarded 聊天记录: RECORD_LINE_CHARS, ``line_chars``).  ``ask`` (PRM_BOSS_ASKS: a record a boss handed over,
        PrmService._record_ask): the kept line says so (``"ask": True``; never told to the Mac): the group's 开场白 answers
        it (PrmService._kept_ask).  ``pictures`` (PRM_RECORD_PICTURES: the files of that record's pictures, src/prm/
        record_files.py ``picture``): kept with the line (never told to the Mac as they are: ``kept_pictures``)."""
        text = str(text or "")
        line = {"who": who, "at": float(at), "text": text[:line_chars(text)], **({"ask": True} if ask else {}),
                **({"pictures": [dict(p) for p in pictures]} if pictures else {})}
        return self._store.add_boss_group_line(chat, line, LINES_KEPT)

    def kept_pictures(self, chat: str) -> list:
        """PRM_RECORD_PICTURES: the record pictures kept with the lines a job of this group is told (``job_group``'s:
        the newest LINES_TOLD, a group linked by hand's LINES_TOLD_MANUAL), oldest line first; [] for none."""
        row = self._store.boss_group(str(chat or "")) or {}
        lines = [x for x in row.get("lines") or [] if isinstance(x, dict)][
            -(LINES_TOLD_MANUAL if row.get("manual") else LINES_TOLD):]
        return [dict(p) for x in lines for p in x.get("pictures") or [] if isinstance(p, dict)]

    def job_group(self, chat: str) -> dict:
        """A group job's ``meta.group``: ``{"name", "boss", "lines"}``: the group's name and ``boss`` [PRM_BOSS_CALL] (the
        bosses' names never go to the Mac: ``hide``), ``lines`` the boss's and the other members' lines kept and not
        answered yet, at most LINES_TOLD (the newest), oldest first, each ``{"who": 老板 | 群成员, "at": "MM-DD HH:MM",
        "text", "seq"}`` (masked, at most LINE_CHARS, a forwarded 聊天记录 RECORD_LINE_CHARS; ``seq`` its number: a reply
        sent drops these, ``replied``).  A group linked by hand (接手任何合作群) also has ``manual`` True and ``others``:
        how many are in it besides her, us and a boss; ``boss`` only when one of PRM_GROUP_WITH is in it ([] else); its
        ``lines`` are the newest LINES_TOLD_MANUAL and may be hers (她) and ours (我们) too (the catch-up's).  她那边的人
        (PRM_GROUP_HER_SIDE on): ``her_side`` True (the lines of her side's other people are drafted too, each marked
        HER_SIDE_MARK in the job's text; a kept one's ``who`` is HER_SIDE); no key at all with the switch off, but for a
        group whose deal hangs on the group (合作单挂在群上: everybody there is her side, ``her_side``)."""
        row = self._store.boss_group(chat) or {}
        manual = bool(row.get("manual"))
        lines = [x for x in row.get("lines") or [] if isinstance(x, dict)][-(LINES_TOLD_MANUAL if manual else LINES_TOLD):]
        out = {"name": mask_name(self.hide(row.get("name")))[:NAME_CHARS], "boss": [self._call],
               "lines": [{"who": str(x.get("who") or MEMBER), "at": _clock_text(x.get("at")),
                          "text": self.hide(x.get("text"))[:line_chars(x.get("text"))], "seq": int(x.get("seq") or 0)}
                         for x in lines]}
        if manual:
            party = self._store.party(int(row.get("party_id") or 0)) if row.get("party_id") else None
            her = str((party or {}).get("wxid") or "")
            bosses = self._bosses_in(row)
            out.update(manual=True, others=sum(1 for m in row.get("members") or []
                                               if m.get("wxid") not in bosses and m.get("wxid") != her
                                               and self.who(row, str(m.get("wxid") or ""), str(m.get("name") or ""))
                                               != US))
            if not bosses:
                out["boss"] = []
        if self._her_side or (row.get("party_id") and is_anchor(
                (self._store.party(int(row["party_id"])) or {}).get("wxid"))):
            out["her_side"] = True
        return out

    def has_boss(self, row: dict) -> bool:
        """Is a boss of PRM_GROUP_WITH among this group's members (``_bosses_in``)?  A group linked by hand without one
        is no 三方群 (``_link``) and its lines are no 三方群 lines (PrmService ``_group_line``, review 2026-11-09)."""
        return bool(self._bosses_in(row or {}))

    def boss_ids(self, row: dict) -> set:
        """The wxids of the bosses among a group's members (``_bosses_in``): whose private chats PRM_BOSS_PREMISE reads."""
        return self._bosses_in(row or {})

    def her_people(self, row: dict, party: dict) -> list:
        """老板私聊转来的聊天记录也算前提 (PRM_BOSS_PREMISE): who of a linked group is of her side, as a record a boss forwarded
        may name them: her (her 称呼, and her name as a member) and every other member who is neither us, a boss, one of
        our people (PRM_GROUP_OURS), the admin nor a cc user (``[{"wxid", "name"}]``, names as this account sees them)."""
        her = str((party or {}).get("wxid") or "")
        own = self._own()
        bosses = self._bosses_in(row or {})
        out = [{"wxid": her, "name": str((party or {}).get("name") or "")}] if her else []
        for member in (row or {}).get("members") or []:
            wxid, name = str(member.get("wxid") or ""), str(member.get("name") or "")
            if (not wxid or wxid in bosses or wxid in self._reserved or wxid.endswith("@chatroom")
                    or (own and is_me(wxid, own)) or self.who(row, wxid, name) in (BOSS, US)):
                continue
            out.append({"wxid": wxid, "name": name})
        return out

    def _premise_of(self, party: dict, chat: str) -> None:
        """PRM_BOSS_PREMISE (``premise``): the bot starts drafting in this group for her; a group with a boss in it has
        what he forwarded to this account privately looked at (PrmService._premise_at_link) before its lines are read.
        Never raises."""
        if self._premise is None:
            return
        row = self._store.boss_group(str(chat or ""))
        if row is None or not self._bosses_in(row):
            return
        try:
            self._premise(party, row)
        except Exception:
            logger.exception("PRM: group %s…: what a boss forwarded privately could not be looked at", str(chat)[:8])

    def boss_wxids(self) -> dict:
        """老板私聊交代的事 (PRM_BOSS_DM): the bosses' wxids -> their names (PRM_GROUP_WITH, each a name exactly one contact
        has: ``contact_ids``; read again when due, ``_read_bosses``); {} while none is known or the backend cannot say."""
        if not callable(getattr(self._backend, "contact_ids", None)):
            return {}
        with self._lock:
            self._read_bosses(self._names(), self._clock())
            return dict(self._bosses)

    def wechat_time(self, now: float) -> float:
        """This PC's time ``now`` on WeChat's clock (``_wechat_time``)."""
        return self._wechat_time(now)

    def _adopted(self, wxid: str, name: str, row: dict) -> Optional[dict]:
        """PRM_BOSS_DM's ``adopt_hook`` (None off, or nothing of it fits): the creator registered from the boss's private
        chat this member stands for, re-keyed to the member's wxid.  Never raises."""
        if self.adopt_hook is None:
            return None
        try:
            return self.adopt_hook(wxid, name, str(row.get("name") or ""))
        except Exception:
            logger.exception("PRM: group %s…: a creator of the boss's private chat could not be looked for",
                             str(row.get("chat") or "")[:8])
            return None

    def _landed(self, party: dict, chat: str) -> None:
        """PRM_BOSS_DM's ``landed_hook``: a group landed on her deal.  Never raises."""
        if self.landed_hook is None:
            return
        row = self._store.boss_group(str(chat or ""))
        if row is None:
            return
        try:
            self.landed_hook(party, row)
        except Exception:
            logger.exception("PRM: group %s…: what is owed her group could not be looked at", str(chat)[:8])

    def _bosses_in(self, row: dict) -> set:
        """The wxids of the bosses (PRM_GROUP_WITH: by wxid, or a member named like one) among a group's members."""
        keys = {_key(n) for n in self._with} - {""}
        known = {str(b.get("wxid") or "") for b in row.get("boss") or []} | set(self._bosses)
        return {str(m.get("wxid") or "") for m in row.get("members") or []
                if m.get("wxid") in known or (keys and _key(m.get("name")) in keys)} - {""}

    def replied(self, chat: str, seqs=None) -> int:
        """We answered in the group: the kept lines numbered ``seqs`` go (the ones the sent reply's job was told:
        ``told_lines``); None (an operator's own line there): every line kept now.  A line kept later stays, whenever it
        was written (the watch's catch-up hands on old lines late).  Returns how many went."""
        return self._store.boss_group_replied(chat, seqs, self._clock())

    def first_time(self, chat: str, message_id, sender: str = "") -> bool:
        """Is this line of a linked group handed on for the first time (the route and ``_replay`` may both have it)?
        ``sender``: who wrote it, kept for a recall of it (``sender_of``), the last SEEN_IDS lines."""
        key = str(message_id or "")
        if not key:
            return True
        with self._seen_lock:
            seen = self._seen.setdefault(str(chat), deque(maxlen=SEEN_IDS))
            if key in seen:
                return False
            seen.append(key)
            if sender:
                said = self._said.setdefault(str(chat), OrderedDict())
                said[key] = str(sender)
                while len(said) > SEEN_IDS:
                    said.popitem(last=False)
            return True

    def sender_of(self, chat: str, message_id) -> str:
        """Who wrote this line of a linked group (``first_time``), "" when it is not known (not handed on lately, or
        before a restart): a recall WeChat wrote over it in place names its row (``recalled_id``)."""
        with self._seen_lock:
            return str((self._said.get(str(chat)) or {}).get(str(message_id or "")) or "")

    # ── the scan ──────────────────────────────────────────────────────────

    def sweep(self) -> Optional[int]:
        """Each round of PRM's sender thread (PrmService.tick): the group 开场白 whose watch caught up (``_openings``),
        then the scan when it is due (every BOSS_SCAN_SEC; the first one at once): ``scan``'s answer, None when it is
        not due.  The groups linked by hand are looked at every BOSS_SCAN_SEC too (is she still in them,
        ``_look_at_linked``) while the scan does not run (the switch off, or it cannot look: ``why_not``).  Then, with
        PRM_GROUPS_AUTO_LINK on, the scan that links groups by itself when it is due (``auto_scan``)."""
        now = self._clock()
        if self._ours_names and callable(getattr(self._backend, "contact_ids", None)):
            with self._lock:                   # (PRM_GROUP_OURS: read with the bosses' when due, ``_read_bosses``)
                self._read_bosses(self._names(), now)
        if self._due:
            self._openings(now)
        if self._manual and (not self._on or self.why_not()) and now - self._manual_looked >= BOSS_SCAN_SEC:
            self._manual_looked = now
            try:
                own = str(self._backend.own_wxid() or "") if callable(getattr(self._backend, "own_wxid", None)) else ""
                if own:
                    self._look_at_linked(own, now, manual_only=True)
            except Exception:
                logger.exception("PRM: the groups linked by hand could not be looked at; again in %d s", BOSS_SCAN_SEC)
        taken = None if self._scanned and now - self._scanned < BOSS_SCAN_SEC else self.scan()
        if self._auto and (not self._auto_scanned or now - self._auto_scanned >= BOSS_SCAN_SEC):
            self.auto_scan()                   # 群自己接上: after the boss scan (a new 老板拉的群 is its to take over)
        if self._linked and now - self._noname_at >= BOSS_SCAN_SEC:
            self._noname_at = now
            try:
                self._noname_notices(now)      # 群还没有群名: a group the bot drafts in that WeChat gives no name
            except Exception:
                logger.exception("PRM: the groups' names could not be looked at; again in %d s", BOSS_SCAN_SEC)
        self._tell_owed(now)
        return taken

    # ── 群还没有群名 (2026-11-21) ─────────────────────────────────────────

    def group_named(self, chat: str) -> Optional[str]:
        """The name WeChat gives a group the bot reads, as the backend says it (``group_name``): "" none, None when the
        backend cannot say (no ``group_name``: the Mac's edge side; not a group).  Never raises."""
        named = getattr(self._backend, "group_name", None)
        chat = str(chat or "")
        if not callable(named) or not chat.endswith("@chatroom"):
            return None
        try:
            return " ".join(str(named(chat) or "").split())
        except Exception:
            logger.exception("PRM: group %s…: its name could not be asked for", chat[:8])
            return None

    def group_read(self, chat: str) -> bool:
        """Has the backend read this group since its watch began (``watch_caught_up``; a backend that cannot say: yes)?
        Before that a name WeChat gives is not read yet either: ``group_named`` "" says nothing then."""
        caught = getattr(self._backend, "watch_caught_up", None)
        try:
            return not callable(caught) or bool(caught(str(chat or "")))
        except Exception:
            logger.exception("PRM: group %s…: whether it was read could not be asked", str(chat or "")[:8])
            return False

    def unnamed(self, chat: str) -> bool:
        """Is this a group the backend read that WeChat gives no name (a send would be refused: GROUP_NO_NAME)?"""
        return self.group_named(chat) == "" and self.group_read(chat)

    def _noname_state(self) -> dict:
        try:
            raw = json.loads(self._store.meta_value(NONAME_STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        return {key: {str(c): _num(at) or 0.0 for c, at in (raw.get(key) or {}).items()}
                if isinstance(raw.get(key), dict) else {} for key in ("told", "named")}

    def _noname_notices(self, now: float) -> int:
        """群还没有群名: each group the bot reads and drafts in now (``linked_chats``) that the backend read and WeChat
        gives no name (``unnamed``) gets one line for the admin's chat (NONAME_NOTICE: who is in it, that its drafts
        cannot go in, how to name it); one told so that WeChat gives a name later gets one more (NAMED_NOTICE).  Never
        twice for a group (NONAME_STATE in prm_meta, a restart between too); queued with the scans' lines (``_auto_owe``
        with NONAME_TAG: AUTO_TELL_MAX a round, tried again).  A backend without ``group_name``: nothing.  Returns how
        many lines were queued."""
        if not callable(getattr(self._backend, "group_name", None)):
            return 0
        kept = self._noname_state()
        queued = 0
        for chat in sorted(self.linked_chats()):
            name = self.group_named(chat)
            row = self._store.boss_group(chat)
            if name is None or row is None or row["state"] != LINKED or not self.group_read(chat):
                continue
            auto = self._auto_named(chat, row, name) if self.auto_name.on else None
            if auto == "wait":
                continue                       # (新群自动起名: typed, its read-back waits; no line meanwhile)
            if auto == AUTO_NAMED:
                kind, mark = AUTONAMED_NOTICE, "named"
                kept["told"].setdefault(chat, now)
            elif not name and chat not in kept["told"]:
                kind, mark = NONAME_NOTICE, "told"
            elif name and chat in kept["told"] and chat not in kept["named"]:
                kind, mark = NAMED_NOTICE, "named"
            else:
                continue
            bosses = self._bosses_in(row)
            people = [self._call if m.get("wxid") in bosses else str(m.get("name") or "").strip()
                      for m in row.get("members") or []]
            party = self._store.party(int(row["party_id"])) if row.get("party_id") else None
            self._auto_owe(self._auto_state(), "", chat, kind,
                           {"chat": chat, "name": name, "manual": row.get("manual") or 0, "party": party,
                            "members": [p for p in dict.fromkeys(people) if p]}, now, tag=NONAME_TAG)
            kept[mark][chat] = now
            queued += 1
            logger.info("PRM: group %s…: %s; the admin's chat is told once", chat[:8],
                        "WeChat gives it no name, its drafts cannot be sent" if kind == NONAME_NOTICE
                        else "the bot named it" if kind == AUTONAMED_NOTICE else "WeChat gives it a name now")
        if queued:
            there = {r["chat"] for r in self._store.boss_groups()}
            self._store.set_meta_value(NONAME_STATE, json.dumps(
                {key: {c: at for c, at in found.items() if c in there} for key, found in kept.items()},
                ensure_ascii=False, sort_keys=True))
        return queued

    def lock_held(self) -> bool:
        """Does THIS thread hold BossGroups' lock (a scan, a pick, a link: the premise hook runs under it)?  The window
        chores (窗口里点开没下载的图, 新群自动起名) never drive the WeChat window, nor wait for its lock, while it does: a
        send holding the window lock must never wait on this one.  True when it cannot be told (the safe side)."""
        owned = getattr(self._lock, "_is_owned", None)
        try:
            return bool(owned()) if callable(owned) else False
        except Exception:
            return True

    def _auto_named(self, chat: str, row: dict, name: str) -> Optional[str]:
        """新群自动起名 (PRM_GROUP_AUTO_NAME on) for a group ``_noname_notices`` looks at: AUTO_NAMED once the name the bot
        typed is WeChat's (``GroupAutoName.read_back``), "wait" while it may still come, or when the bot typed it just
        now (``try_name``: once a day, a group with no name, after her name on the deal); None otherwise (the lines as
        before: the read-back failed, the try did not work or was not made)."""
        verdict = self.auto_name.read_back(chat, name)
        if verdict == AUTO_NAMED:
            return AUTO_NAMED
        if verdict is None and self.auto_name.typed(chat):
            return "wait"
        if name or verdict is not None:
            return None
        party = self._store.party(int(row["party_id"])) if row.get("party_id") else None
        if party is None:
            return None
        return "wait" if self.auto_name.try_name(chat, str(party.get("name") or "")) == AUTO_TYPED else None

    def _tell_owed(self, now: float) -> int:
        """The lines owed that no scan sent (another feature's, ``owe``; a scan that does not run, its switch off): at most
        once every BOSS_SCAN_SEC, as a scan does (``_auto_tell``).  Never raises."""
        if self._told_at and now - self._told_at < BOSS_SCAN_SEC:
            return 0
        self._told_at = now
        try:
            kept = self._auto_state() if self._auto_kept is not None or self._store.meta_value(AUTO_STATE) else None
            if not kept or not kept["owed"]:
                return 0
            return self._auto_tell(kept)
        except Exception:
            logger.exception("PRM: the lines owed to the admin's chat could not be sent; again in %d s", BOSS_SCAN_SEC)
            return 0

    def scan(self) -> Optional[int]:
        """One scan now: None when it did not look (off, the backend cannot, something in the way: ``why_not``), else how
        many groups it took over (the first run only keeps the baseline: 0).  Never raises."""
        if not self._on or not self._with or not self._can_scan():
            return None
        now = self._clock()
        self._scanned = now
        try:
            with self._lock:
                return self._scan(now)
        except Exception:
            logger.exception("PRM: boss groups: the scan failed; it looks again in %d s", BOSS_SCAN_SEC)
            return None

    def _baseline(self) -> Optional[set]:
        raw = self._store.meta_value(BASELINE)
        if raw in (None, ""):
            return None
        try:
            ids = json.loads(raw)
        except ValueError:
            ids = []
        return {str(i) for i in ids} if isinstance(ids, list) else set()

    def _baseline_at(self) -> Optional[float]:
        return _num(self._store.meta_value(BASELINE_AT))

    def _scan(self, now: float) -> Optional[int]:
        names = self._names()
        if not names:
            return None
        baseline = self._baseline()
        if baseline is None:                   # the first run: the groups there are now are never "new"
            ids = self._backend.group_ids()
            if ids is None:
                self._why = "微信数据库现在读不了，能读了以后才开始找老板拉的群"
                return None
            self._store.set_meta_value(BASELINE, json.dumps(sorted(str(i) for i in ids)))
            self._store.set_meta_value(BASELINE_AT, repr(float(self._wechat_clock(now))))
            self._why = ""
            logger.info("PRM: boss groups: the %d group(s) there are now are never taken over (the baseline)", len(ids))
            return 0
        if self._baseline_at() is None:        # (a baseline kept before its time was: it counts from now)
            self._store.set_meta_value(BASELINE_AT, repr(float(self._wechat_clock(now))))
        own = str(self._backend.own_wxid() or "")
        if not own:
            self._why = "还不知道这个微信号自己的 wxid（微信数据库还没读到），稍后自动再找"
            return None
        self._read_bosses(names, now)
        if not self._bosses:                   # (no boss known at all: nothing can be looked for)
            self._why = (NO_READ_WHY if self._ids_failed else
                         UNKNOWN_WHY.format(names=self._quoted(self._unknown or names))
                         + "：要和这个微信号里他的备注或名字一样，而且只有一个人叫这个名字")
            return None
        # A boss known, another name no one contact's: the scan goes on, no group is taken over by itself; the console
        # warns (``warning``) and its buttons stay on (second review 2026-10-31 F3)
        self._why, self._warning = "", (self._unknown_why() if self._unknown else "")
        # The deals' own 三方群 (「拉三方群」: her, the boss and us, like a boss group) are never "new": kept in the
        # baseline as soon as a deal has one, so a deal's clean-up (it drops the group's id) does not make it new.
        made = {str((d.get("three_party") or {}).get("chat") or "") for d in self._store.deals()} - {""}
        if made - baseline:
            baseline |= made
            self._store.set_meta_value(BASELINE, json.dumps(sorted(baseline)))
        # (a group kept waiting for its first lines is asked for again: the backend reads its lines anew, ``_found``)
        known = baseline | {r["chat"] for r in self._store.boss_groups() if not waits_for_lines(r)} | self._looked
        there = self._group_ids()              # (the groups it gives none of back were looked at: ``_note_looked``)
        found = self._backend.boss_groups(set(self._bosses), known, self._max)
        if found is None:
            self._why = "微信数据库现在读不了，老板拉的群稍后再找"
            return None
        self._note_looked(there, known, found)
        taken = 0
        for group in reversed(list(found)):    # (newest first from the backend: the oldest is seen to first)
            taken += self._found(group, own, now) if isinstance(group, dict) else 0
        taken += self._relook_refused(own, now)   # (once: a 企业微信 member refused by the rule of before, REFUSED_WHY)
        taken += self._look_again(own, now)
        taken += self._pick_pending(own, now)  # 老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK)
        self._look_at_linked(own, now)
        self._openings(now)
        if self._card_wechat:
            self._card_notices(now)            # 老板拉的群在微信里选 (PRM_GROUPS_WECHAT_PICK): a group that started waiting
        if (self._pick or self._card_wechat) and self._auto_state()["owed"]:
            self._auto_tell(self._auto_state())   # (its lines for the admin's chat, as 群自己接上's go: ``_auto_tell``)
        return taken

    def _names(self) -> list[str]:
        """PRM_GROUP_WITH as the config says it now (another value: the bosses are read again, ``_read_bosses``)."""
        if self._config is not None:
            self._with = group_with(getattr(self._config, "prm_group_with", ""))
        return self._with

    @staticmethod
    def _quoted(names) -> str:
        return "、".join(f"「{n}」" for n in names)

    def _unknown_why(self) -> str:
        """The console's ``warning`` (and a group's ``why``) while a name of PRM_GROUP_WITH is no one contact's."""
        return (UNKNOWN_WHY.format(names=self._quoted(self._unknown))
                + "：认出来以前，老板拉的群不会自动接手（找到的群在这里等你点「是她」）")

    def _wechat_clock(self, now: float) -> float:
        """This moment on WeChat's clock (the baseline's time, ``BASELINE_AT``; second review 2026-10-31 F2: a PC whose
        clock is hours off took every new group for an old one): the backend's ``wechat_now`` (the newest session time
        of WeChat's session list), else (a backend without it, or nothing there) this PC's clock less the skew this run
        measured (``local``; none until one of our own lines was read back)."""
        ask = getattr(self._backend, "wechat_now", None)
        if callable(ask):
            try:
                at = _num(ask())
            except Exception:
                logger.debug("PRM: boss groups: WeChat's time could not be read", exc_info=True)
                at = None
            if at is not None and at > 0:
                return at
        return now - (self._local(now) - now)

    def _readable(self) -> bool:
        readable = getattr(self._backend, "db_readable", None)
        if not callable(readable):
            return True
        try:
            return bool(readable())
        except Exception:
            return False

    def _group_ids(self) -> Optional[set]:
        try:
            ids = self._backend.group_ids()
        except Exception:
            return None
        return {str(i) for i in ids} if ids is not None else None

    def _read_bosses(self, names: list, now: float) -> None:
        """The bosses' wxids (``contact_ids``: it reads every group's members) once BOSS_IDS_SEC (BOSS_IDS_RETRY_SEC while
        a name is no one contact's), at once for another PRM_GROUP_WITH or when a scan asked (``_ask_again``).  A read
        that failed (an error, the database not readable) is not kept: the next scan asks again."""
        names = tuple(names)
        wanted = names + tuple(n for n in self._ours_names if n not in names)   # (PRM_GROUP_OURS: in the same read)
        if not wanted:
            return
        every = BOSS_IDS_RETRY_SEC if self._unknown or self._ours_unknown else BOSS_IDS_SEC
        if self._bosses_at and wanted == self._bosses_for and now - self._bosses_at < every:
            return
        try:
            ids = self._backend.contact_ids(list(wanted))
        except Exception:
            if not self._ids_failed:
                logger.warning("PRM: boss groups: the bosses' wxids could not be read; asked again at each scan",
                               exc_info=True)
            self._ids_failed = True
            return
        if not isinstance(ids, dict) or (not any(ids.values()) and not self._readable()):
            if not self._ids_failed:
                logger.warning("PRM: boss groups: the bosses' wxids could not be read (the database); asked again at "
                               "each scan")
            self._ids_failed = True
            return
        self._ids_failed = False
        unknown = [n for n in names if not ids.get(n)]
        if unknown and unknown != self._unknown:
            logger.info("PRM: boss groups: %d of the %d name(s) of PRM_GROUP_WITH are no one contact's: no group is taken "
                        "over by itself until they are", len(unknown), len(names))
        ours_unknown = [n for n in self._ours_names if not ids.get(n)]
        if self._ours_names and (ours_unknown != self._ours_unknown or not self._ours_read):
            if ours_unknown:
                logger.warning("PRM: groups: %d of the %d name(s) of PRM_GROUP_OURS are no one contact's (none, or two): "
                               "no group is linked or taken over by itself until they are", len(ours_unknown),
                               len(self._ours_names))
            else:
                logger.info("PRM: groups: the %d name(s) of PRM_GROUP_OURS are known", len(self._ours_names))
        self._bosses = {str(w): str(n) for n, w in ids.items() if w and n in names}
        self._ours_ids = {str(w): str(n) for n, w in ids.items() if w and n in self._ours_names}
        self._ours_unknown, self._ours_read = ours_unknown, True
        self._unknown, self._bosses_at, self._bosses_for = unknown, now, wanted
        self._looked.clear()                   # (who is a boss may have changed: every group is looked at again)
        self._once.clear()

    def _ask_again(self, members: list) -> None:
        """A member named like a boss (PRM_GROUP_WITH) whose wxid is no boss's: the bosses are read again at the next
        scan (once for each such member)."""
        keys = {_key(n) for n in self._with} - {""}
        for m in members:
            wxid = m.get("wxid")
            if wxid in self._bosses or wxid in self._asked_again or _key(m.get("name")) not in keys:
                continue
            self._asked_again.add(wxid)
            self._bosses_at = 0.0
            logger.info("PRM: boss groups: a member named like a boss is no boss known; the bosses are read again at the "
                        "next scan")
            return

    def _note_looked(self, there: Optional[set], known: set, found) -> None:
        """The groups of the session list the backend looked at and gave none of back (no boss in them, or too many
        members): looked at twice, they are left out of the next scans (``known``) until the bosses are read again.  One
        it could not read now (``{"chat", "unreadable": True}``) is given back: never counted (second review 2026-10-31
        F6: before, a group whose lines could not be read twice was not looked at for an hour)."""
        if there is None:
            return
        handed = {str(g.get("chat") or "") for g in found or [] if isinstance(g, dict)}
        quiet = {chat for chat in there if chat not in known and chat not in handed}
        self._looked |= quiet & self._once
        self._once = quiet - self._looked

    def _judge(self, group: dict) -> str:
        """Is this group new for us (second review 2026-10-31 F2, F4, F5)?  WeChat's times, never this PC's clock,
        against the baseline's (``BASELINE_AT``, on WeChat's clock): NEW, certainly (WeChat's line that we were added,
        ``joined_at``, at most NEW_MARGIN_SEC older than the baseline: the scan may take it over by itself); OLD (we were
        added, or its oldest line read, ``created_at``, more than OLD_SEC before it: 「不是新拉的群」); EMPTY (no line in it
        yet: the backend read its whole history, ``history_complete``, and found none; looked at again at the next
        scans); else MAYBE (no line that we were added, as an old group whose chat was deleted with its history has when
        it comes back, or one of the day before the baseline, or times not known: a person decides)."""
        base = self._baseline_at()
        joined, made = _num(group.get("joined_at")), _num(group.get("created_at"))
        if base is None:
            return MAYBE
        if joined is not None and joined >= base - NEW_MARGIN_SEC:
            return NEW
        if any(at is not None and at < base - OLD_SEC for at in (joined, made)):
            return OLD
        if joined is None and made is None and group.get("history_complete"):
            return EMPTY
        return MAYBE

    def _sure(self, row: dict) -> bool:
        """Is a group kept certainly new (``_judge``'s NEW, by the ``joined_at`` kept with it)?"""
        base, joined = self._baseline_at(), _num(row.get("joined_at"))
        return base is not None and joined is not None and joined >= base - NEW_MARGIN_SEC

    def _present(self, members: list) -> list[dict]:
        """The bosses among ``members`` (``[{"wxid", "name"}]``, their names as PRM_GROUP_WITH writes them)."""
        there = {m["wxid"] for m in members}
        return [{"wxid": w, "name": n} for w, n in self._bosses.items() if w in there]

    def _ours(self, people: list) -> bool:
        """Is one of them a creator whose deal's 「拉三方群」 ended unsure (no group id kept: this may be that very
        group)?"""
        return any(self._group_state(m["wxid"]) == UNSURE for m in people)

    def _making(self, people: list) -> bool:
        """Is 「拉三方群」 making a group for one of them now (her deal's 三方群 ``creating``; a 「先试一下」 makes nothing and
        writes no state)?  This may be that very group: it waits and is looked at again once that is done (second review
        2026-10-31 F8: never ignored for it)."""
        return any(self._group_state(m["wxid"]) == CREATING for m in people)

    def _group_state(self, wxid: str) -> str:
        """Her deal's 三方群 state ("" when she has none, or no deal)."""
        party = self._store.party_by_wxid(wxid, include_inactive=True)
        deal = self._store.deal_of(int(party["id"])) if party is not None else {}
        return str((deal.get("three_party") or {}).get("state") or "")

    def _has_group(self, wxid: str) -> bool:
        """Has she a 三方群 made or unsure (「建好了」 by hand too)?  A group whose one candidate she is may be that very
        one: never taken over (``HAS_GROUP_WHY``)."""
        return self._group_state(wxid) in (UNSURE, CREATED)

    def _decide(self, people: list, sure: bool) -> tuple:
        """What becomes of a boss group that is not old (``_judge``), ``people`` its members but us and the bosses
        (``candidates``), ``sure`` whether it is certainly new: ``(state, why, a note for the log)``.  Only ``(PENDING,
        "")`` with one of them is taken over by the scan itself: certainly new, every boss name known, nothing in the
        way (second review 2026-10-31 F4: any doubt waits for the console's 「是她」, nothing is ignored silently)."""
        if self._making(people):
            return WAITING, MAKING_WHY, ": a 三方群 is being made for her (拉三方群), looked at again once it is done"
        if len(people) == 1 and self.operator_hook(people[0]["wxid"]) is not None:
            # (运营拉的新群机器人自己接, PRM_GROUP_OPERATORS: the one person there is an operator another deal hangs on, no
            # creator of this group: never linked to her deal nor ignored for its 三方群; the card asks, and the pick
            # looks at it again, ``_pick_pending``: one of the new creator's side may come in)
            return PENDING, OPERATORS_WHY, ": the one there is an operator another deal hangs on; the console asks"
        if len(people) == 1 and self._has_group(people[0]["wxid"]):
            return IGNORED, HAS_GROUP_WHY, ": she has a 三方群 (made or unsure), not taken over"
        if len(people) > 1 and self._ours(people):
            return IGNORED, OURS_WHY, ": maybe a deal's own 三方群 (unsure), not taken over"
        if not people:
            return WAITING, ("" if sure else MAYBE_WHY), ""
        if not sure:
            return PENDING, MAYBE_WHY, ": maybe no new group (no line that we were added), the console asks"
        if self._unknown:
            return PENDING, self._unknown_why(), ": a boss name is no one contact's, the console asks"
        if self._ours_unknown:
            return PENDING, self.ours_warning(), ": a name of PRM_GROUP_OURS is no one contact's, the console asks"
        return PENDING, "", ""

    def _found(self, group: dict, own: str, now: float) -> int:
        """A group the backend found: kept (``_judge``: ignored when old, waiting when it has no line yet; else
        ``_decide``: pending, waiting or ignored) and, with exactly one person besides us and the bosses, certainly new
        and nothing in the way, taken over.  One the backend could not read now (``unreadable``) is left for the next
        scan, never kept or counted; one kept waiting for its first lines comes back here (``waits_for_lines``).
        Returns 1 when it was taken over."""
        chat = str((group or {}).get("chat") or "")
        if not chat.endswith("@chatroom") or group.get("unreadable"):
            return 0                           # (its lines or members could not be read now: asked for at the next scan)
        members = clean_members(group.get("members"), own)
        present = self._present(members)
        if not present:
            self._looked.add(chat)             # (no boss in it after all: not looked at again until the bosses are read)
            return 0
        row = self._store.boss_group(chat)
        if row is not None and not waits_for_lines(row):
            return 0                           # (kept already)
        self._ask_again(members)
        joined = _num(group.get("joined_at"))
        made = joined if joined is not None else _num(group.get("created_at"))
        name = str(group.get("name") or "")[:NAME_CHARS]
        fields = {"name": name, "made_at": made, "joined_at": joined, "members": members, "boss": present}
        how = self._judge(group)
        if how == EMPTY:
            if row is None and self._keep(chat, None, now, state=WAITING, why=NO_LINES_WHY, **fields):
                logger.info("PRM: boss group %s… found (%d member(s)), no line in it yet; looked at again at each scan",
                            chat[:8], len(members) + 1)
            elif row is not None and members != row["members"]:
                self._store.update_boss_group(chat, now, states=(WAITING,), name=name, members=members, boss=present)
            return 0
        if how == OLD:
            if self._keep(chat, row, now, state=IGNORED, why=NOT_NEW_WHY, **fields):
                logger.info("PRM: boss group %s… found, but it is no new group (begun for us over a day before the "
                            "switch's baseline); not taken over", chat[:8])
            return 0
        ids, names = self._not_her()            # (the bosses and our own people: PRM_GROUP_OURS)
        people = candidates(members, ids, self._reserved, names)
        state, why, note = self._decide(people, how == NEW)
        if not self._keep(chat, row, now, state=state, why=why, **fields):
            return 0
        logger.info("PRM: boss group %s… found (%d member(s), %d boss(es), %d may be her)%s", chat[:8],
                    len(members) + 1, len(present), len(people), note)
        if state == PENDING and len(people) == 1 and not why:
            return int(bool(self.take_over(chat, people[0]["wxid"], people[0]["name"], actor="system").get("ok")))
        return 0

    def _keep(self, chat: str, row: Optional[dict], now: float, **fields) -> bool:
        """A group found kept: a new row, or the row of one that waited for its first lines brought up to date (it keeps
        when it was found).  True when it changed."""
        if row is None:
            return self._store.add_boss_group(chat, found_at=now, now=now, **fields)
        return self._store.update_boss_group(chat, now, states=(WAITING,), **fields)

    def _relook_refused(self, own: str, now: float) -> int:
        """The pending groups whose ``why`` is REFUSED_WHY (registering the one who may be her failed on her 企业微信 id,
        refused before 2026-11-25), each looked at once (RELOOKED) at the first scan that can read its members, without
        waiting for anybody to speak: decided as a group kept waiting is (``_look_again``'s ``_decide``) with the rule
        of now.  One person who may be her, nothing in the way: taken over (``take_over``).  Else it waits on the card
        with the reason of now (none: PRM_BOSS_GROUP_PICK's ``_pick_pending`` may take it in this same scan), and
        PRM_GROUPS_WECHAT_PICK tells the admin of it as of a group that starts waiting (``_card_notices``: it forgets it
        told the old reason).  Returns how many were taken over."""
        rows = [r for r in self._store.boss_groups((PENDING,)) if r.get("why") == REFUSED_WHY]
        if not rows:
            return 0
        try:
            done = set(json.loads(self._store.meta_value(RELOOKED) or "[]"))
        except (TypeError, ValueError):
            done = set()
        read = getattr(self._backend, "group_members", None)
        taken = 0
        for row in rows:
            chat = row["chat"]
            if chat in done or not callable(read) or float(row.get("updated_at") or 0) >= now:
                continue                       # (once; one held in this very scan: at the next one)
            raw = read(chat)
            if raw is None:
                continue                       # (not readable now: at the next scan)
            members = clean_members(raw, own)
            self._ask_again(members)
            ids, names = self._not_her(row)
            people = candidates(members, ids, self._reserved, names)
            state, why, note = self._decide(people, self._sure(row))
            done.add(chat)
            self._store.set_meta_value(RELOOKED, json.dumps(sorted(done)))
            # (one that waits now, a 三方群 being made for her or nobody there: its BOSS_WAIT_DAYS count from now)
            self._store.update_boss_group(chat, now, states=(PENDING,), state=state, members=members,
                                          boss=self._present(members) or row["boss"], why=why,
                                          **({"found_at": now} if state == WAITING else {}))
            self._card_forget(chat)
            logger.info("PRM: boss group %s…: looked at again (registering failed on a 企业微信 id before): %d may be "
                        "her now%s", chat[:8], len(people), note)
            if state == PENDING and len(people) == 1 and not why:
                taken += int(bool(self.take_over(chat, people[0]["wxid"], people[0]["name"], actor="system").get("ok")))
        return taken

    def _card_forget(self, chat: str) -> None:
        """老板拉的群在微信里选 (CARD_STATE): a group decided again (``_relook_refused``) is told as one that starts waiting
        for 「是她」 now: neither told nor among the ones waiting when the switch first ran."""
        kept = self._card_state()
        if kept["at"] is None or (chat not in kept["told"] and chat not in kept["base"]):
            return
        kept["told"].pop(chat, None)
        kept["base"] = [c for c in kept["base"] if c != chat]
        self._store.set_meta_value(CARD_STATE, json.dumps(kept, ensure_ascii=False, sort_keys=True))

    def _look_again(self, own: str, now: float) -> int:
        """The groups kept waiting: after BOSS_WAIT_DAYS they are ignored.  One with no line yet is handed back by the
        backend at each scan (``_found``); the others' members are read again, and each is decided again (``_decide``:
        she came in, or the 三方群 being made for her is done: taken over, pending or ignored; else it waits on)."""
        taken = 0
        for row in self._store.boss_groups((WAITING,)):
            chat = row["chat"]
            if max(float(row["found_at"]), float(row.get("updated_at") or 0)) >= now:
                continue                       # (found, or decided, in this very scan: its members were just read)
            quiet = waits_for_lines(row)
            if now - float(row["found_at"]) > BOSS_WAIT_DAYS * 86400:
                self._store.update_boss_group(chat, now, states=(WAITING,), state=IGNORED,
                                              why=QUIET_WHY if quiet else NOBODY_WHY)
                logger.info("PRM: boss group %s…: %s in %d days; not looked at any more", chat[:8],
                            "no line" if quiet else "nobody but us and the boss", BOSS_WAIT_DAYS)
                continue
            if quiet:
                continue                       # (asked for again through ``boss_groups``: its lines and its members)
            raw = self._backend.group_members(chat) if callable(getattr(self._backend, "group_members", None)) else None
            if raw is None:
                continue
            members = clean_members(raw, own)
            self._ask_again(members)
            ids, names = self._not_her(row)
            people = candidates(members, ids, self._reserved, names)
            state, why, note = self._decide(people, self._sure(row))
            if state == WAITING:
                if (members, why) != (row["members"], row["why"]):
                    self._store.update_boss_group(chat, now, states=(WAITING,), members=members, why=why)
                continue
            boss = self._present(members) or row["boss"]
            self._store.update_boss_group(chat, now, states=(WAITING,), state=state, members=members, boss=boss,
                                          why=why)
            logger.info("PRM: boss group %s…: %d may be her now%s", chat[:8], len(people), note)
            if state == PENDING and len(people) == 1 and not why:
                taken += int(bool(self.take_over(chat, people[0]["wxid"], people[0]["name"], actor="system").get("ok")))
        return taken

    # ── 老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK, 2026-11-13) ─────────────

    def _pick_pending(self, own: str, now: float) -> int:
        """The pending groups that wait for 「是她」 only because more than one person besides us and the bosses may be her
        (certainly new, no reason of their own, every name of PRM_GROUP_WITH and PRM_GROUP_OURS known): each is taken
        over by the scan itself when it can tell whom to hang the deal on (``_pick_one``).  Anything else that waits
        (not sure it is new, a stopped creator, a name not known, a registered creator in it…) keeps waiting for a
        person, as before.  没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL on, ``all_on``; rule C): one that waits only
        because it is not certainly new (MAYBE_WHY) is taken the same way, with one person besides us and the bosses she
        is it (PICK_ONLY); its members are read again only when something was said there since it was last looked at.
        运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS, ``operators_on``): one that waits because nobody of her side but
        operators another deal hangs on is there (OPERATORS_WHY) is looked at again too: one may have come in.
        合作单挂在群上 (PRM_GROUP_ANCHOR, ``anchor_on``): one that waits because its name gives no name
        (ANCHOR_NONAME_WHY) is looked at again too: it may have been renamed.  Returns how many were taken over."""
        if not self.pick_on or self._unknown or self._ours_unknown:
            return 0
        maybe, ops, anchor = self.all_on, self.operators_on, self.anchor_on
        rows = [r for r in self._store.boss_groups((PENDING,)) if not r.get("manual")
                and ((not r.get("why") and self._sure(r)) or (maybe and r.get("why") == MAYBE_WHY)
                     or (ops and r.get("why") == OPERATORS_WHY and self._sure(r))
                     or (anchor and r.get("why") == ANCHOR_NONAME_WHY))]
        if not rows:
            return 0
        listed = self._listed_groups()
        taken = 0
        for row in rows:
            maybe_at = None
            if row.get("why") == MAYBE_WHY:    # (rule C: nothing was said there since it was last looked at: not read)
                maybe_at = _num((listed.get(row["chat"]) or {}).get("last_at"))
                if maybe_at is not None and self._maybe_seen.get(row["chat"]) == maybe_at:
                    continue
            try:
                got = self._pick_one(row, listed.get(row["chat"]), own, now)
                taken += got
                if row.get("why") == MAYBE_WHY and not got and maybe_at is not None:
                    self._maybe_seen[row["chat"]] = maybe_at
            except Exception:                  # (one group's trouble never stops the others': looked at again)
                logger.exception("PRM: boss group %s…: the scan could not choose whom it hangs on; again at the next one",
                                 row["chat"][:8])
        return taken

    def _listed_groups(self) -> dict:
        """chat -> ``{"name", "last_at"}`` of the session list's groups now (the backend's ``recent_groups`` without
        sizes: two database calls): a group's name as it is now (the boss may have named it after we found it) and when
        something was said in it last.  {} when it cannot be listed (the names as kept then, the lines read each scan)."""
        read = getattr(self._backend, "recent_groups", None)
        if not callable(read):
            return {}
        try:
            listed = read(0, sizes=False)
        except Exception:
            logger.debug("PRM: boss groups: the groups could not be listed for the pick", exc_info=True)
            return {}
        return {str(g["chat"]): g for g in listed or [] if isinstance(g, dict) and g.get("chat")}

    def _drop_words(self, row: dict, members: list, own_name: str = "") -> list:
        """What a group's name is cleaned of besides TITLE_WORDS (``title_parts``): our brand (PRM_FRIEND_ADD_BRAND), the
        bosses' names (PRM_GROUP_WITH, the row's), our own people's (PRM_GROUP_OURS), this account's name in the group,
        and the names the members who are bosses, ours, the admin or a cc user go by there."""
        ids, _ = self._not_her(row)
        named = [m.get("name") for m in members if m.get("wxid") in ids or m.get("wxid") in self._reserved]
        return [self._brand, *self._with, *self._ours_names, *(b.get("name") for b in row.get("boss") or []),
                own_name, *named]

    def title_names(self, deal_id) -> list:
        """达人的平台号自己找 (PRM_ACCOUNT_FIND, src/prm/account_find.py): the names the groups linked to this deal give her
        by their name, as the pick reads one (``title_parts`` cleaned of our brand, the bosses', our own people's and the
        names of the members who are not hers: ``_drop_words``; pieces of one character left out): the 称呼 the whole name
        gives (``title_call``), then each piece of it when there are several; each once.  [] for none.  2026-12-04: first
        of all her nickname as the name writes it when a 「.」「_」「-」「·」 inside it would cut it (``title_written``:
        「<牌子>✖️aaa.bbb」 gives 「aaa.bbb」, then 「aaa bbb」「aaa」「bbb」 as before)."""
        out: list = []
        for row in self._store.boss_groups((LINKED,), deal_id=int(deal_id)):
            drop = self._drop_words(row, row.get("members") or [])
            parts = [p for p in title_parts(row.get("name"), drop)
                     if len(p) >= 2]               # (a single 「x」 between two names is no part of hers)
            for name in [*title_written(row.get("name"), drop), title_call(parts), *(parts if len(parts) > 1 else [])]:
                if name and name not in out:
                    out.append(name)
        return out

    def title_whole(self, chat, written: bool = False) -> list:
        """达人的平台号自己找 (2026-12-04): the names this linked group's name gives her as a WHOLE (no piece of one): her
        nickname as written (``title_written``) and the 称呼 of the whole name (``title_call``); [] for a group not linked
        or a name with nothing of hers left.  ``written`` (review of 0fc1231): her nickname as written only (the one a
        boss's profile link must have to name her account, src/prm/account_find.py ``boss_heard``)."""
        row = self._store.boss_group(str(chat or ""))
        if row is None or row.get("state") != LINKED:
            return []
        drop = self._drop_words(row, row.get("members") or [])
        parts = [p for p in title_parts(row.get("name"), drop) if len(p) >= 2]
        names = [*title_written(row.get("name"), drop), *([] if written else [title_call(parts)])]
        return [n for n in dict.fromkeys(names) if n]

    def title_creators(self, chat) -> list:
        """Review 2026-12-05 M2: the creators' names this linked group's name holds (``title_creators``, cleaned of our
        brand, the bosses', our own people's: ``_drop_words``); [] for a group not linked."""
        row = self._store.boss_group(str(chat or ""))
        if row is None or row.get("state") != LINKED:
            return []
        return title_creators(row.get("name"), self._drop_words(row, row.get("members") or []))

    def title_ties(self, deal_id, call: str = "") -> list:
        """第四次复查 2026-12-05 (H1, tie source b): the names the groups linked to this deal give her that may TIE a number
        a model read to her (达人资料卡 ``her_name_list``; the names to SEARCH her by stay ``title_names``): the one
        creator's name a group's name holds (``title_creators``, one-character pieces counted, an agency's name none),
        as written, and only when the deal was hung on that group by its name or as its anchor (the row's ``picked``
        TIE_PICKS); any other group gives only a name of it that is her 称呼 ``call`` (tie source a; "" when her 称呼
        ties nothing: then nothing).  Each once; [] for none."""
        from .account_find import AGENCY_WORDS            # (account_find never imports this module)
        out: list = []
        key = _key(call)
        for row in self._store.boss_groups((LINKED,), deal_id=int(deal_id)):
            drop = self._drop_words(row, row.get("members") or [])
            names = title_creators(row.get("name"), drop)
            people = [n for n in names if not any(w in str(n).casefold() for w in AGENCY_WORDS)]
            if len(people) == 1 and str(row.get("picked") or "") in TIE_PICKS and len(people[0]) >= 2:
                picks = [people[0]]
            else:
                picks = [n for n in people if key and _key(n) == key]
            for name in picks:
                if name and name not in out:
                    out.append(name)
        return out

    def _pick_one(self, row: dict, info: Optional[dict], own: str, now: float) -> int:
        """One such group (``info``: the session list's ``{"name", "last_at"}`` of it, or None): its members read now
        (kept, and its name as WeChat gives it now); nobody who may be her is a registered or stopped creator (else a
        person says whose it is, as before); then whom the deal hangs on (``_choose``): taken over with her (``take_over``
        with ``picked``: the deal's 称呼 from the group's name, ``title_call``; every draft waits until a person
        confirms it) and the admin is told once (PICKED_NOTICE).  运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS,
        ``operators_on``): when the only registered people there are operators other deals hang on (``operator_hook``,
        each active), it is taken as a new deal of a new party all the same (``_beside``: never one of them; the deal's
        称呼 cleaned of their names too), the admin's line says who is taken for an operator (``operators``); nobody
        else of her side there: it waits on the card (OPERATORS_WHY, kept on the row) and is looked at again.  Returns
        1 when it was taken over."""
        chat = row["chat"]
        read = getattr(self._backend, "group_members", None)
        raw = read(chat) if callable(read) else None
        if raw is None:
            return 0                           # (not readable now: at the next scan)
        own_name = next((str(m.get("name") or "") for m in raw if isinstance(m, dict) and m.get("wxid") == own), "")
        members = clean_members(raw, own)
        if not members:
            return 0
        self._ask_again(members)
        name = str((info or {}).get("name") or "")[:NAME_CHARS] or row["name"]
        fields = {}
        if members != row["members"]:
            fields.update(members=members, boss=self._present(members) or row["boss"])
        if name != row["name"]:
            fields["name"] = name
        if fields:
            self._store.update_boss_group(chat, now, states=(PENDING,), **fields)
            row = {**row, **fields}
        ids, never = self._not_her(row)
        people = candidates(members, ids, self._reserved, never)
        if not people:
            return 0
        maybe = row.get("why") == MAYBE_WHY
        if self.anchor_on:                     # (合作单挂在群上: the title's person, the one person, else the group)
            return self._anchor_one(row, name, members, people, own_name, maybe, _num((info or {}).get("last_at")),
                                    now)
        registered = [m for m in people if self._store.party_by_wxid(m["wxid"], include_inactive=True) is not None]
        ops = self._operators_of(registered) if registered and not maybe else []
        if registered and not ops:
            return 0                           # (a registered or stopped creator there: a person says whose it is)
        last_at = _num((info or {}).get("last_at"))
        if ops:                                # (运营拉的新群机器人自己接: only operators of other deals are registered)
            free = [m for m in people if all(m["wxid"] != o["wxid"] for o in ops)]
            why = "" if free else OPERATORS_WHY
            if why != (row.get("why") or ""):  # (the card says why it waits; one of her side came in: it does not)
                self._store.update_boss_group(chat, now, states=(PENDING,), why=why)
                row = {**row, "why": why}
            her, how = self._beside(row, free, ops, members, own_name, last_at)
        else:
            her, how = self._choose(row, people, members, own_name, last_at)
        if her is None and maybe and len(people) == 1:
            her, how = people[0], PICK_ONLY    # (rule C: one person besides us and the bosses: she is it)
        if her is None:
            return 0                           # (nobody of her side spoke yet: it waits, and is looked at again)
        call = title_call(title_parts(name, self._drop_words(row, members, own_name) + [o["name"] for o in ops]))
        call = call or her_name(her.get("name"), her["wxid"])
        out = self.take_over(chat, her["wxid"], her.get("name") or "", actor="system", picked=how, call=call)
        if not out.get("ok"):
            return 0
        self._pick_seen.pop(chat, None)
        party = self._store.party(int(out["party_id"])) or {}
        same = [p for p in self._store.parties(include_inactive=True)
                if p["id"] != party.get("id") and _key(p.get("name")) == _key(party.get("name"))]
        logger.info("PRM: boss group %s…: the scan chose whom its deal hangs on (%s; %d of her side there): party %d",
                    chat[:8], how, len(people), party.get("id") or 0)
        self._auto_owe(self._auto_state(), "", chat, PICKED_NOTICE,
                       {"chat": chat, "name": name, "size": len(members) + 1, "party": party, "out": out, "how": how,
                        "hook": str(her.get("name") or ""), "others": len(people) - 1,
                        "same": [{"id": p["id"], "name": p["name"]} for p in same],
                        **({"maybe": True} if maybe else {}),
                        **({"operators": [{"name": o["name"], "party": o["party"]} for o in ops]} if ops else {})},
                       now)
        return 1

    # ── 合作单挂在群上 (PRM_GROUP_ANCHOR, 2026-12-02) ──────────────────────────

    def _registered(self, people: list) -> list:
        """``[(member, party)]`` of the ones of ``people`` who are a party (active or stopped)."""
        out = []
        for member in people:
            party = self._store.party_by_wxid(member["wxid"], include_inactive=True)
            if party is not None:
                out.append((member, party))
        return out

    def _anchor_choice(self, name, drop: list, people: list, registered: list) -> tuple:
        """Rule 1 of 合作单挂在群上: whom a new group's deal hangs on (``people``: the ones who may be her; ``registered``:
        ``[(member, party)]`` of them who are parties; ``drop``: what the name is cleaned of, ``_drop_words``):
        ``(kind, member, call)``.  "ask": a registered member's deal is the one the name names (her party's 称呼 or her
        own name: maybe her second group, today's question); "her": exactly one of the others has a name the group's
        name has (PICK_TITLE); "only": she is the one person there and no party (PICK_ONLY); "group": the group itself
        (``member`` None; ``call`` "" when the name has nothing usable left).  ``call``: the deal's 称呼, the group's
        name cleaned of ``drop`` and the registered members' names (``title_call``), else the member's name."""
        parts = title_parts(name, drop)
        if any(title_has(parts, m.get("name"), drop) or title_has(parts, p.get("name"), drop) for m, p in registered):
            return "ask", None, ""
        taken = {m["wxid"] for m, _ in registered}
        free = [m for m in people if m["wxid"] not in taken]
        others = [*drop, *(m.get("name") for m, _ in registered), *(p.get("name") for _, p in registered)]
        parts = title_parts(name, others)
        call = title_call(parts)
        hits = [m for m in free if title_has(parts, m.get("name"), others)]
        if len(hits) == 1:
            return "her", hits[0], call or her_name(hits[0].get("name"), hits[0]["wxid"])
        if len(people) == 1 and free:
            return "only", free[0], call or her_name(free[0].get("name"), free[0]["wxid"])
        return "group", None, call

    def _anchor_one(self, row: dict, name: str, members: list, people: list, own_name: str, maybe: bool,
                    last_at: Optional[float], now: float) -> int:
        """``_pick_one`` with 合作单挂在群上 on (``anchor_on``): ``_anchor_choice``.  "ask": the group waits for a person
        with today's reason (PICK_REGISTERED_WHY / OPERATORS_WHY, ``waiting_why``); "her" / "only": taken over with her
        as today (``take_over`` with PICK_TITLE / PICK_ONLY); "group": taken over at once with the group's anchor
        (``anchor_of``; PICK_GROUP, the 称呼 ``call``), every registered member of her side there (the admin's line says
        so); with no usable name it waits with ANCHOR_NONAME_WHY (looked at again each scan).  A card group not certainly
        new (``maybe``, rule C) is taken by the group only once one of her side spoke there.  Returns 1 when taken."""
        chat = row["chat"]
        registered = self._registered(people)
        kind, her, call = self._anchor_choice(name, self._drop_words(row, members, own_name), people, registered)
        if kind == "ask":
            if row.get("why") == ANCHOR_NONAME_WHY:     # (renamed: it names her deal now: today's question)
                self._store.update_boss_group(chat, now, states=(PENDING,), why="")
            return 0
        if kind in ("her", "only"):
            ops = []
            for member, _ in registered:               # (PRM_GROUP_OPERATORS: the operators there, as today's line)
                hooked = self.operator_hook(member["wxid"])
                if hooked is not None:
                    ops.append({**member, "name": str(member.get("name") or ""), "party": hooked})
            drafted = len([m for m in people if all(m["wxid"] != r["wxid"] for r, _ in registered)]) + len(ops)
            return self._anchor_take(row, name, members, her, PICK_TITLE if kind == "her" else PICK_ONLY, call, now,
                                     maybe=maybe, others=drafted - 1, ops=ops)
        if maybe and not self._side_spoke(row, people, last_at):
            return 0                           # (rule C: not certainly new: once one of her side spoke there)
        if not call:
            if not maybe and row.get("why") != ANCHOR_NONAME_WHY:
                self._store.update_boss_group(chat, now, states=(PENDING,), why=ANCHOR_NONAME_WHY)
                logger.info("PRM: boss group %s…: its name says no creator's name; it waits (looked at again each scan)",
                            chat[:8])
            return 0
        return self._anchor_take(row, name, members, {"wxid": anchor_of(chat), "name": call}, PICK_GROUP, call, now,
                                 maybe=maybe, others=len(people) - 1,
                                 side=[{"name": str(m.get("name") or ""), "party": p} for m, p in registered])

    def _side_spoke(self, row: dict, people: list, last_at: Optional[float]) -> bool:
        """Did one of ``people`` (her side) write a line in the group since we were added (``_spoken``)?"""
        ids = {m["wxid"] for m in people}
        return any(w in ids for w in self._spoken(row, last_at) or ())

    def _anchor_take(self, row: dict, name: str, members: list, her: dict, how: str, call: str, now: float, *,
                     maybe: bool = False, others: int = 0, ops=(), side=()) -> int:
        """``_anchor_one``'s takeover (``take_over`` with ``picked``) and the admin's one line (PICKED_NOTICE: ``hook``
        ANCHOR_HOOK for the group itself; ``operators`` the operator hooks of a group hung on a person, as today;
        ``side`` the registered members of an anchored group).  Returns 1 when it was taken over."""
        chat = row["chat"]
        out = self.take_over(chat, her["wxid"], her.get("name") or "", actor="system", picked=how, call=call)
        if not out.get("ok"):
            return 0
        self._pick_seen.pop(chat, None)
        party = self._store.party(int(out["party_id"])) or {}
        same = [p for p in self._store.parties(include_inactive=True)
                if p["id"] != party.get("id") and _key(p.get("name")) == _key(party.get("name"))]
        logger.info("PRM: boss group %s…: the scan chose whom its deal hangs on (%s; %d of her side there): party %d",
                    chat[:8], how, others + 1, party.get("id") or 0)
        self._auto_owe(self._auto_state(), "", chat, PICKED_NOTICE,
                       {"chat": chat, "name": name, "size": len(members) + 1, "party": party, "out": out, "how": how,
                        "hook": ANCHOR_HOOK if how == PICK_GROUP else str(her.get("name") or ""), "others": others,
                        "same": [{"id": p["id"], "name": p["name"]} for p in same],
                        **({"maybe": True} if maybe else {}),
                        **({"operators": [{"name": o["name"], "party": o["party"]} for o in ops]} if ops else {}),
                        **({"side": list(side)} if side else {})},
                       now)
        return 1

    def _register_anchor(self, wxid: str, name: str, note: str) -> dict:
        """合作单挂在群上: the group's own party, its wxid the group's anchor (src/prm/anchor.py), as 老板私聊交代的事 registers
        its placeholder (``PrmStore.add_party``; never PrmService.register, whose check is for WeChat ids a person types:
        no 开场白, no catch-up of a private chat, none exists).  PartyError when the anchor has a party already."""
        now = self._clock()
        party = self._store.add_party(wxid, " ".join(str(name or "").split())[:NAME_MAX].strip() or ANCHOR_HOOK,
                                      str(note or "").strip()[:200], now)
        if self._parties_changed is not None:
            try:
                self._parties_changed()
            except Exception:
                logger.exception("PRM: party %d (a group's own) was not told to the WeChat backend", party["id"])
        logger.info("PRM: party %d registered: the creator of a group nobody there is known to be (no WeChat contact: "
                    "the deal hangs on the group)", party["id"])
        return party

    def _anchor_state(self) -> dict:
        """ANCHOR_STATE in prm_meta: ``{"stuck": {chat: the wxid of the member told about}}``."""
        try:
            raw = json.loads(self._store.meta_value(ANCHOR_STATE) or "{}")
        except ValueError:
            raw = {}
        stuck = raw.get("stuck") if isinstance(raw, dict) and isinstance(raw.get("stuck"), dict) else {}
        return {"stuck": {str(c): str(w) for c, w in stuck.items()}}

    def _anchor_named(self, row: dict, party: dict, now: float) -> bool:
        """Rule 4 of 合作单挂在群上 (``anchor_on``; ``_look_at_linked``, ``row`` with its members as read now): a deal that
        hangs on its group (``party``: an anchor) moves to the member the group's name names when exactly one does
        (PICK_TITLE's rule, ``title_has``): ``rehook`` (REHOOK_TITLE: the same party takes her wxid, as ``boss_dm.adopt``
        does; the row's ``picked`` PICK_TITLE from then on) and the admin is told once (ANCHOR_MOVED_NOTICE).  When that
        takes more than ``rehook`` (she is a party already, active or stopped): the deal stays on the group and the admin
        is told once for her (ANCHOR_STUCK_NOTICE; ANCHOR_STATE ``stuck``).  Another refusal (a draft of the deal on its
        way: ``hook_busy``): looked at again at the next scan.  True when it moved."""
        chat = row["chat"]
        ids, never = self._not_her(row)
        people = candidates(row["members"], ids, self._reserved, never)
        drop = self._drop_words(row, row["members"])
        parts = title_parts(row.get("name"), drop)
        hits = [m for m in people if title_has(parts, m.get("name"), drop)]
        if len(hits) != 1:
            return False
        her = hits[0]
        kept = self._anchor_state()
        if kept["stuck"].get(chat) == her["wxid"]:
            return False                       # (told once already)
        other = self._store.party_by_wxid(her["wxid"], include_inactive=True)
        if other is not None:
            kept["stuck"][chat] = her["wxid"]
            self._store.set_meta_value(ANCHOR_STATE, json.dumps(kept, ensure_ascii=False, sort_keys=True))
            self._auto_owe(self._auto_state(), "", chat, ANCHOR_STUCK_NOTICE,
                           {"chat": chat, "name": row["name"], "size": len(row["members"]) + 1, "party": party,
                            "deal_id": row.get("deal_id"), "who": str(her.get("name") or ""), "other": other}, now)
            logger.info("PRM: boss group %s…: a member its name names is in it, but a party already: the deal stays on "
                        "the group (the admin is told once)", chat[:8])
            return False
        out = self.rehook(chat, her["wxid"], actor="system", how=REHOOK_TITLE)
        if not out.get("ok"):
            logger.info("PRM: boss group %s…: a member its name names is in it; the deal not moved yet (%s)", chat[:8],
                        out.get("error") or "no reason given")
            return False
        self._store.update_boss_group(chat, now, states=(LINKED,), picked=PICK_TITLE)
        self._auto_owe(self._auto_state(), "", chat, ANCHOR_MOVED_NOTICE,
                       {"chat": chat, "name": row["name"], "size": len(row["members"]) + 1,
                        "party": self._store.party(int(party["id"])) or party, "out": out, "how": PICK_TITLE}, now)
        logger.info("PRM: boss group %s…: a member its name names came in; party %d's deal hangs on her now", chat[:8],
                    party["id"])
        return True

    def _operators_of(self, registered: list) -> list:
        """运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS): the members of a group who are registered (``registered``: active or
        stopped, among the ones who may be her), each with her party, when every one of them is an operator another
        deal hangs on (``operator_hook``: active, registered by the scan as a first speaker, never moved by a
        person); [] when one of them is not (a stopped creator, a creator a person registered…: as before) or the
        switch is off."""
        out = []
        for member in registered:
            party = self.operator_hook(member["wxid"])
            if party is None:
                return []
            out.append({**member, "name": str(member.get("name") or ""), "party": party})
        return out

    def _beside(self, row: dict, free: list, ops: list, members: list, own_name: str = "",
                last_at: Optional[float] = None) -> tuple:
        """运营拉的新群机器人自己接: whom of ``free`` (the ones who may be her who are no party at all; ``ops``: the
        operators other deals hang on there) a new deal hangs on: ``(member, how)``, or ``(None, "")`` (wait).
        PICK_TITLE: exactly one of them has a name the group's name has (the operators' names taken out of it too); else
        PICK_FIRST: the first of them to speak there; else PICK_BESIDE, when only operators spoke yet (her request is
        there to answer): the first of them in the member list.  Nobody spoke at all, or nobody of them there: None."""
        if not free:
            return None, ""
        drop = self._drop_words(row, members, own_name) + [o["name"] for o in ops]
        parts = title_parts(row.get("name"), drop)
        hits = [m for m in free if title_has(parts, m.get("name"), drop)]
        if len(hits) == 1:
            return hits[0], PICK_TITLE
        spoken = self._spoken(row, last_at)
        if not spoken:
            return None, ""
        by_id = {m["wxid"]: m for m in free}
        first = next((by_id[w] for w in spoken if w in by_id), None)
        if first is not None:
            return first, PICK_FIRST
        if any(o["wxid"] in spoken for o in ops):
            return free[0], PICK_BESIDE
        return None, ""

    def _choose(self, row: dict, people: list, members: list, own_name: str = "",
                last_at: Optional[float] = None) -> tuple:
        """Whom of ``people`` (the ones who may be her) the deal hangs on: ``(member, how)``, or ``(None, "")`` (wait).
        PICK_TITLE: exactly one of them has a name the group's name has in it (``title_has``: a run of two characters or
        more, after both are cleaned of our brand, the bosses' and our own people's names and TITLE_WORDS; two of them:
        no match); else PICK_FIRST: the first of them to speak in the group since we were added, as far back as its
        lines can be read (``_first_speaker``)."""
        drop = self._drop_words(row, members, own_name)
        parts = title_parts(row.get("name"), drop)
        hits = [m for m in people if title_has(parts, m.get("name"), drop)]
        if len(hits) == 1:
            return hits[0], PICK_TITLE
        first = self._first_speaker(row, people, last_at)
        return (first, PICK_FIRST) if first is not None else (None, "")

    def _first_speaker(self, row: dict, people: list, last_at: Optional[float] = None) -> Optional[dict]:
        """The first of ``people`` to write a line in the group (the backend's ``group_lines`` since WeChat's line that we
        were added, else its oldest line: the earliest it can read), or None (none of them yet, a backend that cannot
        read lines, not readable now).  Read again only when something was said since (``last_at``: the session list's
        time of the group; unknown: each time)."""
        by_id = {m["wxid"]: m for m in people}
        return next((by_id[w] for w in self._spoken(row, last_at) or () if w in by_id), None)

    def _spoken(self, row: dict, last_at: Optional[float] = None) -> Optional[list]:
        """Who wrote lines in the group, each once, in the order they first did (the backend's ``group_lines`` since
        WeChat's line that we were added, else its oldest line; ours and WeChat's joins left out), or None (a backend
        that cannot read lines, not readable now, nothing said since it was last read: ``last_at``, as
        ``_first_speaker`` says)."""
        read = getattr(self._backend, "group_lines", None)
        chat = row["chat"]
        if not callable(read) or (last_at is not None and chat in self._pick_seen and self._pick_seen[chat] == last_at):
            return None
        since = _num(row.get("joined_at"))
        since = since if since is not None else (_num(row.get("made_at")) or 0.0)
        try:
            lines = read(chat, since)
        except Exception:
            logger.debug("PRM: boss group %s…: its lines could not be read for who spoke first", chat[:8], exc_info=True)
            lines = None
        if lines is None:
            return None
        self._pick_seen[chat] = last_at
        out: list = []
        for msg in sorted((m for m in lines if isinstance(m, dict)), key=lambda m: _num(m.get("timestamp")) or 0.0):
            sender = str(msg.get("sender_id") or "")
            if sender and not msg.get("is_own") and not msg.get("is_system_join") and sender not in out:
                out.append(sender)
        return out

    # ── 老板拉的群在微信里选 (PRM_GROUPS_WECHAT_PICK, 2026-11-16) ──────────────

    @property
    def card_wechat(self) -> bool:
        """老板拉的群在微信里选 runs: PRM_GROUPS_WECHAT_PICK on (never on the Mac's edge side) and PRM_BOSS_GROUPS on (the
        card is there).  src/prm/group_link.py asks about a group on the card in the admin's chat then."""
        return self._card_wechat and self._on

    def _card_state(self) -> dict:
        """CARD_STATE in prm_meta (read once a run): ``{"at", "base", "told"}``; ``at`` None until the first look."""
        if self._card_kept is None:
            try:
                raw = json.loads(self._store.meta_value(CARD_STATE) or "{}")
            except ValueError:
                raw = {}
            raw = raw if isinstance(raw, dict) else {}
            told = raw.get("told") if isinstance(raw.get("told"), dict) else {}
            self._card_kept = {"at": _num(raw.get("at")),
                               "base": [str(c) for c in raw.get("base") or [] if isinstance(c, str)]
                               if isinstance(raw.get("base"), list) else [],
                               "told": {str(c): _num(at) or 0.0 for c, at in told.items()}}
        return self._card_kept

    def _card_notices(self, now: float) -> int:
        """The admin is told once in WeChat when a group starts waiting for 「是她」 on the console's 「老板拉的群」 card
        (``pending``, the scan's own; CARD_NOTICE: the group, how many are in it, why it waits, 「回「接群 <群名>」来选」,
        PrmService._auto_link_notice), with the restraint of 群自己接上's lines: the groups waiting when the switch first
        ran (the baseline, CARD_STATE ``base`` and ``at``, WeChat's clock) and the ones nothing was said in since are not
        told; one where something was said after it is told once (``told``; by the session list's time of the group,
        ``_listed_groups``: a group not listed now is looked at again at the next scan).  Queued with the scans' lines
        (``_auto_owe`` with CARD_TAG): AUTO_TELL_MAX a round, tried again, kept across a restart.  Returns how many."""
        rows = [r for r in self._store.boss_groups((PENDING,)) if not r.get("manual")]
        kept = self._card_state()
        if kept["at"] is None:                 # the first look: the groups waiting now stay quiet while they are
            kept["at"] = float(self._wechat_clock(now))
            kept["base"] = sorted(r["chat"] for r in rows)
            self._store.set_meta_value(CARD_STATE, json.dumps(kept, ensure_ascii=False, sort_keys=True))
            logger.info("PRM: boss groups: the %d group(s) waiting on the card now are not told about in WeChat while "
                        "nothing is said in them", len(rows))
            return 0
        todo = [r for r in rows if r["chat"] not in kept["told"]]
        if not todo:
            return 0
        listed = self._listed_groups()
        told = 0
        for row in todo:
            chat = row["chat"]
            info = listed.get(chat) or {}
            last_at = _num(info.get("last_at"))
            if last_at is None or not (last_at > kept["at"] or (chat not in kept["base"] and last_at >= kept["at"])):
                continue                       # (nothing said there since the switch first ran, or not listed now)
            name = str(info.get("name") or "") or row["name"]
            self._auto_owe(self._auto_state(), "", chat, CARD_NOTICE,
                           {"chat": chat, "name": name[:NAME_CHARS], "long": len(name) > NAME_CHARS,
                            "size": len(row["members"]) + 1, "why": self.waiting_why(row)}, now, tag=CARD_TAG)
            kept["told"][chat] = now
            told += 1
        if told:
            there = {r["chat"] for r in self._store.boss_groups()}
            kept["told"] = {c: at for c, at in kept["told"].items() if c in there}
            kept["base"] = [c for c in kept["base"] if c in there]
            self._store.set_meta_value(CARD_STATE, json.dumps(kept, ensure_ascii=False, sort_keys=True))
            logger.info("PRM: boss groups: %d group(s) waiting on the card told about in WeChat", told)
        return told

    def waiting_why(self, row: Optional[dict]) -> str:
        """Why a 老板拉的群 waits on the console's card for 「是她」, said truly (「接群 <群名>」's answer, src/prm/
        group_link.py): its own reason (not sure it is new, a stopped creator, registering failed…), a name of
        PRM_GROUP_WITH or PRM_GROUP_OURS not known, a registered creator among the ones who may be her, the pick off
        (PICK_OFF_WHY) or on without PRM_GROUP_HER_SIDE (PICK_SIDE_WHY), or waiting for one of her side to speak
        (PICK_WAIT_WHY; 没有登记达人的群也自己接手 on, a group not certainly new with several of them: MAYBE_PICK_WHY).
        运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS): registered people who are all operators other deals hang on are no
        reason (PICK_WAIT_WHY), unless nobody else of her side is there (OPERATORS_WHY); with the switch off again a
        group kept with OPERATORS_WHY says PICK_REGISTERED_WHY, the reason without it.  合作单挂在群上 (``anchor_on``:
        ``_anchor_waiting``): nobody waits for one of her side to speak any more (ANCHOR_NEXT_WHY: taken at the next look;
        a card group not certainly new: ANCHOR_MAYBE_WHY), a name with nothing usable says so (ANCHOR_NONAME_WHY); a
        registered member whose deal the name names keeps today's reason."""
        row = row or {}
        if self.anchor_on:
            why = self._anchor_waiting(row)
            if why:
                return why
        if row.get("why") == MAYBE_WHY and self.all_on and self.pick_on and not self._unknown and not self._ours_unknown:
            ids, never = self._not_her(row)
            people = candidates(row.get("members") or [], ids, self._reserved, never)
            if len(people) > 1 and not any(self._store.party_by_wxid(m["wxid"], include_inactive=True) is not None
                                           for m in people):
                return MAYBE_PICK_WHY          # (rule C: taken once one of them speaks)
        if row.get("why") == OPERATORS_WHY and not self.operators_on:
            return PICK_REGISTERED_WHY         # (运营拉的新群机器人自己接 off now: the reason of before, never a stale one)
        if row.get("why"):
            return str(row["why"])
        if self._unknown:
            return self._unknown_why()
        if self._ours_unknown:
            return self.ours_warning()
        ids, never = self._not_her(row)
        people = candidates(row.get("members") or [], ids, self._reserved, never)
        if len(people) < 2:
            return "群里能当达人的人现在读不准" if not people else ""
        registered = [m for m in people if self._store.party_by_wxid(m["wxid"], include_inactive=True) is not None]
        if registered:
            # (运营拉的新群机器人自己接, PRM_GROUP_OPERATORS: only operators other deals hang on are registered there: the
            # pick takes it once one of her side speaks, or waits for one of them to come in)
            ops = self._operators_of(registered)
            if not ops:
                return PICK_REGISTERED_WHY
            if len(ops) == len(people):
                return OPERATORS_WHY
        if not self._pick:
            return PICK_OFF_WHY
        if not self._her_side:
            return PICK_SIDE_WHY
        return PICK_WAIT_WHY

    def _anchor_waiting(self, row: dict) -> str:
        """``waiting_why`` with 合作单挂在群上 on: its own words for a card group the anchor rule would take ("" = today's
        words: a reason of the group's own, a name not known, a registered member whose deal the name names)."""
        why = str(row.get("why") or "")
        if why == ANCHOR_NONAME_WHY:
            return why
        if ((why and why not in (MAYBE_WHY, OPERATORS_WHY)) or (why == MAYBE_WHY and not self.all_on)
                or self._unknown or self._ours_unknown):
            return ""
        ids, never = self._not_her(row)
        members = row.get("members") or []
        people = candidates(members, ids, self._reserved, never)
        if not people:
            return ""
        kind, _, call = self._anchor_choice(row.get("name"), self._drop_words(row, members), people,
                                            self._registered(people))
        if kind == "ask":                      # (her deal's name: today's question; a reason of the row's: its words)
            return "" if why else PICK_REGISTERED_WHY
        if why == MAYBE_WHY:
            return ANCHOR_MAYBE_WHY if kind == "group" else ANCHOR_NEXT_WHY
        return ANCHOR_NEXT_WHY if kind != "group" or call else ANCHOR_NONAME_WHY

    def _look_at_linked(self, own: str, now: float, manual_only: bool = False) -> None:
        """Is she still in each group the bot took over (``manual_only``: each one linked by hand)?  Gone: her deal says
        so (until she is back).  The row's name is the one the backend knows the group by now (``group_name``: a group
        renamed in WeChat; none once the backend read the group and WeChat gives it none, ``group_read``).  The row's
        members are the group's now (second check 2026-11-09: a recall is told apart by the names this account sees,
        ``recall_is_hers``; the bosses kept, ``boss``, stay)."""
        if not callable(getattr(self._backend, "group_members", None)):
            return
        for row in self._store.boss_groups((LINKED,)):
            if manual_only and not row.get("manual"):
                continue
            # Renamed in WeChat (2026-11-14: her side renamed a linked group): the backend sends to it by its new name
            # (``_follow_watched_names``); the name kept here (the console's labels, the job's group, 「不接群 群名」)
            # follows.  The deal's own 三方群 block keeps the name it was linked under.
            named = self.group_named(row["chat"])          # (None: the backend cannot say)
            name = (named or "")[:NAME_CHARS]
            if name and name != row["name"]:
                self._store.update_boss_group(row["chat"], now, states=(LINKED,), name=name)
                logger.info("PRM: boss group %s…: renamed in WeChat; the name kept for it follows", row["chat"][:8])
            elif named == "" and row["name"] and self.group_read(row["chat"]):
                # A name kept for a group WeChat gives none (2026-11-21: after a restart the backend had named an
                # unnamed group by its last speaker, and that person's name was kept here) goes: the labels show an
                # unnamed group again.  Only once the backend read the group: before that "" says nothing.
                self._store.update_boss_group(row["chat"], now, states=(LINKED,), name="")
                logger.info("PRM: boss group %s…: WeChat gives it no name; the name kept for it is dropped",
                            row["chat"][:8])
            party = self._store.party(int(row["party_id"] or 0))
            deal = self._store.deal(int(row["deal_id"] or 0))
            raw = self._backend.group_members(row["chat"]) if party is not None and deal is not None else None
            if raw is None:
                continue
            members = clean_members(raw, own)
            there = any(m["wxid"] == party["wxid"] for m in members)
            if members and members != row["members"]:
                self._store.update_boss_group(row["chat"], now, states=(LINKED,), members=members)
            if is_anchor(party["wxid"]):
                # (合作单挂在群上: nobody there is she, so nobody leaves: members coming and going change nothing of the
                # deal, but one the group's name names coming in, rule 4)
                if members and self.anchor_on and party.get("active"):
                    self._anchor_named({**row, "members": members}, party, now)
                continue
            picked = bool(row.get("picked")) and not row.get("manual") and self.pick_on
            # (没有登记达人的群也自己接手, PRM_GROUPS_AUTO_ALL: a group with no registered creator the scan linked so too)
            hooked = bool(row.get("picked")) and row.get("manual") == AUTO and self.all_on
            if not there and (picked or hooked) and members and self._rehook_left({**row, "members": members}, party,
                                                                                 now, was=row["members"]):
                continue                       # (老板拉的群里机器人自己选人: the deal hangs on another of her side now)
            key = LEFT_NOTICE + row["chat"]
            has = any(n.get("key") == key for n in deal["notices"])
            if not there and not has:
                self._store.set_notice(deal["id"], key, PICK_LEFT_TEXT if picked else ALL_LEFT_TEXT if hooked
                                       else MANUAL_LEFT_TEXT
                                       if row.get("manual") else
                                       "她已经不在老板拉的群里了：那个群里不会再有她的消息可起草，需要的话在微信里看一眼", now)
                logger.info("PRM: boss group %s…: party %d is not in it any more; her deal says so", row["chat"][:8],
                            party["id"])
            elif there and has:
                self._store.drop_notices(deal["id"], lambda n: n.get("key") == key, now)

    def _rehook_left(self, row: dict, party: dict, now: float, was=()) -> bool:
        """The member the deal of a group the scan took over by choosing (``picked``) hangs on left it: the deal hangs on
        another of her side by the same rules (``_choose``: the group's name, else who of them spoke there first; never
        a registered or stopped creator) and the admin is told once (REHOOKED_NOTICE).  False when there is none to
        choose yet (the deal says she left, as before) or it cannot be done now (``rehook``).  ``was``: the members as
        read before (the name of the member who left)."""
        ids, never = self._not_her(row)
        people = [m for m in candidates(row["members"], ids, self._reserved, never)
                  if self._store.party_by_wxid(m["wxid"], include_inactive=True) is None]
        if not people:
            return False
        if row.get("manual") == AUTO:          # (没有登记达人的群也自己接手: its own order, ``_all_hook``)
            her, how = self._all_rehook_choice(row, people)
        else:
            her, how = self._choose(row, people, row["members"], "", _num(row.get("last_line_at")))
        if her is None:
            return False
        gone = next((str(m.get("name") or "") for m in was or () if m.get("wxid") == party["wxid"]), "")
        out = self.rehook(row["chat"], her["wxid"], actor="system", how=REHOOK_LEFT, was=gone)
        if not out.get("ok"):
            logger.info("PRM: boss group %s…: the member its deal hangs on left; not moved to another (%s)",
                        row["chat"][:8], out.get("error") or "no reason given")
            return False
        self._pick_seen.pop(row["chat"], None)
        self._auto_owe(self._auto_state(), "", row["chat"], REHOOKED_NOTICE,
                       {"chat": row["chat"], "name": row["name"], "size": len(row["members"]) + 1,
                        "party": self._store.party(int(party["id"])) or party, "out": out, "how": how}, now)
        return True

    # ── taking over ───────────────────────────────────────────────────────

    def take_over(self, chat: str, wxid: str, name: str = "", *, actor: str = "system", picked: str = "",
                  call: str = "") -> dict:
        """She (``wxid``; ``name``: as this account sees her) is this group's creator: registered unless she is an active
        creator already, the group linked to her deal (``_link``), watched (``watch_group``), the lines kept before
        handed on (``_replay``), the deal's record (``EVENT``), one log line without names; the group 开场白 is asked
        for once the watch caught up (``_openings``).  ``actor``: system (the scan: a stopped creator is left for the
        console; one with a 三方群 made or unsure, looked at again right before the link under ThreeParty's lock, is not
        taken over; while 「拉三方群」 makes one for her, never a 「先试一下」, the group waits and is looked at again once that
        is done) or console (``pick``).  ``{"ok": True, "party_id", "deal_id"}`` or ``{"ok": False, "error"}`` (the group
        is pending then, ``why`` says it; ignored for her 三方群; waiting while hers is being made).  ``actor`` admin
        (老板拉的群在微信里选: the admin's 「是 N」, src/prm/group_link.py) is a person as the console is (PERSON_ACTORS): the
        same checks, the deal's record names the admin.
        ``picked`` (老板拉的群里机器人自己选人, ``_pick_one``: PICK_TITLE / PICK_FIRST): the scan chose her among more
        people of her side: she is registered with ``call`` (the 称呼 from the group's name) and without a 开场白 of her
        private chat (she is only the deal's hook), the row keeps ``picked`` and is unconfirmed (every draft there waits
        for a person, ``unconfirmed``), and what was said there lately is read once as for a group the scan linked by
        itself (``catch_up``: context, one draft when her side waits) before the watch starts after it; the group
        开场白 only when nobody of her side spoke there (PrmService ``_group_opening_why``).  Its answer has
        ``registered``, ``kept`` and ``caught`` besides."""
        with self._lock:
            row = self._store.boss_group(str(chat or ""))
            if row is None or row["state"] not in (PENDING, WAITING):
                return {"ok": False, "error": "这个群不在待认领的名单里（可能已经接手了，或者不管了）"}
            wxid = str(wxid or "").strip()
            # (registered and not linked yet, her new-friend catch-up may be read: it is masked all the same, ``masks``)
            self._taking = self._taking | {wxid}
            try:
                return self._take_over(row, wxid, name, actor, picked=picked, call=call)
            finally:
                self._taking = self._taking - {wxid}

    def _take_over(self, row: dict, wxid: str, name: str, actor: str, picked: str = "", call: str = "") -> dict:
        """``take_over`` (under ``_lock``)."""
        now = self._clock()
        party = self._store.party_by_wxid(wxid)
        made = False
        if party is None and self._store.party_by_wxid(wxid, include_inactive=True) is None:
            party = self._adopted(wxid, name, row)     # (PRM_BOSS_DM: the creator the boss's private chat registered)
        if party is None:
            if actor not in PERSON_ACTORS and self._store.party_by_wxid(wxid, include_inactive=True) is not None:
                return self._held(row, STOPPED_WHY, "a stopped creator", now)
            if self._register is None:
                return self._held(row, "机器人这边没法登记达人", "no registering", now)
            try:
                if is_anchor(wxid):            # (合作单挂在群上: the group's own party, no WeChat contact behind it)
                    party = self._register_anchor(wxid, call or name, her_note(row["name"]))
                elif picked:                   # (only the deal's hook: no 开场白 of her private chat by itself)
                    party = self._register(wxid, call or her_name(name, wxid), her_note(row["name"]), opening=False)
                else:
                    party = self._register(wxid, her_name(name, wxid), her_note(row["name"]))
            except PartyError as e:
                return self._held(row, f"没登记成：{e}", "registering failed", now)
            made = True
        with self._guard() as busy:            # (「拉三方群」 starts none meanwhile; ``busy``: the deal it makes one for)
            deal = self._store.deal_of(int(party["id"]), now)
            state = str((deal.get("three_party") or {}).get("state") or "")
            if actor not in PERSON_ACTORS and (state == CREATING or busy == deal["id"]):
                # (this may be the very group it makes: second review 2026-10-31 F8, looked at again once it is done)
                self._store.update_boss_group(row["chat"], now, states=(PENDING, WAITING), state=WAITING,
                                              why=MAKING_WHY)
                logger.info("PRM: boss group %s…: a 三方群 is being made for party %d; looked at again once it is done",
                            row["chat"][:8], party["id"])
                return {"ok": False, "error": MAKING_WHY}
            if actor not in PERSON_ACTORS and state in (UNSURE, CREATED):
                self._store.update_boss_group(row["chat"], now, states=(PENDING, WAITING), state=IGNORED,
                                              why=HAS_GROUP_WHY)
                logger.info("PRM: boss group %s…: party %d's deal has a 三方群 (made or unsure); not taken over",
                            row["chat"][:8], party["id"])
                return {"ok": False, "error": HAS_GROUP_WHY}
            kept = self._link(deal, row, now)
            self._store.update_boss_group(row["chat"], now, states=(PENDING, WAITING), state=LINKED,
                                          party_id=int(party["id"]), deal_id=int(deal["id"]), why="", opening_due=now,
                                          **({"picked": picked, "confirmed_at": None} if picked else {}))
            self._linked = {**self._linked, row["chat"]: int(party["id"])}
        self._store.add_event(deal["id"], party["id"], EVENT,
                              {"name": row["name"], "chat": row["chat"], "new": made, **({"kept": True} if kept else {}),
                               **({"picked": picked} if picked else {})},
                              actor=actor if actor in PERSON_ACTORS else "system", now=now)
        self._premise_of(party, row["chat"])   # (PRM_BOSS_PREMISE: before the group's lines, its 开场白 hears it)
        self._landed(party, row["chat"])       # (PRM_BOSS_DM: her 寄样已安排 owed to her group)
        caught = None
        if picked:
            # (as a group the scan linked by itself: what was said there read once, her side's lines after our last one
            # one draft that waits; the watch from the second after it, ``_link_offer``.  From when we were added, not
            # only PRM_CATCHUP_HOURS back: the group waited on the card meanwhile; a line of hers older than that is
            # recorded and her deal asks a person to look, PrmService._missed, never dropped silently)
            since = self.catch_up_since(self._store.boss_group(row["chat"]) or row)
            joined = _num(row.get("joined_at"))
            joined = joined if joined is not None else _num(row.get("made_at"))
            since = min(since, joined) if joined is not None else since
            if self._catch_up is not None:
                try:
                    caught = self._catch_up(party, row["chat"], since)
                except Exception:
                    logger.exception("PRM: boss group %s…: what was said there before it was taken over could not be "
                                     "read", row["chat"][:8])
            caught = dict(caught) if isinstance(caught, dict) else {"read": False}
            since = caught.pop("since", None)
            since = float(since) if isinstance(since, (int, float)) else self._wechat_time(now)
            self.note_line(row["chat"], since - 1)
            self._watch(row["chat"], since)
        else:
            since = self._since(row)
            self._watch(row["chat"], since)
            self._replay(row["chat"], since, now)  # (her words before it: a reply job, then no 开场白)
        self._due = {**self._due, row["chat"]: now}
        logger.info("PRM: boss group %s… taken over (%s): party %d %s%s; its 开场白 once its lines so far are read",
                    row["chat"][:8], f"the {actor}" if actor in PERSON_ACTORS else
                    f"the scan, which chose her: {picked}" if picked else "the scan", party["id"],
                    "registered" if made else "linked", ", her deal keeps its 三方群" if kept else "")
        self._openings(now)                    # (a backend whose watch caught up at once)
        out = {"ok": True, "party_id": int(party["id"]), "deal_id": int(deal["id"])}
        if picked:
            out.update(registered=made, kept=kept, caught=caught)
        return out

    def _held(self, row: dict, why: str, code: str, now: float) -> dict:
        """Not taken over: the group waits for the console (``pending``, ``why``)."""
        self._store.update_boss_group(row["chat"], now, states=(PENDING, WAITING), state=PENDING, why=why[:200])
        logger.info("PRM: boss group %s… not taken over (%s); the console asks", row["chat"][:8], code)
        return {"ok": False, "error": why}

    def _link(self, deal: dict, row: dict, now: float, manual: bool = False, why: str = MANUAL_WHY) -> bool:
        """The deal's 三方群 is this group (``by`` boss; ``manual``, a group linked by hand: ``by`` manual, at ``now``),
        unless it has one made, being made or unsure (True: kept).  Linked by hand, her own 三方群 (「拉三方群」 made it,
        read only till now) is that group: it is drafted in from now on (``by`` manual, what it was kept as ``was``:
        「不接群」 puts it back, PrmService.unlink_group; not kept).  A group with no boss of PRM_GROUP_WITH in it is no
        三方群 (kb 第 0.5 节: the samples are the boss's there): the deal's stays as it is (none: 「拉三方群」 still makes
        one), the console lists the group with the deal (``linked_groups``).  ``why``: the 三方群's ``why`` of a group
        linked so (MANUAL_WHY; the scan's own link, 群自己接上: AUTO_LINK_WHY)."""
        group = deal.get("three_party") or {}
        state = str(group.get("state") or "")
        if manual and state == CREATED and group.get("chat") == row["chat"]:
            # (what it was is kept, ``was``: 「不接群」 puts it back, a read only 三方群 again, PrmService.unlink_group)
            was = {k: group[k] for k in ("by", "at", "why") if k in group}
            kept = {k: v for k, v in group.items() if k != "was"}
            self._store.update_deal(deal["id"], now,
                                    three_party={**kept, "at": now, "by": MANUAL, "why": why, "was": was})
            return False
        if state in (CREATED, CREATING, UNSURE):
            return True
        if manual and not self._bosses_in(row):
            return False
        self._store.update_deal(deal["id"], now, three_party={
            "state": CREATED, "at": now if manual else row["found_at"], "by": MANUAL if manual else "boss",
            "chat": row["chat"], "name": row["name"], "members": len(row["members"]) + 1,
            "why": why if manual else "老板拉的群"})
        self._store.drop_notices(deal["id"], lambda n: n.get("key") == GROUP_NOTICE, now)
        return False

    def _since(self, row: dict) -> float:
        """Where the backend starts reading the group: the second after its last line handled (ours too: read back
        before a stop, it is not handed on again); else BOSS_WATCH_BACK_SEC before it was found, or its oldest line
        (``made_at``: one made while the bot was stopped, the boss's introduction is read too), up to PRM_CATCHUP_HOURS
        back."""
        if row.get("last_line_at"):
            return float(row["last_line_at"]) + 1
        found = float(row["found_at"])
        start = min(found - BOSS_WATCH_BACK_SEC, float(row.get("made_at") or found))
        return max(start, found - self._back_sec)

    def _replay(self, chat: str, since: float, now: float) -> int:
        """The group's lines the bot's message store kept from before the takeover (WECHAT_GROUPS read it: the route
        kept them and said nothing; the watch skips stored lines) handed on once, oldest first (``handle``: the boss's
        introduction is context for her next job, her own words a reply job; none twice: ``first_time``).  Never ours.
        Returns how many."""
        if self._stored is None or self._handle is None:
            return 0
        try:
            rows = self._stored(chat, int(since), until_ts=int(now) + 1, limit=REPLAY_MAX) or []
        except Exception:
            logger.warning("PRM: boss group %s…: the lines kept before the takeover could not be read", chat[:8],
                           exc_info=True)
            return 0
        own = str(self._backend.own_wxid() or "") if callable(getattr(self._backend, "own_wxid", None)) else ""
        done = 0
        for row in rows:
            if not isinstance(row, dict) or (own and str(row.get("sender_id") or "") == own):
                continue
            try:
                self._handle({**row, "chat_id": chat, "is_group": True})
                done += 1
            except Exception:
                logger.exception("PRM: boss group %s…: a line kept before the takeover could not be handed on", chat[:8])
        if done:
            logger.info("PRM: boss group %s…: %d line(s) kept before the takeover handed on", chat[:8], done)
        return done

    def _watch(self, chat: str, since: float) -> None:
        watch = getattr(self._backend, "watch_group", None)
        if not callable(watch):
            logger.warning("PRM: boss group %s…: this WeChat backend cannot read it; her lines there are not drafted",
                           chat[:8])
            return
        try:
            watch(chat, since)
        except Exception:
            logger.warning("PRM: boss group %s…: the backend could not start reading it", chat[:8], exc_info=True)

    def _openings(self, now: float) -> int:
        """The group 开场白 of each group taken over whose lines so far reached PRM: once the backend says the watch's
        catch-up ran (``watch_caught_up``: the boss's introduction is in the job's context); a backend that cannot say
        (or cannot watch), OPENING_WAIT_SEC after the takeover.  Each is asked for once.  Returns how many jobs."""
        if not self._due or self._opening is None:
            return 0
        caught = getattr(self._backend, "watch_caught_up", None)
        say = callable(caught) and callable(getattr(self._backend, "watch_group", None))
        asked = 0
        for chat, since in list(self._due.items()):
            if say:
                try:
                    ready = bool(caught(chat))
                except Exception:
                    ready = False
            else:
                ready = now - since >= OPENING_WAIT_SEC
            if ready:
                asked += self._ask_opening(chat, now)
        return asked

    def _ask_opening(self, chat: str, now: float) -> int:
        with self._lock:
            if chat not in self._due:
                return 0                       # (asked for meanwhile)
            self._due = {k: v for k, v in self._due.items() if k != chat}
            self._store.update_boss_group(chat, now, opening_due=None)
            row = self._store.boss_group(chat)
            party = (self._store.party(int(row["party_id"])) if row is not None and row["state"] == LINKED
                     and row.get("party_id") else None)
            if party is None:
                return 0
            try:
                job, why = self._opening(party, chat)
            except Exception:
                logger.exception("PRM: boss group %s…: its 开场白 could not be asked for", chat[:8])
                return 0
        logger.info("PRM: boss group %s…: %s", chat[:8],
                    f"job #{job} drafts our first line there" if job else f"no 开场白 ({why or 'none'})")
        return int(bool(job))

    def start(self) -> int:
        """At start (PrmService.start): every group the bot took over is read again from the second after its last line
        handled (the backend keeps its watches in memory; a 开场白 not asked for yet waits for this catch-up).  With
        PRM_BOSS_GROUPS off only the groups linked by hand (接手任何合作群).  Returns how many."""
        rows = [r for r in self._store.boss_groups((LINKED,)) if self._on or r.get("manual")]
        for row in rows:
            self._watch(row["chat"], self._since(row))
        if rows:
            logger.info("PRM: boss groups: the %d group(s) taken over are read again", len(rows))
        return len(rows)

    # ── the console (POST /api/prm/boss-groups/pick | ignore) ─────────────

    def pick(self, chat, wxid, *, actor: str = "console") -> dict:
        """「是她」: this member of a pending group is the creator (``take_over`` by the console; a creator an operator
        stopped is registered again).  Only a member she may be: not us, not a boss, not the admin or a cc user.  The
        open 「接群」 question's group (接手任何合作群, ``offered``; one the scan asks about, ``asked_by_scan``) is linked
        by hand (``link``), whatever PRM_BOSS_GROUPS says.  ``actor`` admin: the admin's 「是 N」 on a group of the card
        (老板拉的群在微信里选, src/prm/group_link.py): the very same, the deal's record names the admin."""
        actor = actor if actor in PERSON_ACTORS else "console"
        if self.offered(chat) is not None or self.asked_by_scan(chat) is not None:
            return self.link(chat, wxid, actor=actor)
        if self.hooked(chat) and self.by_scan(chat) and self.unconfirmed(chat):
            # (没有登记达人的群也自己接手: 「改挂」 on a group the scan linked so, whatever PRM_BOSS_GROUPS says)
            return self.rehook(chat, wxid, actor=actor)
        if not self._on:
            return {"ok": False, "error": "没打开「老板拉的群」（PRM_BOSS_GROUPS）"}
        if self.picked(chat) and self.unconfirmed(chat):
            # (老板拉的群里机器人自己选人: the card's 「改挂」 on another member of a group the scan took over so)
            return self.rehook(chat, wxid, actor=actor)
        with self._lock:
            row = self._store.boss_group(str(chat or ""))
            if row is None or row["state"] != PENDING:
                return {"ok": False, "error": "这个群不在待认领的名单里（可能已经接手了，或者不管了）"}
            wxid = str(wxid or "").strip()
            ids, names = self._not_her(row)
            her = next((m for m in candidates(row["members"], ids, self._reserved, names) if m["wxid"] == wxid), None)
            if her is None:
                return {"ok": False, "error": "只能选这个群里的人（不能选我们自己、老板，也不能选管理员和能用 cc 的人）"}
            return self.take_over(row["chat"], her["wxid"], her.get("name") or "", actor=actor)

    def ignore(self, chat) -> dict:
        """「这个群不是达人」: a pending (or waiting) group is never looked at again (``ignored``).  The open 「接群」
        question's group (``offered``; one the scan asks about, ``asked_by_scan``): the question is dropped (「不接」:
        ``decline``, the scan that links groups by itself leaves the group alone from then on), nothing else changes."""
        if self.offered(chat) is not None or self.asked_by_scan(chat) is not None:
            self.decline(chat)
            logger.info("PRM: group %s…: the question who she is was dropped (the console)", str(chat)[:8])
            return {"ok": True}
        if not self._on:
            return {"ok": False, "error": "没打开「老板拉的群」（PRM_BOSS_GROUPS）"}
        with self._lock:
            if not self._store.update_boss_group(str(chat or ""), self._clock(), states=(PENDING, WAITING),
                                                 state=IGNORED, why=IGNORE_WHY):
                return {"ok": False, "error": "这个群不在待认领的名单里（可能已经接手了，或者不管了）"}
            logger.info("PRM: boss group %s… is no creator's (the console); not looked at again", str(chat)[:8])
            return {"ok": True}

    def gone(self, deal: Optional[dict], actor: str = "console") -> bool:
        """「群已经不在了」 on a deal whose 三方群 is a 老板拉的群 the bot took over (``three_party`` with its ``chat``, by the
        boss, PrmService.deal_action ``group_none``; ``deal`` as it was before), or a group linked by hand (``by``
        manual): the group is ``gone``, the backend stops reading it (``unwatch_group``), her lines there are silent
        again, the deal's record says so.  The deal stays, her private chat too.  True when it was such a group."""
        chat = str(((deal or {}).get("three_party") or {}).get("chat") or "")
        with self._lock:
            row = self._store.boss_group(chat) if chat else None
            if row is None or row["state"] != LINKED or int(row.get("deal_id") or 0) != int(deal["id"]):
                return False
            return self._drop(row, int(deal["id"]), int(deal["party_id"]), actor)

    def _drop(self, row: dict, deal_id: int, party_id: int, actor: str, read_only: bool = False,
              stopped: bool = False) -> bool:
        """``gone`` / ``stop`` (``stopped``; under ``_lock``): the group ``gone``, not read any more
        (``unwatch_group``), its drafts not sent and its job not taken given up (``on_close``, review 2026-11-09: a
        draft made before went into the group all the same), the deal's record (``read_only``: her 三方群 goes back to
        being read only, PrmService.unlink_group).  The row keeps of its members only her and the bosses (``boss``, the
        bosses' wxids as last read) and none of its lines (review 2026-11-10 B-L5: a big group linked by hand kept every
        member's wxid and name)."""
        now = self._clock()
        chat = row["chat"]
        manual = bool(row.get("manual"))
        party = self._store.party(int(party_id)) if party_id else None
        keep = {str((party or {}).get("wxid") or "")} | {str(b.get("wxid") or "") for b in row.get("boss") or []}
        keep = (keep | set(self._bosses)) - {""}
        members = [m for m in row.get("members") or [] if str(m.get("wxid") or "") in keep]
        if not self._store.update_boss_group(chat, now, states=(LINKED,), state=GONE,
                                             why=MANUAL_GONE_WHY if stopped else GONE_WHY, opening_due=None,
                                             members=members, lines=[]):
            return False
        self._linked = {k: v for k, v in self._linked.items() if k != chat}
        self._manual = self._manual - {chat}
        self._due = {k: v for k, v in self._due.items() if k != chat}
        unwatch = getattr(self._backend, "unwatch_group", None)
        if callable(unwatch):
            try:
                unwatch(chat)
            except Exception:
                logger.warning("PRM: boss group %s…: the backend could not stop reading it", chat[:8], exc_info=True)
        if self._on_close is not None:
            try:
                self._on_close(chat, now)
            except Exception:
                logger.exception("PRM: boss group %s…: its drafts could not be given up", chat[:8])
        self._store.add_event(deal_id, party_id, EVENT, {"gone": True, "chat": chat, **({"manual": True} if manual else {}),
                                                         **({"auto": True} if row.get("manual") == AUTO else {}),
                                                         **({"stopped": True} if stopped else {}),
                                                         **({"read_only": True} if read_only else {})},
                              actor=actor if actor in ("console", "admin") else "system", now=now)
        logger.info("PRM: %s %s… is gone (%s): party %d's lines there are not drafted any more",
                    "group linked by hand" if manual else "boss group", chat[:8], actor, party_id)
        return True

    # ── 接手任何合作群 (2026-11-09): an operator links a group by hand (src/prm/group_link.py) ──────────

    def candidates_of(self, chat: str) -> Optional[dict]:
        """Who of a group's members she may be, for a link by hand: ``{"all": its members but us (``clean_members``),
        "boss": the bosses of PRM_GROUP_WITH among them (``_present``), "members": the ones she may be (``candidates``:
        never us, a boss, the admin or a cc user), each with ``registered`` (an active creator) and ``stopped`` (one an
        operator stopped), the registered first}``.  The bosses' wxids are read when due (``_read_bosses``).  None when
        its members cannot be read now, or this account's wxid is not known yet (we could not be told apart)."""
        backend = self._backend
        read = getattr(backend, "group_members", None)
        own = str(backend.own_wxid() or "") if callable(getattr(backend, "own_wxid", None)) else ""
        if not callable(read) or not own:
            return None
        raw = read(str(chat or ""))
        if raw is None:
            return None
        with self._lock:
            names = self._names()
            if (names or self._ours_names) and callable(getattr(backend, "contact_ids", None)):
                self._read_bosses(names, self._clock())
            members = clean_members(raw, own)
            present = self._present(members)
            ids, never = self._not_her()       # (the bosses and our own people: PRM_GROUP_OURS)
            people = candidates(members, ids, self._reserved, never)
        flagged = []
        for m in people:
            party = self._store.party_by_wxid(m["wxid"], include_inactive=True)
            flagged.append({**m, "registered": bool(party and party.get("active")),
                            "stopped": bool(party and not party.get("active"))})
        flagged.sort(key=lambda m: not m["registered"])        # (the registered first, else as WeChat lists them)
        return {"all": members, "boss": present, "members": flagged}

    def offer(self, chat: str, name: str, size, found: dict, deal_id: Optional[int] = None) -> dict:
        """The admin's 「接群」 asks who in this group she is (``found``: ``candidates_of``; ``deal_id``: the deal whose own
        三方群 it is, she alone): the open question, for 「是 N」 and the console's card (``status``), until OFFER_SEC
        after it is asked or answered.  One at a time: a new one replaces it."""
        offer = {"chat": str(chat), "name": str(name or "")[:NAME_CHARS], "size": size, "at": self._clock(),
                 "members": [dict(m) for m in found.get("members") or []], "all": list(found.get("all") or []),
                 "boss": list(found.get("boss") or []), "deal_id": deal_id}
        self._offer = offer
        logger.info("PRM: group %s…: the admin asks which of %d member(s) she is%s", offer["chat"][:8],
                    len(offer["members"]), " (her deal's own 三方群)" if deal_id else "")
        return dict(offer)

    def offered(self, chat: Optional[str] = None) -> Optional[dict]:
        """The open 「接群」 question (``offer``; of this group when ``chat`` is given), None when there is none or it is
        older than OFFER_SEC."""
        offer = self._offer
        if offer is None or self._clock() - float(offer["at"]) > OFFER_SEC:
            return None
        if chat is not None and offer["chat"] != str(chat or ""):
            return None
        return offer

    def withdraw(self, chat: Optional[str] = None) -> bool:
        """The open question (of this group when ``chat`` is given) is dropped, the scan's own of that group too
        (``asked_by_scan``).  True when there was one."""
        had = False
        if chat is not None and str(chat or "") in self._asks:
            self._asks = {k: v for k, v in self._asks.items() if k != str(chat or "")}
            had = True
        offer = self._offer
        if offer is None or (chat is not None and offer["chat"] != str(chat or "")):
            return had
        self._offer = None
        return True

    def asked_by_scan(self, chat: Optional[str] = None) -> Optional[dict]:
        """群自己接上: the question the scan asks about this group (two or more registered creators in it: the console's
        card, ``status``; open until a person answers it, the group is linked, or it has fewer creators), or None.
        Without ``chat``: any one of them."""
        if chat is None:
            return next(iter(self._asks.values()), None)
        return self._asks.get(str(chat or ""))

    def decline(self, chat: Optional[str] = None) -> bool:
        """「不接」 said by a person (the admin's, src/prm/group_link.py; the console's on a question, ``ignore``): the
        open question is dropped (``withdraw``) and, with PRM_GROUPS_AUTO_LINK on, the group is remembered as refused
        (``AUTO_STATE`` ``no``): the scan never links it by itself, asks or tells about it again; an operator's own
        「接群」 still links it.  True when there was a question."""
        target = str(chat or "") if chat is not None else str((self._offer or {}).get("chat") or "")
        if (self.offered(target) or {}).get("rehook"):
            return self.withdraw(target)       # (「改挂到谁」 dropped: the group stays as it is, nothing is refused)
        had = self.withdraw(chat)
        if had and target:
            self.refuse(target)                # (review 2026-11-11 #6: whatever the switch says, a person's 「不接」 lasts)
        return had

    def refuse(self, *chats: str) -> None:
        """A person said these groups are not to be linked by the scan (「不接」, 「不接群 <群名>」 of a group not linked,
        「这个群不是达人」 whose row is dropped after IGNORED_KEEP_DAYS: ``sweep_old``): kept in ``AUTO_STATE`` ``no`` (a
        restart keeps it, the switch off too: it is a person's word), its question dropped; an operator's own 「接群」
        still links it."""
        chats = [str(c) for c in chats if str(c or "").endswith("@chatroom")]
        if not chats:
            return
        with self._lock:
            kept = self._auto_state()
            for chat in chats:
                kept["no"][chat] = self._clock()
            self._auto_save(kept)
        self._asks = {k: v for k, v in self._asks.items() if k not in chats}

    def refused(self, chat: str) -> bool:
        """Did a person say the scan is not to link this group (``refuse``)?"""
        return str(chat or "") in self._auto_state()["no"]

    def link(self, chat, wxid, *, actor: str = "admin") -> dict:
        """「是 N」 (the admin, src/prm/group_link.py) or the console's 「是她」 on the open question (``offered``): this
        member is the creator of this group, linked by hand whatever PRM_BOSS_GROUPS says.  She is registered unless
        she is an active creator already (her 称呼 her name, her note 「手动接的群（<群名>）」; one an operator stopped is
        registered again; never her new-friend catch-up nor a 开场白 of her private chat: review 2026-11-10 A-F4); the
        group is linked to her deal (``_link``: her own 三方群 is drafted in from now on; a deal
        with another group made, being made or unsure keeps it, the record says so), its row ``linked`` and ``manual``
        (``found_at`` now; the lines kept before go), the deal's record says so (``EVENT`` with ``manual``).  Then, out
        of the lock, what was said there lately is read once (``catch_up``: context for her next job, one draft job when
        she waits for an answer) and the backend reads the group from the second after it (``watch_group``).  No
        开场白.  ``{"ok": True, "party_id", "deal_id", "name", "registered", "kept", "caught"}`` (``caught``: the
        catch-up's answer, ``{"read": False}`` when the group could not be read) or ``{"ok": False, "error"}`` (nothing
        changed)."""
        chat = str(chat or "")
        offer = self.offered(chat) or self.asked_by_scan(chat)
        if offer is None:
            if self.is_linked(chat):
                return {"ok": False, "error": "这个群已经接手了"}
            return {"ok": False, "error": f"这个群不在等你选（「接群」问的话 {OFFER_SEC // 60} 分钟内有效）：重新发「接群」"}
        wxid = str(wxid or "").strip()
        her = next((m for m in offer["members"] if m["wxid"] == wxid), None)
        if her is None:
            return {"ok": False, "error": "只能选这个群里的人（不能选我们自己、老板，也不能选管理员和能用 cc 的人）"}
        if offer.get("rehook"):                # (老板拉的群里机器人自己选人: 「接群 <群名>」 asked 「改挂到谁」)
            out = self.rehook(chat, wxid, actor=actor)
            if out.get("ok"):
                self.withdraw(chat)
            return out
        return self._link_offer(offer, her, actor)

    def rehook_offer(self, chat: str, name: str = "") -> Optional[dict]:
        """「接群 <群名>」 of a 老板拉的群 the scan took over by choosing whom its deal hangs on (confirmed or not; also a
        group with no registered creator the scan linked so, PRM_GROUPS_AUTO_ALL: ``hooked``): the open question 「改挂到谁」
        (``offer`` with ``rehook``: the others of her side, numbered; 「是 N」 is ``rehook``), or None (no such group, or its
        members cannot be read now)."""
        chat = str(chat or "")
        if not (self.hooked(chat) and self.is_linked(chat)):
            return None
        found = self.candidates_of(chat)
        row = self._store.boss_group(chat) or {}
        party = self._store.party(int(row.get("party_id") or 0)) if row.get("party_id") else None
        if found is None or party is None:
            return None
        others = [m for m in found["members"] if m["wxid"] != party["wxid"]]
        offer = self.offer(chat, name or row.get("name") or "", len(found["all"]) + 1, {**found, "members": others})
        self._offer = {**offer, "rehook": True}
        return dict(self._offer)

    def rehook(self, chat, wxid, *, actor: str = "console", how: str = REHOOK_CONSOLE, was: str = "") -> dict:
        """老板拉的群里机器人自己选人: the deal of a group the scan took over by choosing whom it hangs on hangs on another
        member of her side from now on (the card's 「改挂」, 「是 N」 after 「接群 <群名>」; or the scan itself when that member
        left the group, ``how`` REHOOK_LEFT): her party's wxid becomes that member's (``PrmStore.set_party_wxid``: the
        deal, its 称呼, record and drafts stay; that member's private chat counts from now on, the one before's no
        more).  Only a member who may be her (``candidates``) and who is no party at all (active or stopped); not while
        the hook's private chat has a draft on its way (``hook_busy``).  A person's choice confirms the group
        (``confirm``).  ``{"ok": True, "party_id", "deal_id", "name": the deal's 称呼, "was": the member it hung on,
        "now": the one it hangs on (names as this account sees them; ``was`` given: the one who left), "chat",
        "group"}`` or ``{"ok": False, "error"}``.  没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL): a group with no
        registered creator the scan linked so (``hooked``: its row's ``manual`` AUTO) the same way.  合作单挂在群上 (a
        deal that hangs on the group, PICK_GROUP): the same move from the group's anchor to her real wxid (``was``
        ANCHOR_HOOK; ``how`` REHOOK_TITLE: the scan's own, ``_anchor_named``); the anchor is gone, her private chat is the
        deal's from then on."""
        chat, wxid = str(chat or ""), str(wxid or "").strip()
        with self._lock:
            row = self._store.boss_group(chat)
            if (row is None or row["state"] != LINKED or (row.get("manual") and row.get("manual") != AUTO)
                    or not row.get("picked") or chat not in self._linked):
                return {"ok": False, "error": "这个群不是机器人自己选人接手的老板拉的群（或者已经不接了）"}
            party = self._store.party(int(row.get("party_id") or 0)) if row.get("party_id") else None
            if party is None:
                return {"ok": False, "error": "这个群的合作单找不到了"}
            ids, never = self._not_her(row)
            her = next((m for m in candidates(row["members"], ids, self._reserved, never) if m["wxid"] == wxid), None)
            if wxid == party["wxid"]:
                return {"ok": False, "error": "合作单现在就挂在这个人身上"}
            if her is None:
                return {"ok": False, "error": "只能选这个群里她那边的人（不能选我们自己、老板，也不能选管理员和能用 cc 的人）"}
            if self._store.party_by_wxid(wxid, include_inactive=True) is not None:
                return {"ok": False, "error": "这个人已经在达人名单里（登记过或停用过）：不能改挂到 TA 身上，"
                                              "要的话先「不接群」，再「接群」选 TA"}
            busy = self._hook_busy(party) if self._hook_busy is not None else ""
            if busy:
                return {"ok": False, "error": busy}
            was = was or (ANCHOR_HOOK if is_anchor(party["wxid"]) else    # (合作单挂在群上: from the group to her)
                          next((str(m.get("name") or "") for m in row["members"] if m.get("wxid") == party["wxid"]), ""))
            now = self._clock()
            if not self._store.set_party_wxid(int(party["id"]), wxid, now):
                return {"ok": False, "error": "没改成（这个人可能刚被登记了）"}
            self._knows.pop(party["wxid"], None)
            self._knows.pop(wxid, None)
            deal = self._store.deal(int(row.get("deal_id") or 0))
            if deal is not None:
                self._store.drop_notices(deal["id"], lambda n: n.get("key") == LEFT_NOTICE + chat, now)
                self._store.add_event(deal["id"], party["id"], EVENT,
                                      {"name": row["name"], "chat": chat, "picked": str(row["picked"]), "rehooked": how},
                                      actor=actor if actor in PERSON_ACTORS else "system", now=now)
        if self._parties_changed is not None:
            try:
                self._parties_changed()        # (the registered wxids: whose private chat is read now)
            except Exception:
                logger.exception("PRM: boss group %s…: the change of whom its deal hangs on was not told", chat[:8])
        logger.info("PRM: boss group %s…: party %d's deal hangs on another member of her side now (%s, %s)", chat[:8],
                    party["id"], how, actor)
        out = {"ok": True, "party_id": int(party["id"]), "deal_id": int(row.get("deal_id") or 0), "chat": chat,
               "group": row["name"], "name": str(party["name"]), "was": was, "now": str(her.get("name") or "")}
        if actor in PERSON_ACTORS:
            self.confirm(chat, actor=actor, how="rehook")
        return out

    def _link_offer(self, offer: dict, her: dict, actor: str, auto: bool = False, picked: str = "", call: str = "",
                    why: str = "") -> dict:
        """``link``, once the group (``offer``: ``{"chat", "name", "members", "all", "boss"}``) and who she is are
        known; also the scan's own link (``auto``, 群自己接上, ``_auto_link``: nobody is registered, and it only says
        ``{"ok": False, "retry": True}`` while 「拉三方群」 makes a group for her).  ``picked`` (没有登记达人的群也自己接手,
        ``_all_group``): the scan chose her among her side of a group with no party in it: she is registered (``call``),
        the row keeps how (``picked``).  ``why``: the deal's record's reason of the scan's own link (AUTO_WHY else)."""
        chat, wxid = str(offer["chat"]), str(her["wxid"])
        with self._lock:
            if self.is_linked(chat):
                self.withdraw(chat)
                return {"ok": False, "error": "这个群已经接手了"}
            # (registered and not linked yet, her new-friend catch-up may be read: it is masked all the same, ``masks``)
            self._taking = self._taking | {wxid}
            try:
                out = self._link_by_hand(offer, her, actor, auto=auto, picked=picked, call=call, why=why)
            finally:
                self._taking = self._taking - {wxid}
            if not out.get("ok"):
                return out
            self.withdraw(chat)
        party = out.pop("party")
        self._premise_of(party, chat)          # (PRM_BOSS_PREMISE: a group with a boss in it, before its lines)
        self._landed(party, chat)              # (PRM_BOSS_DM: her 寄样已安排 owed to her group)
        caught = None
        if self._catch_up is not None:
            try:
                caught = self._catch_up(party, chat, self.catch_up_since(self._store.boss_group(chat) or {}))
            except Exception:
                logger.exception("PRM: group %s…: what was said there before it was linked could not be read", chat[:8])
        caught = dict(caught) if isinstance(caught, dict) else {"read": False}
        since = caught.get("since")
        since = float(since) if isinstance(since, (int, float)) else self._wechat_time(self._clock())
        # (after a restart the watch starts here too, ``_since``: never the lines from before the link; review
        # 2026-11-09: linked while unreadable, a restart read from BOSS_WATCH_BACK_SEC before the link)
        self.note_line(chat, since - 1)
        self._watch(chat, since)
        return {**out, "caught": {k: v for k, v in caught.items() if k != "since"}}

    def _link_by_hand(self, offer: dict, her: dict, actor: str, auto: bool = False, picked: str = "", call: str = "",
                      why: str = "") -> dict:
        """``link`` (under ``_lock``): register her if need be, link the group to her deal, its row, the record.
        ``auto`` (the scan's own link, 群自己接上): only an active creator, never registered here; not while 「拉三方群」
        makes a group for her (``retry``: this may be that very group, looked at again at the next scan), nor when she
        has a linked group meanwhile or her deal is cleaned up; the row's ``manual`` is AUTO, the record says ``auto``
        and why (``why``, AUTO_WHY by default).  With ``picked`` too (没有登记达人的群也自己接手): a member who is no party
        at all is registered (her 称呼 ``call``, her note ``all_note``, no 开场白 of her private chat: she is only the
        deal's hook) and the row keeps ``picked``; a stopped one never."""
        now = self._clock()
        chat = offer["chat"]
        party = self._store.party_by_wxid(her["wxid"])
        made = False
        if party is None and (not auto or picked) and self._store.party_by_wxid(her["wxid"], include_inactive=True) is None:
            # (PRM_BOSS_DM: the creator the boss's private chat registered, when this member stands for her)
            party = self._adopted(her["wxid"], str(her.get("name") or ""), offer)
        if party is None and auto and (not picked or self._store.party_by_wxid(her["wxid"], include_inactive=True)):
            return {"ok": False, "error": AUTO_GONE_WHY}
        if party is None and picked:
            if self._register is None:
                return {"ok": False, "error": "机器人这边没法登记达人"}
            try:
                if is_anchor(her["wxid"]):     # (合作单挂在群上: the group's own party, no WeChat contact behind it)
                    party = self._register_anchor(her["wxid"], call or str(her.get("name") or ""),
                                                  all_note(offer["name"]))
                else:
                    party = self._register(her["wxid"], call or her_name(her.get("name"), her["wxid"], MANUAL_FALLBACK),
                                           all_note(offer["name"]), opening=False)
            except PartyError as e:
                return {"ok": False, "error": f"没登记成：{e}"}
            made = True
        if party is None:
            if self._register is None:
                return {"ok": False, "error": "机器人这边没法登记达人"}
            try:
                # (no 开场白 of her private chat, nothing of it by itself: the operator only linked a group, review
                # 2026-11-10 A-F4; her earlier private lines still one draft that waits, final check A7:
                # ``PrmService.register``'s ``opening``)
                party = self._register(her["wxid"], her_name(her.get("name"), her["wxid"], MANUAL_FALLBACK),
                                       manual_note(offer["name"]), opening=False)
            except PartyError as e:
                return {"ok": False, "error": f"没登记成：{e}"}
            made = True
        with self._guard() as busy:            # (「拉三方群」 starts none meanwhile; ``busy``: the deal it makes one for)
            deal = self._store.deal_of(int(party["id"]), now)
            if auto:
                cannot = self._auto_cannot(party, deal, busy)
                if cannot:
                    return {"ok": False, "error": cannot, **({"retry": True} if cannot == AUTO_MAKING else {})}
            if self._store.boss_group(chat) is None:
                self._store.add_boss_group(chat, name=offer["name"], found_at=now, state=LINKED, members=offer["all"],
                                           boss=offer["boss"], now=now, manual=True)
            self._store.update_boss_group(chat, now, name=offer["name"], found_at=now, state=LINKED,
                                          members=offer["all"], boss=offer["boss"], party_id=int(party["id"]),
                                          deal_id=int(deal["id"]), why="", opening_due=None, lines=[],
                                          manual=AUTO if auto else 1, confirmed_at=None,
                                          **({"picked": picked} if picked else {}))
            kept = self._link(deal, self._store.boss_group(chat), now, manual=True,
                              why=AUTO_LINK_WHY if auto else MANUAL_WHY)
            self._linked = {**self._linked, chat: int(party["id"])}
            self._manual = self._manual | {chat}
            self._due = {k: v for k, v in self._due.items() if k != chat}
        self._store.add_event(deal["id"], party["id"], EVENT,
                              {"name": offer["name"], "chat": chat, "new": made, "manual": True,
                               **({"auto": True, "why": why or AUTO_WHY} if auto else {}),
                               **({"kept": True} if kept else {})},
                              actor=actor if actor in ("console", "admin") else "system", now=now)
        logger.info("PRM: group %s… linked %s (%s): party %d %s%s", chat[:8],
                    f"by the scan itself: no registered creator in it, hung on one of her side ({picked})" if picked
                    else "by the scan itself: the one registered creator in it" if auto else "by hand", actor, party["id"],
                    "registered" if made else "linked", ", her deal keeps its 三方群" if kept else "")
        return {"ok": True, "party": party, "party_id": int(party["id"]), "deal_id": int(deal["id"]),
                "name": str(party["name"]), "registered": made, "kept": kept}

    def catch_up_since(self, row: dict) -> float:
        """From when a group linked by hand is read once (``link``), on WeChat's clock: PRM_CATCHUP_HOURS back (at least
        BOSS_WATCH_BACK_SEC), and never before the second after its last line handled (a group linked again)."""
        start = self._wechat_time(self._clock()) - self._back_sec
        last = _num(row.get("last_line_at"))
        return max(start, last + 1) if last else start

    def _wechat_time(self, now: float) -> float:
        """This PC's time ``now`` on WeChat's clock, as near as this run knows it (``local``: the skew it measured)."""
        return now - (self._local(now) - now)

    def stop(self, chat: str, actor: str = "admin", read_only: bool = False) -> bool:
        """「不接群 <群名>」 (src/prm/group_link.py) and the console's 「不接了」 (PrmService.unlink_group): the group is not
        read nor drafted in any more, as ``gone`` (``read_only``: it is her 三方群, read only from now on, the record says
        so).  True when it was linked."""
        with self._lock:
            row = self._store.boss_group(str(chat or ""))
            if row is None or row["state"] != LINKED or not self.is_linked(row["chat"]):
                return False
            return self._drop(row, int(row.get("deal_id") or 0), int(row.get("party_id") or 0), actor, read_only,
                              stopped=True)

    # ── 群自己接上 (PRM_GROUPS_AUTO_LINK, 2026-11-11): the groups link themselves when it is clear whose they are ──

    def _can_auto(self) -> bool:
        return all(callable(getattr(self._backend, name, None))
                   for name in ("recent_groups", "group_members", "own_wxid"))

    def _auto_state(self) -> dict:
        """What the scan keeps (``AUTO_STATE`` in prm_meta, read once a run): ``{"at", "base", "told", "asked", "no",
        "owed"}``; ``at`` None until its first look (the baseline)."""
        if self._auto_kept is None:
            try:
                raw = json.loads(self._store.meta_value(AUTO_STATE) or "{}")
            except ValueError:
                raw = {}
            raw = raw if isinstance(raw, dict) else {}
            kept = {"at": _num(raw.get("at")),
                    "base": [str(c) for c in raw.get("base") or [] if isinstance(c, str)]
                    if isinstance(raw.get("base"), list) else []}
            for key in ("told", "asked", "no"):
                found = raw.get(key) if isinstance(raw.get(key), dict) else {}
                kept[key] = {str(c): _num(at) or 0.0 for c, at in found.items()}
            kept["owed"] = [[str(x) for x in i] for i in raw.get("owed") or []
                            if isinstance(i, (list, tuple)) and len(i) in (2, 3)] if isinstance(raw.get("owed"), list) else []
            self._auto_kept = kept
        return self._auto_kept

    def _auto_save(self, kept: dict) -> None:
        self._auto_kept = kept
        self._store.set_meta_value(AUTO_STATE, json.dumps(kept, ensure_ascii=False, sort_keys=True))

    def auto_scan(self) -> Optional[dict]:
        """One look at every group of this account now (see the module's doc): None when it did not look (the switch
        off, a backend that cannot list groups, this account's wxid not known yet, the database not readable), else
        ``{"linked", "asked", "told", "unread"}``: how many groups it linked by itself, asked about and queued a
        「还没接」 line for, and how many could not be read now (asked for again at the next one).  Never raises."""
        if not self._auto or not self._can_auto():
            return None
        now = self._clock()
        self._auto_scanned = now
        try:
            return self._auto_scan(now)
        except Exception:
            logger.exception("PRM: groups: the scan that links them by itself failed; it looks again in %d s",
                             BOSS_SCAN_SEC)
            return None

    def _auto_never(self, kept: dict) -> tuple:
        """The groups the scan never looks at, and the ones it only links (never asks or tells about):
        ``(never, held)``.  Never: one linked (also a 老板拉的群 whose switch is off now), one a person stopped
        (``gone``) or said is no creator's (IGNORE_WHY), one a person refused (``no``), a deal's own 三方群 (made, being
        made or unsure with its id: read only), and while PRM_BOSS_GROUPS is on one its scan waits on (for her to come
        in, for its lines, for her 三方群 being made).  Held: one waiting on the 「老板拉的群」 card for 「是她」 (that card
        asks already)."""
        never, held = set(kept["no"]), set()
        for row in self._store.boss_groups():
            state = row["state"]
            if state in (LINKED, GONE) or (state == IGNORED and row.get("why") == IGNORE_WHY):
                never.add(row["chat"])
            elif state == WAITING and self._on:
                never.add(row["chat"])
            elif state == PENDING and self._on:
                held.add(row["chat"])
        never |= {str((d.get("three_party") or {}).get("chat") or "") for d in self._store.deals()} - {""}
        return never | set(self._linked), held

    def _auto_cannot(self, party: dict, deal: Optional[dict] = None, busy=None) -> str:
        """Why the one registered creator of a group is not linked by the scan itself ("" = she is): 「拉三方群」 makes a
        group for her now (AUTO_MAKING: looked at again), her deal is cleaned up (AUTO_PURGED), she has a linked group
        the bot reads already (AUTO_HAS_GROUP).  A deal with a 三方群 made or unsure keeps it, as a link by hand does
        (``_link``)."""
        deal = deal if deal is not None else self._store.deal_of(int(party["id"]), self._clock())
        if str((deal.get("three_party") or {}).get("state") or "") == CREATING or (busy is not None
                                                                                   and busy == deal["id"]):
            return AUTO_MAKING
        if deal.get("purged_at"):
            return AUTO_PURGED
        if self.party_has_group(party["id"]):
            return AUTO_HAS_GROUP
        return ""

    def _auto_scan(self, now: float) -> Optional[dict]:
        own = self._own()
        if not own:
            return None
        with self._lock:
            kept = self._auto_state()
            never, held = self._auto_never(kept)
        listed = self._backend.recent_groups(0, skip=never, sizes=False)
        if listed is None:
            return None                        # (the database cannot be read now: no baseline is kept of nothing)
        listed = [g for g in listed if isinstance(g, dict) and str(g.get("chat") or "").endswith("@chatroom")
                  and g["chat"] not in never]
        if kept["at"] is None:                 # the first look: the groups there are now stay quiet while they are
            with self._lock:
                kept["at"] = float(self._wechat_clock(now))
                kept["base"] = sorted({str(g["chat"]) for g in listed} | never)
                self._auto_save(kept)
            logger.info("PRM: groups: the scan that links them by itself starts; the %d group(s) there are now are "
                        "not told about while nothing is said in them", len(kept["base"]))
        active = self._store.active_wxids()
        out = {"linked": 0, "asked": 0, "told": 0, "unread": 0}
        asks: dict[str, dict] = {}
        budget = {"reads": 0, "until": self._monotonic() + AUTO_SCAN_BUDGET_SEC, "later": 0}
        if self.all_on:                        # (没有登记达人的群也自己接手: its takeovers this scan, WeChat's time now)
            budget.update(taken=0, wechat=None)
        # (re-review 2026-11-11 N4: busy groups fall due at each line; the reads of a scan go to the groups never read
        # first, then to the ones read longest ago, so that none waits for ever; the groups are then looked at in the
        # session list's order, the most active first, as before)
        seen = self._auto_seen
        for group in sorted(listed, key=lambda g: (str(g["chat"]) in seen,
                                                   float((seen.get(str(g["chat"])) or {}).get("at") or 0))):
            try:
                self._auto_read(str(group["chat"]), _num(group.get("last_at")), now, budget)
            except Exception:                  # (its trouble is the group's own: seen to below)
                logger.debug("PRM: group %s…: its members could not be read", str(group["chat"])[:8], exc_info=True)
        if self.all_on:                        # (没有登记达人的群也自己接手: every group of the list read once this run)
            budget["all_read"] = all(str(g["chat"]) in self._auto_seen for g in listed)
        for group in listed:
            chat = str(group["chat"])
            try:
                what = self._auto_group(kept, group, active, chat in held, asks, now, budget)
            except Exception:                  # (one group's trouble never stops the others': it is looked at again)
                logger.exception("PRM: group %s…: the scan could not look at it; again at the next one", chat[:8])
                self._auto_seen.pop(chat, None)
                what = "unread"
            if what in ("unread", LATER) and chat in self._asks:
                asks.setdefault(chat, self._asks[chat])
            if what in out:
                out[what] += 1
        if budget["later"]:
            logger.debug("PRM: groups: %d group(s) left for the next scan (%d read this one)", budget["later"],
                         budget["reads"])
        # (a question answered while this scan ran, 「是她」 or 「不接」, is not put back)
        self._asks = {chat: ask for chat, ask in asks.items() if chat not in kept["no"] and chat not in self._linked}
        if self._all_wait:                     # (没有登记达人的群也自己接手: only the groups it may still take wait)
            there = {str(g["chat"]) for g in listed}
            self._all_wait = {c: w for c, w in self._all_wait.items() if c in there and c not in self._linked}
        self._auto_tell(kept)
        if out["linked"] or out["asked"] or out["told"]:
            logger.info("PRM: groups: of %d looked at, %d linked by the scan itself, %d asked about (two or more "
                        "registered creators), %d told as not linked yet; %d not readable now", len(listed),
                        out["linked"], out["asked"], out["told"], out["unread"])
        return out

    def _auto_group(self, kept: dict, group: dict, active: set, held: bool, asks: dict, now: float,
                    budget: Optional[dict] = None) -> str:
        """One group of the scan's list: "linked" (it has exactly one registered creator, and she was linked; with
        PRM_GROUPS_AUTO_ALL on also one with no party at all in it the scan took itself, ``_all_group``, and one of two
        or more creators ``_all_choose`` tells apart), "asked"
        (two or more: the question is in ``asks``; counted when its line for the admin's chat is queued, once),
        "told" (none it can link by itself, the group new or active since the baseline: its line queued, once),
        "unread" (not readable now), LATER (its members are due but this scan's reads are used up: ``budget``), or ""
        (nothing to do).  ``held``: it waits on the 「老板拉的群」 card, which asks who she is already: only linked, never
        asked or told about."""
        chat = str(group["chat"])
        last_at = _num(group.get("last_at"))
        found = self._auto_read(chat, last_at, now, budget)
        if found is LATER:
            return LATER
        if found is None:
            return "unread"                    # (asked for again later, never taken for "nobody in it")
        size = len(found["all"]) + 1
        people = found["members"]
        if size > self._max or not people:
            self._all_wait.pop(chat, None)
            return ""
        creators = [m for m in people if m["wxid"] in active]
        offer = {"chat": chat, "name": str(group.get("name") or "")[:NAME_CHARS], "size": size, "at": now,
                 "deal_id": None, "by": SCAN, **({"long": True} if len(str(group.get("name") or "")) > NAME_CHARS else {}),
                 "members": [{**m, "registered": m["wxid"] in active} for m in people],
                 "all": list(found["all"]), "boss": list(found["boss"])}
        # (review 2026-11-11 #9: by WeChat's time only: active after the switch first ran, or a group not there then that
        # was active from that moment on; one merely missing from the baseline's list, as old sessions a re-login or a
        # history sync brings back, stays quiet)
        fresh = last_at is not None and (last_at > kept["at"] or (chat not in kept["base"] and last_at >= kept["at"]))
        if self.all_on:
            # 没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL): nobody she may be is a party at all (active, stopped or
            # cleaned up): the scan takes it itself (``_all_group``), and never says 「…还没接」 of it
            registered = [m for m in people if self._store.party_by_wxid(m["wxid"], include_inactive=True) is not None]
            if not registered:
                return self._all_group(kept, group, offer, people, held, now, budget, active)
            # (运营拉的新群机器人自己接, PRM_GROUP_OPERATORS: the only registered ones are operators other deals hang on:
            # no registered creator of this group; the others of her side are the ones it may hang a new deal on)
            ops = self._operators_of(registered)
            if ops and len(ops) < len(people) and not (self.anchor_on and self._anchor_choice(
                    offer["name"], self._drop_words({"boss": offer["boss"]}, offer["all"]), people,
                    [(o, o["party"]) for o in ops])[0] == "ask"):
                # (合作单挂在群上: unless the group's name names an operator's own deal: today's way for her group then)
                return self._all_group(kept, group, offer, [m for m in people if m not in registered], held, now,
                                       budget, active, ops=ops)
            self._all_wait.pop(chat, None)
        if len(creators) > 1:
            # (PRM_GROUPS_AUTO_ALL: the one of them a person treated as a creator, else the one the group's name has)
            chosen = self._all_choose(creators, offer) if self.all_on else None
            if chosen is None:
                return self._auto_ask(kept, offer, creators, "", held, asks, now)
            her, why = chosen
            party = self._store.party_by_wxid(her["wxid"])
            cannot = self._auto_cannot(party) if party is not None else AUTO_GONE_WHY
            if cannot == AUTO_MAKING:
                return ""                      # (this may be the group 「拉三方群」 makes for her: looked at again)
            if cannot or any(m.get("stopped") for m in people) or self._auto_doubt(party, offer):
                return self._auto_ask(kept, offer, creators, "", held, asks, now)   # (as before: a person says whose)
            return "linked" if self._auto_link(kept, offer, her, party, now, why=why) else ""
        party = self._store.party_by_wxid(creators[0]["wxid"]) if creators else None
        cannot = self._auto_cannot(party) if party is not None else ""
        if party is not None and not cannot:
            doubt = AUTO_STOPPED_DOUBT if any(m.get("stopped") for m in people) else self._auto_doubt(party, offer)
            if doubt:                          # (a person says whose it is: never a guess)
                # (re-review N5: a WeChat line only for a group new or active since the baseline; none at all for names
                # of PRM_GROUP_OURS not known: the console says so, and once they are, 「已自动接群」 is the one line)
                return self._auto_ask(kept, offer, creators, doubt, held, asks, now,
                                      tell=fresh and doubt != AUTO_OURS_DOUBT)
            return "linked" if self._auto_link(kept, offer, creators[0], party, now) else ""
        if cannot == AUTO_MAKING or held or chat in kept["told"] or not fresh:
            return ""
        self._auto_owe(kept, "told", chat, NEW_NOTICE if chat not in kept["base"] else ACTIVE_NOTICE,
                       {**offer, "party": party if cannot == AUTO_HAS_GROUP else None}, now)
        return "told"

    def _auto_ask(self, kept: dict, offer: dict, creators: list, why: str, held: bool, asks: dict, now: float,
                  tell: bool = True) -> str:
        """The scan does not link this group by itself: the console asks whose it is (``asks``: the offer, with ``why``
        when it is not two or more creators: ``_auto_doubt``), and one line for the admin's chat is owed, once a group
        (``asked``), unless ``tell`` is False (re-review 2026-11-11 N5: the card only; the group is not marked, a line
        may go once it is active).  ``held``: it waits on the 「老板拉的群」 card, which asks already: nothing."""
        chat = offer["chat"]
        if held:
            return ""
        asks[chat] = {**offer, "at": (self._asks.get(chat) or offer)["at"], **({"why": why} if why else {})}
        if chat in kept["asked"] or not tell:
            return ""
        self._auto_owe(kept, "asked", chat, ASK_NOTICE,
                       {**offer, "creators": [self._store.party_by_wxid(m["wxid"]) for m in creators],
                        **({"why": why} if why else {})}, now)
        return "asked"

    def _auto_doubt(self, party: dict, offer: dict) -> str:
        """Why the one registered creator of a group is asked about instead of linked by itself ("" = she is linked):
        a name of PRM_GROUP_OURS no one contact has, or not read yet (AUTO_OURS_DOUBT: one of ours may be taken for
        her side or her); her deal's 三方群 unsure or marked made with no group id while a boss is in this group
        (AUTO_THREE_DOUBT, review 2026-11-11 #4: it may be that very group); she was registered by the bot as a new
        friend and nobody treated her as a creator yet (AUTO_NEW_FRIEND_DOUBT, review #5: ``_treated``; not with
        PRM_GROUPS_AUTO_ALL on, ``all_on``: everybody in such a group but us is her side then, 2026-11-18)."""
        if self._ours_unknown:
            return AUTO_OURS_DOUBT
        deal = self._store.deal_of(int(party["id"]), self._clock())
        group = deal.get("three_party") or {}
        state = str(group.get("state") or "")
        if offer.get("boss") and (state == UNSURE or (state == CREATED and not group.get("chat"))):
            return AUTO_THREE_DOUBT
        if party.get("auto_registered") and not self.all_on and not self._treated(deal):
            return AUTO_NEW_FRIEND_DOUBT
        return ""

    def _treated(self, deal: dict) -> bool:
        """Has a person treated this deal's creator as one (review 2026-11-11 #5: an auto-registered new friend counts as a
        certain creator only then)?  A draft of hers a person decided and that went out (route review, sent), a stage a
        person set (a ``stage`` event by the console or the admin), an 起草备注, or a sample order tied to the deal
        (聚水潭's, the bot's own or one typed in by hand).  A person's stage is one by the people's actors only
        (``PERSON_ACTORS``: the console's click, the admin's typed 「签收 <达人>」 or 「接群」), never one of anything
        automatic (the 聚水潭 sync's system, the Mac's: merge 2026-11-11)."""
        if str(deal.get("draft_note") or "").strip():
            return True
        if self._store.sample_orders(deal_id=int(deal["id"])):
            return True
        if any(p.get("route") == gates.REVIEW for p in self._store.deal_packets(int(deal["id"]), statuses=(SENT,))):
            return True
        return any(ev.get("actor") in PERSON_ACTORS
                   for ev in self._store.events(int(deal["id"]), limit=200, kinds=("stage",)))

    def _auto_read(self, chat: str, last_at: Optional[float], now: float, budget: Optional[dict] = None):
        """Who of this group she may be (``candidates_of``), read now when it was not read this run, something was said
        in it since (a group over PRM_BOSS_GROUP_MAX: not for that), or AUTO_MEMBERS_SEC and its own ``_jitter`` went by
        (a big group: AUTO_BIG_SEC); one that could not be read last time after 1, 2, 4… scans (``retry_at``, at most
        AUTO_BACKOFF_MAX_SEC: a group we left is not asked for every minute); else as last read.  None: not readable
        now; LATER: not read this scan (one not readable lately whose next try is not due yet, or one due while this scan
        read AUTO_READS_MAX groups already or took AUTO_SCAN_BUDGET_SEC)."""
        seen = self._auto_seen.get(chat)
        if seen is not None and seen["found"] is None:
            due = now >= float(seen.get("retry_at") or 0)
        elif seen is not None:
            every = AUTO_BIG_SEC if seen["big"] else AUTO_MEMBERS_SEC + _jitter(chat)
            due = now - seen["at"] >= every or (seen["last_at"] != last_at and not seen["big"])
        else:
            due = True
        if not due:                            # (one not readable lately: not asked for now, not counted again; one
            # that could not be read in this very scan, ``_auto_scan``'s reads first: not readable now)
            if seen["found"] is None:
                return None if seen["at"] == now else LATER
            return seen["found"]
        if budget is not None:
            if budget["reads"] >= AUTO_READS_MAX or self._monotonic() > budget["until"]:
                budget["later"] += 1
                return LATER
            budget["reads"] += 1
        found = self.candidates_of(chat)
        if found is None:
            fails = int((seen or {}).get("fails") or 0) + 1 if seen is not None and seen["found"] is None else 1
            seen = {"at": now, "last_at": last_at, "found": None, "big": False, "fails": fails,
                    "retry_at": now + min(BOSS_SCAN_SEC * 2 ** (fails - 1), AUTO_BACKOFF_MAX_SEC)}
        else:
            seen = {"at": now, "last_at": last_at, "found": found, "big": len(found["all"]) + 1 > self._max}
        self._auto_seen[chat] = seen
        return seen["found"]

    def _auto_link(self, kept: dict, offer: dict, her: dict, party: dict, now: float, why: str = "") -> bool:
        """The group has exactly one registered creator: linked to her deal by the scan itself (``_link_offer`` with
        ``auto``), and the line that says so queued for the admin's chat.  A link that fails is tried at
        AUTO_LINK_TRIES scans a run (one that waits for 「拉三方群」: at every scan).  ``why`` (PRM_GROUPS_AUTO_ALL: she
        is the one of several registered creators ``_all_choose`` found): the record's and the line's reason."""
        chat = offer["chat"]
        if self._auto_tries.get(("link", chat), 0) >= AUTO_LINK_TRIES:
            return False
        out = self._link_offer(offer, her, "system", auto=True, why=why)
        if not out.get("ok"):
            if not out.get("retry"):
                self._auto_tries[("link", chat)] = self._auto_tries.get(("link", chat), 0) + 1
                logger.warning("PRM: group %s…: the scan could not link it to party %d by itself (%s)", chat[:8],
                               party["id"], out.get("error") or "no reason given")
            return False
        self._auto_owe(kept, "", chat, LINKED_NOTICE,
                       {**offer, "party": party, "out": out, **({"linked_why": why} if why else {})}, now)
        return True

    # ── 没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL, 2026-11-18) ─────────────

    def _all_choose(self, creators: list, offer: dict) -> Optional[tuple]:
        """Rule B: which of two or more registered creators in a group the scan links it to by itself: ``(member,
        why)``, or None (the console asks, as before).  The one a person treated as a creator (``_treated``) when
        exactly one of them was; else the one whose name (as this account sees her in the group, or her 称呼) the group's
        name has (``title_has``, cleaned as the pick cleans it) when exactly one has."""
        now = self._clock()
        parties = [(m, self._store.party_by_wxid(m["wxid"])) for m in creators]
        treated = [m for m, p in parties if p is not None and self._treated(self._store.deal_of(int(p["id"]), now))]
        if len(treated) == 1:
            return treated[0], ALL_TREATED_WHY
        drop = self._drop_words({"boss": offer.get("boss") or []}, offer.get("all") or [])
        parts = title_parts(offer.get("name"), drop)
        hits = [m for m, p in parties
                if title_has(parts, m.get("name"), drop) or title_has(parts, (p or {}).get("name"), drop)]
        return (hits[0], ALL_TITLE_WHY) if len(hits) == 1 else None

    def _all_group(self, kept: dict, group: dict, offer: dict, people: list, held: bool, now: float,
                   budget: Optional[dict], active: Optional[set] = None, ops=()) -> str:
        """Rule A: a group of the scan's list with at most PRM_BOSS_GROUP_MAX members and nobody she may be a party at
        all is taken by the scan itself: "linked", LATER (this scan's takeovers, ALL_TAKE_MAX, or its reads are used
        up: at the next one) or "" (it waits, ``_all_wait`` says why; or it is not one to take).  Never one waiting on
        the 「老板拉的群」 card (``held``: the boss scan's pick has it, rule C), nor while 「拉三方群」 makes a group or a
        name of PRM_GROUP_WITH / PRM_GROUP_OURS is no one contact's (ALL_NAMES_WHY).  Taken
        once one of her side has a line there within ALL_RECENT_DAYS (WeChat's clock; a group whose session time is
        older is not read at all): the deal hangs on the one of her side whose name the group's name has (``title_has``),
        else (``_all_hook``) on the first of them to speak in the lines read (``_all_speaker``) who is in no other group the
        scan keeps (``_elsewhere``: an agency's staff sits in several creators' groups; all of them in another group
        too: the ones in the fewest), else on the first member who is
        in no other such group, else on the first of them to speak; not before every group of the list was read once
        this run (ALL_FIRST_WHY); she is registered (her 称呼 the group's
        name cleaned, ``title_call``, else her name), the group linked as the scan's own link (``_link_offer`` with
        ``auto`` and ``picked``: unconfirmed until a person confirms it, the catch-up of what was said lately, no
        开场白), the admin told once (ALL_NOTICE).  A link that fails is tried at AUTO_LINK_TRIES scans a run.  The
        member registered joins ``active`` (the scan's registered creators: another group of hers this very scan is one
        with a registered creator in it).  运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS, ``ops``: the operators other deals
        hang on there, ``_operators_of``; ``people`` the others of her side, no party at all): her lines count as her
        side's (one of them spoke there), the deal never hangs on her (her name is taken out of the group's name too),
        and when only operators spoke the first of the others in the member list is the hook (PICK_BESIDE); the
        admin's line says who is taken for an operator."""
        chat = offer["chat"]
        if held or self._auto_tries.get(("link", chat), 0) >= AUTO_LINK_TRIES:
            self._all_wait.pop(chat, None)
            return ""
        if budget is None:
            budget = {"reads": 0, "until": float("inf"), "later": 0}
        if budget.get("wechat") is None:
            budget["wechat"] = float(self._wechat_clock(now))
        since = budget["wechat"] - ALL_RECENT_DAYS * 86400
        last_at = _num(group.get("last_at"))
        if last_at is None or last_at < since:
            self._all_wait[chat] = ALL_QUIET_WHY       # (a dead old group: nothing read, until something is said there)
            return ""
        if self._unknown or self._ours_unknown:
            # (a name of PRM_GROUP_WITH / PRM_GROUP_OURS no one contact has, or not read yet, stops every takeover by
            # itself: a boss or one of ours could be taken for her side)
            self._all_wait[chat] = ALL_NAMES_WHY
            return ""
        if budget.get("taken", 0) >= ALL_TAKE_MAX:
            self._all_wait[chat] = ALL_NEXT_WHY
            return LATER
        if budget.get("making") is None:
            budget["making"] = any(str((d.get("three_party") or {}).get("state") or "") == CREATING
                                   for d in self._store.deals())
        if budget["making"]:
            self._all_wait[chat] = ALL_MAKING_WHY
            return ""
        if not budget.get("all_read", True):
            # (whom it hangs on depends on who is in another group too: not before every group of the list was read
            # once this run, ``_auto_scan``'s ``all_read``)
            self._all_wait[chat] = ALL_FIRST_WHY
            return LATER
        spoke = self._all_speaker(chat, [*people, *ops], last_at, since, now, budget)
        if spoke is LATER:
            return LATER
        if not spoke:
            self._all_wait[chat] = ALL_QUIET_WHY
            return ""
        names = [o["name"] for o in ops]
        mine = [m for m in spoke if m in people]       # (the operators' lines count as her side's: never her hook)
        if self.anchor_on and (len(people) > 1 or ops):
            # (合作单挂在群上: the one the group's name names, else the group itself: nobody's first word decides)
            kind, her, call = self._anchor_choice(offer["name"], self._drop_words({"boss": offer["boss"]}, offer["all"]),
                                                  [*people, *ops], [(o, o["party"]) for o in ops])
            if kind == "ask":                          # (``_auto_group`` sends such a group today's way: never here)
                self._all_wait.pop(chat, None)
                return ""
            if kind != "her" and not call:
                self._all_wait[chat] = ANCHOR_NONAME_WHY
                return ""
            her, how = (her, PICK_TITLE) if kind == "her" else ({"wxid": anchor_of(chat), "name": call}, PICK_GROUP)
        else:
            her, how = self._all_hook(offer["name"], offer["boss"], offer["all"], people, mine,
                                      self._elsewhere(chat, budget), also=names)
            if her is None:                            # (only operators spoke: the first of the others there)
                her, how = people[0], PICK_BESIDE
            drop = self._drop_words({"boss": offer["boss"]}, offer["all"]) + names
            call = (title_call(title_parts(offer["name"], drop))
                    or her_name(her.get("name"), her["wxid"], MANUAL_FALLBACK))
        out = self._link_offer(offer, her, "system", auto=True, picked=how, call=call,
                               why=ANCHOR_WHY if how == PICK_GROUP else f"{ALL_WHY}（{PICK_HOW[how]}）")
        if not out.get("ok"):
            if not out.get("retry"):
                self._auto_tries[("link", chat)] = self._auto_tries.get(("link", chat), 0) + 1
                logger.warning("PRM: group %s…: the scan could not take it by itself (%s)", chat[:8],
                               out.get("error") or "no reason given")
            return ""
        budget["taken"] = budget.get("taken", 0) + 1
        if active is not None:
            active.add(str(her["wxid"]))
        self._all_wait.pop(chat, None)
        self._all_read.pop(chat, None)
        party = self._store.party(int(out["party_id"])) or {}
        same = [p for p in self._store.parties(include_inactive=True)
                if p["id"] != party.get("id") and _key(p.get("name")) == _key(party.get("name"))]
        logger.info("PRM: group %s…: no registered creator in it; the scan took it itself (%s; %d of her side there): "
                    "party %d", chat[:8], how, len(people), party.get("id") or 0)
        anchored = how == PICK_GROUP
        self._auto_owe(kept, "", chat, ALL_NOTICE,
                       {**offer, "party": party, "out": out, "how": how,
                        "hook": ANCHOR_HOOK if anchored else str(her.get("name") or ""),
                        "others": len(people) + len(ops) - 1,
                        "same": [{"id": p["id"], "name": p["name"]} for p in same],
                        **({"side" if anchored else "operators": [{"name": o["name"], "party": o["party"]} for o in ops]}
                           if ops else {})},
                       now)
        return "linked"

    def _all_speaker(self, chat: str, people: list, last_at: Optional[float], since: float, now: float,
                     budget: dict):
        """Rule A: the ones of ``people`` (her side) who wrote a line in the group since ``since`` (ALL_RECENT_DAYS back,
        WeChat's clock; the backend's ``group_lines``: as far as it reads), in the order they first spoke ([]: none of
        them, a backend that cannot read lines, not readable now), or LATER (this scan's reads are used up: the read
        counts with the members' reads, AUTO_READS_MAX and AUTO_SCAN_BUDGET_SEC).  Read again only when something was
        said there since (the session list's ``last_at``); one that could not be read after 1, 2, 4… scans (at most
        AUTO_BACKOFF_MAX_SEC)."""
        seen = self._all_read.get(chat)
        if seen is not None and seen["last_at"] == last_at and now < seen["retry_at"]:
            return []
        read = getattr(self._backend, "group_lines", None)
        if not callable(read):
            return []
        if budget["reads"] >= AUTO_READS_MAX or self._monotonic() > budget["until"]:
            budget["later"] += 1
            return LATER
        budget["reads"] += 1
        try:
            lines = read(chat, since)
        except Exception:
            logger.debug("PRM: group %s…: its lines could not be read for who of her side spoke", chat[:8], exc_info=True)
            lines = None
        if lines is None:
            fails = int((seen or {}).get("fails") or 0) + 1
            self._all_read[chat] = {"last_at": last_at, "fails": fails,
                                    "retry_at": now + min(BOSS_SCAN_SEC * 2 ** (fails - 1), AUTO_BACKOFF_MAX_SEC)}
            return []
        spoke = _spoken_order(lines, people, since)
        if spoke:
            self._all_read.pop(chat, None)
        else:
            self._all_read[chat] = {"last_at": last_at, "fails": 0, "retry_at": float("inf")}
        return spoke

    def _all_hook(self, name, boss, members: list, people: list, speakers: list, elsewhere: dict,
                  also=()) -> tuple:
        """Rule A: whom of ``people`` (her side) the deal of a group with no registered creator hangs on: ``(member,
        how)``, or ``(None, "")`` (nobody spoke).  The one whose name the group's name has (PICK_TITLE, exactly one, as
        ``_choose``); else the first of ``speakers`` (their order of speaking) when nobody of her side is in fewer other
        groups the scan keeps than she is (``elsewhere``: wxid -> how many other groups, none = 0; PICK_FIRST, as before
        when nobody is shared, or all alike); else the first speaker who is in the fewest (PICK_OWN_FIRST); else the
        first of ``people`` (the member list) who is in the fewest, though she did not speak (PICK_OWN).  ``members``:
        everybody in the group but us (the words a group's name is cleaned of, ``_drop_words``; ``also``: more of them,
        PRM_GROUP_OPERATORS' operators)."""
        drop = self._drop_words({"boss": boss or []}, members or []) + list(also)
        parts = title_parts(name, drop)
        hits = [m for m in people if title_has(parts, m.get("name"), drop)]
        if len(hits) == 1:
            return hits[0], PICK_TITLE
        if not speakers:
            return None, ""
        # (review 2026-11-18: "in no other group" is the fewest other groups anybody of her side is in: when an agency
        # has one big group with everybody in it too, each of them is in another group, and a creator in two groups is
        # still her group's own member beside a staff member in five)
        least = min((int(elsewhere.get(m["wxid"], 0)) for m in people), default=0)
        shared = {m["wxid"] for m in people if int(elsewhere.get(m["wxid"], 0)) > least}
        if speakers[0]["wxid"] not in shared:
            return speakers[0], PICK_FIRST
        own = [m for m in speakers if m["wxid"] not in shared]
        if own:
            return own[0], PICK_OWN_FIRST
        own = [m for m in people if m["wxid"] not in shared]
        if own:
            return own[0], PICK_OWN
        return speakers[0], PICK_FIRST

    def _elsewhere(self, chat: str, budget: Optional[dict] = None) -> dict:
        """wxid -> in how many groups other than ``chat`` the scan keeps she is a member (only the ones in at least
        one): the groups it read this run (``_auto_seen``; one it could not read, or over PRM_BOSS_GROUP_MAX, does not
        count) and the linked groups' rows within PRM_BOSS_GROUP_MAX (their members as last read).  No read of its own:
        what the scan has (``budget`` keeps the index for one scan)."""
        index = (budget or {}).get("elsewhere")
        if index is None:
            index = {}
            for other, seen in self._auto_seen.items():
                found = seen.get("found") if isinstance(seen, dict) else None
                if isinstance(found, dict) and not seen.get("big"):
                    for m in found.get("all") or []:
                        index.setdefault(str(m.get("wxid") or ""), set()).add(other)
            for row in self._store.boss_groups((LINKED,)):
                if len(row.get("members") or []) + 1 <= self._max:
                    for m in row.get("members") or []:
                        index.setdefault(str(m.get("wxid") or ""), set()).add(row["chat"])
            if budget is not None:
                budget["elsewhere"] = index
        return {w: len(chats - {chat}) for w, chats in index.items() if w and chats - {chat}}

    def _all_rehook_choice(self, row: dict, people: list) -> tuple:
        """Rule A when the member the deal of a group it took hangs on left it (``_rehook_left``): the same order
        (``_all_hook``), her side's lines read since ALL_RECENT_DAYS back (again only when something was said there,
        ``_pick_seen``)."""
        speakers: list = []
        read = getattr(self._backend, "group_lines", None)
        chat, last_at = row["chat"], _num(row.get("last_line_at"))
        if callable(read) and not (last_at is not None and self._pick_seen.get(chat) == last_at):
            since = float(self._wechat_clock(self._clock())) - ALL_RECENT_DAYS * 86400
            try:
                lines = read(chat, since)
            except Exception:
                logger.debug("PRM: group %s…: its lines could not be read for who of her side spoke", chat[:8],
                             exc_info=True)
                lines = None
            if lines is not None:
                self._pick_seen[chat] = last_at
                speakers = _spoken_order(lines, people, since)
        return self._all_hook(row.get("name"), row.get("boss") or [], row.get("members") or [], people, speakers,
                              self._elsewhere(chat))

    def _auto_owe(self, kept: dict, mark: str, chat: str, kind: str, info: dict, now: float, tag: str = "") -> None:
        """A line for the admin's chat is owed for this group (``notice`` words it), and the group is marked (``mark``:
        "told" / "asked"; never said twice).  Kept in prm_meta: it goes at this scan or a later one, a restart between
        too (``_auto_tell``).  ``tag``: the feature the line is of, when it is not 群自己接上 (CARD_TAG: kept while
        PRM_GROUPS_WECHAT_PICK is on)."""
        text = ""
        if self._notice is not None:
            try:
                text = str(self._notice(kind, info) or "")
            except Exception:
                logger.exception("PRM: group %s…: its line for the admin's chat could not be written", chat[:8])
        with self._lock:
            if mark:
                kept[mark][chat] = now
            if text:
                kept["owed"].append([chat, text, tag] if tag else [chat, text])
            self._auto_save(kept)

    def owe(self, key: str, text: str, tag: str) -> None:
        """A line for the admin's chat of another feature (加微信在微信里: ``key`` 「friend_add:<编号>」, ``tag``
        FRIEND_ADD_TAG), queued with the scans' own: it goes at the next round (``sweep``), AUTO_TELL_MAX a round, one
        WeChat does not take is tried again (AUTO_TELL_TRIES), kept across a restart while its switch is on (``__init__``);
        with no admin's chat to tell it is dropped.  The caller words it, masked as these are."""
        if not text:
            return
        with self._lock:
            kept = self._auto_state()
            kept["owed"].append([str(key), str(text), str(tag)])
            self._auto_save(kept)
            if not any(self._auto_tries.get(("tell", str(item[0]))) for item in kept["owed"]):
                self._told_at = 0.0            # (sent at this round's ``sweep``, unless a line waits to be tried again)

    def owes_lines(self) -> bool:
        """取图排队 (PRM_PICTURE_FETCH): do lines wait to go to the admin's chat (``owe``)?  Quiet, never raises."""
        try:
            with self._lock:
                return bool(self._auto_state().get("owed"))
        except Exception:
            return False

    @staticmethod
    def _owed_shown(key: str) -> str:
        """A line's key as the log shows it: a group's id by its first 8 characters, another feature's key whole (「friend_add:
        12」: no name, no number of hers)."""
        return f"group {key[:8]}…" if str(key).endswith("@chatroom") else str(key)

    def _auto_tell(self, kept: dict) -> int:
        """The lines owed go to the admin's chat, oldest first, AUTO_TELL_MAX a scan.  One WeChat does not take ends
        the round and is tried again at the next scans (AUTO_TELL_TRIES in all, then dropped: the log says so); with no
        admin's chat to tell (``tell`` None) they are dropped at once.  Returns how many went."""
        sent = 0
        self._told_at = self._clock()
        while kept["owed"] and sent < AUTO_TELL_MAX:
            chat, text = kept["owed"][0][:2]
            try:
                went = self._tell(text) if self._tell is not None else None
            except Exception:
                logger.exception("PRM: %s: its line could not be sent to the admin's chat", self._owed_shown(chat))
                went = False
            if went is False:
                tries = self._auto_tries.get(("tell", chat), 0) + 1
                self._auto_tries[("tell", chat)] = tries
                if tries < AUTO_TELL_TRIES:
                    break
                logger.error("PRM: %s: its line was not sent to the admin's chat after %d tries; dropped",
                             self._owed_shown(chat), tries)
            elif went is None and not self._auto_unsaid:
                self._auto_unsaid = True
                logger.info("PRM: groups: there is no admin's chat to tell (ADMIN_WXID); the scan's lines are dropped")
            with self._lock:
                kept["owed"] = kept["owed"][1:]
                self._auto_save(kept)
            self._auto_tries.pop(("tell", chat), None)
            sent += int(went is True)
            if self.told_hook is not None:     # (what goes right after the line: 「做事」's pictures; it may run under
                # this lock (a scan's): Tasks.told takes no Tasks lock, only its pictures' own, 2026-12-01)
                try:
                    self.told_hook(str(chat), went is True)
                except Exception:
                    logger.exception("PRM: %s: what goes after its line could not be sent", self._owed_shown(chat))
        return sent

    # ── clean-ups (PrmService.purge / purge_due) ─────────────────────────

    def chats_of(self, deal_id) -> list:
        """Every group ever linked to this deal (8.2's clean-up, PrmService.purge; review 2026-11-10 B-L5): the rows that
        are its own now, and the ones its record names (``EVENT`` with ``chat``): a group linked again to another creator
        since is still scrubbed of this one's lines."""
        chats = [r["chat"] for r in self._store.boss_groups(deal_id=int(deal_id))]
        for ev in self._store.events(int(deal_id), limit=None, kinds=(EVENT,)):
            chat = str((ev.get("detail") or {}).get("chat") or "")
            if chat.endswith("@chatroom") and chat not in chats:
                chats.append(chat)
        return chats

    def purge(self, deal: dict) -> int:
        """8.2 clean-up of a deal: its groups' member names, group names and kept lines, the group's name in its record."""
        changed = self._store.scrub_boss_groups(int(deal["id"]), self._clock())
        self._store.clear_event_keys(int(deal["id"]), EVENT, ("name",))
        return changed

    def sweep_old(self, now: float) -> int:
        """Ignored groups' rows go IGNORED_KEEP_DAYS after; their ids join the baseline (never "new" again)."""
        baseline = self._baseline()
        if baseline is None:
            return 0
        refused = {r["chat"] for r in self._store.boss_groups((IGNORED,)) if r.get("why") == IGNORE_WHY}
        gone = self._store.delete_boss_groups(state=IGNORED, before=now - IGNORED_KEEP_DAYS * 86400)
        if set(gone) & refused:
            # (review 2026-11-11 #3: a person said 「这个群不是达人」: the scan that links groups by itself keeps knowing it)
            self.refuse(*sorted(set(gone) & refused))
        if gone:
            self._store.set_meta_value(BASELINE, json.dumps(sorted(baseline | set(gone))))
            logger.info("PRM: boss groups: %d ignored group(s) dropped after %d days", len(gone), IGNORED_KEEP_DAYS)
        return len(gone)
