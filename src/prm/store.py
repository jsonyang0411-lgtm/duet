"""PRM copilot storage (``PRM_COPILOT=on``), one SQLite file (``PRM_DB``, data/prm.db).

``parties``         the creators the operators registered (their private chat is their wxid);
                    ``auto_registered``: the bot registered her as a new friend (PRM_AUTO_REGISTER)
``deals``           one collaboration per creator: stage, mode (``copilot`` / ``human`` until
                    ``mode_until`` / ``paused``), the latest slot values, the stage the AI
                    suggests, why a person should look (``notices``, JSON; ``attention`` is
                    their texts, what the console shows), when it was delivered and when its
                    personal data was cleared (8.2), and where its 专属佣金 chain stands
                    (``chain``, JSON: the signature the bot last looked at, the sample order
                    the chain follows and since when; src/prm/service.py), and the operators'
                    起草备注 for the Mac (``draft_note``: their own words, never the bot's; every
                    draft job of the deal carries it)
``action_packets``  every draft reply: what would be sent (text with placeholders,
                    attachments), why, and what became of it
``pii_tokens``      the phone and ID numbers behind the placeholders (〈手机1〉): the Mac
                    and its model only ever see the placeholder; ``masked`` stays when the
                    number itself is cleared
``shipments``       the samples sent: carrier, waybill, logistics status
``send_gates``      per message kind: does a draft wait for a person (``review``) or go out
                    at once (``auto``), and from when its count starts (8.1)
``deal_events``     what happened to a deal, in order: stage and mode changes, shipments,
                    the operators' own WeChat replies, a creator's messages while a person
                    has the chat, holding replies, numbers shown in full, clean-ups.  The
                    audit trail, and the backlog the next draft job is told about.
``sample_orders``   the sample orders verified in 聚水潭 and where they stand there (status,
                    waybill, sent / signed for, why rejected or deleted), what the deal got of
                    them (``applied``) and whether they are still asked about (``done`` empty):
                    PRM_SAMPLE_SYNC_MIN, src/prm/service.py
``signed_hellos``   the signatures that sync saw while PRM_SIGNED_HELLO was on: whether the draft that asks her how
                    the samples suit her is owed, was asked for (its job) or is not to be (why): once per order
``buyin_threads``   抖音百应 private-message conversations (精选联盟私信, PRM_BUYIN_SYNC_MIN): which registered
                    creator a conversation is (none: nobody on the list matched), her 百应 id and 抖音号, our
                    invite it is (``invited``, from the Mac's invite ledger match), the message ids handled, when
                    she and our side last wrote and up to when her lines are answered, how many contact cards came
                    in a conversation that is not ours (never their values); src/prm/service.py
``prm_meta``        small values the service keeps over a restart (when the sync last asked); ``db_id``: this
                    database's own random id, made once (``db_identity``: the worker refuses another database's jobs)
``friend_adds``     加百应达人微信 (PRM_FRIEND_ADD, src/prm/friend_adds.py): a creator's contact left in 百应, one record
                    each (one per 百应 message): her 抖音号 and nickname, the full 微信号 / 手机号 (the only place they
                    are kept, cleared later; ``masked`` stays), the greeting, the remark (备注) she gets in our WeChat and
                    whether it is on her (``remark_set``), the invite, where it stands (``state``), the new friend that
                    may be her (``candidate``) and, once linked, her chat and party; ``auto_add``: the bot adds it
                    itself (PRM_FRIEND_ADD_AUTO: marked when offered, when its add began, why a person has it now)
``friend_add_attempts``  every add_friend call made for a record (who, with which number kind, what came of it): the
                    audit, the day's count and the gap between two adds; no number in it
``creator_links``   who a registered creator is on 抖音 (her 抖音号, as an operator confirmed it): ``_creator_ids``
                    reads it; also on 小红书 (``platform`` xhs) and from 达人的平台号自己找 (PRM_ACCOUNT_FIND: source
                    account_find, ``confirmed_by`` admin, the UID 聚水潭 gave)
``boss_groups``     老板拉的群 (PRM_BOSS_GROUPS, src/prm/boss_groups.py): each group a boss of PRM_GROUP_WITH made with us
                    that the scan found (not in prm_meta's ``boss_groups_baseline``): when found and its oldest line
                    (``made_at``), where it stands (``state``: pending / waiting / linked / ignored / gone), her party
                    and deal once linked, its members but us and the bosses in it (names stay in prm.db only), why, the
                    last line handled, ours too (the watch's start after a restart: the next second), the boss's and
                    other members' lines kept for her next draft (``lines``, each with its number ``seq``, given in
                    order by ``line_seq``: a reply sent drops every line numbered up to the highest its job was told),
                    when we last answered there (``replied_at``), while its 开场白 waits for the watch's catch-up, when it
                    was taken over (``opening_due``), and WeChat's line that we were added (``joined_at``, WeChat's
                    clock: only a group added to after the baseline is taken over by itself, review 2026-10-31 F4);
                    ``manual``: an operator linked it by hand (接手任何合作群, src/prm/group_link.py: 「接群」; it is read
                    and drafted in whatever PRM_BOSS_GROUPS says, ``found_at`` is when it was linked); 2: the scan
                    linked it by itself (群自己接上, PRM_GROUPS_AUTO_LINK: ``BossGroups.auto_scan``; what that scan
                    keeps besides is prm_meta's ``groups_auto_link``)
``wechat_reviews``  微信里审批草稿 (PRM_WECHAT_REVIEW, src/prm/wechat_review.py): one row per draft told to the admin's
                    private chat (its number is the packet's id): when, where it stands (``state``: written before the
                    send as ``telling``), the admin's own words kept as the proposed edit (``proposed``), what was decided
                    there (``decision``: send, edit, drop, execute), when the admin was told what came of it
                    (``told_at``: a send that failed, a platform action's result; ``late_told_at``: its late result) and
                    which preview a platform draft's notification showed (``preview``: its fingerprint, "" when it said
                    it cannot run from WeChat); ``pictures_ok`` 0: a picture the admin was to look at (a 直播手卡, a
                    对图单) did not reach the chat: the draft is the console's in WeChat until they are sent again;
                    ``shown``: what its latest notice showed of a platform draft's preview (a new preview that ended
                    since is told again), ``hats``: the held hats of a sample order as that notice numbered them
                    (「对过图 1」 quoting it confirms the first; 2026-11-10), ``waited``: the new preview the admin
                    was told is taking long

A packet's life: ``pending`` (waits in the console) -> ``approved`` (an operator said
send, the kind's gate is ``auto``, or the 下班时段 window sent it: route ``night``) -> ``sending`` ->
``sent`` | ``failed``; or
``pending`` -> ``dropped`` (not sent) | ``superseded`` (the creator wrote again, a newer
draft follows).  ``no_reply`` is a draft that says nothing needs to be sent.  Moves are
compare-and-set (``move``), so a double click or two threads never send one packet twice.

A 百应 private-message draft (``tool`` ``BUYIN_TOOL``, ``meta.channel`` "buyin", its chat ``buyin:<conversation>``)
never goes out by the bot: ``pending`` -> ``sent`` (outcome ``sent_by_hand``: an operator copied it and sent it in
百应 by hand) | ``dropped`` | ``superseded`` (a newer draft of the same conversation); it is no WeChat reply (its
own supersede lane, no gate, no 「标为发错了」, not told to later WeChat drafts).

A packet with a platform action (``tool`` is the action's name, ``platform`` the JSON:
the action, the Mac's preview, the execution; src/prm/platforms.py) is always reviewed:
``pending`` -> ``executing`` (an operator said 批准并执行; the Mac runs the platform CLI
with --execute, once) -> ``approved`` (read back VERIFIED_SUCCESS: the reply, with the
link filled in, goes out) | ``failed`` (anything less: nothing is sent to the creator).
A sample order whose reply is empty (2026-11-28) goes ``executing`` -> ``sent`` (outcome ``nothing_sent``) once it is
verified: nothing is sent to her, and nothing waits for the sender.
"""

from __future__ import annotations

import json
import re
import secrets
import sqlite3
import threading
import time
from pathlib import Path
from typing import Callable, Optional

PENDING, APPROVED, SENDING, SENT, FAILED = "pending", "approved", "sending", "sent", "failed"
DROPPED, SUPERSEDED, NO_REPLY = "dropped", "superseded", "no_reply"
EXECUTING = "executing"      # a platform action an operator approved, running on the Mac
# ``outcome`` of a sample order verified on the platform whose reply was empty (2026-11-28: 「批准并执行」 with no words):
# ``sent`` at once, nothing went to WeChat (PrmService ``_platform_finished``)
NOTHING_SENT = "nothing_sent"
PACKET_STATES = (PENDING, APPROVED, SENDING, SENT, FAILED, DROPPED, SUPERSEDED, NO_REPLY, EXECUTING)
LANE_SYSTEM, LANE_REPLY = "system", "reply"   # supersede(lane=): the bot's next steps, the replies
LANE_BUYIN = "buyin"         # supersede(lane=): the 抖音百应 private-message drafts (never a WeChat reply's lane)
MESSAGE_TOOL = "message.send"   # ``tool`` of a plain reply (a platform action's name otherwise)
BUYIN_TOOL = "buyin.reply"      # ``tool`` of a 百应 private-message draft: an operator sends it in 百应 by hand
# 群还没有群名 (PRM_GROUP_NAME_WAIT_HOURS, 2026-11-21): an approved group draft whose group WeChat gives no name waits
# ``approved`` with this in its meta (``{"since", "until"}``, PrmService._waits_for_name) until the group has one; it is
# out of date, dropped and closed as a pending draft is (``supersede``, PrmService.decide)
NAME_WAIT = "name_wait"
_NAME_WAITS = f"(status = '{APPROVED}' AND meta LIKE '%\"{NAME_WAIT}\":%')"


def name_waiting(packet: Optional[dict]) -> bool:
    """Is this an approved draft waiting for its group's name (``NAME_WAIT``)?"""
    return (bool(packet) and packet.get("status") == APPROVED
            and isinstance((packet.get("meta") or {}).get(NAME_WAIT), dict))


# The stages of a collaboration (docs: 合作单状态机); the AI may only suggest these.
STAGES = {
    "new": "待建联", "talk": "意向沟通", "agreed": "意向确认", "hold": "搁置",
    "address": "收集收件信息", "to_ship": "待寄出", "shipped": "已寄出", "transit": "运输中",
    "delivered": "已签收", "ship_error": "物流异常", "brief": "素材已发", "draft": "初稿已交",
    "revise": "修改中", "published": "已发布", "closed": "结案",
}
COPILOT, HUMAN, PAUSED = "copilot", "human", "paused"
MODES = {COPILOT: "副驾驶", HUMAN: "人工接管", PAUSED: "暂停"}
# Logistics status of a shipment -> the stage it puts the deal in.
SHIPMENT_STATES = {"shipped": "已寄出", "transit": "运输中", "delivered": "已签收", "ship_error": "物流异常"}

_SCHEMA = """
CREATE TABLE IF NOT EXISTS parties (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    wxid TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    authorized_at REAL NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS deals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    party_id INTEGER NOT NULL,
    stage TEXT NOT NULL DEFAULT 'talk',
    mode TEXT NOT NULL DEFAULT 'copilot',
    slots TEXT NOT NULL DEFAULT '{}',
    stage_proposal TEXT NOT NULL DEFAULT '',
    attention TEXT NOT NULL DEFAULT '',
    last_message_at REAL,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS deals_party ON deals(party_id, id);
CREATE TABLE IF NOT EXISTS action_packets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deal_id INTEGER NOT NULL,
    party_id INTEGER NOT NULL,
    job_id INTEGER,
    chat_id TEXT NOT NULL,
    tool TEXT NOT NULL DEFAULT 'message.send',
    kind TEXT NOT NULL DEFAULT 'other',
    route TEXT NOT NULL DEFAULT 'review',
    text TEXT NOT NULL DEFAULT '',
    attachments TEXT NOT NULL DEFAULT '[]',
    intent TEXT NOT NULL DEFAULT '',
    slots TEXT NOT NULL DEFAULT '{}',
    stage_proposal TEXT NOT NULL DEFAULT '',
    needs_attention INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    final_text TEXT,
    edited INTEGER NOT NULL DEFAULT 0,
    outcome TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL,
    decided_at REAL,
    sent_at REAL
);
CREATE INDEX IF NOT EXISTS packets_status ON action_packets(status, id);
CREATE INDEX IF NOT EXISTS packets_deal ON action_packets(deal_id, id);
CREATE TABLE IF NOT EXISTS pii_tokens (
    party_id INTEGER NOT NULL,
    token TEXT NOT NULL,
    kind TEXT NOT NULL,
    value TEXT NOT NULL,
    created_at REAL NOT NULL,
    PRIMARY KEY (party_id, token)
);
CREATE TABLE IF NOT EXISTS shipments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deal_id INTEGER NOT NULL,
    carrier TEXT NOT NULL,
    waybill TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'shipped',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS shipments_deal ON shipments(deal_id, id);
CREATE TABLE IF NOT EXISTS send_gates (
    kind TEXT PRIMARY KEY,
    route TEXT NOT NULL DEFAULT 'review',
    window INTEGER NOT NULL,
    min_unchanged INTEGER NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0,
    reset_at REAL NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS deal_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deal_id INTEGER NOT NULL,
    party_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '{}',
    actor TEXT NOT NULL DEFAULT '',
    forwarded INTEGER NOT NULL DEFAULT 1,
    at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS deal_events_deal ON deal_events(deal_id, id);
CREATE TABLE IF NOT EXISTS sample_orders (
    order_no TEXT PRIMARY KEY,
    packet_id INTEGER NOT NULL,
    deal_id INTEGER NOT NULL,
    party_id INTEGER NOT NULL,
    made_at REAL NOT NULL,
    status TEXT NOT NULL DEFAULT '',
    carrier TEXT NOT NULL DEFAULT '',
    waybill TEXT NOT NULL DEFAULT '',
    sent_at REAL,
    signed_at REAL,
    reason TEXT NOT NULL DEFAULT '',
    misses INTEGER NOT NULL DEFAULT 0,
    checked_at REAL,
    done TEXT NOT NULL DEFAULT '',
    applied TEXT NOT NULL DEFAULT '{}',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS sample_orders_deal ON sample_orders(deal_id);
-- our 聚水潭 sample orders made by hand (the CLI, the page), PRM_SAMPLE_SYNC_MIN's ``mine``, 2026-11-05: watched until
-- one has a waybill, then acted on once: its waybill into the one registered creator's deal (``filled``), or a line at
-- the top of 「待审批」 until 「知道了」 (``listed``; ``why``); ``baseline``: shipped already when first seen (never
-- acted on); ``waiting``: no waybill yet.  ``account``: her 抖音号 / 小红书号 as 聚水潭 gives it.
CREATE TABLE IF NOT EXISTS hand_samples (
    order_no TEXT PRIMARY KEY,
    platform TEXT NOT NULL DEFAULT '',
    account TEXT NOT NULL DEFAULT '',
    nickname TEXT NOT NULL DEFAULT '',
    applied_at REAL,
    status TEXT NOT NULL DEFAULT '',
    carrier TEXT NOT NULL DEFAULT '',
    waybill TEXT NOT NULL DEFAULT '',
    sent_at REAL,
    party_id INTEGER,
    deal_id INTEGER,
    state TEXT NOT NULL DEFAULT 'waiting',
    why TEXT NOT NULL DEFAULT '',
    dismissed_at REAL,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
-- 签收后问一句 (PRM_SIGNED_HELLO, 2026-11-07): one row per sample order the sync saw signed for in 聚水潭 while the
-- switch was on (the bot's own, ``hand`` 0, or ours made by hand whose waybill went into her deal, ``hand`` 1): ``owed``
-- (asked for when PRM_SIGNED_HELLO_HOURS and her chat allow), ``asked`` (``job_id``: its draft job), ``skipped``
-- (``why``: she wrote after it, signed too long ago, a person marked the deal 已签收 …).  Never asked twice.
CREATE TABLE IF NOT EXISTS signed_hellos (
    order_no TEXT PRIMARY KEY,
    deal_id INTEGER NOT NULL,
    party_id INTEGER NOT NULL,
    signed_at REAL NOT NULL,
    hand INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'owed',
    why TEXT NOT NULL DEFAULT '',
    job_id INTEGER,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS buyin_threads (
    conversation_id TEXT PRIMARY KEY,
    party_id INTEGER,
    deal_id INTEGER,
    nickname TEXT NOT NULL DEFAULT '',
    creator_uid TEXT NOT NULL DEFAULT '',
    aweme_id TEXT NOT NULL DEFAULT '',
    seen TEXT NOT NULL DEFAULT '[]',
    last_creator_at REAL,
    last_shop_at REAL,
    answered_upto REAL,
    unanswered INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS buyin_threads_party ON buyin_threads(party_id);
CREATE TABLE IF NOT EXISTS prm_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
);
-- 选款网站按档位 (src/prm/sample_site.py, PRM_SAMPLE_SITE_TIERS) on a bot whose 达人名单 does not look 档位 up itself (the
-- co-pilot): what the worker's 聚水潭 look-up (op tier_lookup) said of one platform account (account: lower case).
-- tier / label / tier_at: the last 档位 found (tiers.tier_of) and when; verdict / note / checked_at: how the last try
-- went (ok | not_found | login | wall | wrong_account | unavailable | invalid | old_worker | error); job_id / asked_at:
-- the last look-up queued.  Nothing of her but the account and its sales band.
CREATE TABLE IF NOT EXISTS creator_tiers (
    platform TEXT NOT NULL,
    account TEXT NOT NULL,
    tier TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    tier_at REAL,
    verdict TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    checked_at REAL,
    job_id INTEGER,
    asked_at REAL,
    PRIMARY KEY (platform, account)
);
-- 选款网站 (src/prm/sample_site.py, PRM_SAMPLE_SITE_MIN): one row a submission the Mac took from the site, by the
-- site's own id.  No receiver here (it is in the order's job and draft, as any sample order's); ``account`` is the
-- 抖音号 she typed (a general link's: who she is).  state: queued (its order's job is with the Mac) | drafted (its
-- draft is in 待审批: ``packet_id``) | unmatched (nobody on the list has that 抖音号) | failed (``why``; tried again).
-- acked: the site was told we have it (it then keeps only masked remnants).
CREATE TABLE IF NOT EXISTS site_orders (
    id INTEGER PRIMARY KEY,
    ref TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'personal',
    account TEXT NOT NULL DEFAULT '',
    party_id INTEGER,
    deal_id INTEGER,
    state TEXT NOT NULL,
    job_id INTEGER,
    packet_id INTEGER,
    tries INTEGER NOT NULL DEFAULT 0,
    why TEXT NOT NULL DEFAULT '',
    hats INTEGER NOT NULL DEFAULT 0,
    acked INTEGER NOT NULL DEFAULT 0,
    told INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS friend_adds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    conversation_id TEXT NOT NULL DEFAULT '',
    message_id TEXT NOT NULL DEFAULT '',
    aweme_id TEXT NOT NULL DEFAULT '',
    creator_uid TEXT NOT NULL DEFAULT '',
    nickname TEXT NOT NULL DEFAULT '',
    wechat TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    masked TEXT NOT NULL DEFAULT '{}',
    unavailable INTEGER NOT NULL DEFAULT 0,
    greeting TEXT NOT NULL DEFAULT '',
    invited TEXT NOT NULL DEFAULT '{}',
    party_id INTEGER,
    deal_id INTEGER,
    state TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    candidate TEXT NOT NULL DEFAULT '{}',
    rejected TEXT NOT NULL DEFAULT '[]',
    wxid TEXT NOT NULL DEFAULT '',
    link_on_accept INTEGER NOT NULL DEFAULT 1,
    reveals TEXT NOT NULL DEFAULT '[]',
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL,
    requested_at REAL,
    linked_at REAL,
    cleared_at REAL,
    closed_at REAL
);
CREATE UNIQUE INDEX IF NOT EXISTS friend_adds_msg ON friend_adds(conversation_id, message_id) WHERE message_id != '';
CREATE INDEX IF NOT EXISTS friend_adds_state ON friend_adds(state, aweme_id);
CREATE TABLE IF NOT EXISTS friend_add_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    add_id INTEGER NOT NULL,
    at REAL NOT NULL,
    by TEXT NOT NULL,
    kind TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    finished_at REAL
);
CREATE INDEX IF NOT EXISTS friend_add_attempts_at ON friend_add_attempts(at);
CREATE TABLE IF NOT EXISTS creator_links (
    party_id INTEGER NOT NULL,
    platform TEXT NOT NULL DEFAULT 'dy',
    account TEXT NOT NULL,
    uid TEXT NOT NULL DEFAULT '',
    uid_source TEXT NOT NULL DEFAULT '',
    nickname TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL,
    add_id INTEGER,
    created_at REAL NOT NULL,
    confirmed_by TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (party_id, platform, account)
);
CREATE TABLE IF NOT EXISTS boss_groups (
    chat TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    found_at REAL NOT NULL,
    made_at REAL,
    state TEXT NOT NULL,
    party_id INTEGER,
    deal_id INTEGER,
    members TEXT NOT NULL DEFAULT '[]',
    boss TEXT NOT NULL DEFAULT '[]',
    why TEXT NOT NULL DEFAULT '',
    last_line_at REAL,
    lines TEXT NOT NULL DEFAULT '[]',
    replied_at REAL,
    updated_at REAL NOT NULL,
    line_seq INTEGER NOT NULL DEFAULT 0,
    opening_due REAL,
    joined_at REAL,
    manual INTEGER NOT NULL DEFAULT 0
);
-- 微信里审批草稿 (PRM_WECHAT_REVIEW, src/prm/wechat_review.py, 2026-11-09): one row per draft told to the admin's private
-- chat (ADMIN_WXID), the number the admin answers to is the packet's id.  ``state``: telling (written before the send;
-- left so, it may or may not have gone out: never sent again) | notified (told, the answer is awaited) | proposed (the
-- admin wrote other text quoting it: ``proposed``, not sent; a 「1」 quoting that question sends it) | answered (decided
-- there: ``decision`` send / edit / drop / execute).  Open while its packet is pending.  ``told_at``: the admin was told
-- what came of a decision taken there (a send that failed, a platform action's result; ``late_told_at``: the result that
-- came late, after the bot had given up).  ``preview``: the fingerprint of the preview a platform draft's notification
-- showed (「执行」 runs only that one; "": it said it cannot run from WeChat).  ``pictures_ok`` (2026-11-10): 0 while a
-- picture the admin was to see with it (its 直播手卡, a 对图单) did not reach the chat (not on this PC, too big, not
-- taken): nothing but 2 / 不发 is done from WeChat until they went again.  ``notice`` / ``seen`` (2026-11-10): which
-- notice of the draft is the latest (1 the first; a fresh one when the draft got new attention after it, a recall say,
-- counts up) and what it showed of the draft's attention (``wechat_review.attention_seen``): an answer to an older one,
-- or while they differ, does nothing.  ``pictures_ok`` 2 while the pictures are still going (an answer then waits for
-- them); ``pictures_sent``: which ones went (a fingerprint of their paths: a fresh notice with others sends them).
-- ``shown``: what the latest notice showed of a platform draft's preview (``WechatReview._shown``: a new preview that
-- came since is told in a fresh notice); ``hats``: the held hats of a sample order as it numbered them (JSON,
-- ``[{"code", "ok"}]``: 「对过图 1」 quoting it confirms the first, ``ok`` only one a sheet it sent shows); ``waited``:
-- the new preview (its key) the admin was told is taking long, once.  The 8.2 clean-up drops a deal's closed rows, cuts
-- the rest.
CREATE TABLE IF NOT EXISTS wechat_reviews (
    packet_id INTEGER PRIMARY KEY,
    deal_id INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'notified',
    notified_at REAL NOT NULL,
    proposed TEXT NOT NULL DEFAULT '',
    proposed_at REAL,
    decision TEXT NOT NULL DEFAULT '',
    answered_at REAL,
    told_at REAL,
    preview TEXT NOT NULL DEFAULT '',
    late_told_at REAL,
    pictures_ok INTEGER NOT NULL DEFAULT 1,
    notice INTEGER NOT NULL DEFAULT 1,
    seen TEXT NOT NULL DEFAULT '',
    pictures_sent TEXT NOT NULL DEFAULT '',
    shown TEXT NOT NULL DEFAULT '',
    hats TEXT NOT NULL DEFAULT '',
    waited TEXT NOT NULL DEFAULT '',
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS wechat_reviews_deal ON wechat_reviews(deal_id);
-- PRM_DRAFT_CONTEXT (2026-11-09): the item codes an operator confirmed for a deal after looking at the pictures
-- (「对过图了」 on a sample order the Mac held): the Mac takes them like her earlier shipped orders; until undone
CREATE TABLE IF NOT EXISTS photo_confirmations (
    deal_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    packet_id INTEGER,
    at REAL NOT NULL,
    PRIMARY KEY (deal_id, code)
);
-- 「做事」这一段 (PRM_TASKS, 2026-11-26, src/prm/tasks.py): one thing a creator (her side, a boss) asked us to do in the
-- back office, which lives longer than a draft: its lines (``lines``: what was said, masked), what the worker made of
-- them (``fields``, ``account``, ``items``), what is missing (``gaps``: ``[{"name", "who", "asked_at"}]``), the draft it
-- prepared (``packet_id``).  At most one live task a deal and kind (``Tasks.open``).  Made even with the switch off
-- (the migration adds a table), never a row then.
CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deal_id INTEGER NOT NULL,
    party_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open',
    opened_by TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    opened_at REAL NOT NULL,
    window_from REAL NOT NULL,
    lines TEXT NOT NULL DEFAULT '[]',
    fields TEXT NOT NULL DEFAULT '{}',
    account TEXT NOT NULL DEFAULT '{}',
    items TEXT NOT NULL DEFAULT '[]',
    gaps TEXT NOT NULL DEFAULT '[]',
    packet_id INTEGER,
    notice_at REAL,
    attempts INTEGER NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL,
    closed_at REAL,
    close_why TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS tasks_deal ON tasks(deal_id, state);
-- 大脑试运行 (PRM_PLAN shadow, 2026-12-01, src/prm/plan.py): one request to the worker's deciding step (op ``plan``) for a
-- burst of her lines, what it answered (``plan``) and what the existing flows did with the same lines (``old``, filled
-- some minutes later; ``verdict`` same / differs).  The owner's assistant reads it (read-only).  Made even with the switch
-- off (an old database gets it on open), never a row then.  Mode ``on`` (2026-12-02): no ``old`` / ``verdict``; ``done``
-- says what the plan started and how each start ended (an old database gets the column on open).
CREATE TABLE IF NOT EXISTS plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    party_id INTEGER NOT NULL,
    deal_id INTEGER NOT NULL,
    chat_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'asked',
    created_at REAL NOT NULL,
    planned_at REAL,
    job_id TEXT NOT NULL DEFAULT '',
    lines TEXT NOT NULL DEFAULT '[]',
    plan TEXT NOT NULL DEFAULT '{}',
    problem TEXT NOT NULL DEFAULT '',
    old TEXT NOT NULL DEFAULT '{}',
    verdict TEXT NOT NULL DEFAULT '',
    told_at REAL,
    done TEXT NOT NULL DEFAULT '{}'
);
-- 达人资料卡 · 平台号 (PRM_ACCOUNT_CARD, 2026-12-02, src/prm/account_card.py): what the bot heard, checked or was told
-- of a creator's platform accounts, one row a number (kind dy_no 抖音号 | dy_uid 抖音 UID | xhs_no 小红书号; the number
-- as written, compared without case).  state heard (said in a chat of hers, not checked) | checked (聚水潭 knows exactly
-- this number, or it stands on one of her sample orders) | confirmed (the owner said so) | rejected (the owner said it
-- is not hers: kept so it is never noted or asked again).  source private | group | boss_dm | picture | jst | admin;
-- who 她 | 她那边 | 老板 | 我们 | ''; said_at the line's own time (jst / admin: when noted); detail JSON (uid, nickname,
-- order_tail, picture, record, checked_at, found, shared).  The trusted places (her verified sample orders, creator_links,
-- the 达人名单, deals.premise) are never copied here: the card's reader merges them in.  Made even with the switch off
-- (an old database gets it on open), never a row then; the deal's 8.2 clean-up deletes her rows.
CREATE TABLE IF NOT EXISTS creator_facts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    party_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    value TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'heard',
    source TEXT NOT NULL,
    who TEXT NOT NULL DEFAULT '',
    chat_id TEXT NOT NULL DEFAULT '',
    said_at REAL NOT NULL,
    noted_at REAL NOT NULL,
    detail TEXT NOT NULL DEFAULT '{}',
    UNIQUE (party_id, kind, value)
);
-- 图片台账 (2026-12-08, src/prm/picture_ledger.py; no switch: it changes nothing the bot does, it only writes down): one row
-- a picture the bot looked for: a picture message's (``place`` '') or one inside a forwarded 聊天记录 (its message id and
-- the picture's place 「3」 / 「3.2」).  kind message | record; ``stem`` the md5 name WeChat gave its file (never a name of
-- anyone); ``written_at`` the message's own time (WeChat's), ``first_at`` when the bot first looked (this PC's); ``need``
-- what needed it (draft, task, premise, boss_dm: comma-separated); ``attempts`` every look and window step after that as
-- ``[{"at", "step", "out", "why"[, "n", "last"]}]`` (a run of the same look is one entry: ``n`` times, the latest ``last``);
-- the full file found: ``found_at`` / ``found_step`` and the file's own ``file_mtime`` / ``file_ctime`` (when WeChat wrote
-- it: whether a bot step or a person brought it).  Deleted KEEP_DAYS after ``first_at`` by the hourly purge.  Made on
-- every database (an old one gets it on open), written only by the copilot on Windows.
CREATE TABLE IF NOT EXISTS picture_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    place TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    stem TEXT NOT NULL DEFAULT '',
    written_at REAL,
    first_at REAL NOT NULL,
    need TEXT NOT NULL DEFAULT '',
    attempts TEXT NOT NULL DEFAULT '[]',
    found_at REAL,
    found_step TEXT NOT NULL DEFAULT '',
    file_mtime REAL,
    file_ctime REAL,
    updated_at REAL NOT NULL,
    UNIQUE (chat_id, message_id, place)
);
CREATE INDEX IF NOT EXISTS picture_ledger_first ON picture_ledger(first_at);
"""

# Columns added after the first version: (table, column, type).
_ADDED_COLUMNS = (
    ("deals", "mode_until", "REAL"),
    ("deals", "delivered_at", "REAL"),
    ("deals", "purged_at", "REAL"),
    ("deals", "holding_round", "REAL"),
    ("action_packets", "meta", "TEXT NOT NULL DEFAULT '{}'"),
    ("action_packets", "wrong", "INTEGER NOT NULL DEFAULT 0"),
    ("pii_tokens", "masked", "TEXT NOT NULL DEFAULT ''"),
    ("pii_tokens", "purged_at", "REAL"),
    ("action_packets", "platform", "TEXT NOT NULL DEFAULT '{}'"),
    ("deals", "notices", "TEXT NOT NULL DEFAULT '[]'"),
    ("deals", "chain", "TEXT NOT NULL DEFAULT '{}'"),
    ("parties", "auto_registered", "INTEGER NOT NULL DEFAULT 0"),
    ("buyin_threads", "buyin_id", "TEXT NOT NULL DEFAULT ''"),
    ("buyin_threads", "invited", "TEXT NOT NULL DEFAULT '{}'"),
    ("buyin_threads", "contacts", "INTEGER NOT NULL DEFAULT 0"),
    ("buyin_threads", "other_invite", "INTEGER NOT NULL DEFAULT 0"),   # somebody else's invite card (2026-10-30)
    ("buyin_threads", "cards_owed", "INTEGER NOT NULL DEFAULT 0"),     # her cards seen before it was ours (2026-11-16)
    ("friend_adds", "remark", "TEXT NOT NULL DEFAULT ''"),            # 加百应达人微信的备注 (2026-10-29)
    ("friend_adds", "remark_set", "INTEGER NOT NULL DEFAULT 0"),
    # 加百应达人微信 自动加 (PRM_FRIEND_ADD_AUTO, 2026-11-20): a record the bot adds itself, marked when the 百应 inbox
    # offered it (``{"at"}``; ``tried_at`` its add began, ``left`` why a person has it now, ``owed`` a restart to tell)
    ("friend_adds", "auto_add", "TEXT NOT NULL DEFAULT '{}'"),
    ("deals", "three_party", "TEXT NOT NULL DEFAULT '{}'"),           # 三方群 (src/prm/three_party.py, 2026-10-30)
    ("deals", "draft_note", "TEXT NOT NULL DEFAULT ''"),              # 起草备注 (operator-written, 2026-10-31)
    # 老板拉的群 (src/prm/boss_groups.py, review 2026-10-31): the kept lines' numbers, the 开场白 waiting for the catch-up;
    # her latest line per chat (``last_by_chat``: a 稍等 round is one chat's, ``send_holding_replies``)
    ("boss_groups", "line_seq", "INTEGER NOT NULL DEFAULT 0"),
    ("boss_groups", "opening_due", "REAL"),
    ("deals", "last_by_chat", "TEXT NOT NULL DEFAULT '{}'"),
    # 老板私聊转来的聊天记录也算前提 (PRM_BOSS_PREMISE, 2026-11-23, src/prm/premise.py): her platform accounts named in what
    # a boss forwarded (``{"accounts", "conflict", "kept", "read"}``); cleared with her receiving details (8.2)
    ("deals", "premise", "TEXT NOT NULL DEFAULT '{}'"),
    # 老板拉的群, second review 2026-10-31 (F4): WeChat's line that we were added (the scan's confidence rule)
    ("boss_groups", "joined_at", "REAL"),
    # 达人的平台号自己找 (PRM_ACCOUNT_FIND, 2026-11-26, src/prm/account_find.py): who confirmed a link ("admin": 「是这个号
    # N」; "" for the links of before, an operator's in the console or 加百应达人微信's)
    ("creator_links", "confirmed_by", "TEXT NOT NULL DEFAULT ''"),
    # 接手任何合作群 (2026-11-09, src/prm/group_link.py): a group an operator linked by hand
    ("boss_groups", "manual", "INTEGER NOT NULL DEFAULT 0"),
    # 群自己接上 (2026-11-11, review #2): when a person confirmed a group the scan linked by itself (a draft there sent by
    # a person, 「确认接群」, the console's 「是她的群」); None: every draft there waits for a person
    ("boss_groups", "confirmed_at", "REAL"),
    # 老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK, 2026-11-13): how the scan chose whom the deal hangs on in a group with
    # more than one person of her side ("title": the group's name has her name, "first": the first of her side to speak);
    # "" = not chosen so (one person, or a person's 「是她」).  Until ``confirmed_at`` every draft there waits for a person
    ("boss_groups", "picked", "TEXT NOT NULL DEFAULT ''"),
    # 微信里审批草稿 (src/prm/wechat_review.py), its second and third rounds (2026-11-09): a table made by the first
    ("wechat_reviews", "told_at", "REAL"),
    ("wechat_reviews", "preview", "TEXT NOT NULL DEFAULT ''"),
    ("wechat_reviews", "late_told_at", "REAL"),
    # ... and its pictures (合并以后 2026-11-10): the 直播手卡 and 对图单 the admin was to see reached the chat
    ("wechat_reviews", "pictures_ok", "INTEGER NOT NULL DEFAULT 1"),
    # ... and a fresh notice after the draft changed (integrated review 2026-11-10 A-F3): the latest's number and
    # what it saw
    ("wechat_reviews", "notice", "INTEGER NOT NULL DEFAULT 1"),
    ("wechat_reviews", "seen", "TEXT NOT NULL DEFAULT ''"),
    # ... and which pictures went (final check 2026-11-10: a fresh notice with other ones sends them)
    ("wechat_reviews", "pictures_sent", "TEXT NOT NULL DEFAULT ''"),
    # ... and 微信里「对过图」 (2026-11-10): what the latest notice showed of the preview, the held hats as it numbered them
    ("wechat_reviews", "shown", "TEXT NOT NULL DEFAULT ''"),
    ("wechat_reviews", "hats", "TEXT NOT NULL DEFAULT ''"),
    # ... and which new preview the admin was told is taking long (its ``preview_key``: told once, PREVIEW_WAIT_SEC)
    ("wechat_reviews", "waited", "TEXT NOT NULL DEFAULT ''"),
    # 分包的单号一包一包告诉达人 (PRM_SHIP_EACH_PACKAGE, 2026-12-01, src/prm/parcels.py): what was told of a hand-made order
    # split into packages (its batches: the waybills and ERP orders told, the items' sent counts then); "{}" when none
    ("hand_samples", "parcels", "TEXT NOT NULL DEFAULT '{}'"),
    # 大脑正式版 (PRM_PLAN=on, 2026-12-02, src/prm/plan.py): what a plan of mode ``on`` started and how each start ended
    # (``{"task", "link", "find", "asked", "draft", "fallback"}``); "{}" for every row of shadow (and one not settled yet)
    ("plans", "done", "TEXT NOT NULL DEFAULT '{}'"),
    # 第四次复查 2026-12-05 (review fix 4, M4): when a link was made in the store's own monotonic order (``next_seq``: a
    # refusal newer than the link wins, whatever this PC's clock said); 0 for a link of before (its ``created_at`` then)
    ("creator_links", "seq", "INTEGER NOT NULL DEFAULT 0"),
)

# What the creators wrote, or our side's own words, waiting for the next draft job.
BACKLOG_KINDS = ("creator_message", "operator_message")

# A deal's notices: ``[{"key", "text", "at", ...}]``, what the console says about it (``attention``).
# ``draft:<lane>`` is the latest draft's own notes (the next draft of that lane replaces them); every
# other key is the system's and stays until what it says is dealt with (src/prm/service.py: a draft
# that was not written, a 专属佣金 step owed, a platform action that ended red, a recall, messages
# read too late to draft, this PC's clock off WeChat's, a holding line the night window sent: ``night:<packet>``).
# ``show`` False: kept for what it holds, no longer shown.
DRAFT_NOTES = "draft:"
NOTICE_CHARS = 300          # one notice's text
ATTENTION_CHARS = 600       # all of them, as the console shows them
# A deal's 起草备注 (``draft_note``, 2026-10-31): what the operators tell the Mac about this creator for every draft of
# hers (her WeChat signature said 「直接发链接和brief，感兴趣的会回复！勿催视频，不接语音」, say).  Only an operator writes
# it (her party ``note`` is the bot's for a creator it registered, and may name her groups).  Its lines stay lines
# (2026-11-09).  It confirms no hat for PRM_DRAFT_CONTEXT: that is the console's 「对过图了」 (``photo_confirmations``).
DRAFT_NOTE_CHARS = 300
_LINE_BREAK = re.compile(r"\r\n|\r|\n")
# Which PRM database this is (2026-11-19): a random id made once in prm_meta (``db_identity``).  The worker keeps it
# next to its case files (``deals/<party_id>.md``, tools/claude_relay/worker.py ``.prm_db``) and refuses the jobs of
# another database: a bot started on an empty one numbers its creators from 1 again, and wrote other creators' events
# into the case files of the first ones (2026-11-19).
DB_ID_KEY = "db_id"


class PartyError(ValueError):
    """A creator cannot be registered or changed (the message says why, in Chinese)."""


def _loads(text: str, empty):
    try:
        value = json.loads(text or "")
    except (TypeError, ValueError):
        return empty
    return value if isinstance(value, type(empty)) else empty


def packet_view(row: dict) -> dict:
    """A packet with its JSON columns read."""
    out = dict(row)
    out["attachments"] = _loads(row.get("attachments"), [])
    out["slots"] = _loads(row.get("slots"), {})
    out["meta"] = _loads(row.get("meta"), {})
    out["platform"] = _loads(row.get("platform"), {})
    out["needs_attention"] = bool(row.get("needs_attention"))
    out["edited"] = bool(row.get("edited"))
    out["wrong"] = bool(row.get("wrong"))
    return out


def deal_view(row: dict) -> dict:
    out = dict(row)
    out["slots"] = _loads(row.get("slots"), {})
    out["notices"] = notices_of(row)
    out["chain"] = _loads(row.get("chain"), {})
    out["three_party"] = _loads(row.get("three_party"), {})
    out["last_by_chat"] = _loads(row.get("last_by_chat"), {})
    out["premise"] = _loads(row.get("premise"), {})
    return out


def draft_note_text(text, limit: Optional[int] = DRAFT_NOTE_CHARS) -> str:
    """A deal's 起草备注 as it is kept: each line's whitespace collapsed to single blanks, empty lines dropped, the line
    breaks kept (``\n``), at most ``limit`` characters (None: all of it; the console's ``draftNoteText`` does the
    same)."""
    lines = (" ".join(line.split()) for line in _LINE_BREAK.split(str(text or "")))
    kept = "\n".join(line for line in lines if line)
    return kept if limit is None else kept[:limit]


def notices_of(row: dict) -> list:
    """A deal row's notices.  A deal from before them (2026-10-28) has only its ``attention``: that
    is taken as its latest draft's notes (the next draft replaced it then too)."""
    notices = [n for n in _loads(row.get("notices"), []) if isinstance(n, dict) and n.get("key")]
    if not notices and row.get("attention"):
        notices = [{"key": DRAFT_NOTES + "reply", "text": str(row["attention"])}]
    return notices


def attention_of(notices: list) -> str:
    """What the console shows of a deal's notices (``deals.attention``): the system's first (what is
    still to be dealt with, oldest first), then the latest drafts' notes."""
    shown = [n for n in notices if n.get("text") and n.get("show", True)]
    system = [n for n in shown if not str(n["key"]).startswith(DRAFT_NOTES)]
    drafts = [n for n in shown if str(n["key"]).startswith(DRAFT_NOTES)]
    return "；".join(str(n["text"]) for n in system + drafts)[:ATTENTION_CHARS]


def event_view(row: dict) -> dict:
    out = dict(row)
    out["detail"] = _loads(row.get("detail"), {})
    return out


def sample_order_view(row: dict) -> dict:
    out = dict(row)
    out["applied"] = _loads(row.get("applied"), {})
    return out


def buyin_thread_view(row: dict) -> dict:
    out = dict(row)
    out["seen"] = [str(i) for i in _loads(row.get("seen"), [])]
    out["invited"] = _loads(row.get("invited"), {}) or None
    out["other_invite"] = bool(row.get("other_invite"))
    return out


# 加百应达人微信 (src/prm/friend_adds.py): the JSON columns of a record, and what may be set besides its state.
FRIEND_ADD_JSON = {"masked": {}, "invited": {}, "candidate": {}, "rejected": [], "reveals": [], "auto_add": {}}
FRIEND_ADD_FIELDS = {"source", "conversation_id", "message_id", "aweme_id", "creator_uid", "nickname", "wechat", "phone",
                     "masked", "unavailable", "greeting", "invited", "party_id", "deal_id", "reason", "candidate",
                     "rejected", "wxid", "link_on_accept", "reveals", "requested_at", "linked_at", "cleared_at",
                     "closed_at", "remark", "remark_set", "auto_add"}
FRIEND_ADD_FLAGS = ("unavailable", "link_on_accept", "remark_set")


def friend_add_view(row: dict) -> dict:
    out = dict(row)
    for key, empty in FRIEND_ADD_JSON.items():
        out[key] = _loads(row.get(key), empty)
    for key in FRIEND_ADD_FLAGS:
        out[key] = bool(row.get(key))
    out["remark"] = str(row.get("remark") or "")
    return out


# 老板拉的群 (src/prm/boss_groups.py): the JSON columns of a group's row, and what may be set besides its state.
BOSS_GROUP_JSON = {"members": [], "boss": [], "lines": []}
BOSS_GROUP_FIELDS = {"name", "found_at", "made_at", "state", "party_id", "deal_id", "members", "boss", "why",
                     "last_line_at", "lines", "replied_at", "opening_due", "joined_at", "manual", "confirmed_at",
                     "picked"}


def _seq(line: dict) -> int:
    """A kept line's number (``boss_groups.lines[].seq``); 0 without one (kept by an older version) or a bad one."""
    try:
        return int(line.get("seq") or 0)
    except (TypeError, ValueError):
        return 0


def boss_group_view(row: dict) -> dict:
    out = dict(row)
    for key, empty in BOSS_GROUP_JSON.items():
        out[key] = [x for x in _loads(row.get(key), empty) if isinstance(x, dict)]
    return out


def _friend_add_values(fields: dict) -> dict:
    """``fields`` as columns: the JSON ones written as JSON, the flags as 0 / 1; an unknown one is a ValueError."""
    unknown = set(fields) - FRIEND_ADD_FIELDS
    if unknown:
        raise ValueError(f"not a friend_adds field: {sorted(unknown)}")
    out = {}
    for key, value in fields.items():
        if key in FRIEND_ADD_JSON:
            value = json.dumps(value if value is not None else FRIEND_ADD_JSON[key], ensure_ascii=False)
        elif key in FRIEND_ADD_FLAGS:
            value = int(bool(value))
        out[key] = value
    return out


class PrmStore:
    def __init__(self, path: str | Path = "data/prm.db"):
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        # What is cleared or deleted is overwritten with zeros, not left in free pages (review 2026-10-30): the full
        # numbers of a 加微信 record, the placeholders' after delivery (purge_tokens) and the rows the purge deletes, as
        # claude_relay.db does (src/relay/store.py).
        self._conn.execute("PRAGMA secure_delete = ON")
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(_SCHEMA)
            for table, column, kind in _ADDED_COLUMNS:   # a database from before these columns
                columns = {r["name"] for r in self._conn.execute(f"PRAGMA table_info({table})")}
                if column not in columns:
                    self._conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
            # this database's id: made once (a database from before it gets one on its first open), never changed
            self._conn.execute("INSERT OR IGNORE INTO prm_meta (key, value) VALUES (?, ?)",
                               (DB_ID_KEY, secrets.token_hex(16)))
            self._conn.commit()

    def db_identity(self) -> dict:
        """``{"id": <this database's id>, "max_party": <the highest party id it ever gave, 0 when none>}``: what every
        prm job the relay hands out carries (``meta.prm_db``) and GET /relay/health says (src/relay/service.py
        ``prm_db``).  The highest id ever given (sqlite_sequence, as AUTOINCREMENT keeps it), the highest row's too."""
        with self._lock:
            row = self._conn.execute("SELECT value FROM prm_meta WHERE key = ?", (DB_ID_KEY,)).fetchone()
            top = self._conn.execute("SELECT MAX(id) AS top FROM parties").fetchone()["top"]
            seq = self._conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'parties'").fetchone()
        return {"id": str(row["value"]) if row else "",
                "max_party": max(int(top or 0), int(seq["seq"] or 0) if seq else 0)}

    def seed_gates(self, defaults: dict) -> None:
        """``{kind: (window, min_unchanged, locked)}``: the gates a database does not have yet."""
        with self._lock:
            for kind, (window, minimum, locked) in defaults.items():
                self._conn.execute(
                    "INSERT OR IGNORE INTO send_gates (kind, window, min_unchanged, locked) VALUES (?, ?, ?, ?)",
                    (kind, int(window), int(minimum), int(bool(locked))),
                )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # ── creators ──────────────────────────────────────────────────────────

    def add_party(self, wxid: str, name: str, note: str = "", now: Optional[float] = None, *,
                  auto: bool = False) -> dict:
        """Register a creator (a removed one comes back) and open their deal.  ``auto`` (PRM_AUTO_REGISTER, the bot
        registering a new friend): only a wxid that has no party at all, active or stopped (an operator's 停用 sticks;
        checked in the same step as the insert), marked ``auto_registered``.  A person registering a stopped party
        again makes it a person's (``auto_registered`` 0)."""
        now = time.time() if now is None else now
        with self._lock:
            row = self._conn.execute("SELECT * FROM parties WHERE wxid = ?", (wxid,)).fetchone()
            if row is not None and row["active"]:
                raise PartyError(f"{wxid} 已经登记过了（{row['name']}）")
            if row is not None and auto:
                raise PartyError(f"{wxid} 停用过，不自动登记")
            if row is not None:
                self._conn.execute(
                    "UPDATE parties SET name = ?, note = ?, active = 1, auto_registered = 0, authorized_at = ?,"
                    " updated_at = ? WHERE id = ?", (name, note, now, now, row["id"]),
                )
                party_id = int(row["id"])
            else:
                cur = self._conn.execute(
                    "INSERT INTO parties (wxid, name, note, authorized_at, created_at, updated_at, auto_registered)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?)", (wxid, name, note, now, now, now, int(bool(auto))),
                )
                party_id = int(cur.lastrowid)
            if self._conn.execute("SELECT 1 FROM deals WHERE party_id = ?", (party_id,)).fetchone() is None:
                self._conn.execute(
                    "INSERT INTO deals (party_id, created_at, updated_at) VALUES (?, ?, ?)",
                    (party_id, now, now),
                )
            self._conn.commit()
            return dict(self._conn.execute("SELECT * FROM parties WHERE id = ?", (party_id,)).fetchone())

    def update_party(self, party_id: int, *, name: Optional[str] = None, note: Optional[str] = None,
                     active: Optional[bool] = None, now: Optional[float] = None) -> Optional[dict]:
        now = time.time() if now is None else now
        with self._lock:
            row = self._conn.execute("SELECT * FROM parties WHERE id = ?", (party_id,)).fetchone()
            if row is None:
                return None
            self._conn.execute(
                "UPDATE parties SET name = ?, note = ?, active = ?, updated_at = ? WHERE id = ?",
                (row["name"] if name is None else name, row["note"] if note is None else note,
                 row["active"] if active is None else int(bool(active)), now, party_id),
            )
            self._conn.commit()
            return dict(self._conn.execute("SELECT * FROM parties WHERE id = ?", (party_id,)).fetchone())

    def set_party_wxid(self, party_id: int, wxid: str, now: Optional[float] = None) -> bool:
        """老板拉的群里机器人自己选人 (src/prm/boss_groups.py ``rehook``, 2026-11-13): the deal of a group the scan took over
        hangs on another member of her side from now on: the party's wxid becomes ``wxid`` (her 称呼, note, deal and
        record stay).  False when there is no such party or another party (active or stopped) has that wxid."""
        now = time.time() if now is None else now
        wxid = str(wxid or "").strip()
        if not wxid:
            return False
        with self._lock:
            try:
                cur = self._conn.execute("UPDATE parties SET wxid = ?, updated_at = ? WHERE id = ?",
                                         (wxid, now, int(party_id)))
            except sqlite3.IntegrityError:
                self._conn.rollback()
                return False
            self._conn.commit()
            return cur.rowcount == 1

    def party(self, party_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM parties WHERE id = ?", (party_id,)).fetchone()
        return dict(row) if row else None

    def party_by_wxid(self, wxid: str, include_inactive: bool = False) -> Optional[dict]:
        """The registered (active) creator with this wxid; ``include_inactive``: a stopped one too."""
        sql = "SELECT * FROM parties WHERE wxid = ?" + ("" if include_inactive else " AND active = 1")
        with self._lock:
            row = self._conn.execute(sql, (wxid,)).fetchone()
        return dict(row) if row else None

    def parties(self, include_inactive: bool = False) -> list[dict]:
        sql = "SELECT * FROM parties" + ("" if include_inactive else " WHERE active = 1") + " ORDER BY id"
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql).fetchall()]

    def active_wxids(self) -> set[str]:
        with self._lock:
            return {r["wxid"] for r in self._conn.execute("SELECT wxid FROM parties WHERE active = 1")}

    # ── deals ─────────────────────────────────────────────────────────────

    def deal_of(self, party_id: int, now: Optional[float] = None) -> dict:
        """The creator's (newest) deal, made when there is none."""
        now = time.time() if now is None else now
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM deals WHERE party_id = ? ORDER BY id DESC LIMIT 1", (party_id,)
            ).fetchone()
            if row is None:
                cur = self._conn.execute(
                    "INSERT INTO deals (party_id, created_at, updated_at) VALUES (?, ?, ?)", (party_id, now, now),
                )
                self._conn.commit()
                row = self._conn.execute("SELECT * FROM deals WHERE id = ?", (cur.lastrowid,)).fetchone()
        return deal_view(dict(row))

    def deal(self, deal_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM deals WHERE id = ?", (deal_id,)).fetchone()
        return deal_view(dict(row)) if row else None

    def deals(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM deals ORDER BY id").fetchall()
        return [deal_view(dict(r)) for r in rows]

    def update_deal(self, deal_id: int, now: Optional[float] = None, *, merge_slots: Optional[dict] = None,
                    replace_slots: Optional[dict] = None, **fields) -> None:
        """Set ``fields`` and merge (or replace) the slot values; ``chain``, ``three_party``, ``last_by_chat`` and
        ``premise`` are dicts (stored as JSON), ``draft_note`` is kept as ``draft_note_text`` makes it.  (``attention`` is
        the notices' texts: ``set_notice`` / ``drop_notices`` / ``edit_notices``.)"""
        allowed = {"stage", "mode", "mode_until", "stage_proposal", "last_message_at",
                   "delivered_at", "purged_at", "holding_round", "chain", "three_party", "draft_note", "last_by_chat",
                   "premise"}
        unknown = set(fields) - allowed
        if unknown:
            raise ValueError(f"not a deal field: {sorted(unknown)}")
        for name in ("chain", "three_party", "last_by_chat", "premise"):
            if name in fields:
                fields[name] = json.dumps(fields[name] or {}, ensure_ascii=False)
        if "draft_note" in fields:
            fields["draft_note"] = draft_note_text(fields["draft_note"])
        now = time.time() if now is None else now
        with self._lock:
            row = self._conn.execute("SELECT slots FROM deals WHERE id = ?", (deal_id,)).fetchone()
            if row is None:
                return
            if replace_slots is not None:
                fields["slots"] = json.dumps(replace_slots, ensure_ascii=False)
            elif merge_slots:
                slots = _loads(row["slots"], {})
                slots.update(merge_slots)
                fields["slots"] = json.dumps(slots, ensure_ascii=False)
            fields["updated_at"] = now
            names = sorted(fields)
            self._conn.execute(
                f"UPDATE deals SET {', '.join(f'{n} = ?' for n in names)} WHERE id = ?",
                (*[fields[n] for n in names], deal_id),
            )
            self._conn.commit()

    def edit_notices(self, deal_id: int, edit: Callable[[list], list], now: Optional[float] = None, *,
                     touch: bool = True) -> list:
        """Change a deal's notices in one step under the lock: ``edit`` gets the list and returns the
        new one; ``attention`` follows (``attention_of``).  ``touch`` False: the deal's ``updated_at``
        stays (a notice about this PC, not the deal: no sign of life for the 8.2 clean-up).  Returns the
        new list ([] for no deal)."""
        now = time.time() if now is None else now
        with self._lock:
            row = self._conn.execute("SELECT notices, attention FROM deals WHERE id = ?", (deal_id,)).fetchone()
            if row is None:
                return []
            before = notices_of(dict(row))
            notices = edit([dict(n) for n in before])
            if notices != before or attention_of(notices) != row["attention"]:
                self._conn.execute(f"UPDATE deals SET notices = ?, attention = ?{', updated_at = ?' if touch else ''}"
                                   " WHERE id = ?", (json.dumps(notices, ensure_ascii=False), attention_of(notices),
                                                     *((now,) if touch else ()), deal_id))
                self._conn.commit()
        return notices

    def set_notice(self, deal_id: int, key: str, text: str, now: Optional[float] = None, *, touch: bool = True,
                   **data) -> None:
        """The deal's notice ``key`` says ``text`` (``data``: what the system keeps to deal with it later),
        in its place when it had one; an empty ``text`` drops it (``touch``: ``edit_notices``)."""
        now = time.time() if now is None else now

        def edit(notices):
            old = next((n for n in notices if n["key"] == key), None)
            if not text:
                return [n for n in notices if n is not old]
            item = {**(old or {}), **data, "key": key, "text": str(text)[:NOTICE_CHARS],
                    "at": (old or {}).get("at", now)}
            return [item if n is old else n for n in notices] if old is not None else [*notices, item]

        self.edit_notices(deal_id, edit, now, touch=touch)

    def drop_notices(self, deal_id: int, match: Callable[[dict], bool], now: Optional[float] = None) -> list:
        """Remove the deal's notices ``match`` says yes to; returns them (one step: of two threads only
        one gets a notice)."""
        dropped: list = []

        def edit(notices):
            keep = []
            for n in notices:
                (dropped if match(n) else keep).append(n)
            return keep

        self.edit_notices(deal_id, edit, now)
        return dropped

    def deals_with_notice(self, key: str) -> list[dict]:
        """The deals that have the notice ``key`` (the 专属佣金 steps owed: ``step``)."""
        with self._lock:
            rows = self._conn.execute("SELECT * FROM deals WHERE notices LIKE ? ORDER BY id",
                                      (f'%"key": "{key}"%',)).fetchall()
        return [d for d in (deal_view(dict(r)) for r in rows) if any(n["key"] == key for n in d["notices"])]

    def deals_with_notice_prefix(self, prefix: str) -> list[dict]:
        """The deals that have a notice whose key starts with ``prefix`` (the 百应 lines held back: ``buyin_held:``)."""
        with self._lock:
            rows = self._conn.execute("SELECT * FROM deals WHERE notices LIKE ? ORDER BY id",
                                      (f'%"key": "{prefix}%',)).fetchall()
        return [d for d in (deal_view(dict(r)) for r in rows) if any(str(n["key"]).startswith(prefix) for n in d["notices"])]

    def rewrite_notices(self, deal_id: int, rewrite: Callable[[str], str]) -> int:
        """Rewrite the words of a deal's notices (8.2 clean-up): their texts and the creator's lines and
        history a notice keeps; returns how many changed."""
        changed = [0]

        def edit(notices):
            out = []
            for n in notices:
                new = dict(n)
                for k in ("text", "head", "lines"):
                    if isinstance(new.get(k), str):
                        new[k] = rewrite(new[k])
                if isinstance(new.get("history"), list):
                    new["history"] = [{**h, "text": rewrite(str(h.get("text") or ""))} if isinstance(h, dict) else h
                                      for h in new["history"]]
                changed[0] += int(new != n)
                out.append(new)
            return out

        self.edit_notices(deal_id, edit)
        return changed[0]

    def delivered_deals(self) -> list[dict]:
        """The deals marked 已签收 whose details were not cleared yet (``delivered_at`` set, no ``purged_at``)."""
        with self._lock:
            rows = self._conn.execute("SELECT * FROM deals WHERE delivered_at IS NOT NULL AND purged_at IS NULL"
                                      " ORDER BY id").fetchall()
        return [deal_view(dict(r)) for r in rows]

    def deals_to_purge(self, now: float, days: int) -> list[dict]:
        """Deals whose details are due to be cleared (8.2, ``retention.purge_due_at``)."""
        from .retention import purge_due_at

        with self._lock:
            rows = self._conn.execute("SELECT * FROM deals ORDER BY id").fetchall()
        deals = [deal_view(dict(r)) for r in rows]
        return [d for d in deals if (purge_due_at(d, days) or now + 1) <= now]

    # ── drafts ────────────────────────────────────────────────────────────

    def add_packet(self, *, deal_id: int, party_id: int, job_id: Optional[int], chat_id: str, kind: str,
                   text: str, attachments: list, intent: str, slots: dict, stage_proposal: str,
                   needs_attention: bool, reason: str, status: str = PENDING, route: str = "review",
                   meta: Optional[dict] = None, decided_at: Optional[float] = None,
                   tool: str = MESSAGE_TOOL, platform: Optional[dict] = None,
                   now: Optional[float] = None) -> int:
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO action_packets (deal_id, party_id, job_id, chat_id, tool, kind, route, text, attachments,"
                " intent, slots, stage_proposal, needs_attention, reason, status, meta, platform, decided_at,"
                " created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (deal_id, party_id, job_id, chat_id, tool, kind, route, text,
                 json.dumps(attachments, ensure_ascii=False), intent, json.dumps(slots, ensure_ascii=False),
                 stage_proposal, int(bool(needs_attention)), reason, status,
                 json.dumps(meta or {}, ensure_ascii=False), json.dumps(platform or {}, ensure_ascii=False),
                 decided_at, now),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def packet(self, packet_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM action_packets WHERE id = ?", (packet_id,)).fetchone()
        return packet_view(dict(row)) if row else None

    def packets(self, statuses: Optional[tuple] = None, limit: int = 50) -> list[dict]:
        sql, args = "SELECT * FROM action_packets", []
        if statuses:
            sql += f" WHERE status IN ({', '.join('?' * len(statuses))})"
            args += list(statuses)
        sql += " ORDER BY id DESC LIMIT ?"
        with self._lock:
            rows = self._conn.execute(sql, (*args, int(limit))).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def outcomes(self, deal_id: int, limit: int = 6) -> list[dict]:
        """A deal's latest drafts a person (or a gate) decided on, newest first: sent (as drafted
        or edited), not sent (dropped), failed; a failed one also when nobody decided it (2026-11-09: a draft a gate
        approved, failed as its group closed, has no ``decided_at``: the gate's count, ``reviewed``, never takes it; the
        Mac hears it did not go out all the same).  What the creator really got from us in WeChat: a 百应
        private-message draft (``BUYIN_TOOL``, sent there by hand) is none of it."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM action_packets WHERE deal_id = ? AND status IN (?, ?, ?)"
                " AND (decided_at IS NOT NULL OR (status = ? AND sent_at IS NOT NULL))"
                " AND tool != ? AND route != 'boss_dm' ORDER BY COALESCE(sent_at, decided_at) DESC, id DESC LIMIT ?",
                (deal_id, SENT, DROPPED, FAILED, FAILED, BUYIN_TOOL, int(limit)),
            ).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def has_answer(self, deal_id: int) -> bool:
        """Has the creator had a real line from us in WeChat: a draft that went out (or is going out, or waits on
        its platform action), or a line an operator typed by hand?  The bot's own holding replies (稍等, events
        only) and a 百应 private-message draft (sent there by hand) are no answer (「写开场白」, 2026-11-02); nor a sample
        order approved with its reply emptied (made, or being made, she was told nothing: NOTHING_SENT, 2026-12-01)."""
        with self._lock:
            row = self._conn.execute(
                "SELECT 1 FROM action_packets WHERE deal_id = ? AND status IN (?, ?, ?) AND tool != ?"
                " AND route != 'boss_dm' AND outcome != ?"
                " AND NOT (status = ? AND tool = 'jst.sample_order' AND final_text = '' AND attachments = '[]')"
                " LIMIT 1",
                (deal_id, SENT, SENDING, EXECUTING, BUYIN_TOOL, NOTHING_SENT, EXECUTING),
            ).fetchone() or self._conn.execute(
                "SELECT 1 FROM deal_events WHERE deal_id = ? AND kind = 'operator_message' LIMIT 1", (deal_id,),
            ).fetchone()
        return row is not None

    def platform_failures(self, limit: int = 50) -> list[dict]:
        """Packets with a platform action that ended ``failed`` (the platform write was not
        verified, or the reply did not go out), newest first: the console marks them red
        until an operator says they are dealt with (``platform.acked_at``).  A 百应 draft is no platform action.  Also a
        sample order that is not red but was asked about for a second one of the deal (``platform.recheck`` with no
        ``acked_at`` of its own: PrmService._second_order), until its 「我已处理」."""
        live = (PENDING, EXECUTING, APPROVED, SENDING, SENT)
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM action_packets WHERE tool NOT IN (?, ?) AND (status = ? OR"
                f" (status IN ({', '.join('?' * len(live))}) AND platform LIKE ?)) ORDER BY id DESC LIMIT ?",
                (MESSAGE_TOOL, BUYIN_TOOL, FAILED, *live, '%"recheck"%', int(limit)),
            ).fetchall()
        out = []
        for packet in (packet_view(dict(r)) for r in rows):
            recheck = packet["platform"].get("recheck") or {}
            if packet["status"] == FAILED and not packet["platform"].get("acked_at"):
                out.append(packet)
            elif packet["status"] != FAILED and recheck and not recheck.get("acked_at"):
                out.append(packet)
        return out

    def deal_packets(self, deal_id: int, tools: tuple = (), statuses: tuple = (),
                     since: Optional[float] = None) -> list[dict]:
        """A deal's packets, newest first: of these ``tools`` (platform action names) and in these
        ``statuses`` (all when empty), drafted at ``since`` or later (all when None).  Every one of
        them, however old (a 专属佣金 opened months ago)."""
        sql, args = "SELECT * FROM action_packets WHERE deal_id = ?", [deal_id]
        if since is not None:
            sql += " AND created_at >= ?"
            args.append(float(since))
        if tools:
            sql += f" AND tool IN ({', '.join('?' * len(tools))})"
            args += list(tools)
        if statuses:
            sql += f" AND status IN ({', '.join('?' * len(statuses))})"
            args += list(statuses)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY id DESC", args).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def packets_of(self, tools: tuple, statuses: tuple = ()) -> list[dict]:
        """Every deal's packets of these ``tools`` (platform action names), in these ``statuses`` (all when empty),
        newest first (the sample orders the 聚水潭 sync keeps: ``jst.sample_order``)."""
        sql, args = f"SELECT * FROM action_packets WHERE tool IN ({', '.join('?' * len(tools))})", list(tools)
        if statuses:
            sql += f" AND status IN ({', '.join('?' * len(statuses))})"
            args += list(statuses)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY id DESC", args).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def packet_for_job(self, job_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM action_packets WHERE job_id = ? ORDER BY id DESC LIMIT 1", (job_id,)
            ).fetchone()
        return packet_view(dict(row)) if row else None

    def sent_since(self, chat_id: str, since: float) -> list[dict]:
        """Packets sent (or being sent) to this chat after ``since`` (the bot's own lines)."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM action_packets WHERE chat_id = ? AND status IN (?, ?) AND sent_at >= ?"
                " ORDER BY id DESC", (chat_id, SENT, SENDING, since),
            ).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def unsure_since(self, chat_id: str, since: float) -> list[dict]:
        """Packets the bot was stopped in the middle of sending to this chat (``failed`` /
        ``indeterminate``: ``PrmService.start``), settled at ``since`` or later, newest first."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM action_packets WHERE chat_id = ? AND status = ? AND outcome = 'indeterminate'"
                " AND sent_at >= ? ORDER BY id DESC", (chat_id, FAILED, since),
            ).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def settle_unsure(self, packet_id: int, *, sent_at: Optional[float] = None,
                      error: Optional[str] = None) -> bool:
        """A packet the bot was stopped in the middle of sending (``failed`` / ``indeterminate``) that
        WeChat shows after all: with ``error`` None all of it went out (``sent`` / ``sent_confirmed``;
        ``sent_at`` becomes the time WeChat shows when that is earlier than the restart's); with an
        ``error`` it stays failed and says what was seen (a draft with files whose text went out).
        True when it was such a packet."""
        with self._lock:
            if error is None:
                when = "" if sent_at is None else ", sent_at = MIN(COALESCE(sent_at, ?), ?)"
                cur = self._conn.execute(
                    f"UPDATE action_packets SET status = ?, outcome = 'sent_confirmed', error = ''{when}"
                    " WHERE id = ? AND status = ? AND outcome = 'indeterminate'",
                    (SENT, *(() if sent_at is None else (sent_at, sent_at)), packet_id, FAILED),
                )
            else:
                cur = self._conn.execute(
                    "UPDATE action_packets SET error = ? WHERE id = ? AND status = ? AND outcome = 'indeterminate'",
                    (error, packet_id, FAILED),
                )
            self._conn.commit()
            return cur.rowcount == 1

    def reviewed(self, kind: str, since: float, limit: int) -> list[dict]:
        """The newest drafts of ``kind`` a person decided on after ``since`` (8.1's window).
        Plain replies only: a platform action is always reviewed and earns no kind ``auto``; what a gate
        (``auto``) or the night window (``night``, PRM_NIGHT_AUTO_HOURS) sent was no person's decision."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM action_packets WHERE kind = ? AND route = 'review' AND tool = ? AND status IN (?, ?, ?)"
                " AND decided_at IS NOT NULL AND decided_at > ? ORDER BY decided_at DESC, id DESC LIMIT ?",
                (kind, MESSAGE_TOOL, SENT, FAILED, DROPPED, since, int(limit)),
            ).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def move(self, packet_id: int, from_states: tuple, to_state: str, *,
             expect: Optional[Callable[[dict], bool]] = None, **fields) -> bool:
        """Compare-and-set: the packet goes to ``to_state`` only if it is in one of ``from_states`` (and, with
        ``expect``, only if its platform JSON now passes it: one step under the lock).  ``platform`` (a dict),
        ``attachments`` (a list) and ``meta`` (a dict) replace the packet's JSON in the same step (直播手卡 out of
        date: 改了再发 sends the words without the cards)."""
        allowed = {"final_text", "edited", "outcome", "error", "decided_at", "sent_at", "platform", "route",
                   "attachments", "meta"}
        unknown = set(fields) - allowed
        if unknown:
            raise ValueError(f"not a packet field: {sorted(unknown)}")
        if "platform" in fields:
            fields["platform"] = json.dumps(fields["platform"] or {}, ensure_ascii=False)
        if "attachments" in fields:
            fields["attachments"] = json.dumps(fields["attachments"] or [], ensure_ascii=False)
        if "meta" in fields:
            fields["meta"] = json.dumps(fields["meta"] or {}, ensure_ascii=False)
        names = sorted(fields)
        with self._lock:
            if expect is not None:
                row = self._conn.execute(
                    f"SELECT platform FROM action_packets WHERE id = ? AND status IN ({', '.join('?' * len(from_states))})",
                    (packet_id, *from_states)).fetchone()
                if row is None or not expect(_loads(row["platform"], {})):
                    return False
            cur = self._conn.execute(
                f"UPDATE action_packets SET status = ?{''.join(f', {n} = ?' for n in names)}"
                f" WHERE id = ? AND status IN ({', '.join('?' * len(from_states))})",
                (to_state, *[fields[n] for n in names], packet_id, *from_states),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def set_platform(self, packet_id: int, platform: dict, statuses: tuple, *,
                     expect: Optional[Callable[[dict], bool]] = None, meta: Optional[dict] = None) -> bool:
        """Replace the platform JSON of a packet that is in one of ``statuses`` (and, with
        ``expect``, whose platform JSON now passes it): one step under the lock.  ``meta``: merged into its meta in
        the same step (a new preview of a sample order and its photo marks: never the one without the other, review
        2026-11-10 A-L3)."""
        with self._lock:
            row = self._conn.execute(
                f"SELECT platform, meta FROM action_packets WHERE id = ? AND status IN ({', '.join('?' * len(statuses))})",
                (packet_id, *statuses),
            ).fetchone()
            if row is None or (expect is not None and not expect(_loads(row["platform"], {}))):
                return False
            if meta is None:
                self._conn.execute("UPDATE action_packets SET platform = ? WHERE id = ?",
                                   (json.dumps(platform or {}, ensure_ascii=False), packet_id))
            else:
                self._conn.execute("UPDATE action_packets SET platform = ?, meta = ? WHERE id = ?",
                                   (json.dumps(platform or {}, ensure_ascii=False),
                                    json.dumps({**_loads(row["meta"], {}), **meta}, ensure_ascii=False), packet_id))
            self._conn.commit()
            return True

    def edit_platform(self, packet_id: int, edit: Callable[[dict], Optional[dict]], statuses: tuple, *,
                      error: Optional[Callable[[str], str]] = None) -> Optional[dict]:
        """Change the platform JSON of a packet that is in one of ``statuses`` in one step under the lock:
        ``edit(current)`` returns the new JSON, or None for no change; ``error(current error)`` gives its new
        error text at the same time.  Returns the new JSON (None: not changed)."""
        with self._lock:
            row = self._conn.execute(
                f"SELECT platform, error FROM action_packets WHERE id = ? AND status IN ({', '.join('?' * len(statuses))})",
                (packet_id, *statuses),
            ).fetchone()
            if row is None:
                return None
            new = edit(_loads(row["platform"], {}))
            if new is None:
                return None
            if error is None:
                self._conn.execute("UPDATE action_packets SET platform = ? WHERE id = ?",
                                   (json.dumps(new, ensure_ascii=False), packet_id))
            else:
                self._conn.execute("UPDATE action_packets SET platform = ?, error = ? WHERE id = ?",
                                   (json.dumps(new, ensure_ascii=False), error(row["error"] or ""), packet_id))
            self._conn.commit()
            return new

    def refill_packet(self, packet_id: int, states: tuple, *, text: str, intent: str, platform: dict, meta: dict,
                      needs_attention: bool, reason: str) -> bool:
        """A draft still in one of ``states`` takes another content in one step under the lock, its number kept: its
        words, intent, platform JSON, meta, 要注意 (「做事」, 2026-12-01: a task's order prepared again is the same draft,
        told again on its number); an edited reply kept for it (``final_text``, ``edited``: written for the order it had)
        cleared.  True when it changed."""
        with self._lock:
            cur = self._conn.execute(
                "UPDATE action_packets SET text = ?, intent = ?, platform = ?, meta = ?, needs_attention = ?, reason = ?,"
                " final_text = NULL, edited = 0"
                f" WHERE id = ? AND status IN ({', '.join('?' * len(states))})",
                (str(text), str(intent), json.dumps(platform or {}, ensure_ascii=False),
                 json.dumps(meta or {}, ensure_ascii=False), int(bool(needs_attention)), str(reason or ""),
                 int(packet_id), *states))
            self._conn.commit()
            return cur.rowcount == 1

    def reword_packet(self, packet_id: int, states: tuple, text: str, *, clear_final: bool = False) -> bool:
        """The draft's words (``text``) while it is in one of ``states``; ``clear_final``: its ``final_text`` and ``edited``
        cleared with them.  Only the target-change rule uses it (PrmService ``_retarget``: the words a person approved
        become the draft's while it waits again; its next decision puts the Mac's back): ``move`` never changes the
        words.  True when it changed."""
        extra = ", final_text = NULL, edited = 0" if clear_final else ""
        with self._lock:
            cur = self._conn.execute(
                f"UPDATE action_packets SET text = ?{extra} WHERE id = ? AND status IN ({', '.join('?' * len(states))})",
                (str(text), int(packet_id), *states))
            self._conn.commit()
            return cur.rowcount == 1

    def aim_packet(self, packet_id: int, chat_id: str, meta: dict) -> bool:
        """A packet not sent yet goes to another chat (老板拉的群: a packet the bot started itself for a creator with no
        private chat with us): its ``chat_id``, and ``meta`` merged into its meta.  True when it was changed."""
        live = (PENDING, APPROVED, SENDING)
        with self._lock:
            row = self._conn.execute(f"SELECT meta FROM action_packets WHERE id = ? AND status IN ({', '.join('?' * 3)})",
                                     (packet_id, *live)).fetchone()
            if row is None:
                return False
            cur = self._conn.execute(
                f"UPDATE action_packets SET chat_id = ?, meta = ? WHERE id = ? AND status IN ({', '.join('?' * 3)})",
                (str(chat_id), json.dumps({**_loads(row["meta"], {}), **(meta or {})}, ensure_ascii=False), packet_id,
                 *live))
            self._conn.commit()
            return cur.rowcount == 1

    def note_packet(self, packet_id: int, meta: dict) -> bool:
        """``meta`` merged into the meta of a draft still waiting in 待审批 (接手任何合作群: how many lines of the group
        it did not hear, ``unheard``).  True when it was changed."""
        with self._lock:
            row = self._conn.execute("SELECT meta FROM action_packets WHERE id = ? AND status = ?",
                                     (packet_id, PENDING)).fetchone()
            if row is None:
                return False
            cur = self._conn.execute("UPDATE action_packets SET meta = ? WHERE id = ? AND status = ?",
                                     (json.dumps({**_loads(row["meta"], {}), **(meta or {})}, ensure_ascii=False),
                                      packet_id, PENDING))
            self._conn.commit()
            return cur.rowcount == 1

    def merge_packet_meta(self, packet_id: int, meta: dict, statuses: Optional[tuple] = None, *,
                          expect: Optional[Callable[[dict], bool]] = None) -> bool:
        """``meta`` merged into a packet's meta (of one of ``statuses``; any status for None; with ``expect``, only if
        its meta now passes it: compare and set, one step under the lock): PRM_DRAFT_CONTEXT's operator files and mark
        (src/prm/draft_context.py).  True when it was changed."""
        with self._lock:
            sql, args = "SELECT meta FROM action_packets WHERE id = ?", [packet_id]
            if statuses:
                sql += f" AND status IN ({', '.join('?' * len(statuses))})"
                args += list(statuses)
            row = self._conn.execute(sql, args).fetchone()
            current = _loads(row["meta"], {}) if row is not None else None
            if current is None or (expect is not None and not expect(current)):
                return False
            self._conn.execute("UPDATE action_packets SET meta = ? WHERE id = ?",
                               (json.dumps({**current, **(meta or {})}, ensure_ascii=False), packet_id))
            self._conn.commit()
            return True

    def card_packets(self, statuses: tuple) -> list[dict]:
        """Packets in one of ``statuses`` whose attachments name a 直播手卡 file (「手卡_01_….png」, the skill's
        「…直播手卡.zip」: ``attachments`` holds 手卡; the caller checks each name), oldest first
        (PrmService.sweep_cards)."""
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM action_packets WHERE status IN ({', '.join('?' * len(statuses))}) AND attachments LIKE ?"
                " ORDER BY id", (*statuses, "%手卡%")).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def operator_file_packets(self) -> list[dict]:
        """Packets that still keep an operator file (``meta.operator_files`` with a path: src/prm/draft_context.py
        ``sweep`` looks at each file's own time), oldest first."""
        with self._lock:
            rows = self._conn.execute("SELECT * FROM action_packets WHERE meta LIKE ? ORDER BY id",
                                      ('%"operator_files"%',)).fetchall()
        out = []
        for row in rows:
            packet = packet_view(dict(row))
            files = packet["meta"].get("operator_files")
            if isinstance(files, list) and any(isinstance(f, dict) and f.get("path") for f in files):
                out.append(packet)
        return out

    def set_outcome(self, packet_id: int, outcome: str) -> None:
        with self._lock:
            self._conn.execute("UPDATE action_packets SET outcome = ? WHERE id = ?", (outcome, packet_id))
            self._conn.commit()

    def confirm_sent(self, packet_id: int) -> bool:
        """Its line was read back from WeChat: ``sent_confirmed`` while it is going out or sent
        unconfirmed, never over a failure (True: newly confirmed)."""
        with self._lock:
            cur = self._conn.execute(
                "UPDATE action_packets SET outcome = 'sent_confirmed' WHERE id = ?"
                " AND COALESCE(outcome, '') != 'sent_confirmed'"
                " AND (status = ? OR (status = ? AND COALESCE(outcome, 'sent_unconfirmed') = 'sent_unconfirmed'))",
                (packet_id, SENDING, SENT),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def mark_sent(self, packet_id: int, now: float) -> bool:
        """Sending → sent: ``sent_unconfirmed``, unless its line was read back already."""
        with self._lock:
            cur = self._conn.execute(
                "UPDATE action_packets SET status = ?, sent_at = ?, outcome = CASE WHEN outcome = 'sent_confirmed'"
                " THEN outcome ELSE 'sent_unconfirmed' END WHERE id = ? AND status = ?",
                (SENT, now, packet_id, SENDING),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def mark_wrong(self, packet_id: int) -> bool:
        """An operator says this sent packet should not have gone out (True: newly marked)."""
        with self._lock:
            cur = self._conn.execute(
                "UPDATE action_packets SET wrong = 1 WHERE id = ? AND status = ? AND wrong = 0", (packet_id, SENT),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def supersede(self, deal_id: int, now: Optional[float] = None, keep: Optional[int] = None,
                  system_kind: Optional[str] = None, lane: Optional[str] = None,
                  chat_id: Optional[str] = None, spare=()) -> int:
        """Pending drafts of this deal (but ``keep``) are out of date: ``superseded``; returns how many.
        The Mac's drafts (they answer the creator), or with ``system_kind`` the system's own drafts of
        that kind (a shipping notice is not out of date because the creator wrote).  ``lane``: only the
        Mac's drafts of that lane — ``LANE_SYSTEM`` (a next step the bot asked for, ``meta.lane``),
        ``LANE_BUYIN`` (the 百应 private-message drafts, ``BUYIN_TOOL``) or ``LANE_REPLY`` (the WeChat
        replies: neither of those): a reply, a 专属佣金 step and a 百应 draft never put each other out of
        date.  ``chat_id``: only the drafts of that chat (a 百应 conversation's own).  An approved draft waiting for its
        group's name (``NAME_WAIT``) is out of date as a pending one is: it was never sent.  ``spare``: these packets
        stay (PRM_SHIP_EACH_PACKAGE: another package's waiting notice, ``deals._other_batches``)."""
        now = time.time() if now is None else now
        which = "job_id IS NOT NULL" if system_kind is None else "job_id IS NULL AND kind = ?"
        args: list = []
        spare = [int(p) for p in spare or ()]
        if spare:
            which += f" AND id NOT IN ({', '.join('?' * len(spare))})"
            args += spare
        if system_kind is None and lane is not None:
            if lane == LANE_SYSTEM:
                which += " AND meta LIKE '%\"lane\": \"system\"%'"
            elif lane == LANE_BUYIN:
                which += " AND tool = ?"
                args.append(BUYIN_TOOL)
            else:
                # (a draft of a boss's private ask, route ``boss_dm``, PRM_BOSS_DM: never hers, never put out of date by her)
                which += " AND meta NOT LIKE '%\"lane\": \"system\"%' AND tool != ? AND route != 'boss_dm'"
                args.append(BUYIN_TOOL)
        if chat_id is not None:
            which += " AND chat_id = ?"
            args.append(chat_id)
        with self._lock:
            cur = self._conn.execute(
                f"UPDATE action_packets SET status = ?, decided_at = ? WHERE deal_id = ? AND (status = ? OR {_NAME_WAITS})"
                f" AND id != ? AND {which}",
                (SUPERSEDED, now, deal_id, PENDING, -1 if keep is None else keep,
                 *(() if system_kind is None else (system_kind,)), *args),
            )
            self._conn.commit()
            return cur.rowcount

    def hold_for_review(self, deal_id: int, reason: str, now: Optional[float] = None) -> int:
        """The Mac's drafts of this deal that have not gone out wait for a person, ``reason`` first in
        theirs (``needs_attention``): a waiting one stays waiting, a plain reply its gate (``auto``) or the
        night window (``night``, PRM_NIGHT_AUTO_HOURS) approved and not being sent yet goes back to waiting
        (``review``).  Not the bot's own shipping notices (a template), nor a 百应 private-message draft (her
        WeChat recall says nothing of 百应).  Returns how many."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, status, reason FROM action_packets WHERE deal_id = ? AND job_id IS NOT NULL"
                " AND tool != ? AND route != 'boss_dm' AND (status = ? OR (status = ? AND route IN ('auto', 'night', 'opening') AND tool = ?))",
                (deal_id, BUYIN_TOOL, PENDING, APPROVED, MESSAGE_TOOL),
            ).fetchall()
            held = 0
            for row in rows:
                cur = self._conn.execute(
                    "UPDATE action_packets SET status = ?, route = 'review', needs_attention = 1, reason = ?,"
                    " decided_at = CASE WHEN status = ? THEN NULL ELSE decided_at END WHERE id = ? AND status = ?",
                    (PENDING, "；".join(r for r in (reason, row["reason"]) if r)[:500], APPROVED, row["id"],
                     row["status"]),
                )
                held += cur.rowcount
            self._conn.commit()
        return held

    def counts(self) -> dict:
        with self._lock:
            rows = self._conn.execute(
                "SELECT status, COUNT(*) AS n FROM action_packets GROUP BY status"
            ).fetchall()
        return {r["status"]: int(r["n"]) for r in rows}

    def rewrite_packets(self, deal_id: int, rewrite: Callable[[str], str]) -> int:
        """Rewrite the text of every packet of a deal, its platform action too (8.2 clean-up), and a 百应
        draft's ``meta`` (it keeps her 百应 lines for the console); returns how many changed."""
        changed = 0
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, tool, text, final_text, slots, intent, reason, platform, meta FROM action_packets"
                " WHERE deal_id = ?", (deal_id,),
            ).fetchall()
            for row in rows:
                old = (row["text"] or "", row["final_text"], row["slots"] or "{}", row["intent"] or "",
                       row["reason"] or "", row["platform"] or "{}")
                new = tuple(None if value is None else rewrite(value) for value in old)
                meta = row["meta"] or "{}"
                new_meta = rewrite(meta) if row["tool"] == BUYIN_TOOL else meta
                if new != old or new_meta != meta:
                    self._conn.execute(
                        "UPDATE action_packets SET text = ?, final_text = ?, slots = ?, intent = ?, reason = ?,"
                        " platform = ?, meta = ? WHERE id = ?", (*new, new_meta, row["id"]),
                    )
                    changed += 1
            self._conn.commit()
        return changed

    # ── placeholders for phone and ID numbers ─────────────────────────────

    def token_for(self, party_id: int, kind: str, label: str, value: str, now: Optional[float] = None) -> str:
        """The placeholder of ``value`` for this creator (the same value keeps its placeholder)."""
        now = time.time() if now is None else now
        with self._lock:
            row = self._conn.execute(
                "SELECT token FROM pii_tokens WHERE party_id = ? AND kind = ? AND value = ? AND purged_at IS NULL",
                (party_id, kind, value),
            ).fetchone()
            if row is not None:
                return str(row["token"])
            count = self._conn.execute(
                "SELECT COUNT(*) FROM pii_tokens WHERE party_id = ? AND kind = ?", (party_id, kind),
            ).fetchone()[0]
            token = f"〈{label}{count + 1}〉"
            self._conn.execute(
                "INSERT INTO pii_tokens (party_id, token, kind, value, created_at) VALUES (?, ?, ?, ?, ?)",
                (party_id, token, kind, value, now),
            )
            self._conn.commit()
            return token

    def tokens(self, party_id: int) -> dict[str, tuple[str, str]]:
        """``{placeholder: (kind, value)}`` of this creator, the numbers that are still kept."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT token, kind, value FROM pii_tokens WHERE party_id = ? AND purged_at IS NULL", (party_id,)
            ).fetchall()
        return {r["token"]: (r["kind"], r["value"]) for r in rows}

    def token_rows(self, party_id: int) -> list[dict]:
        """Every placeholder of this creator, cleared ones too (``masked`` is what the console shows)."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT token, kind, value, masked, purged_at FROM pii_tokens WHERE party_id = ? ORDER BY created_at",
                (party_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def purge_tokens(self, party_id: int, masked: Callable[[str, str], str], now: Optional[float] = None) -> int:
        """Clear the numbers of this creator, keep their masked form; returns how many."""
        now = time.time() if now is None else now
        with self._lock:
            rows = self._conn.execute(
                "SELECT token, kind, value FROM pii_tokens WHERE party_id = ? AND purged_at IS NULL", (party_id,)
            ).fetchall()
            for row in rows:
                self._conn.execute(
                    "UPDATE pii_tokens SET masked = ?, value = '', purged_at = ? WHERE party_id = ? AND token = ?",
                    (masked(row["kind"], row["value"]), now, party_id, row["token"]),
                )
            self._conn.commit()
        return len(rows)

    # ── shipments ─────────────────────────────────────────────────────────

    def add_shipment(self, deal_id: int, carrier: str, waybill: str, now: Optional[float] = None) -> dict:
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO shipments (deal_id, carrier, waybill, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                (deal_id, carrier, waybill, now, now),
            )
            self._conn.commit()
            return dict(self._conn.execute("SELECT * FROM shipments WHERE id = ?", (cur.lastrowid,)).fetchone())

    def latest_shipment(self, deal_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM shipments WHERE deal_id = ? ORDER BY id DESC LIMIT 1", (deal_id,)
            ).fetchone()
        return dict(row) if row else None

    def shipments(self, deal_id: int) -> list[dict]:
        """A deal's shipments, newest first."""
        with self._lock:
            rows = self._conn.execute("SELECT * FROM shipments WHERE deal_id = ? ORDER BY id DESC", (deal_id,)).fetchall()
        return [dict(r) for r in rows]

    def set_shipment_status(self, shipment_id: int, status: str, now: Optional[float] = None) -> None:
        now = time.time() if now is None else now
        with self._lock:
            self._conn.execute("UPDATE shipments SET status = ?, updated_at = ? WHERE id = ?",
                               (status, now, shipment_id))
            self._conn.commit()

    # ── send gates (8.1) ──────────────────────────────────────────────────

    def gates(self) -> dict[str, dict]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM send_gates ORDER BY kind").fetchall()
        return {r["kind"]: dict(r) for r in rows}

    def gate(self, kind: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM send_gates WHERE kind = ?", (kind,)).fetchone()
        return dict(row) if row else None

    def set_gate(self, kind: str, route: str, now: Optional[float] = None, reset: bool = False) -> None:
        now = time.time() if now is None else now
        with self._lock:
            if reset:
                self._conn.execute("UPDATE send_gates SET route = ?, reset_at = ?, updated_at = ? WHERE kind = ?",
                                   (route, now, now, kind))
            else:
                self._conn.execute("UPDATE send_gates SET route = ?, updated_at = ? WHERE kind = ?", (route, now, kind))
            self._conn.commit()

    # ── events (the audit trail and the backlog for the next draft) ───────

    def add_event(self, deal_id: int, party_id: int, kind: str, detail: Optional[dict] = None, *,
                  actor: str = "", forwarded: bool = True, now: Optional[float] = None) -> int:
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO deal_events (deal_id, party_id, kind, detail, actor, forwarded, at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (deal_id, party_id, kind, json.dumps(detail or {}, ensure_ascii=False), actor, int(bool(forwarded)), now),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def events(self, deal_id: Optional[int] = None, limit: Optional[int] = 50, kinds: tuple = (),
               since: Optional[float] = None) -> list[dict]:
        """The newest events first (of these ``kinds`` only, when given; recorded at ``since`` or later,
        when given; all of them when ``limit`` is None)."""
        sql, where, args = "SELECT * FROM deal_events", [], []
        if deal_id is not None:
            where.append("deal_id = ?")
            args.append(deal_id)
        if since is not None:
            where.append("at >= ?")
            args.append(float(since))
        if kinds:
            where.append(f"kind IN ({', '.join('?' * len(kinds))})")
            args += list(kinds)
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY id DESC"
        if limit is not None:
            sql += " LIMIT ?"
            args.append(int(limit))
        with self._lock:
            rows = self._conn.execute(sql, args).fetchall()
        return [event_view(dict(r)) for r in rows]

    def backlog(self, deal_id: int) -> list[dict]:
        """What ``take_backlog`` would hand the next draft job now, oldest first, without taking it."""
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM deal_events WHERE deal_id = ? AND forwarded = 0 AND kind IN"
                f" ({', '.join('?' * len(BACKLOG_KINDS))}) ORDER BY id", (deal_id, *BACKLOG_KINDS),
            ).fetchall()
        return [event_view(dict(r)) for r in rows]

    def take_backlog(self, deal_id: int) -> list[dict]:
        """The creator's and the operators' messages the next draft job has not heard of, oldest
        first; they count as told."""
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM deal_events WHERE deal_id = ? AND forwarded = 0 AND kind IN"
                f" ({', '.join('?' * len(BACKLOG_KINDS))}) ORDER BY id", (deal_id, *BACKLOG_KINDS),
            ).fetchall()
            if rows:
                self._conn.executemany("UPDATE deal_events SET forwarded = 1 WHERE id = ?", [(r["id"],) for r in rows])
                self._conn.commit()
        return [event_view(dict(r)) for r in rows]

    def rewrite_events(self, deal_id: int, rewrite: Callable[[str], str]) -> int:
        changed = 0
        with self._lock:
            rows = self._conn.execute("SELECT id, detail FROM deal_events WHERE deal_id = ?", (deal_id,)).fetchall()
            for row in rows:
                new = rewrite(row["detail"] or "{}")
                if new != row["detail"]:
                    self._conn.execute("UPDATE deal_events SET detail = ? WHERE id = ?", (new, row["id"]))
                    changed += 1
            self._conn.commit()
        return changed

    # ── sample orders in 聚水潭 (PRM_SAMPLE_SYNC_MIN, src/prm/service.py) ──────

    def add_sample_order(self, order_no: str, *, packet_id: int, deal_id: int, party_id: int, made_at: float,
                         done: str = "", applied: Optional[dict] = None, now: Optional[float] = None) -> bool:
        """Start keeping a verified sample order (its packet, deal, creator, when it was made); True when it is
        new (an order kept already stays as it is)."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT OR IGNORE INTO sample_orders (order_no, packet_id, deal_id, party_id, made_at, done, applied,"
                " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (order_no, packet_id, deal_id, party_id, made_at, done, json.dumps(applied or {}, ensure_ascii=False),
                 now, now),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def sample_order(self, order_no: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM sample_orders WHERE order_no = ?", (order_no,)).fetchone()
        return sample_order_view(dict(row)) if row else None

    def sample_orders(self, *, live: Optional[bool] = None, deal_id: Optional[int] = None) -> list[dict]:
        """The sample orders kept, oldest first: ``live`` True only those still asked about (``done`` empty), False
        only those that are not; of one deal (``deal_id``)."""
        sql, where, args = "SELECT * FROM sample_orders", [], []
        if live is not None:
            where.append("done = ''" if live else "done != ''")
        if deal_id is not None:
            where.append("deal_id = ?")
            args.append(deal_id)
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY made_at, order_no", args).fetchall()
        return [sample_order_view(dict(r)) for r in rows]

    def update_sample_order(self, order_no: str, now: Optional[float] = None, **fields) -> None:
        allowed = {"status", "carrier", "waybill", "sent_at", "signed_at", "reason", "misses", "checked_at", "done",
                   "applied"}
        unknown = set(fields) - allowed
        if unknown:
            raise ValueError(f"not a sample order field: {sorted(unknown)}")
        if "applied" in fields:
            fields["applied"] = json.dumps(fields["applied"] or {}, ensure_ascii=False)
        fields["updated_at"] = time.time() if now is None else now
        names = sorted(fields)
        with self._lock:
            self._conn.execute(f"UPDATE sample_orders SET {', '.join(f'{n} = ?' for n in names)} WHERE order_no = ?",
                               (*[fields[n] for n in names], order_no))
            self._conn.commit()

    def rewrite_sample_orders(self, deal_id: int, rewrite: Callable[[str], str], now: Optional[float] = None) -> int:
        """Rewrite what a deal's sample orders keep in 聚水潭's words (why rejected or deleted: ``reason``, and the
        same in ``applied``) (8.2 clean-up); returns how many changed."""
        now = time.time() if now is None else now
        changed = 0
        with self._lock:
            rows = self._conn.execute("SELECT order_no, reason, applied FROM sample_orders WHERE deal_id = ?",
                                      (deal_id,)).fetchall()
            for row in rows:
                old = (row["reason"] or "", row["applied"] or "{}")
                new = tuple(rewrite(value) for value in old)
                if new != old:
                    self._conn.execute("UPDATE sample_orders SET reason = ?, applied = ?, updated_at = ?"
                                       " WHERE order_no = ?", (*new, now, row["order_no"]))
                    changed += 1
            self._conn.commit()
        return changed

    # ── our sample orders made by hand (PRM_SAMPLE_SYNC_MIN's ``mine``, src/prm/service.py) ──────

    def add_hand_sample(self, order_no: str, *, platform: str, account: str, nickname: str,
                        applied_at: Optional[float], status: str, state: str, now: Optional[float] = None) -> bool:
        """Start watching one of our hand-made orders (an order kept already stays as it is); True when it is new."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT OR IGNORE INTO hand_samples (order_no, platform, account, nickname, applied_at, status, state,"
                " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (order_no, platform, account, nickname, applied_at, status, state, now, now),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def hand_sample(self, order_no: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM hand_samples WHERE order_no = ?", (order_no,)).fetchone()
        return dict(row) if row else None

    def update_hand_sample(self, order_no: str, now: Optional[float] = None, **fields) -> None:
        allowed = {"status", "carrier", "waybill", "sent_at", "party_id", "deal_id", "state", "why", "nickname",
                   "dismissed_at", "parcels"}
        unknown = set(fields) - allowed
        if unknown:
            raise ValueError(f"not a hand sample field: {sorted(unknown)}")
        if "parcels" in fields:                        # (PRM_SHIP_EACH_PACKAGE: kept as JSON)
            fields["parcels"] = json.dumps(fields["parcels"] or {}, ensure_ascii=False)
        fields["updated_at"] = time.time() if now is None else now
        names = sorted(fields)
        with self._lock:
            self._conn.execute(f"UPDATE hand_samples SET {', '.join(f'{n} = ?' for n in names)} WHERE order_no = ?",
                               (*[fields[n] for n in names], order_no))
            self._conn.commit()

    def hand_samples(self, *, state: Optional[str] = None, shown: bool = False, limit: int = 200) -> list[dict]:
        """Our hand-made orders watched, the newest first: of one ``state``; ``shown``: only the 「待审批」 lines not seen
        to yet (``listed``, or ``split``: only part of it went out, 2026-11-06; not dismissed)."""
        sql, where, args = "SELECT * FROM hand_samples", [], []
        if state is not None:
            where.append("state = ?")
            args.append(state)
        if shown:
            where.append("state IN ('listed', 'split') AND dismissed_at IS NULL")
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY updated_at DESC, order_no LIMIT ?", (*args, int(limit))).fetchall()
        return [dict(r) for r in rows]

    def dismiss_hand_sample(self, order_no: str, now: Optional[float] = None) -> bool:
        """An operator has seen a line (「知道了」): it is not shown again; True when it was shown."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute("UPDATE hand_samples SET dismissed_at = ?, updated_at = ? WHERE order_no = ?"
                                     " AND state IN ('listed', 'split') AND dismissed_at IS NULL",
                                     (now, now, str(order_no)))
            self._conn.commit()
            return cur.rowcount == 1

    def purge_hand_samples(self, before: float) -> int:
        """Forget the hand-made orders first seen before ``before`` (their lines go too); returns how many."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM hand_samples WHERE created_at < ?", (before,))
            self._conn.commit()
            return cur.rowcount

    # ── 「做事」这一段 (PRM_TASKS, src/prm/tasks.py) ──────────────────────────

    TASK_JSON = ("lines", "fields", "account", "items", "gaps")
    TASK_FIELDS = ("state", "chat_id", "window_from", "lines", "fields", "account", "items", "gaps", "packet_id",
                   "notice_at", "attempts", "closed_at", "close_why", "opened_by")

    @classmethod
    def _task_view(cls, row) -> Optional[dict]:
        if row is None:
            return None
        out = dict(row)
        for key in cls.TASK_JSON:
            try:
                out[key] = json.loads(out.get(key) or ("[]" if key in ("lines", "items", "gaps") else "{}"))
            except ValueError:
                out[key] = [] if key in ("lines", "items", "gaps") else {}
        return out

    def add_task(self, *, deal_id: int, party_id: int, kind: str, opened_by: str, chat_id: str, window_from: float,
                 lines: Optional[list] = None, now: Optional[float] = None) -> int:
        """A new task (state ``open``); returns its id (the notices' 「任务 T」)."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO tasks (deal_id, party_id, kind, state, opened_by, chat_id, opened_at, window_from, lines,"
                " updated_at) VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)",
                (int(deal_id), int(party_id), str(kind), str(opened_by), str(chat_id), now, float(window_from),
                 json.dumps(lines or [], ensure_ascii=False), now))
            self._conn.commit()
            return int(cur.lastrowid)

    def task(self, task_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM tasks WHERE id = ?", (int(task_id),)).fetchone()
        return self._task_view(row)

    def tasks(self, states: Optional[tuple] = None, deal_id: Optional[int] = None, kind: Optional[str] = None,
              limit: int = 500) -> list[dict]:
        """Tasks, the newest first: of these ``states``, of one deal, of one kind (each when given)."""
        sql, where, args = "SELECT * FROM tasks", [], []
        if states:
            where.append(f"state IN ({', '.join('?' * len(states))})")
            args += list(states)
        if deal_id is not None:
            where.append("deal_id = ?")
            args.append(int(deal_id))
        if kind is not None:
            where.append("kind = ?")
            args.append(str(kind))
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY id DESC LIMIT ?", (*args, int(limit))).fetchall()
        return [self._task_view(r) for r in rows]

    def task_of_packet(self, packet_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM tasks WHERE packet_id = ? ORDER BY id DESC LIMIT 1",
                                     (int(packet_id),)).fetchone()
        return self._task_view(row)

    def update_task(self, task_id: int, now: Optional[float] = None, **fields) -> Optional[dict]:
        """Write some of a task's ``TASK_FIELDS`` (the JSON ones as Python values); returns the row."""
        unknown = set(fields) - set(self.TASK_FIELDS)
        if unknown:
            raise ValueError(f"not a task field: {sorted(unknown)}")
        now = time.time() if now is None else now
        values = {k: (json.dumps(v, ensure_ascii=False) if k in self.TASK_JSON else v) for k, v in fields.items()}
        values["updated_at"] = now
        names = sorted(values)
        with self._lock:
            self._conn.execute(f"UPDATE tasks SET {', '.join(f'{n} = ?' for n in names)} WHERE id = ?",
                               (*[values[n] for n in names], int(task_id)))
            self._conn.commit()
        return self.task(task_id)

    def scrub_tasks(self, deal_id: int, now: Optional[float] = None) -> int:
        """8.2 clean-up of a deal: its tasks keep their states, kinds and times; their lines, fields (the receiver),
        account and items go.  Returns how many rows held something."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "UPDATE tasks SET lines = '[]', fields = '{}', account = '{}', items = '[]', updated_at = ?"
                " WHERE deal_id = ? AND (lines != '[]' OR fields != '{}' OR account != '{}' OR items != '[]')",
                (now, int(deal_id)))
            self._conn.commit()
            return cur.rowcount

    # ── 大脑试运行 (PRM_PLAN, src/prm/plan.py) ─────────────────────────────

    PLAN_JSON = {"lines": [], "plan": {}, "old": {}, "done": {}}
    PLAN_FIELDS = ("state", "planned_at", "job_id", "lines", "plan", "problem", "old", "verdict", "told_at", "done")

    @classmethod
    def _plan_view(cls, row) -> Optional[dict]:
        if row is None:
            return None
        out = dict(row)
        for key, empty in cls.PLAN_JSON.items():
            out[key] = _loads(out.get(key), empty)
        return out

    def add_plan(self, *, party_id: int, deal_id: int, chat_id: str, mode: str, lines: list,
                 now: Optional[float] = None) -> int:
        """A new request (state ``asked``); returns its id (the request's ``plan_id``)."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO plans (party_id, deal_id, chat_id, mode, state, created_at, lines) VALUES (?, ?, ?, ?, 'asked',"
                " ?, ?)", (int(party_id), int(deal_id), str(chat_id), str(mode), now, json.dumps(lines, ensure_ascii=False)))
            self._conn.commit()
            return int(cur.lastrowid)

    def plan_row(self, plan_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM plans WHERE id = ?", (int(plan_id),)).fetchone()
        return self._plan_view(row)

    def plan_rows(self, states: tuple = (), *, deal_id: Optional[int] = None, verdict: Optional[str] = None,
                  before: Optional[float] = None, limit: int = 500, mode: Optional[str] = None,
                  other_than: Optional[str] = None, undone: bool = False) -> list[dict]:
        """Plans, the oldest first: of these ``states``, of one deal, with this ``verdict``, created before ``before``, of
        this ``mode`` (or of any but ``other_than``), not settled yet (``undone``: ``done`` empty)."""
        sql, where, args = "SELECT * FROM plans", [], []
        if mode is not None:
            where.append("mode = ?")
            args.append(str(mode))
        if other_than is not None:
            where.append("mode != ?")
            args.append(str(other_than))
        if undone:
            where.append("done = '{}'")
        if states:
            where.append(f"state IN ({', '.join('?' * len(states))})")
            args += list(states)
        if deal_id is not None:
            where.append("deal_id = ?")
            args.append(int(deal_id))
        if verdict is not None:
            where.append("verdict = ?")
            args.append(str(verdict))
        if before is not None:
            where.append("created_at < ?")
            args.append(float(before))
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY id LIMIT ?", (*args, int(limit))).fetchall()
        return [self._plan_view(r) for r in rows]

    def update_plan(self, plan_id: int, only_state: Optional[str] = None, **fields) -> Optional[dict]:
        """Write some of a plan's ``PLAN_FIELDS`` (the JSON ones as Python values); returns the row.  ``only_state``:
        only while the row is in that state (None returned when it is not: somebody else moved it first)."""
        unknown = set(fields) - set(self.PLAN_FIELDS)
        if unknown:
            raise ValueError(f"not a plan field: {sorted(unknown)}")
        if not fields:
            return self.plan_row(plan_id)
        values = {k: (json.dumps(v, ensure_ascii=False) if k in self.PLAN_JSON else v) for k, v in fields.items()}
        names = sorted(values)
        with self._lock:
            cur = self._conn.execute(f"UPDATE plans SET {', '.join(f'{n} = ?' for n in names)} WHERE id = ?"
                                     + (" AND state = ?" if only_state is not None else ""),
                                     (*[values[n] for n in names], int(plan_id),
                                      *([str(only_state)] if only_state is not None else [])))
            self._conn.commit()
            if only_state is not None and cur.rowcount != 1:
                return None
        return self.plan_row(plan_id)

    def plans_told(self, since: float, party_id: Optional[int] = None) -> int:
        """How many plans the owner was told of at ``since`` or later (of one creator, when given)."""
        sql, args = "SELECT COUNT(*) FROM plans WHERE told_at IS NOT NULL AND told_at >= ?", [float(since)]
        if party_id is not None:
            sql += " AND party_id = ?"
            args.append(int(party_id))
        with self._lock:
            return int(self._conn.execute(sql, args).fetchone()[0])

    def scrub_plans(self, deal_id: int) -> int:
        """8.2 clean-up of a deal: its plans keep their states, times, ``old`` and verdicts; their lines, the plan and
        the problem go.  Returns how many rows held something."""
        with self._lock:
            cur = self._conn.execute(
                "UPDATE plans SET lines = '[]', plan = '{}', problem = '' WHERE deal_id = ?"
                " AND (lines != '[]' OR plan != '{}' OR problem != '')", (int(deal_id),))
            self._conn.commit()
            return cur.rowcount

    def delete_plans(self, before: float) -> int:
        """Forget the plans created before ``before``; returns how many."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM plans WHERE created_at < ?", (float(before),))
            self._conn.commit()
            return cur.rowcount

    # ── 达人资料卡 · 平台号 (PRM_ACCOUNT_CARD, src/prm/account_card.py) ─────────

    FACT_FIELDS = ("state", "source", "who", "chat_id", "said_at", "detail")

    @staticmethod
    def _fact_view(row) -> Optional[dict]:
        if row is None:
            return None
        out = dict(row)
        out["detail"] = _loads(out.get("detail"), {})
        return out

    def facts(self, party_id: Optional[int] = None, *, kind: Optional[str] = None, value: Optional[str] = None,
              states: tuple = ()) -> list[dict]:
        """The card's rows, oldest first: of one creator, of one ``kind``, of one number (any case), in these
        ``states``."""
        sql, where, args = "SELECT * FROM creator_facts", [], []
        if party_id is not None:
            where.append("party_id = ?")
            args.append(int(party_id))
        if kind is not None:
            where.append("kind = ?")
            args.append(str(kind))
        if value is not None:
            where.append("LOWER(value) = LOWER(?)")
            args.append(str(value))
        if states:
            where.append(f"state IN ({', '.join('?' * len(states))})")
            args += list(states)
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY id", args).fetchall()
        return [self._fact_view(r) for r in rows]

    def fact(self, party_id: int, kind: str, value: str) -> Optional[dict]:
        """Her row of this number (any case), or None."""
        found = self.facts(int(party_id), kind=kind, value=value)
        return found[0] if found else None

    def add_fact(self, party_id: int, kind: str, value: str, *, state: str, source: str, who: str = "",
                 chat_id: str = "", said_at: float, detail: Optional[dict] = None,
                 now: Optional[float] = None) -> Optional[int]:
        """A new row (none of this number for her yet: the caller looked); its id, None when one came meanwhile."""
        now = time.time() if now is None else now
        with self._lock:
            try:
                cur = self._conn.execute(
                    "INSERT INTO creator_facts (party_id, kind, value, state, source, who, chat_id, said_at, noted_at,"
                    " detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (int(party_id), str(kind), str(value), str(state), str(source), str(who or ""), str(chat_id or ""),
                     float(said_at), float(now), json.dumps(detail or {}, ensure_ascii=False, sort_keys=True)))
            except sqlite3.IntegrityError:
                self._conn.rollback()
                return None
            self._conn.commit()
            return int(cur.lastrowid)

    def update_fact(self, fact_id: int, **fields) -> None:
        """Write some of a row's ``FACT_FIELDS`` (``detail`` as a dict)."""
        unknown = set(fields) - set(self.FACT_FIELDS)
        if unknown:
            raise ValueError(f"not a fact field: {sorted(unknown)}")
        if not fields:
            return
        if "detail" in fields:
            fields["detail"] = json.dumps(fields["detail"] or {}, ensure_ascii=False, sort_keys=True)
        names = sorted(fields)
        with self._lock:
            self._conn.execute(f"UPDATE creator_facts SET {', '.join(f'{n} = ?' for n in names)} WHERE id = ?",
                               (*[fields[n] for n in names], int(fact_id)))
            self._conn.commit()

    def delete_facts(self, party_id: int) -> int:
        """8.2 clean-up: every row of hers; returns how many."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM creator_facts WHERE party_id = ?", (int(party_id),))
            self._conn.commit()
            return cur.rowcount

    def order_numbers(self) -> set:
        """Every waybill and sample order number the bot keeps (shipments, its sample orders, our hand-made ones): never
        a platform account (达人资料卡)."""
        sql = ("SELECT waybill FROM shipments UNION SELECT order_no FROM sample_orders UNION SELECT waybill FROM"
               " sample_orders UNION SELECT order_no FROM hand_samples UNION SELECT waybill FROM hand_samples")
        with self._lock:
            return {str(r[0]).strip() for r in self._conn.execute(sql).fetchall() if str(r[0] or "").strip()}

    def party_deals(self, party_id: int) -> list[dict]:
        """A creator's deals, oldest first."""
        with self._lock:
            rows = self._conn.execute("SELECT * FROM deals WHERE party_id = ? ORDER BY id", (int(party_id),)).fetchall()
        return [deal_view(dict(r)) for r in rows]

    # ── 签收后问一句 (PRM_SIGNED_HELLO, src/prm/service.py) ──────────────────

    def add_signed_hello(self, order_no: str, *, deal_id: int, party_id: int, signed_at: float, hand: bool,
                         state: str, why: str = "", now: Optional[float] = None) -> bool:
        """Note a signature seen (an order noted already stays as it is: never asked twice); True when it is new."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT OR IGNORE INTO signed_hellos (order_no, deal_id, party_id, signed_at, hand, state, why,"
                " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (order_no, deal_id, party_id, signed_at, int(bool(hand)), state, why, now, now),
            )
            self._conn.commit()
            return cur.rowcount == 1

    def signed_hello(self, order_no: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM signed_hellos WHERE order_no = ?", (order_no,)).fetchone()
        return dict(row) if row else None

    def signed_hellos(self, *, state: Optional[str] = None) -> list[dict]:
        """The signatures noted, oldest first; of one ``state`` (``owed``: the sweep's)."""
        sql, args = "SELECT * FROM signed_hellos", []
        if state is not None:
            sql += " WHERE state = ?"
            args.append(state)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY signed_at, order_no", args).fetchall()
        return [dict(r) for r in rows]

    def update_signed_hello(self, order_no: str, now: Optional[float] = None, **fields) -> None:
        unknown = set(fields) - {"state", "why", "job_id"}
        if unknown:
            raise ValueError(f"not a signed hello field: {sorted(unknown)}")
        fields["updated_at"] = time.time() if now is None else now
        names = sorted(fields)
        with self._lock:
            self._conn.execute(f"UPDATE signed_hellos SET {', '.join(f'{n} = ?' for n in names)} WHERE order_no = ?",
                               (*[fields[n] for n in names], order_no))
            self._conn.commit()

    def purge_signed_hellos(self, before: float) -> int:
        """Forget the signatures noted before ``before``; returns how many."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM signed_hellos WHERE created_at < ?", (before,))
            self._conn.commit()
            return cur.rowcount

    # ── 抖音百应 private messages (PRM_BUYIN_SYNC_MIN, src/prm/service.py) ─────

    def buyin_thread(self, conversation_id: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM buyin_threads WHERE conversation_id = ?",
                                     (conversation_id,)).fetchone()
        return buyin_thread_view(dict(row)) if row else None

    def buyin_threads(self, *, party_id: Optional[int] = None, deal_id: Optional[int] = None,
                      matched: Optional[bool] = None) -> list[dict]:
        """The 百应 conversations kept, the latest her line first: of one creator (``party_id``) or deal
        (``deal_id``); ``matched`` True only those of a registered creator, False only the others."""
        sql, where, args = "SELECT * FROM buyin_threads", [], []
        if party_id is not None:
            where.append("party_id = ?")
            args.append(party_id)
        if deal_id is not None:
            where.append("deal_id = ?")
            args.append(deal_id)
        if matched is not None:
            where.append("party_id IS NOT NULL" if matched else "party_id IS NULL")
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY COALESCE(last_creator_at, 0) DESC, conversation_id",
                                      args).fetchall()
        return [buyin_thread_view(dict(r)) for r in rows]

    def save_buyin_thread(self, conversation_id: str, now: Optional[float] = None, **fields) -> None:
        """Keep a 百应 conversation (made when new) with ``fields`` set; ``seen`` is a list, ``invited`` a dict or None
        (stored as JSON), ``other_invite`` a flag, ``cards_owed`` how many contact cards of hers were only counted
        while the conversation was nobody's."""
        allowed = {"party_id", "deal_id", "nickname", "creator_uid", "aweme_id", "seen", "last_creator_at",
                   "last_shop_at", "answered_upto", "unanswered", "buyin_id", "invited", "contacts", "other_invite",
                   "cards_owed"}
        unknown = set(fields) - allowed
        if unknown:
            raise ValueError(f"not a 百应 conversation field: {sorted(unknown)}")
        if "seen" in fields:
            fields["seen"] = json.dumps(list(fields["seen"] or []), ensure_ascii=False)
        if "invited" in fields:
            fields["invited"] = json.dumps(dict(fields["invited"] or {}), ensure_ascii=False)
        now = time.time() if now is None else now
        with self._lock:
            self._conn.execute("INSERT OR IGNORE INTO buyin_threads (conversation_id, created_at, updated_at)"
                               " VALUES (?, ?, ?)", (conversation_id, now, now))
            fields["updated_at"] = now
            names = sorted(fields)
            self._conn.execute(f"UPDATE buyin_threads SET {', '.join(f'{n} = ?' for n in names)}"
                               " WHERE conversation_id = ?", (*[fields[n] for n in names], conversation_id))
            self._conn.commit()

    def drop_buyin_threads(self, *, unmatched_before: float) -> int:
        """Forget the conversations of nobody on the list that were quiet since ``unmatched_before``; returns how many."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM buyin_threads WHERE party_id IS NULL AND updated_at < ?",
                                     (float(unmatched_before),))
            self._conn.commit()
            return cur.rowcount

    def meta_value(self, key: str) -> Optional[str]:
        with self._lock:
            row = self._conn.execute("SELECT value FROM prm_meta WHERE key = ?", (key,)).fetchone()
        return None if row is None else str(row["value"])

    def set_meta_value(self, key: str, value) -> None:
        with self._lock:
            self._conn.execute("INSERT INTO prm_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET"
                               " value = excluded.value", (key, str(value)))
            self._conn.commit()

    # ── 选款网站 (PRM_SAMPLE_SITE_MIN, src/prm/sample_site.py) ─────────────────────────────

    SITE_ORDER_FIELDS = ("ref", "kind", "account", "party_id", "deal_id", "state", "job_id", "packet_id", "tries",
                         "why", "hats", "acked", "told")

    def site_order(self, site_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM site_orders WHERE id = ?", (int(site_id),)).fetchone()
        return dict(row) if row else None

    def save_site_order(self, site_id: int, now: Optional[float] = None, **fields) -> dict:
        """Write a submission's row (made when it is not there; ``fields``: ``SITE_ORDER_FIELDS``); returns it."""
        now = time.time() if now is None else now
        unknown = set(fields) - set(self.SITE_ORDER_FIELDS)
        if unknown:
            raise ValueError(f"unknown site order fields: {sorted(unknown)}")
        with self._lock:
            self._conn.execute("INSERT OR IGNORE INTO site_orders (id, state, created_at, updated_at) VALUES (?, ?, ?, ?)",
                               (int(site_id), str(fields.get("state") or "queued"), now, now))
            if fields:
                self._conn.execute(
                    f"UPDATE site_orders SET {', '.join(f'{k} = ?' for k in fields)}, updated_at = ? WHERE id = ?",
                    (*fields.values(), now, int(site_id)))
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM site_orders WHERE id = ?", (int(site_id),)).fetchone()
        return dict(row)

    def site_orders(self, state: Optional[str] = None, *, to_ack: bool = False, limit: int = 200) -> list[dict]:
        """The submissions, newest first: all, of one ``state``, or (``to_ack``) the ones the site is still to be told
        we have (their draft is in 待审批, or they were given up: ``drafted`` / ``dropped``, not acked yet)."""
        sql, args = "SELECT * FROM site_orders", []
        if to_ack:
            sql += " WHERE acked = 0 AND state IN ('drafted', 'dropped')"
        elif state is not None:
            sql += " WHERE state = ?"
            args.append(state)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY id DESC LIMIT ?", (*args, int(limit))).fetchall()
        return [dict(r) for r in rows]

    def site_order_of_packet(self, packet_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM site_orders WHERE packet_id = ?", (int(packet_id),)).fetchone()
        return dict(row) if row else None

    def mark_site_acked(self, ids, now: Optional[float] = None) -> int:
        """The site said it has these as acked; returns how many rows changed."""
        ids = [int(i) for i in ids or []]
        if not ids:
            return 0
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                f"UPDATE site_orders SET acked = 1, updated_at = ? WHERE acked = 0 AND id IN ({', '.join('?' * len(ids))})",
                (now, *ids))
            self._conn.commit()
            return cur.rowcount

    # ── 选款网站按档位 (PRM_SAMPLE_SITE_TIERS, src/prm/sample_site.py) ──────────────────────────

    CREATOR_TIER_FIELDS = ("tier", "label", "tier_at", "verdict", "note", "checked_at", "job_id", "asked_at")

    def creator_tier(self, platform: str, account: str) -> Optional[dict]:
        """What the last 档位 look-up of this account said (any case), or None."""
        with self._lock:
            row = self._conn.execute("SELECT * FROM creator_tiers WHERE platform = ? AND account = ?",
                                     (str(platform), str(account).strip().lower())).fetchone()
        return dict(row) if row else None

    def save_creator_tier(self, platform: str, account: str, **fields) -> dict:
        """Write an account's row (made when it is not there; ``fields``: ``CREATOR_TIER_FIELDS``); returns it."""
        unknown = set(fields) - set(self.CREATOR_TIER_FIELDS)
        if unknown:
            raise ValueError(f"unknown creator tier fields: {sorted(unknown)}")
        key = (str(platform), str(account).strip().lower())
        with self._lock:
            self._conn.execute("INSERT OR IGNORE INTO creator_tiers (platform, account) VALUES (?, ?)", key)
            if fields:
                self._conn.execute(
                    f"UPDATE creator_tiers SET {', '.join(f'{k} = ?' for k in fields)} WHERE platform = ? AND account = ?",
                    (*fields.values(), *key))
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM creator_tiers WHERE platform = ? AND account = ?", key).fetchone()
        return dict(row)

    def drop_creator_tiers(self, before: float) -> int:
        """Forget the accounts neither looked up nor asked about since ``before``; returns how many."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM creator_tiers WHERE COALESCE(checked_at, asked_at, 0) < ?",
                                     (float(before),))
            self._conn.commit()
            return cur.rowcount

    # ── 加百应达人微信 (PRM_FRIEND_ADD, src/prm/friend_adds.py; CODEBASE_REFERENCE 功能 R) ─────

    def add_friend_add(self, *, state: str, now: Optional[float] = None, **fields) -> tuple[dict, bool]:
        """A new record in ``state`` (``fields``: ``FRIEND_ADD_FIELDS``; dicts and lists are stored as JSON).  With a
        ``message_id`` one 百应 message is one record: the one there is comes back.  Returns (record, made)."""
        now = time.time() if now is None else now
        values = _friend_add_values(fields)
        values.update(state=state, created_at=now, updated_at=now)
        names = sorted(values)
        with self._lock:
            cur = self._conn.execute(
                f"INSERT OR IGNORE INTO friend_adds ({', '.join(names)}) VALUES ({', '.join('?' * len(names))})",
                [values[n] for n in names])
            self._conn.commit()
            if cur.rowcount == 1:
                row = self._conn.execute("SELECT * FROM friend_adds WHERE id = ?", (cur.lastrowid,)).fetchone()
                return friend_add_view(dict(row)), True
            row = self._conn.execute("SELECT * FROM friend_adds WHERE conversation_id = ? AND message_id = ?",
                                     (values.get("conversation_id", ""), values.get("message_id", ""))).fetchone()
        return friend_add_view(dict(row)), False

    def friend_add(self, add_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM friend_adds WHERE id = ?", (int(add_id),)).fetchone()
        return friend_add_view(dict(row)) if row else None

    def friend_add_by_message(self, conversation_id: str, message_id: str) -> Optional[dict]:
        """The record of one 百应 message (None for none, or no message id)."""
        if not message_id:
            return None
        with self._lock:
            row = self._conn.execute("SELECT * FROM friend_adds WHERE conversation_id = ? AND message_id = ?",
                                     (conversation_id, message_id)).fetchone()
        return friend_add_view(dict(row)) if row else None

    def friend_adds(self, *, states: Optional[tuple] = None, aweme_id: Optional[str] = None,
                    conversation_id: Optional[str] = None, limit: Optional[int] = None) -> list[dict]:
        """The records, newest first: in these ``states``, of this 抖音号 (any case), made from this 百应 conversation."""
        sql, where, args = "SELECT * FROM friend_adds", [], []
        if states:
            where.append(f"state IN ({', '.join('?' * len(states))})")
            args += list(states)
        if aweme_id is not None:
            where.append("LOWER(aweme_id) = LOWER(?)")
            args.append(str(aweme_id))
        if conversation_id is not None:
            where.append("conversation_id = ?")
            args.append(str(conversation_id))
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY id DESC"
        if limit is not None:
            sql += " LIMIT ?"
            args.append(int(limit))
        with self._lock:
            rows = self._conn.execute(sql, args).fetchall()
        return [friend_add_view(dict(r)) for r in rows]

    def move_friend_add(self, add_id: int, from_states: tuple, to_state: str, now: Optional[float] = None,
                        **fields) -> bool:
        """Compare-and-set: the record goes to ``to_state`` (and ``fields`` are set) only if it is in one of
        ``from_states``; a double click or two threads move it once."""
        values = _friend_add_values(fields)
        values["updated_at"] = time.time() if now is None else now
        names = sorted(values)
        with self._lock:
            cur = self._conn.execute(
                f"UPDATE friend_adds SET state = ?{''.join(f', {n} = ?' for n in names)}"
                f" WHERE id = ? AND state IN ({', '.join('?' * len(from_states))})",
                (to_state, *[values[n] for n in names], int(add_id), *from_states))
            self._conn.commit()
            return cur.rowcount == 1

    def update_friend_add(self, add_id: int, now: Optional[float] = None, *, states: Optional[tuple] = None,
                          **fields) -> bool:
        """Set ``fields`` of a record (only while it is in ``states``, when given); True when it was changed."""
        values = _friend_add_values(fields)
        values["updated_at"] = time.time() if now is None else now
        names = sorted(values)
        sql = f"UPDATE friend_adds SET {', '.join(f'{n} = ?' for n in names)} WHERE id = ?"
        args = [*[values[n] for n in names], int(add_id)]
        if states:
            sql += f" AND state IN ({', '.join('?' * len(states))})"
            args += list(states)
        with self._lock:
            cur = self._conn.execute(sql, args)
            self._conn.commit()
            return cur.rowcount == 1

    def clear_friend_add_values(self, add_id: int, now: Optional[float] = None) -> bool:
        """Clear a record's full numbers (``masked`` stays); True when there was one to clear."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "UPDATE friend_adds SET wechat = '', phone = '', cleared_at = COALESCE(cleared_at, ?), updated_at = ?"
                " WHERE id = ? AND (wechat != '' OR phone != '')", (now, now, int(add_id)))
            self._conn.commit()
            return cur.rowcount == 1

    def delete_friend_adds(self, *, closed_before: float) -> int:
        """Forget the records that ended (``closed_at``) before ``closed_before``, their attempts too; how many."""
        with self._lock:
            ids = [r["id"] for r in self._conn.execute(
                "SELECT id FROM friend_adds WHERE closed_at IS NOT NULL AND closed_at < ?", (float(closed_before),))]
            if ids:
                marks = ", ".join("?" * len(ids))
                self._conn.execute(f"DELETE FROM friend_add_attempts WHERE add_id IN ({marks})", ids)
                self._conn.execute(f"DELETE FROM friend_adds WHERE id IN ({marks})", ids)
                self._conn.commit()
        return len(ids)

    def scrub_friend_adds(self, party_id: int, rewrite: Callable[[str], str], now: Optional[float] = None) -> int:
        """8.2 clean-up of a creator: her records' numbers are cleared (once more: linking cleared them already) and
        their nicknames rewritten (numbers masked), her 抖音 links' nicknames too; returns how many changed."""
        now = time.time() if now is None else now
        changed = 0
        with self._lock:
            for row in self._conn.execute("SELECT id, nickname, wechat, phone FROM friend_adds WHERE party_id = ?",
                                          (int(party_id),)).fetchall():
                nickname = rewrite(row["nickname"] or "")
                if nickname != row["nickname"] or row["wechat"] or row["phone"]:
                    self._conn.execute(
                        "UPDATE friend_adds SET nickname = ?, wechat = '', phone = '', cleared_at = COALESCE(cleared_at, ?),"
                        " updated_at = ? WHERE id = ?", (nickname, now, now, row["id"]))
                    changed += 1
            for row in self._conn.execute("SELECT platform, account, nickname FROM creator_links WHERE party_id = ?",
                                          (int(party_id),)).fetchall():
                nickname = rewrite(row["nickname"] or "")
                if nickname != row["nickname"]:
                    self._conn.execute("UPDATE creator_links SET nickname = ? WHERE party_id = ? AND platform = ?"
                                       " AND account = ?", (nickname, int(party_id), row["platform"], row["account"]))
                    changed += 1
            self._conn.commit()
        return changed

    def add_friend_attempt(self, add_id: int, *, by: str, kind: str, now: Optional[float] = None) -> int:
        """One add_friend call for a record (``by`` console / admin, ``kind`` wechat / phone); returns its id."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute("INSERT INTO friend_add_attempts (add_id, at, by, kind) VALUES (?, ?, ?, ?)",
                                     (int(add_id), now, str(by), str(kind)))
            self._conn.commit()
            return int(cur.lastrowid)

    def finish_friend_attempt(self, attempt_id: int, reason: str, now: Optional[float] = None) -> None:
        now = time.time() if now is None else now
        with self._lock:
            self._conn.execute("UPDATE friend_add_attempts SET reason = ?, finished_at = ? WHERE id = ?",
                               (str(reason), now, int(attempt_id)))
            self._conn.commit()

    def friend_attempts(self, *, since: Optional[float] = None, add_id: Optional[int] = None,
                        unfinished: bool = False) -> list[dict]:
        """The add_friend calls, newest first: made at ``since`` or later, of one record, or not finished."""
        sql, where, args = "SELECT * FROM friend_add_attempts", [], []
        if since is not None:
            where.append("at >= ?")
            args.append(float(since))
        if add_id is not None:
            where.append("add_id = ?")
            args.append(int(add_id))
        if unfinished:
            where.append("finished_at IS NULL")
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY at DESC, id DESC", args).fetchall()
        return [dict(r) for r in rows]

    def add_creator_link(self, party_id: int, account: str, *, platform: str = "dy", uid: str = "",
                         uid_source: str = "", nickname: str = "", source: str, add_id: Optional[int] = None,
                         now: Optional[float] = None, confirmed_by: str = "") -> bool:
        """Who a registered creator is on 抖音 / 小红书 (``platform`` dy / xhs; an operator or the admin confirmed it:
        ``confirmed_by``); the first link of an account stays.  True when it is new."""
        now = time.time() if now is None else now
        with self._lock:
            if self._conn.execute("SELECT 1 FROM creator_links WHERE party_id = ? AND platform = ? AND account = ?",
                                  (int(party_id), platform, str(account))).fetchone() is not None:
                return False                       # (the first link of an account stays; no number of the order used)
            cur = self._conn.execute(
                "INSERT OR IGNORE INTO creator_links (party_id, platform, account, uid, uid_source, nickname, source,"
                " add_id, created_at, confirmed_by, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (int(party_id), platform, str(account), str(uid or ""), str(uid_source or ""), str(nickname or ""),
                 str(source), add_id, now, str(confirmed_by or ""), self._next_seq()))
            self._conn.commit()
            return cur.rowcount == 1

    SEQ_KEY = "account_seq"

    def next_seq(self) -> int:
        """The store's own monotonic counter (第四次复查 2026-12-05, M4): which of a link, an answer about an account and a
        refusal of it came last, whatever this PC's clock said (it can be corrected backwards).  Never the same twice."""
        with self._lock:
            seq = self._next_seq()
            self._conn.commit()
            return seq

    def _next_seq(self) -> int:
        """(under ``_lock``, the caller commits) ``next_seq``."""
        row = self._conn.execute("SELECT value FROM prm_meta WHERE key = ?", (self.SEQ_KEY,)).fetchone()
        try:
            seq = int(row["value"]) + 1 if row is not None else 1
        except (TypeError, ValueError):
            seq = 1
        self._conn.execute("INSERT INTO prm_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET"
                           " value = excluded.value", (self.SEQ_KEY, str(seq)))
        return seq

    def confirm_photo(self, deal_id: int, code: str, packet_id: Optional[int], now: float) -> bool:
        """An operator's 「对过图了」 for ``code`` on the deal (PRM_DRAFT_CONTEXT); True when it was not confirmed yet."""
        with self._lock:
            cur = self._conn.execute(
                "INSERT OR IGNORE INTO photo_confirmations (deal_id, code, packet_id, at) VALUES (?, ?, ?, ?)",
                (int(deal_id), str(code), packet_id, float(now)))
            self._conn.commit()
            return cur.rowcount == 1

    def unconfirm_photo(self, deal_id: int, code: str) -> bool:
        """「撤销」 of a 「对过图了」; True when there was one."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM photo_confirmations WHERE deal_id = ? AND code = ?",
                                     (int(deal_id), str(code)))
            self._conn.commit()
            return cur.rowcount == 1

    def photo_confirmations(self, deal_id: int) -> list[dict]:
        """The codes confirmed for the deal, oldest first: ``[{"code", "packet_id", "at"}]``."""
        with self._lock:
            rows = self._conn.execute("SELECT code, packet_id, at FROM photo_confirmations WHERE deal_id = ? "
                                      "ORDER BY at, code", (int(deal_id),)).fetchall()
        return [dict(r) for r in rows]

    def creator_links(self, party_id: Optional[int] = None, *, account: Optional[str] = None) -> list[dict]:
        """The 抖音 links, oldest first: of one creator, or of one 抖音号 (any case)."""
        sql, where, args = "SELECT * FROM creator_links", [], []
        if party_id is not None:
            where.append("party_id = ?")
            args.append(int(party_id))
        if account is not None:
            where.append("LOWER(account) = LOWER(?)")
            args.append(str(account))
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY created_at, account", args).fetchall()
        return [dict(r) for r in rows]

    def delete_creator_link(self, party_id: int, account: str, platform: str = "dy") -> bool:
        """An operator says a link was wrong (取消关联); True when there was one."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM creator_links WHERE party_id = ? AND platform = ? AND account = ?",
                                     (int(party_id), platform, str(account)))
            self._conn.commit()
            return cur.rowcount == 1

    # ── 老板拉的群 (PRM_BOSS_GROUPS, src/prm/boss_groups.py) ──────────────────

    def add_boss_group(self, chat: str, *, name: str, found_at: float, state: str, members: list, boss: list,
                       why: str = "", made_at: Optional[float] = None, joined_at: Optional[float] = None,
                       now: Optional[float] = None, manual: bool = False) -> bool:
        """A group the scan found (``made_at``: its oldest line, when the backend knows it; ``joined_at``: WeChat's line
        that we were added, WeChat's clock), or one an operator linked by hand (``manual``, 接手任何合作群); a group kept
        already stays as it is.  True when it is new."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT OR IGNORE INTO boss_groups (chat, name, found_at, made_at, joined_at, state, members, boss, why,"
                " updated_at, manual) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (str(chat), str(name or ""), float(found_at), made_at, joined_at, str(state),
                 json.dumps(members or [], ensure_ascii=False), json.dumps(boss or [], ensure_ascii=False),
                 str(why or ""), now, int(bool(manual))))
            self._conn.commit()
            return cur.rowcount == 1

    def boss_group(self, chat: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM boss_groups WHERE chat = ?", (str(chat),)).fetchone()
        return boss_group_view(dict(row)) if row else None

    def boss_groups(self, states: tuple = (), *, deal_id: Optional[int] = None) -> list[dict]:
        """The groups kept, the newest found first: in these ``states`` (all when empty), of this deal (any when None)."""
        sql, where, args = "SELECT * FROM boss_groups", [], []
        if states:
            where.append(f"state IN ({', '.join('?' * len(states))})")
            args += list(states)
        if deal_id is not None:
            where.append("deal_id = ?")
            args.append(int(deal_id))
        if where:
            sql += " WHERE " + " AND ".join(where)
        with self._lock:
            rows = self._conn.execute(sql + " ORDER BY found_at DESC, chat", args).fetchall()
        return [boss_group_view(dict(r)) for r in rows]

    def update_boss_group(self, chat: str, now: Optional[float] = None, *, states: tuple = (), **fields) -> bool:
        """Set ``fields`` (``BOSS_GROUP_FIELDS``; the JSON ones as lists), only while the group is in one of ``states``
        when given (compare-and-set: of two clicks only one takes it).  True when it changed."""
        unknown = set(fields) - BOSS_GROUP_FIELDS
        if unknown:
            raise ValueError(f"not a boss_groups field: {sorted(unknown)}")
        for key in BOSS_GROUP_JSON:
            if key in fields:
                fields[key] = json.dumps(fields[key] or [], ensure_ascii=False)
        fields["updated_at"] = time.time() if now is None else now
        names = sorted(fields)
        sql = f"UPDATE boss_groups SET {', '.join(f'{n} = ?' for n in names)} WHERE chat = ?"
        args = [*[fields[n] for n in names], str(chat)]
        if states:
            sql += f" AND state IN ({', '.join('?' * len(states))})"
            args += list(states)
        with self._lock:
            cur = self._conn.execute(sql, args)
            self._conn.commit()
            return cur.rowcount == 1

    def note_boss_group_line(self, chat: str, at: float) -> None:
        """A line of the group was handled (``last_line_at`` never goes back: the watch starts there after a restart)."""
        with self._lock:
            self._conn.execute("UPDATE boss_groups SET last_line_at = MAX(COALESCE(last_line_at, 0), ?) WHERE chat = ?",
                               (float(at), str(chat)))
            self._conn.commit()

    def add_boss_group_line(self, chat: str, line: dict, keep: int) -> Optional[int]:
        """One of the boss's or the other members' lines for her next draft (``{"who", "at", "text"}``, masked), with the
        group's next number (``seq``, from ``line_seq``: never given twice): the newest ``keep`` by when they were
        written are kept.  A line written long ago and handed on late (the watch's catch-up) is kept like any other.
        Returns its number (None: no such group)."""
        with self._lock:
            row = self._conn.execute("SELECT lines, line_seq FROM boss_groups WHERE chat = ?", (str(chat),)).fetchone()
            if row is None:
                return None
            seq = int(row["line_seq"] or 0) + 1
            lines = [x for x in _loads(row["lines"], []) if isinstance(x, dict)] + [{**dict(line), "seq": seq}]
            lines = sorted(lines, key=lambda x: (float(x.get("at") or 0), _seq(x)))
            self._conn.execute("UPDATE boss_groups SET lines = ?, line_seq = ? WHERE chat = ?",
                               (json.dumps(lines[-int(keep):], ensure_ascii=False), seq, str(chat)))
            self._conn.commit()
            return seq

    def boss_group_replied(self, chat: str, seqs=None, now: Optional[float] = None) -> int:
        """We answered in the group: every kept line numbered up to the highest of ``seqs`` goes (the numbers the sent
        reply's job was told: the lines kept before those and not told, older ones, were before our reply too, second
        review 2026-10-31 F7; a line without a number, kept by an older version, counts as 0); None (an operator's own
        line there) every line kept now.  A line kept later stays, whenever it was written.  ``replied_at`` says when.
        Returns how many went."""
        now = time.time() if now is None else now
        with self._lock:
            row = self._conn.execute("SELECT lines, line_seq FROM boss_groups WHERE chat = ?", (str(chat),)).fetchone()
            if row is None:
                return 0
            lines = [x for x in _loads(row["lines"], []) if isinstance(x, dict)]
            if seqs is None:
                upto = int(row["line_seq"] or 0)
            else:
                upto = 0
                for n in seqs or ():
                    try:
                        upto = max(upto, int(n))
                    except (TypeError, ValueError):
                        continue
            kept = [x for x in lines if _seq(x) > upto]
            self._conn.execute("UPDATE boss_groups SET replied_at = ?, lines = ? WHERE chat = ?",
                               (now, json.dumps(kept, ensure_ascii=False), str(chat)))
            self._conn.commit()
            return len(lines) - len(kept)

    def delete_boss_groups(self, *, state: str, before: float) -> list[str]:
        """Drop the groups in ``state`` not changed since ``before``; returns their ids."""
        with self._lock:
            rows = self._conn.execute("SELECT chat FROM boss_groups WHERE state = ? AND updated_at < ?",
                                      (str(state), float(before))).fetchall()
            chats = [str(r["chat"]) for r in rows]
            self._conn.executemany("DELETE FROM boss_groups WHERE chat = ?", [(c,) for c in chats])
            self._conn.commit()
        return chats

    def scrub_boss_groups(self, deal_id: int, now: Optional[float] = None) -> int:
        """8.2 clean-up of a deal's groups: the names of their members and of the group (WeChat's name for it holds
        hers) and the lines kept go; the ids stay (the group stays hers).  Returns how many rows changed."""
        now = time.time() if now is None else now
        changed = 0
        with self._lock:
            rows = self._conn.execute("SELECT chat, name, members, boss, lines FROM boss_groups WHERE deal_id = ?",
                                      (int(deal_id),)).fetchall()
            for row in rows:
                members = [{"wxid": str(m.get("wxid") or ""), "name": ""}
                           for m in _loads(row["members"], []) if isinstance(m, dict)]
                new = (json.dumps(members, ensure_ascii=False), "[]")
                if row["name"] or new != (row["members"], row["lines"]):
                    self._conn.execute("UPDATE boss_groups SET name = '', members = ?, lines = ?, updated_at = ?"
                                       " WHERE chat = ?", (*new, now, row["chat"]))
                    changed += 1
            self._conn.commit()
        return changed

    def edit_event_details(self, deal_id: int, kind: str, edit: Callable[[dict], dict]) -> int:
        """Change the details of a deal's events of ``kind`` (8.2: the 专属链接 steps' prefix and UID, ``next_step``):
        ``edit(detail)`` gives the new ones (equal ones: unchanged).  Returns how many changed."""
        changed = 0
        with self._lock:
            rows = self._conn.execute("SELECT id, detail FROM deal_events WHERE deal_id = ? AND kind = ?",
                                      (int(deal_id), str(kind))).fetchall()
            for row in rows:
                detail = _loads(row["detail"], {})
                new = edit(dict(detail))
                if new != detail:
                    self._conn.execute("UPDATE deal_events SET detail = ? WHERE id = ?",
                                       (json.dumps(new, ensure_ascii=False), row["id"]))
                    changed += 1
            self._conn.commit()
        return changed

    def clear_event_keys(self, deal_id: int, kind: str, keys: tuple) -> int:
        """Take ``keys`` out of the details of a deal's events of ``kind`` (8.2: the group's name in 老板拉的群's record).
        Returns how many changed."""
        changed = 0
        with self._lock:
            rows = self._conn.execute("SELECT id, detail FROM deal_events WHERE deal_id = ? AND kind = ?",
                                      (int(deal_id), str(kind))).fetchall()
            for row in rows:
                detail = _loads(row["detail"], {})
                if any(k in detail for k in keys):
                    self._conn.execute("UPDATE deal_events SET detail = ? WHERE id = ?",
                                       (json.dumps({k: v for k, v in detail.items() if k not in keys},
                                                   ensure_ascii=False), row["id"]))
                    changed += 1
            self._conn.commit()
        return changed

    # ── 微信里审批草稿 (PRM_WECHAT_REVIEW, src/prm/wechat_review.py) ───────────

    def wechat_review_due(self, since: float = 0.0, limit: int = 200) -> list[dict]:
        """The drafts waiting for a person that were not told to the admin's chat yet, oldest first: pending since
        ``since`` or later (``created_at``: the drafts from before the switch was first on stay the console's), no
        ``wechat_reviews`` row, not a 百应 draft (an operator copies those into 百应).  Which of them go out by themselves
        (开场白自动发) is the caller's to see."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT p.* FROM action_packets p LEFT JOIN wechat_reviews w ON w.packet_id = p.id"
                " WHERE p.status = ? AND p.tool != ? AND w.packet_id IS NULL AND p.created_at >= ? ORDER BY p.id LIMIT ?",
                (PENDING, BUYIN_TOOL, float(since), int(limit))).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def wechat_review_backlog(self, before: float, limit: int = 500) -> list[dict]:
        """The drafts waiting for a person, never told, from before ``before``: the console counts them (they stay
        its own: the first switch-on does not flood the admin's chat)."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT p.* FROM action_packets p LEFT JOIN wechat_reviews w ON w.packet_id = p.id"
                " WHERE p.status = ? AND p.tool != ? AND w.packet_id IS NULL AND p.created_at < ? ORDER BY p.id LIMIT ?",
                (PENDING, BUYIN_TOOL, float(before), int(limit))).fetchall()
        return [packet_view(dict(r)) for r in rows]

    def add_wechat_review(self, packet_id: int, deal_id: int, now: Optional[float] = None, *,
                          state: str = "notified", preview: str = "", pictures_ok: int = 1, seen: str = "",
                          shown: str = "", hats: str = "") -> bool:
        """A draft is (being) told to the admin's chat: its row in ``state`` (``telling`` before the send), with the
        fingerprint of the preview a platform draft's notification shows, whether every picture it is to be looked
        at with reached the chat (``pictures_ok``: 1 yes or none, 0 one cannot or did not, 2 still going), what the
        notification saw of its attention (``seen``) and of its preview (``shown``), and the held hats it numbered
        (``hats``, JSON); True when it had no row before."""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT OR IGNORE INTO wechat_reviews (packet_id, deal_id, state, notified_at, preview, pictures_ok,"
                " seen, shown, hats, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (int(packet_id), int(deal_id), str(state), now, str(preview or ""), int(pictures_ok),
                 str(seen or ""), str(shown or ""), str(hats or ""), now))
            self._conn.commit()
            return cur.rowcount == 1

    def drop_wechat_review(self, packet_id: int, states: tuple) -> bool:
        """Forget a draft's row while it is in one of ``states`` (``telling``: its send did not go out, it is told again
        later); True when it went."""
        with self._lock:
            cur = self._conn.execute(
                f"DELETE FROM wechat_reviews WHERE packet_id = ? AND state IN ({', '.join('?' * len(states))})",
                (int(packet_id), *states))
            self._conn.commit()
            return cur.rowcount == 1

    def wechat_review(self, packet_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM wechat_reviews WHERE packet_id = ?", (int(packet_id),)).fetchone()
        return dict(row) if row else None

    def wechat_reviews_open(self) -> list[dict]:
        """The drafts told to the admin that still wait for the answer there (their packet pending, nothing decided in
        WeChat; a ``telling`` one may have gone out), oldest first; each row with its packet's ``party_id``,
        ``chat_id`` and ``tool``."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT w.*, p.party_id AS party_id, p.chat_id AS chat_id, p.tool AS tool FROM wechat_reviews w"
                " JOIN action_packets p ON p.id = w.packet_id WHERE p.status = ?"
                " AND w.state IN ('telling', 'notified', 'proposed') ORDER BY w.packet_id", (PENDING,)).fetchall()
        return [dict(r) for r in rows]

    def wechat_reviews_platform(self, since: float, limit: int = 20) -> list[dict]:
        """The told drafts with a platform action (not a plain reply, not a 百应 draft) that still wait or run on the
        Mac, or were told, answered in WeChat, decided or ended at ``since`` or later (the later of ``decided_at`` and
        ``sent_at``: one approved long ago whose result came now counts), for a question about 执行 in WeChat: what
        became of them.  The ones running first, then the decided or ended ones (the latest first), then the waiting
        ones (the newest first); each row with its packet's ``party_id`` and ``tool``."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT w.*, p.party_id AS party_id, p.tool AS tool FROM wechat_reviews w"
                " JOIN action_packets p ON p.id = w.packet_id WHERE p.tool NOT IN (?, ?)"
                " AND (p.status IN (?, ?) OR w.notified_at >= ? OR COALESCE(w.answered_at, 0) >= ?"
                " OR MAX(COALESCE(p.decided_at, 0), COALESCE(p.sent_at, 0)) >= ?)"
                " ORDER BY CASE p.status WHEN ? THEN 0 WHEN ? THEN 2 ELSE 1 END,"
                " MAX(COALESCE(p.decided_at, 0), COALESCE(p.sent_at, 0)) DESC, w.packet_id DESC LIMIT ?",
                (MESSAGE_TOOL, BUYIN_TOOL, PENDING, EXECUTING, float(since), float(since), float(since), EXECUTING,
                 PENDING, int(limit))).fetchall()
        return [dict(r) for r in rows]

    def wechat_reviews_unsure(self) -> list[dict]:
        """The rows left ``telling`` whose draft still waits: their notification may or may not have gone out (a stop, a
        database error after the send); never sent again, the console says so."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT w.* FROM wechat_reviews w JOIN action_packets p ON p.id = w.packet_id"
                " WHERE w.state = 'telling' AND p.status = ? ORDER BY w.packet_id", (PENDING,)).fetchall()
        return [dict(r) for r in rows]

    def wechat_reviews_closed_since(self, since: float, but: int) -> list[int]:
        """The told drafts (but ``but``) that stopped waiting at ``since`` or later (decided in the console, out of date,
        dropped: their ``decided_at``, else ``sent_at``), never one the admin decided in WeChat (``answered``: the admin
        knows of that one): a bare answer then may have meant one of them."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT w.packet_id FROM wechat_reviews w JOIN action_packets p ON p.id = w.packet_id"
                " WHERE w.packet_id != ? AND w.state != 'answered' AND p.status != ?"
                " AND COALESCE(p.decided_at, p.sent_at, 0) >= ?",
                (int(but), PENDING, float(since))).fetchall()
        return [int(r["packet_id"]) for r in rows]

    def set_wechat_review(self, packet_id: int, states: tuple = (), now: Optional[float] = None, **fields) -> bool:
        """Compare-and-set: the row's ``fields`` (state, notified_at, proposed, proposed_at, decision, answered_at,
        told_at, late_told_at, pictures_ok, pictures_sent, waited; and a fresh notice's notice, seen, preview, shown,
        hats) change only while it is in one of ``states`` (any state when empty); True when it changed."""
        allowed = {"state", "notified_at", "proposed", "proposed_at", "decision", "answered_at", "told_at", "late_told_at",
                   "pictures_ok", "pictures_sent", "notice", "seen", "preview", "shown", "hats", "waited"}
        unknown = set(fields) - allowed
        if unknown:
            raise ValueError(f"not a wechat_reviews field: {sorted(unknown)}")
        fields["updated_at"] = time.time() if now is None else now
        names = sorted(fields)
        where = f" AND state IN ({', '.join('?' * len(states))})" if states else ""
        with self._lock:
            cur = self._conn.execute(
                f"UPDATE wechat_reviews SET {', '.join(f'{n} = ?' for n in names)} WHERE packet_id = ?{where}",
                (*[fields[n] for n in names], int(packet_id), *states))
            self._conn.commit()
            return cur.rowcount == 1

    def wechat_reviews_to_tell(self) -> list[dict]:
        """The decisions taken in WeChat whose outcome the admin was not told yet, oldest first: (``told_at`` empty) a send
        or edit whose draft failed, an execution whose draft ended (sent, failed, dropped); (``late_told_at`` empty) an
        execution told already whose result came late (the bot had given up: ``execution.late``).  Each row with its
        packet's ``party_id``, ``chat_id``, ``status``, ``outcome``, ``error``, ``tool`` and ``platform``."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT w.*, p.party_id AS party_id, p.chat_id AS chat_id, p.status AS status, p.outcome AS outcome,"
                " p.error AS error, p.tool AS tool, p.platform AS platform FROM wechat_reviews w"
                " JOIN action_packets p ON p.id = w.packet_id WHERE w.state = 'answered' AND ("
                "(w.told_at IS NULL AND ((w.decision IN ('send', 'edit') AND p.status = ?)"
                " OR (w.decision = 'execute' AND p.status IN (?, ?, ?))))"
                " OR (w.told_at IS NOT NULL AND w.late_told_at IS NULL AND w.decision = 'execute' AND p.status = ?"
                " AND p.platform LIKE '%\"late\": true%')) ORDER BY w.packet_id",
                (FAILED, SENT, FAILED, DROPPED, FAILED)).fetchall()
        return [dict(r) for r in rows]

    def wechat_review_states(self, packet_ids) -> dict[int, dict]:
        """``{packet id: {"notified_at", "preview", "pictures_ok", "hats"}}`` of these packets' rows (the console's
        「已发到微信」 and what can be done from WeChat: ``snapshot``)."""
        ids = [int(i) for i in packet_ids]
        if not ids:
            return {}
        with self._lock:
            rows = self._conn.execute(
                "SELECT packet_id, notified_at, preview, pictures_ok, hats FROM wechat_reviews"
                f" WHERE packet_id IN ({', '.join('?' * len(ids))})", ids).fetchall()
        return {int(r["packet_id"]): {"notified_at": float(r["notified_at"]), "preview": str(r["preview"] or ""),
                                      "pictures_ok": int(r["pictures_ok"]) == 1, "hats": str(r["hats"] or "")}
                for r in rows}

    def purge_wechat_reviews(self, deal_id: int, rewrite: Callable[[str], str], now: Optional[float] = None) -> int:
        """8.2 clean-up of a deal (``PrmService.purge``): the rows of its drafts that no longer wait go, with what the
        admin wrote for them; a waiting one stays (told once: never told again), its proposed edit cut by ``rewrite``.
        Returns how many rows went or changed."""
        now = time.time() if now is None else now
        with self._lock:
            rows = self._conn.execute(
                "SELECT w.packet_id, w.proposed, p.status AS status FROM wechat_reviews w"
                " LEFT JOIN action_packets p ON p.id = w.packet_id WHERE w.deal_id = ?", (int(deal_id),)).fetchall()
            gone = [r["packet_id"] for r in rows if r["status"] != PENDING]
            changed = 0
            if gone:
                self._conn.execute(f"DELETE FROM wechat_reviews WHERE packet_id IN ({', '.join('?' * len(gone))})",
                                   gone)
            for row in rows:
                if row["status"] == PENDING and row["proposed"]:
                    cut = rewrite(row["proposed"])
                    if cut != row["proposed"]:
                        self._conn.execute("UPDATE wechat_reviews SET proposed = ?, updated_at = ? WHERE packet_id = ?",
                                           (cut, now, row["packet_id"]))
                        changed += 1
            self._conn.commit()
        return len(gone) + changed

    # ── 图片台账 (src/prm/picture_ledger.py, 2026-12-08) ───────────────────────────────────────────────────────────

    PICTURE_ATTEMPTS_KEPT = 80              # a row's attempts: the first and the newest of them

    @staticmethod
    def _picture_view(row) -> dict:
        out = dict(row)
        out["attempts"] = [a for a in _loads(row["attempts"], []) if isinstance(a, dict)]
        out["need"] = [n for n in str(row["need"] or "").split(",") if n]
        return out

    def picture_note(self, chat_id: str, message_id: str, place: str = "", *, step: Optional[str], out: str,
                     why: str = "", now: Optional[float] = None, need: str = "", written: Optional[float] = None,
                     stem: str = "", file: Optional[dict] = None, merge: bool = True, create: bool = True,
                     first_step: str = "first", later_step: str = "look", fold_into: tuple = ()) -> str:
        """One look or step at a picture of the ledger, in one statement's time under the store's lock: its row made
        when it has none (``create``; ``first_at`` now, ``step`` None is ``first_step`` then, else ``later_step``),
        ``need`` added to what needed it, ``written`` / ``stem`` kept when not known yet, the attempt appended (``merge``: a
        run of the same step, outcome and reason is one entry, ``n`` and ``last``), and with ``file`` (``{"mtime",
        "ctime"}``: the full file found) its arrival when none was written yet.  ``fold_into``: a found file whose last
        attempt is one of these steps with the same outcome and no reason here is that attempt (its file known now, its
        step the arrival's: PictureOpening's wait, fix round 2026-12-08).  The step written ("" when nothing was: no row
        and ``create`` False)."""
        now = time.time() if now is None else float(now)
        key = (str(chat_id), str(message_id), str(place or ""))
        with self._lock:
            row = self._conn.execute("SELECT * FROM picture_ledger WHERE chat_id = ? AND message_id = ? AND place = ?",
                                     key).fetchone()
            if row is None:
                if not create:
                    return ""
                step = step or first_step
                self._conn.execute(
                    "INSERT INTO picture_ledger (chat_id, message_id, place, kind, first_at, updated_at)"
                    " VALUES (?, ?, ?, ?, ?, ?)", (*key, "record" if key[2] else "message", round(now, 1), now))
                row = self._conn.execute("SELECT * FROM picture_ledger WHERE chat_id = ? AND message_id = ? AND place = ?",
                                         key).fetchone()
            else:
                step = step or later_step
            attempts = [a for a in _loads(row["attempts"], []) if isinstance(a, dict)]
            at = round(now, 1)
            last = attempts[-1] if attempts else None
            if (file is not None and last is not None and not why and last.get("out") == out
                    and last.get("step") in fold_into):
                step = str(last["step"])               # (the attempt that brought it, its file known now)
            same = last is not None and last.get("step") == step and last.get("out") == out
            if same and merge and last.get("why", "") == why:
                last["n"] = int(last.get("n") or 1) + 1
                last["last"] = at
            elif not (same and not merge and not why):
                # (a look right after a window step that wrote its own outcome already, with no reason of its own: the
                # same attempt, only its file known now)
                attempts.append({"at": at, "step": step, "out": out, **({"why": why} if why else {})})
            if len(attempts) > self.PICTURE_ATTEMPTS_KEPT:
                attempts = attempts[:1] + attempts[-(self.PICTURE_ATTEMPTS_KEPT - 1):]
            needs = [n for n in str(row["need"] or "").split(",") if n]
            for n in str(need or "").split(","):
                if n and n not in needs:
                    needs.append(n)
            fields = {"attempts": json.dumps(attempts, ensure_ascii=False, separators=(",", ":")),
                      "need": ",".join(needs), "updated_at": now}
            if row["written_at"] is None and written:
                fields["written_at"] = float(written)
            if not row["stem"] and stem:
                fields["stem"] = str(stem)
            if file is not None and row["found_at"] is None:
                fields.update(found_at=at, found_step=step, file_mtime=file.get("mtime"), file_ctime=file.get("ctime"))
            names = list(fields)
            self._conn.execute(f"UPDATE picture_ledger SET {', '.join(n + ' = ?' for n in names)} WHERE id = ?",
                               (*[fields[n] for n in names], row["id"]))
            self._conn.commit()
        return step

    def picture_rows(self, chat_id: str, message_id: str, *, open_only: bool = False) -> list:
        """The ledger's rows of a message (a record: one a picture), ``open_only``: those whose file was not found yet."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM picture_ledger WHERE chat_id = ? AND message_id = ?"
                + (" AND found_at IS NULL" if open_only else "") + " ORDER BY place", (str(chat_id), str(message_id))
            ).fetchall()
        return [self._picture_view(r) for r in rows]

    def picture_ledger(self, since: float = 0.0) -> list:
        """Every row of the ledger first looked at since ``since``, oldest first (tests; tools/report/picture_review.py
        reads the table itself)."""
        with self._lock:
            rows = self._conn.execute("SELECT * FROM picture_ledger WHERE first_at >= ? ORDER BY first_at, id",
                                      (float(since),)).fetchall()
        return [self._picture_view(r) for r in rows]

    def picture_found(self, chat_id: str, message_id: str, place: str = "") -> bool:
        """Has the ledger the full file of this picture found?"""
        with self._lock:
            row = self._conn.execute("SELECT found_at FROM picture_ledger WHERE chat_id = ? AND message_id = ?"
                                     " AND place = ?", (str(chat_id), str(message_id), str(place or ""))).fetchone()
        return row is not None and row["found_at"] is not None

    def delete_picture_ledger(self, before: float) -> int:
        """Forget the pictures first looked at before ``before``; returns how many."""
        with self._lock:
            cur = self._conn.execute("DELETE FROM picture_ledger WHERE first_at < ?", (float(before),))
            self._conn.commit()
            return cur.rowcount
