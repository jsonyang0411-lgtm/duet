"""What a WeChat message becomes in an edge event (edge-protocol.md 4.2): the ``text``, the
``quote`` of a reply, the line of a system notice.

Works on the standardized messages of the Windows backend (wcdb_backend._standardize):
``msg_type``, ``msg_subtype`` (an appmsg's kind from the high 32 bits of WeChat 4's
``local_type``), ``content`` (voice already as ``[语音] …``), ``file_name``, the ``quoted_*``
fields of a reply, and ``special`` (the title of a link, a mini program, a card, a location, and
a link's ``url`` when the backend gives one; the line of a system message; what a forwarded 聊天记录
holds, ``record``: src/wechat/chat_record.py, its line ``record_line``).  Nothing is dropped:
an unknown type is still a line.  The PRM copilot writes its draft jobs' lines with this too
(src/prm/service.py ``message_text``), so both deployments tell the Mac the same.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from typing import Optional

from . import profile_links

# appmsg (type 49) kinds that are neither a file (6) nor a reply (57)
APPMSG_LABELS = {
    "1": "消息", "3": "音乐", "4": "链接", "5": "链接", "8": "表情", "19": "聊天记录", "24": "笔记",
    "33": "小程序", "36": "小程序", "51": "视频号", "63": "直播", "2000": "转账", "2001": "红包",
}
_NO_TITLE = {"2000", "2001", "8"}             # 转账 / 红包 / 表情: the title says nothing useful
LINK_KINDS = ("4", "5")                       # a shared link: a creator's profile one is told as such (``profile_of``)
MINI_KINDS = ("33", "36")                     # a mini program card: a 小红书 profile one too (``profile_of``, 2026-12-02)
_QUOTE_PREFIX = re.compile(r"^\s*wxid_[a-zA-Z0-9]+:\s*")
SYSTEM_TYPE = 10000
SYSTEM_TYPES = (SYSTEM_TYPE, 10002)          # WeChat's own lines (10002: the sysmsg XML of older versions)
RECALL_MARK = "撤回了一条消息"
APPMSG_TYPE = 49
# 拍一拍: an appmsg of kind 62.  WeChat 4 writes it with local_type (62 << 32) | 49 = 266287972401
# (Windows, 4.1.15, 2026-10-28) and <type>62</type> in its XML; the backend keeps 49 as msg_type and
# the high 32 bits as msg_subtype.  Only this kind is WeChat's line: a reply (57), a link (5), a file
# (6), a transfer (2000) … carry their kind in the high bits too and are someone's message.
PAT_SUBTYPE = 62
PAT_LINE = "[拍一拍]"                          # its line when the XML gave no title
# A forwarded 聊天记录 (appmsg kind 19) whose XML the backend could read (``special.record``, src/wechat/chat_record.py):
# one line of what is in it, 「[聊天记录：标题] 小美：想要白色；老板：好的」, always starting with RECORD_PREFIX (it is never
# a command, a cc request or anyone's plain words), at most RECORD_CHARS.
RECORD_KIND = "19"
RECORD_PREFIX = "[聊天记录"
RECORD_CHARS = 1000
_RECORD_SEP = "；"


def msg_type_of(msg: dict) -> int:
    try:
        return int(msg.get("msg_type", 1) or 1)
    except (TypeError, ValueError):
        return 1


def is_reply(msg: dict) -> bool:
    return bool(str(msg.get("quoted_content") or "").strip() or str(msg.get("quoted_server_id") or "").strip())


def is_pat(msg: dict) -> bool:
    """拍一拍, whoever patted whom: an appmsg (49) of kind 62, by the high 32 bits of ``local_type``
    (``msg_subtype``) or by the XML's ``<type>`` (``special.type``)."""
    if msg_type_of(msg) != APPMSG_TYPE:
        return False
    try:
        if int(msg.get("msg_subtype") or 0) == PAT_SUBTYPE:
            return True
    except (TypeError, ValueError):
        pass
    special = msg.get("special") if isinstance(msg.get("special"), dict) else {}
    return str(special.get("type") or "").strip() == str(PAT_SUBTYPE)


def is_notice(msg: dict) -> bool:
    """One of WeChat's own lines in the chat (a recall, 拍一拍, a red packet notice …): nobody's words."""
    return msg_type_of(msg) in SYSTEM_TYPES or is_pat(msg)


def recall_by(text: str) -> str:
    """Who took a message back, by WeChat's line: "us" (「你撤回了一条消息」), "them" (「"小美" 撤回了
    一条消息」, 「对方撤回了一条消息」), or "" when the line is no recall."""
    line = " ".join(str(text or "").split())
    if RECALL_MARK not in line:
        return ""
    return "us" if line.startswith("你") else "them"


def _title(msg: dict) -> str:
    special = msg.get("special") if isinstance(msg.get("special"), dict) else {}
    return " ".join(str(special.get("title") or "").split())[:120]


def _url(msg: dict) -> str:
    """The web address of a link (``special.url``, http or https only), or ""."""
    special = msg.get("special") if isinstance(msg.get("special"), dict) else {}
    url = "".join(str(special.get("url") or "").split())
    return url[:500] if url.lower().startswith(("http://", "https://")) else ""


def profile_of(msg: dict) -> Optional[dict]:
    """A plain shared link (an appmsg of kind LINK_KINDS) that is a creator's profile link of 小红书 or 抖音
    (src/edge/profile_links.py ``classify``: by ``special.url``): its platform, title and a 小红书 user id; a 小红书
    mini program card (MINI_KINDS) that is a creator's profile (``profile_links.mini_card``: by ``special.card``, its
    names and page path, 2026-12-02): the same and ``mini``; None for any other message."""
    if msg_type_of(msg) != APPMSG_TYPE or str(msg.get("file_name") or "").strip() or is_reply(msg):
        return None
    special = msg.get("special") if isinstance(msg.get("special"), dict) else {}
    kind = str(special.get("type") or "")
    if kind in MINI_KINDS:
        return profile_links.mini_card(special.get("card"), _url(msg), _title(msg))
    if kind not in LINK_KINDS:
        return None
    return profile_links.classify(_url(msg), _title(msg))


def record_of(msg: dict) -> Optional[dict]:
    """The contents of a forwarded 聊天记录 (``special.record`` of an appmsg of kind RECORD_KIND), or None."""
    if msg_type_of(msg) != APPMSG_TYPE or str(msg.get("file_name") or "").strip() or is_reply(msg):
        return None
    special = msg.get("special") if isinstance(msg.get("special"), dict) else {}
    record = special.get("record")
    if str(special.get("type") or "") != RECORD_KIND or not isinstance(record, dict):
        return None
    items = record.get("items")
    return record if isinstance(items, list) and any(isinstance(i, dict) for i in items) else None


def record_line(record: dict) -> str:
    """A forwarded 聊天记录 as one line: 「[聊天记录：<title>] 名字：话；名字：[图片]…」 (no title: 「[聊天记录] …」; an item
    without a name: its words alone), each run of white space one space; cut to RECORD_CHARS with 「…」 and, when not
    every message is in it, how many it holds (「（共 N 条）」; only the preview was readable: 「（只读到前几条）」).  ""
    for a record with nothing to tell."""
    items = [i for i in record.get("items") or [] if isinstance(i, dict)]
    said = []
    for item in items:
        name = " ".join(str(item.get("name") or "").split())
        words = " ".join(str(item.get("text") or "").split()) or "[消息]"
        said.append(f"{name}：{words}" if name else words)
    if not said:
        return ""
    title = " ".join(str(record.get("title") or "").split())
    head = f"{RECORD_PREFIX}：{title}]" if title else f"{RECORD_PREFIX}]"
    try:
        count = int(record.get("count") or 0)
    except (TypeError, ValueError):
        count = 0
    tail = "（只读到前几条）" if record.get("partial") else (f"（共 {count} 条）" if count > len(said) else "")
    line = f"{head} {_RECORD_SEP.join(said)}"
    if len(line) + len(tail) > RECORD_CHARS:
        if not tail and count > 1:
            tail = f"（共 {count} 条）"
        line = line[:RECORD_CHARS - len(tail) - 1].rstrip() + "…"
    return line + tail


def message_text(msg: dict) -> str:
    """The line of a creator's (or an operator's) message; WeChat's own line (``is_notice``) is
    its notice text.  A forwarded 聊天记录 whose XML was read: what is in it (``record_line``)."""
    msg_type = msg_type_of(msg)
    content = _QUOTE_PREFIX.sub("", str(msg.get("content", "") or "")).strip()
    if is_notice(msg):
        return notice_text(msg)
    if is_reply(msg):
        return content or "[引用消息]"
    if msg_type == 1:
        return content or "[消息]"
    if msg_type == 3:
        return "[图片]"
    if msg_type == 34:
        heard = content[len("[语音]"):].strip() if content.startswith("[语音]") else ""
        return f"[语音] {heard}" if heard else "[语音]（没转出文字）"
    if msg_type == 43:
        return "[视频]"
    if msg_type == 47:
        return "[表情]"
    if msg_type == 42:
        return f"[名片] {_title(msg)}".strip()
    if msg_type == 48:
        return f"[位置] {_title(msg)}".strip()
    if msg_type == 49:
        name = str(msg.get("file_name") or "").strip()
        if name:
            return f"[文件] {name}"
        record = record_of(msg)
        if record is not None and record_line(record):
            return record_line(record)
        special = msg.get("special") if isinstance(msg.get("special"), dict) else {}
        kind = str(special.get("type") or "")
        label = APPMSG_LABELS.get(kind, "消息")
        if kind in _NO_TITLE:
            return f"[{label}]"
        profile = profile_of(msg)
        if profile is not None:             # (a creator's profile link: its platform and title, never its address)
            return profile_links.line(profile)
        return " ".join(t for t in (f"[{label}]", _title(msg), _url(msg)) if t)
    return content if content and not content.startswith("[消息类型") else f"[消息类型:{msg_type}]"


def notice_text(msg: dict) -> str:
    """The line of a system message in the chat (「对方撤回了一条消息」, 「"小美" 拍了拍我」)."""
    title = _title(msg)
    if title:
        return title
    if is_pat(msg):
        return PAT_LINE
    content = re.sub(r"<[^>]+>", " ", str(msg.get("content", "") or ""))
    content = " ".join(content.split())
    return content if content and not content.startswith("[消息类型") else "[系统消息]"


# What a reply quotes (起草时带上最近的聊天, PRM_DRAFT_RECENT_CHAT, 2026-11-20): the backend's ``quoted_type`` (WeChat's
# ``<refermsg><type>`` of the quoted line) says its kind; an app message's (49) kind is its XML's ``<appmsg><type>``.
# Without a type (the Mac's edge side: Windows' event carries the words only) a quoted picture, file … is known by its
# XML.  ``quote_parts`` gives the kind and, for words or a titled thing, what it says.
QUOTE_TYPES = {"1": "text", "3": "image", "34": "voice", "43": "video", "47": "sticker", "42": "card", "48": "location"}
QUOTE_APPMSG_TYPES = {"6": "file", "4": "link", "5": "link", "33": "link", "36": "link", "19": "record", "57": "text"}
_QUOTE_XML_TAGS = (("img", "image"), ("voicemsg", "voice"), ("videomsg", "video"), ("emoji", "sticker"),
                   ("location", "location"))


def quote_parts(msg: dict) -> tuple[str, str]:
    """``(kind, words)`` of what a reply quotes: kind text | image | voice | video | sticker | card | location | file |
    link | record | message (an app message of another kind, or XML that cannot be read), words the quoted text (each
    run of white space one space; a group line's 「wxid_…:」 before it taken off) or a file's, link's or 聊天记录's title
    ("" for the rest).  ``("", "")`` for a message that is no reply (``is_reply``)."""
    if not is_reply(msg):
        return "", ""
    raw = _QUOTE_PREFIX.sub("", str(msg.get("quoted_content") or "")).strip()
    typed = str(msg.get("quoted_type") or "").strip()
    if typed == "1" or (not typed and not raw.startswith("<")):
        return "text", " ".join(raw.split())
    if typed in QUOTE_TYPES:
        return QUOTE_TYPES[typed], ""
    try:
        root = ET.fromstring(raw[raw.find("<"):]) if "<" in raw else None
    except ET.ParseError:
        root = None
    if root is None:                             # (no type and no XML after all: words that start with 「<」)
        return ("message", "") if typed else ("text", " ".join(raw.split()))
    appmsg = root if root.tag == "appmsg" else root.find("appmsg")
    if appmsg is not None:
        kind = QUOTE_APPMSG_TYPES.get(str(appmsg.findtext("type") or "").strip(), "message")
        title = " ".join(str(appmsg.findtext("title") or "").split())
        return kind, title if kind != "message" else ""
    for tag, kind in _QUOTE_XML_TAGS:
        if root.tag == tag or root.find(tag) is not None:
            return kind, ""
    return "message", ""


def quote_sender(msg: dict) -> str:
    """Who wrote the line a reply quotes, as WeChat wrote it (a wxid, or ""): ``<refermsg><chatusr>``, else its
    ``<fromusr>`` when that is a person (in a group it is the group)."""
    sender = str(msg.get("quoted_sender_id") or "").strip()
    if sender:
        return sender
    usr = str(msg.get("quoted_from_usr") or "").strip()
    return "" if usr.endswith("@chatroom") else usr


def quote_of(msg: dict, own_wxid: str, chat_id: str) -> Optional[dict]:
    """``{"text", "from", "server_id"}`` of a reply, ``from`` = us / creator / other; None otherwise."""
    if not is_reply(msg):
        return None
    sender = str(msg.get("quoted_sender_id") or "").strip()
    if own_wxid and sender and (sender == own_wxid or own_wxid.startswith(sender) or sender.startswith(own_wxid)):
        whose = "us"
    elif sender and sender == chat_id:
        whose = "creator"
    else:
        whose = "other"
    return {"text": str(msg.get("quoted_content") or "").strip(), "from": whose,
            "server_id": str(msg.get("quoted_server_id") or "").strip()}


def normalized(text: str) -> str:
    """Text as compared for the read-back: runs of white space are one space."""
    return " ".join(str(text or "").split())
