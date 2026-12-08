"""合作单挂在群上 (PRM_GROUP_ANCHOR, 2026-12-02; the owner: 「合作单跟着达人走，不跟着微信联系人走」): the one test of a
party's wxid that is no WeChat id.

A party is the creator, not a contact.  Its ``wxid`` is her own WeChat id, or an anchor (``anchor_of``): ANCHOR and the
group's chat id without 「@chatroom」, standing for "the creator of this group" in a group where nobody is known to be
her (src/prm/boss_groups.py ``_anchor_one``, ``_all_group``).  No WeChat id has a colon and an anchor never ends with
「@chatroom」 (every test of "is this a group" stays right); one group gives one anchor, the same one each time (a group
taken again finds its party again).  ``is_anchor`` is the one test everything asks.

``made_up`` says yes to an anchor and to the placeholder 老板私聊交代的事 registers a creator with (src/prm/boss_dm.py
``PLACEHOLDER``, 「bossdm:」): wxids no chat, contact or member has.  Nothing is ever sent, searched, watched, read or
looked up in WeChat under one (PrmService ``group_only``: whatever the bot starts goes to her group or nowhere; the
backend never reads such a "private chat"; 「拉三方群」, the 达人资料卡's back-fill, 加微信's 「是她」 and the readers of a
chat's last lines refuse it).  An anchor becomes a member's real wxid the way a placeholder does (``PrmStore
.set_party_wxid``: BossGroups ``rehook``, ``boss_dm.adopt``): the same party, 称呼, deal, record and card go on."""

from __future__ import annotations

from .boss_dm import is_placeholder

ANCHOR = "anchor:"
GROUP_SUFFIX = "@chatroom"


def anchor_of(chat) -> str:
    """The anchor of a group (its chat id ends with 「@chatroom」), "" for anything else."""
    chat = str(chat or "").strip()
    if not chat.endswith(GROUP_SUFFIX) or len(chat) == len(GROUP_SUFFIX):
        return ""
    return ANCHOR + chat[:-len(GROUP_SUFFIX)]


def is_anchor(wxid) -> bool:
    """Is this party's wxid an anchor (the deal hangs on a group, no person)?"""
    return str(wxid or "").startswith(ANCHOR)


def anchor_chat(wxid) -> str:
    """The group an anchor stands for ("" when ``wxid`` is none)."""
    return str(wxid)[len(ANCHOR):] + GROUP_SUFFIX if is_anchor(wxid) and len(str(wxid)) > len(ANCHOR) else ""


def made_up(wxid) -> bool:
    """Is this wxid no WeChat id at all: an anchor, or 老板私聊交代的事's placeholder?"""
    return is_anchor(wxid) or is_placeholder(wxid)
