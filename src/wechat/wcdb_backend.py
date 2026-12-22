"""
WCDB Native Backend — zero external dependencies.

Reads WeChat messages directly from the encrypted WCDB database via
patched wcdb_api.dll (ctypes).  Uses WeChatWindowController for sending.

WCDB native access — reads encrypted database in-process, no external dependencies.

Fallback (``OCR_FALLBACK=on``): while the database cannot be opened or read, the open
chat is read from a screenshot of the WeChat window (src/wechat/ocr); sending is unchanged.
"""
import concurrent.futures
import hashlib
import json
import logging
import os
import re
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Optional

from ..edge import profile_links
from ..edge import text as edge_text
from . import cards, chat_record
from .base import AbstractWeChatBackend, MessageCallback
from .burst import MessageBurstBuffer
from .wcdb_client import WcdbCallError, WcdbNativeClient
from .quiet_send import QuietSendSettings
from .send_confirm import SEND_CONFIRM_RESENDS, SEND_CONFIRM_SEC, Pending, SendConfirm
from .window_controller import SendRefused, WeChatWindowController
from .helpers import DedupSet, format_nontext_content, normalize_msg_type
from src.pii import mask_pii
from src.wechat.media import IMAGE_MSG_TYPES, find_existing_media_path_from_message, packed_names
from ..relay.service import MAX_AGE_SEC
from ..send.bubbles import get_sender
from ..send.queue import SendQueue

logger = logging.getLogger(__name__)

DEFAULT_POLL_SEC = 1.0
# Message ids remembered per chat (a read shows the last 50).  One set per chat: a busy group
# never pushes a quiet chat's history out of it (which would hand that history on again).
CHAT_KNOWN_SIZE = 500
# PRM_CATCHUP_HOURS: how many of a registered creator's latest messages are read back on
# startup and after a re-initialisation, to find the ones the bot never handled.
CATCHUP_READ = 200
# 读聊天 (CLAUDE_RELAY_READ_CHATS, src/relay/peek.py): a peek reads a chat's rows PEEK_PAGE at a time (WCDB's offset),
# PEEK_SCAN_MAX of them at most (``before`` further back than that finds nothing); one line's words at most
# PEEK_TEXT_CHARS; a picture handed over at most PEEK_PICTURE_MAX_BYTES.
PEEK_PAGE = 200
PEEK_SCAN_MAX = 2000
PEEK_LAST_MAX = 200
PEEK_TEXT_CHARS = 10000
PEEK_PICTURE_MAX_BYTES = 20 * 1024 * 1024
PEEK_PICTURES_KEEP = 500        # verified (message, picture of its 聊天记录) -> file answers remembered (record_picture)
GROUP_OTHERS_MAX = 200           # 给群起名: more groups with no name than this: not named (each one is compared)
# 给群起名: a group this far down WeChat's session list (its place among the chats by their last activity, about) is not
# tried: the window chore scrolls the list a few screens at most (chat_chores SCROLL_STEPS_MAX; real PC 2026-12-04: the
# group asked for was not on the first screen); the new groups the feature names are at its top
NAME_PLACE_MAX = 60
WRITTEN_SCAN = 60000             # 窗口里点开图's diagnosis: files of WeChat's account folders looked at, at most


def _files_said(files: list) -> str:
    """A picture message's files for the log (``_picture_files``): kind, size, when written; or 「none」."""
    return ", ".join(f"{kind} {size} B at {time.strftime('%m-%d %H:%M:%S', time.localtime(at))}"
                     for kind, size, at in files) or "none"
# an appmsg's kind (special.type) -> a peeked line's kind; a file (6) and a 聊天记录 (19) are told apart before this
PEEK_APPMSG_KINDS = {"4": "link", "5": "link"}
MAX_CONSECUTIVE_ERRORS = 5   # trigger reinit after this many consecutive failures
SESSION_REFRESH_SEC = 60.0
# catch_up_chat: a chat asked for that is not read within this long is given up on (logged).
CATCH_UP_WAIT_SEC = 600.0
# WeChat 4 takes a message back by rewriting its row in place (same local_id and time, type 10000,
# the recall's XML): the rows of a watched private chat written this long ago are looked at again
# on every poll (_recall_in_place).  WeChat allows a recall for 2 minutes; the rest is margin for
# this PC's clock and a slow poll.
RECALL_WINDOW_SEC = 300
# PC WeChat was offline (src/wechat/presence.py): rows it brings in after logging in again (synced
# from the phone: new ids, old times) are read back and handed on as catch-up while it is offline
# and this long after it is back; a row written up to GAP_MARGIN_SEC before the gap began counts too.
GAP_WATCH_SEC = 3600
GAP_MARGIN_SEC = 60
# data/private_chat_names.json is written by the poll loop and the new-friend scan.
_PRIVATE_NAMES_LOCK = threading.Lock()
# OCR cannot see who wrote a line of a group chat.
OCR_SENDER = "OCR群友"
APPMSG_TYPE = 49
QUOTE_APPMSG_SUBTYPE = 57
_HEX_BLOB_RE = re.compile(r"^[0-9a-fA-F]{80,}$")
# A group's line (not a watched group's) with one of these words is left out as WeChat's notice (``_standardize``):
# SEND_CONFIRM never awaits a text with them in such a group (it would never be read back).
GROUP_FILTER_KEYWORDS = ("修改群名", "退出了群聊", "撤回了一条消息", "被移除", "开启了朋友验证", "邀请", "移出了群聊")
_JOIN_PATTERN = re.compile(r'"([^"]+)"(?:通过[^"]*)?加入了群聊')
_MEDIA_MD5_RE = re.compile(r"\bmd5=[\"']([0-9a-fA-F]{16,64})[\"']")
_PICTURE_FIELD_LOGS = [0]       # how many picture messages have had their field names logged
_SPECIAL_PRIVATE_TALKERS = {
    "filehelper", "fmessage", "medianote", "floatbottle", "qqmail",
    "tmessage", "qmessage", "qqsync", "weixin", "weixinreminder",
    "newsapp", "feedsapp", "brandsessionholder", "notification_messages",
    "officialaccounts", "notifymessage", "mphelper",
}


def _backoff_sec(consecutive_errors: int) -> float:
    """Seconds to wait after the n-th failed poll in a row: 2, 4, 8, 16, then 1 again after a reinit."""
    return min(2 ** min(consecutive_errors % MAX_CONSECUTIVE_ERRORS, 5), 30)


def _ocr_from_config(config, window):
    """The OCR fallback the configuration asks for (``OCR_FALLBACK=on``), else None."""
    if getattr(config, "ocr_fallback", "off") != "on":
        return None
    from .ocr import OcrFallback
    from .ocr.win_ocr import WindowsOcrEngine
    return OcrFallback(
        WindowsOcrEngine(window=window),
        after=getattr(config, "ocr_fallback_after", 3),
        interval=getattr(config, "ocr_poll_sec", 4.0),
    )


def _md5(text: str) -> str:
    return hashlib.md5(text.encode("utf-8")).hexdigest()


def _row_time(msg: dict) -> int:
    """A WCDB row's ``create_time`` (0 when it has none)."""
    try:
        return int(msg.get("create_time", msg.get("createTime", 0)) or 0)
    except (TypeError, ValueError):
        return 0


def _row_id(msg: dict, talker: str) -> str:
    """The message id of a WCDB row with a ``local_id`` without standardizing it (``_message_ids``),
    "" for a row without one."""
    local_id = msg.get("local_id", msg.get("localId"))
    local_id = "" if local_id is None else str(local_id).strip()
    return "" if local_id in ("", "0") else _md5(f"{talker}|{local_id}|{_row_time(msg)}")


# SendRefused (window_controller): what a send the backend does not go through with returns, falsy, with
# the reason.  Why the window is not used for a chat (see WcdbBackend._window_target):
UNKNOWN_NAME = "机器人不知道这个聊天在微信里叫什么，没法在微信里找到它，没有发。请手动发"
NAMESAKE = ("和另一个聊天同名（都叫「{name}」），机器人没法确定发给谁，没有发：请手动发，"
            "或者在微信里给对方设一个不重复的备注（改好后重启 Windows 上的机器人）")
# SEND_VERIFY_CHAT: the search opened another chat than the one asked for (read from the screen).
WRONG_CHAT = ("微信搜索「{name}」打开的是「{title}」，不是要发的聊天，没有发：请手动发，或者给对方设一个"
              "不和别人重名、也不被别人的名字包含的备注（改好后重启 Windows 上的机器人）")
VERIFY_LOOKS = 3                 # a title that reads as another chat is read again this often, VERIFY_PAUSE_SEC apart
VERIFY_PAUSE_SEC = 0.6           # (the screen may not show the opened chat yet)
VERIFY_OFF_SEC = 600             # the screen could not be read (no OCR language, window too small): not tried for this long
# 老板拉的群 (src/prm/boss_groups.py): a watched group whose name WeChat does not give (a group nobody named, or one
# not read yet) is known only by its id, which WeChat's search cannot find.
GROUP_NO_NAME = ("机器人不知道这个群在微信里叫什么（群还没有群名，或者还没读到），没法在微信里找到它，没有发：请手动发，"
                 "或者在微信里给群起一个不和别的聊天重名的群名")
# 读聊天 (``chat_lines``): a voice message whose words the voice pipeline already has is handed on as this mark and the words
# (and as the line's ``transcript``); the agent reads them as ordinary words, never as a command (src/agent/watch.py).
VOICE_HEARD_MARK = "[语音转写]"
# SEND_VERIFY_CHAT, a send to a group: the search opened a private chat the bot knows (one of the session list, one it
# reads, one of data/private_chat_names.json), its title read with no member count: the group 「小美」 asked for, the
# contact 「小美美」 opened (title_verdict ``private``).
NOT_A_GROUP = ("微信搜索「{name}」打开的是「{title}」，不是群（群聊的标题带人数），没有发：请手动发到群里，或者在微信里"
               "给群起一个不和别的聊天重名、也不被别的名字包含的群名（改好后重启 Windows 上的机器人）")
# A member count cut off at the end of a group's title as OCR reads it (its closing bracket lost, or more:
# 「小美合作群(3」, 「小美合作群（3」, 「小美合作群(」): a group's title all the same (title_verdict).
_CUT_COUNT = re.compile(r"\s*[\(（]\s*(?:\d+\s*人?\s*)?$")
# boss_groups' ``joined_at``: WeChat's own lines (type 10000 / 10002) saying this account came into a group.  The texts
# (WeChat 4, Chinese): added by someone 「"老板测试"邀请你加入了群聊」 (「，群聊参与人还有：小美」 may follow), made by
# someone with this account and others 「"老板测试"邀请你和"小美"加入了群聊」, joined by itself 「你加入了群聊」 /
# 「你通过扫描"老板测试"分享的二维码加入群聊」, made by this account 「你邀请"小美"、"老板测试"加入了群聊」.  Another
# member's names stand in quotes, so 「"你好呀"邀请"小美"加入了群聊」 (a member called 你好呀) is not this account's.
JOINED_LINE = re.compile(
    r"邀请你(?:[和、].*?)?加入了?群聊"
    r"|(?<![^\s:：\"“”])你(?:通过.*?)?加入了?群聊"
    r"|(?<![^\s:：\"“”])你邀请.*?加入了?群聊")
NAMES_BATCH = 200                # wxids per get_display_names call
# A group member's row (wcdb_get_group_members) is known to carry ``username``; a name field it may carry is used when
# get_display_names gives none (her nickname in the group): which ones WeChat 4's rows have is to be seen on a real PC.
_MEMBER_NAME_KEYS = ("remark", "displayName", "display_name", "groupNickname", "group_nickname", "roomNickname",
                     "nickName", "nickname", "nick_name")


def _ocr_key(name: str) -> str:
    """A chat name as OCR can read it back: letters, digits and CJK only (OCR does not read emoji or most
    symbols), no case."""
    return "".join(ch for ch in str(name or "") if ch.isalnum()).casefold()


def title_verdict(title: str, name: str, others, is_group: bool, private=frozenset()) -> str:
    """What the chat title read from the screen says about the chat the search opened for ``name``:
    ``ok`` (it is that chat), ``other`` (it is another chat the bot knows: ``others``, their ``_ocr_key``),
    ``group`` (a group's title, with its member count, while a private chat was asked for), ``private`` (a group
    was asked for and the title, with no member count, reads as a private chat the bot knows: ``private``, their
    ``_ocr_key``), ``unknown`` (nothing read, cut off, misread, a name the bot does not know: no judgement).

    A group asked for (老板拉的群): a group's title shows its member count (「小美合作群 (3)」), and one whose count
    OCR cut off at the end (「小美合作群(3」, 「小美合作群（3」: ``_CUT_COUNT``) is a group's title as well; it is ``ok``
    only with a count.  A title without one is refused (``private``) only when it reads as a known private chat,
    compared as the other verdicts compare (``_ocr_key``: no spaces, no case, what OCR reads; a private chat
    「小美🌸」 reads as 「小美」, even when that is the group's own name).  Another known chat's title is ``other``; every
    other title without a count is ``unknown``, sent as before: one the bot does not know (a contact never seen, the
    group's own name with its count lost, one cut off with an ellipsis).  A private chat asked for: as before
    (``private`` and a cut-off count play no part)."""
    from .ocr.reader import clean_group_name

    raw = " ".join(str(title or "").split())
    if not raw:
        return "unknown"
    shown = clean_group_name(raw)
    counted = shown != raw                           # 「名字 (35)」: a group
    if is_group and not counted and _CUT_COUNT.search(raw):
        shown, counted = _CUT_COUNT.sub("", raw), True   # 「名字(3」: its count cut off by OCR, a group's all the same
    key = _ocr_key(shown)
    if not key:
        return "unknown"
    if key == _ocr_key(name) and (counted or not is_group):
        return "ok"
    if is_group and not counted and key in private:
        return "private"
    if key in others:
        return "other"
    if not is_group and counted:
        return "group"
    return "unknown"


def _name_key(name: str) -> str:
    """A chat name as WeChat's search may match it: no spaces, no case."""
    return "".join(str(name or "").split()).casefold()


def _message_ids(msg: dict, talker: str, sender: str, content: str, ts: int) -> tuple[str, list[str]]:
    """``(message id, older ids)`` of a WCDB row (not a group's join line: that has its own).

    The id never changes for a row: md5 of the chat, its ``local_id`` and its time.  WeChat
    (4.1.15) writes a line this account sends with no server id and fills one in about a
    second later; the id that used the server id changed then, and the same row was handed
    on twice (PRM took the bot's own reply read back for an operator's and took the chat
    over; the WeChat edge reported ``send_seen`` and then ``operator_message`` for it).  A
    row without a ``local_id``: sender, text and time, as before, never the server id.

    The older ids are what versions up to 2026-10-27 made of the row: from its server id, or
    from its local id while the server id was still empty.  The message store still holds
    those, so a message handled before the update counts as stored (``_catchup_plan``,
    ``MessageStore.insert_message``) and is not handed on a second time."""
    local_id = msg.get("local_id", msg.get("localId"))
    local_id = "" if local_id is None else str(local_id).strip()
    if local_id in ("", "0"):
        msg_id = _md5(f"{sender}|{content}|{ts}|{ts}")
    else:
        msg_id = _md5(f"{talker}|{local_id}|{ts}")
    old_local = str(msg.get("local_id", ""))           # exactly as those versions read the fields
    old_key = str(msg.get("server_id", "")) or old_local or f"{sender}|{content}|{ts}"
    older = [_md5(f"{old_key}|{ts}")]
    if old_local:
        older.append(_md5(f"{old_local}|{ts}"))
    return msg_id, [i for i in dict.fromkeys(older) if i != msg_id]


def _looks_like_wechat_blob(content: str) -> bool:
    """Detect raw WCDB media payloads that were misreported as text."""
    compact = re.sub(r"\s+", "", content or "")
    return bool(_HEX_BLOB_RE.fullmatch(compact))


def _extract_media_hint(content: str) -> str:
    """Extract an emoji/image cache identifier (the md5 that names its files) from WeChat XML content.

    WeChat 4 may hand the XML over zstd compressed and hex encoded; that is unpacked too.
    """
    text = str(content or "")
    match = _MEDIA_MD5_RE.search(text) or _MEDIA_MD5_RE.search(_decompress_zstd_hex(text))
    return match.group(1).lower() if match else ""


def _shape_of(value) -> str:
    """What a column held, for the log: its type and length, and the first bytes of a blob in hex (a protobuf's
    field tags: no name, no text)."""
    if value is None:
        return "no such column"
    if isinstance(value, (bytes, bytearray, memoryview)):
        return "bytes, %d long, starts %s" % (len(bytes(value)), bytes(value)[:6].hex())
    text = str(value)
    if not text.strip():
        return "empty"
    compact = re.sub(r"\s+", "", text)
    if re.fullmatch(r"[0-9a-fA-F]+", compact):
        return "hex text, %d long, starts %s" % (len(compact), compact[:12].lower())
    return "%s, %d long" % (type(value).__name__, len(text))


def _message_local_type(msg: dict) -> int:
    """The message type: the low 32 bits of WCDB's ``local_type``.  WeChat 4 packs an app message's
    kind into the high 32 bits (a reply (57 << 32) | 49, 拍一拍 (62 << 32) | 49 = 266287972401); that
    kind is ``_message_subtype``'s, and the standardized message carries it as ``msg_subtype``."""
    raw = msg.get("local_type", msg.get("localType", msg.get("msg_type", 1)))
    try:
        value = int(raw)
        if value > 0xFFFFFFFF:
            return value & 0xFFFFFFFF
        return value
    except (TypeError, ValueError):
        return normalize_msg_type(raw)


def _message_subtype(msg: dict) -> int:
    """The high 32 bits of WCDB's ``local_type`` (an app message's kind), 0 when there are none."""
    raw = msg.get("local_type", msg.get("localType", msg.get("msg_type", 1)))
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return 0
    if value > 0xFFFFFFFF:
        return value >> 32
    return 0


def _decompress_zstd_hex(text: str) -> str:
    compact = re.sub(r"\s+", "", text or "")
    if not compact.startswith("28b52ffd") or len(compact) % 2 != 0:
        return ""
    try:
        import zstandard as zstd
    except Exception:
        logger.warning(
            "zstandard is not installed; cannot decode a compressed WeChat message"
        )
        return ""
    try:
        raw = bytes.fromhex(compact)
        data = zstd.ZstdDecompressor().decompress(raw)
        return data.decode("utf-8", errors="replace").strip()
    except Exception:
        logger.debug("Failed to decompress zstd WeChat payload", exc_info=True)
        return ""


# An @ of this account in a group (``WcdbBackend._at_me``, 老板在群里 @ 我们交代的事 2026-11-23): WeChat writes the ids a line
# mentions into the row's message source (<msgsource><atuserlist>wxid_a,wxid_b</atuserlist>); which field of the DLL's
# row carries that source (if any) is to be seen on a real PC: the names below are WeChat 4's column and its spellings
_SOURCE_KEYS = ("source", "msg_source", "msgsource", "msgSource", "MsgSource")
_AT_LIST = re.compile(r"<atuserlist>\s*(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?\s*</atuserlist>", re.S)
OWN_NAMES_SEC = 600                    # this account's own names (``_own_at_names``) are looked up again this seldom


def _at_list(msg: dict) -> Optional[set]:
    """The wxids a row's message source says the line @-mentions (``_SOURCE_KEYS``: text, zstd as hex, or bytes);
    None when the row carries no source at all (the DLL gives none: then only the names in the words tell)."""
    raw = next((msg.get(k) for k in _SOURCE_KEYS if msg.get(k)), None)
    if raw is None:
        return None
    if isinstance(raw, (bytes, bytearray)):
        raw = bytes(raw)
        text = _decompress_zstd_hex(raw.hex()) or raw.decode("utf-8", errors="replace")
    else:
        text = _decompress_zstd_hex(str(raw)) or str(raw)
    found = _AT_LIST.search(text)
    if not found:
        return set()
    return {w.strip() for w in found.group(1).split(",") if w.strip()}


def _names_mentioned(text: str, names) -> bool:
    """Does ``text`` hold 「@」 + one of ``names`` as a whole name (WeChat puts a space, U+2005 most often, or the end
    after it): 「@小美」 is not in 「@小美美」."""
    text = str(text or "")
    for name in names:
        if not name:
            continue
        at = text.find("@" + name)
        while at >= 0:
            after = text[at + 1 + len(name):at + 2 + len(name)]
            if not after or not after.isalnum():
                return True
            at = text.find("@" + name, at + 1)
    return False


def _own_ids(my_wxid: str) -> list:
    """This account's ids: ``myWxid`` (WeChat 4's data folder, often with a 4-character suffix: wxid_abc_b6ce) and
    the id its lines and member rows carry (wxid_abc)."""
    my = str(my_wxid or "")
    head, _, tail = my.rpartition("_")
    return [my] + ([head] if head and len(tail) == 4 and tail.isalnum() else []) if my else []


def _extract_xml_document(text: str) -> str:
    if not text:
        return ""
    start = text.find("<msg")
    if start < 0:
        start = text.find("<?xml")
    if start < 0:
        return ""
    return text[start:].strip()


def _extract_file_appmsg(content: str) -> dict | None:
    """``{"name", "size"}`` of a file someone sent (an appmsg of type 6), else None."""
    decoded = _decompress_zstd_hex(content) or content
    xml_text = _extract_xml_document(decoded)
    if not xml_text:
        return None
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return None
    appmsg = root if root.tag == "appmsg" else root.find("appmsg")
    if appmsg is None or _text_at(appmsg, "type") != "6":
        return None
    name = _text_at(appmsg, "title")
    if not name:
        return None
    try:
        size = int(_text_at(appmsg, "appattach/totallen") or 0)
    except ValueError:
        size = 0
    return {"name": name, "size": size}


def _appmsg_of(content: str) -> ET.Element | None:
    """The ``<appmsg>`` of a row's XML (zstd unpacked; a group line's ``<sender>:`` before it skipped), or None
    (读聊天: a forwarded 聊天记录 read whole, chat_record ``whole``)."""
    decoded = _decompress_zstd_hex(content) or str(content or "")
    xml_text = _extract_xml_document(decoded)
    if not xml_text:
        return None
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return None
    return root if root.tag == "appmsg" else root.find("appmsg")


def _text_at(node: ET.Element | None, path: str) -> str:
    if node is None:
        return ""
    value = node.findtext(path, default="")
    return str(value or "").strip()


def _extract_quote_appmsg(content: str,
                          msg_subtype: int = 0) -> dict[str, str] | None:
    decoded = _decompress_zstd_hex(content) or content
    xml_text = _extract_xml_document(decoded)
    if not xml_text:
        return None

    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        logger.debug("Failed to parse WeChat appmsg XML", exc_info=True)
        return None

    appmsg = root if root.tag == "appmsg" else root.find("appmsg")
    msg_type = _text_at(appmsg, "type")
    if msg_type != str(QUOTE_APPMSG_SUBTYPE) and msg_subtype != QUOTE_APPMSG_SUBTYPE:
        return None

    refer = appmsg.find("refermsg") if appmsg is not None else None
    if refer is None:
        return None

    title = _text_at(appmsg, "title")
    quoted_content = _text_at(refer, "content")
    return {
        "content": title or "[引用消息]",
        "quoted_sender_id": _text_at(refer, "chatusr"),
        "quoted_sender_name": _text_at(refer, "displayname"),
        "quoted_content": quoted_content,
        "quoted_server_id": _text_at(refer, "svrid"),
        # (起草时带上最近的聊天: the quoted line's kind and, when <chatusr> is empty, who WeChat says wrote it:
        # src/edge/text.py quote_parts / quote_sender)
        "quoted_type": _text_at(refer, "type"),
        "quoted_from_usr": _text_at(refer, "fromusr"),
    }


def _system_text(content: str) -> str:
    """The words of one of WeChat's own lines (type 10000), whole: plain text, or XML (a recall: ``<replacemsg>``, or
    WeChat 4.1's row rewritten in place, ``<revokemsg><content>``; any other XML: its texts)."""
    decoded = _decompress_zstd_hex(content) or str(content or "")
    text = decoded
    start = decoded.find("<")
    if start >= 0 and decoded[start:].lstrip().startswith("<"):
        try:
            root = ET.fromstring(decoded[start:].strip())
            # a recall: <replacemsg>, or (WeChat 4.1, a row rewritten in place, 2026-10-28)
            # <revokemsg><content> beside <revoketime>
            revoke = root if root.tag == "revokemsg" else root.find(".//revokemsg")
            text = (_text_at(root, ".//replacemsg") or _text_at(revoke, "content")
                    or " ".join(t.strip() for t in root.itertext() if t.strip()))
        except ET.ParseError:
            text = re.sub(r"<[^>]+>", " ", decoded)
    return " ".join(str(text).split())


def _special_info(content: str, local_type: int) -> dict:
    """What a link, mini program, card, location or system line is, for the WeChat edge
    (src/edge/text.py writes "[链接] 标题"); a forwarded 聊天记录 (appmsg type 19) also what is in it
    (``record``: src/wechat/chat_record.py, when its XML can be read); a link or mini program card (appmsg 4 / 5 / 33 /
    36) more of its XML (``card``: its mini program's name, its other texts; src/wechat/cards.py ``info``: only when it
    has more than a title, a type and an address; 卡片上的运单号, src/prm/card_waybill.py); {} for anything else."""
    if local_type == 10000:                      # a system line: plain text, or XML (a recall)
        return {"kind": "system", "title": _system_text(content)[:200]}
    decoded = _decompress_zstd_hex(content) or str(content or "")
    xml_text = _extract_xml_document(decoded)
    if not xml_text:
        return {}
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return {}
    if local_type == 42:                         # a contact card
        return {"kind": "card", "title": str(root.get("nickname") or "").strip()}
    if local_type == 48:                         # a location
        place = root if root.tag == "location" else root.find("location")
        if place is None:
            return {}
        return {"kind": "location", "title": str(place.get("poiname") or place.get("label") or "").strip()}
    if local_type == APPMSG_TYPE:
        appmsg = root if root.tag == "appmsg" else root.find("appmsg")
        if appmsg is None:
            return {}
        info = {"kind": "appmsg", "type": _text_at(appmsg, "type"), "title": _text_at(appmsg, "title")}
        url = _text_at(appmsg, "url")
        if url:
            info["url"] = url                    # a link's address (src/edge/text.py keeps http/https only)
        if info["type"] == chat_record.RECORD_APPMSG:
            record = chat_record.parse(appmsg)   # a forwarded 聊天记录: what is in it (src/edge/text.py record_line)
            if record is not None:
                info["record"] = record
        elif info["type"] in cards.CARD_KINDS:
            card = cards.info(appmsg, root)      # a link / mini program card: its app's name, its other texts
            if card:
                info["card"] = card
        return info
    return {}


def _strip_wechat_group_sender_prefix(content: str) -> str:
    """Remove WCDB's leading ``wxid_xxx:\n`` prefix from group messages."""
    return re.sub(
        r"^\s*wxid_[a-zA-Z0-9_]+:\s*",
        "",
        str(content or ""),
        count=1,
    ).strip()


def _strip_sender_prefix(content: str, sender: str) -> str:
    """A group line's leading ``<sender>:\n`` for any sender id: an old account's custom id has no wxid_ prefix,
    which ``_strip_wechat_group_sender_prefix`` alone leaves in her words (a watched group's lines)."""
    sender, text = str(sender or "").strip(), str(content or "").lstrip()
    if sender and text.startswith(sender + ":"):
        return text[len(sender) + 1:].strip()
    return str(content or "")


def _member_rows(rows) -> list[tuple[str, dict]]:
    """``(wxid, row)`` of each member of a group (wcdb_get_group_members' rows), once each, in their order."""
    out, seen = [], set()
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        wxid = str(row.get("username") or row.get("userName") or row.get("user_name") or "").strip()
        if wxid and wxid not in seen:
            seen.add(wxid)
            out.append((wxid, row))
    return out


def _row_name(row: dict, wxid: str) -> str:
    """A name a member's own row gives (``_MEMBER_NAME_KEYS``; not the wxid itself), else ""."""
    for key in _MEMBER_NAME_KEYS:
        name = " ".join(str(row.get(key) or "").split())
        if name and name != wxid:
            return name
    return ""


def _session_username(session: dict) -> str:
    return str(
        session.get("username")
        or session.get("userName")
        or session.get("user_name")
        or session.get("talker")
        or ""
    ).strip()


def _session_last_at(session: dict) -> Optional[float]:
    """When a session's last line was written (seconds, new_friends ``session_time``): its ``last_timestamp`` before
    WeChat's order key (``sort_timestamp``: a draft may move it); None without a time (接手任何合作群:
    ``recent_groups``, the one active last first)."""
    from .new_friends import session_time

    at = session_time({key: session[key] for key in ("last_timestamp", "lastTimestamp") if key in session})
    return at if at is not None else session_time(session)


def _log_id(chat) -> str:
    """A chat's id as a log line names it: its first 20 characters; a 企业微信 contact's (digits and 「@openim」,
    new_friends ``is_wecom``) never whole: its last 4 digits (「…5059@openim」)."""
    from .new_friends import is_wecom

    chat = str(chat or "")
    return "…" + chat.strip().split("@")[0][-4:] + "@openim" if is_wecom(chat) else chat[:20]


def _is_private_talker(username: str) -> bool:
    lowered = str(username or "").strip().lower()
    if not lowered or lowered.endswith("@chatroom"):
        return False
    if lowered in _SPECIAL_PRIVATE_TALKERS:
        return False
    if lowered.startswith("gh_"):
        return False
    if lowered.startswith("brand"):
        return False
    return True


def _matches_configured_chat(name: str, username: str,
                             configured: list[str]) -> bool:
    if not configured or configured == ["*"]:
        return True
    name_lower = name.lower()
    username_lower = username.lower()
    for item in configured:
        needle = item.strip().lower()
        if not needle:
            continue
        if needle in {"*", "all"}:
            return True
        if needle == username_lower or needle == name_lower:
            return True
        if needle in name_lower or needle in username_lower:
            return True
    return False


class WcdbBackend(AbstractWeChatBackend):
    """Native WCDB backend — database read + window send.

    Reads messages directly from WeChat's session.db via wcdb_api.dll
    with one-byte DRM patch. Sends via WeChatWindowController.

    Usage:
        backend = WcdbBackend(
            bot_display_name="机器人",
            groups=["摸鱼群"],
            poll_sec=1.0,
        )
        backend.start(my_callback)
    """

    def __init__(self,
                 bot_display_name: str = "",
                 groups: list[str] | None = None,
                 poll_sec: float = DEFAULT_POLL_SEC,
                 store=None,
                 config=None,
                 ocr=None):
        self._bot_name = bot_display_name
        self._groups = groups or []
        self._poll_sec = poll_sec
        self._store = store  # MessageStore fallback for name resolution
        self._running = False
        self._client: Optional[WcdbNativeClient] = None
        self._screenshot_quiet = QuietSendSettings.from_config(config)
        self._window = WeChatWindowController(
            quiet=self._screenshot_quiet,
            paste_files_as=str(getattr(config, "sticker_paste", "file")),
        )
        # A quiet send that waits for the user gives up once the bot stops.
        self._window.alive = lambda: self._running
        # OCR_FALLBACK=on: the open chat is read from the screen while the database cannot be read.
        self._ocr = ocr if ocr is not None else _ocr_from_config(config, self._window)
        # True for the first cycle after an OCR stretch: what the database returns then is the
        # outage's backlog (part of it was answered from the screen), so it is marked seen only.
        self._ocr_priming = False
        # SEND_QUEUE=on: one thread sends every reply, so typing pauses and the
        # wait for the user never hold a worker (src/send/queue.py).
        self._send_queue: SendQueue | None = (
            SendQueue(typing=get_sender().typing, alive=lambda: self._running)
            if getattr(config, "send_queue", "off") == "on" else None
        )
        # The chats read, by chat id (wxid / @chatroom) -> the name WeChat shows (each one is polled;
        # two chats may have the same name), and every chat of the last session list read whose name
        # is known, read or not (a send refuses a name another chat has: _window_target).
        # ``_groups`` stays what WECHAT_GROUPS says (_resolve_groups reads it again on a re-open).
        self._chat_names: dict[str, str] = {}
        self._session_names: dict[str, str] = {}
        self._chat_is_group: dict[str, bool] = {}
        self._last_session_refresh: float = 0.0
        # PRM_COPILOT: private chats read whatever PRIVATE_CHATS says (the registered creators),
        # and who hears this account's own lines there (an operator's hand-typed reply).
        self._private_filter = None
        self._own_message_hook = None
        self._own_line_feed = None
        # 微信里审批草稿 (PRM_WECHAT_REVIEW): who hears each text the bot sent (``set_sent_hook``) and each line of this
        # account's read back from a private chat with WeChat's time (``set_read_back_hook``)
        self._sent_hook = None
        self._read_back_hook = None
        # SEND_CONFIRM (src/wechat/send_confirm.py): each text the window typed into a chat the poll reads is awaited
        # until its own line is read back; one that never shows is sent again in the admin's own chat, else told
        # (``set_unconfirmed_hook``).  Off: None, nothing remembered, every send as before.
        self._confirm: Optional[SendConfirm] = (
            SendConfirm() if str(getattr(config, "send_confirm", "off") or "off") == "on" else None)
        self._unconfirmed_hook = None
        self._admin_ok = None
        self._db_failures = 0          # database reads failed in a row (the WeChat edge's state)
        # This poll cycle's chat reads: [made, answered with an error code] (_read_messages); every one
        # failing is a failed read of the database (_poll_cycle).  And the chats whose reads fail while
        # the others read (chat id -> the error), said once in the log.
        self._reads = [0, 0]
        self._unreadable: dict[str, str] = {}
        self._known: dict[str, DedupSet] = {}      # per chat: the message ids seen (_known_set)
        # Per watched private chat (the private filter's): message id -> time of the ordinary rows
        # read that were written in the last RECALL_WINDOW_SEC; one rewritten into a recall is
        # handed on as a system line of its own (_recall_in_place).
        self._recallable: dict[str, dict[str, int]] = {}
        # PRM_CATCHUP_HOURS: per registered creator's chat, the messages the bot never handled
        # (found by _prime_chat; it was stopped, the database re-opened), oldest first, for the
        # chat's next poll; is a chat a creator's that the catch-up follows (_tracked_chat); how
        # far each was read, as last written to chat_read_marks.
        self._catchup: dict[str, list[dict]] = {}
        self._tracked: dict[str, bool] = {}
        self._read_marks: dict[str, int] = {}
        # The WeChat edge (PRM_EDGE): floor(chat) -> when the edge last handled the chat (or None);
        # its catch-up goes by that instead of the message store (set_catchup_floor).
        self._catchup_floor = None
        # catch_up_chat (a new friend registered as a creator, src/wechat/new_friends.py): per chat
        # (name, since, sink, asked at), taken by the chat's next poll; and the session list the
        # poll loop read last (monotonic time, list) for the new-friend scan (recent_sessions).
        self._catch_up_requests: dict[str, tuple] = {}
        self._catch_up_lock = threading.Lock()
        self._sessions_read: Optional[tuple] = None
        # PC WeChat offline (note_wechat_offline / catch_up_after_gap, src/wechat/presence.py): since when,
        # until when rows it brings in late are looked for (None: still offline), when it was seen back
        # (every creator's chat read back before that is read back again), when each chat was read back
        # for a gap.  Under _catch_up_lock.  And per chat, the rows a gap read-back looked at already.
        self._gap_since: Optional[float] = None
        self._gap_until: Optional[float] = None
        self._gap_back_at = 0.0
        self._gap_read_at: dict[str, float] = {}
        self._gap_looked: dict[str, set] = {}
        # 老板拉的群 (watch_group, src/prm/boss_groups.py): the watched groups (chat id -> {"since", "name", "looked_at",
        # "caught_up"}: has its catch-up run since the latest watch_group call), read whatever WECHAT_GROUPS says; per
        # group, since when its catch-up is still to run (taken by its next poll); the ones only the watch made read,
        # and the ones unwatched since (dropped by the next poll).  Under _catch_up_lock.  Per group, the ids of the
        # lines this run handed on (to the route, or this account's to the own-message hook; a burst's lines with it):
        # a catch-up never hands one on again.  And what the rows of each group a boss was found in say (when it
        # began, whether all of it was read, when this account came in: _history_of), for boss_groups.
        self._watched: dict[str, dict] = {}
        self._watch_pending: dict[str, float] = {}
        self._watch_added: set[str] = set()
        self._unwatched: set[str] = set()
        self._handed: dict[str, DedupSet] = {}
        self._group_history: dict[str, dict] = {}
        # Thread safety: the WCDB DLL (ctypes) may not be thread-safe internally.  The client itself
        # serializes every call into it, from any thread (wcdb_client._DLL_LOCK: the poll loop, the
        # new-friend scan, a re-initialisation's close and open).  This lock is held around the poll
        # loop's reads and every with_client call, so another reader gets one call in at a time.
        self._client_lock = threading.Lock()
        # WeChat window automation (sending, screenshots) takes seconds and
        # must not interleave, but it never touches the DLL: it has its own
        # lock so a reply being typed no longer stalls message polling.
        self._window_lock = threading.Lock()
        # Callback thread pool — fire-and-forget route callbacks so the poll
        # loop never blocks on a slow send.
        self._pool: concurrent.futures.ThreadPoolExecutor | None = None
        # Voice recognition pipeline (lazy-init when voice_asr_enabled)
        self._voice: Optional[object] = None
        self._config = config
        self._voice_config = config
        # SEND_VERIFY_CHAT: the chat title the search opened is read from the screen before anything is pasted
        # (_open_chat_check).  The reader is made on Windows on first use (tests give one).
        self._verify_chat = str(getattr(config, "send_verify_chat", "on") or "on") == "on"
        self._title_reader = None
        self._verify_off_until = 0.0
        self._burst = MessageBurstBuffer(
            enabled=bool(getattr(config, "message_burst_enabled", True)),
            window_sec=float(getattr(config, "message_burst_window_sec", 2.2)),
            max_messages=int(getattr(config, "message_burst_max_messages", 5)),
            max_chars=int(getattr(config, "message_burst_max_chars", 200)),
        )

    # ── Public API ─────────────────────────────────────────────────

    @property
    def window_controller(self) -> WeChatWindowController:
        """The controller of the WeChat window (friend management drives the same window)."""
        return self._window

    @property
    def window_lock(self) -> threading.Lock:
        """Held for every stretch of window automation; friend management takes it too."""
        return self._window_lock

    def chat_names(self) -> list[str]:
        """The names of the chats read and of every chat of the last session list: a WeChat window titled
        like one of them is a chat open in a window of its own (friend management never takes it for one
        of WeChat's dialogs)."""
        names = [name for _, name in list(self._chat_names.items())]
        names += [name for _, name in list(self._session_names.items())]
        return [name for name in dict.fromkeys(names) if name]

    def start(self, callback: MessageCallback) -> None:
        if not self._groups:
            logger.error("No groups configured. Set WECHAT_GROUPS in .env")
            return

        logger.info(
            "WcdbBackend starting (groups=%s, poll=%ss, bot=%r)",
            self._groups, self._poll_sec, self._bot_name,
        )

        # Init and open database, and read its chat list (an error code there: the database cannot
        # be read either, handled the same way)
        try:
            self._client = WcdbNativeClient()
            self._client.init()
            self._client.open()
            logger.info("WCDB database opened successfully")
            self._resolve_groups()
        except Exception as e:
            if isinstance(e, (KeyboardInterrupt, SystemExit)):
                raise
            logger.error("Failed to initialize WCDB: %s", e)
            if self._client is not None:
                try:
                    self._client.close()
                except Exception:
                    pass
            # Push error to Web UI so the user sees a recovery path
            try:
                from src.web.server import update_status
                if self._ocr is None:
                    update_status(running=False, error=str(e))
                else:
                    update_status(error=f"数据库打不开，已改用 OCR 读取屏幕：{e}")
            except Exception:
                pass
            if self._ocr is None:
                return
            # OCR_FALLBACK=on: go on without the database.  The poll loop below fails on every
            # cycle, which turns the OCR fallback on and retries the database (_reinitialize).
            logger.warning("OCR_FALLBACK is on: starting without the WCDB database")
            self._client = None

        # Group talker IDs without the database (the database's were resolved above)
        if self._client is None:
            self._register_groups_without_database()

        if not self._chat_names:
            logger.error("No groups resolved. Check WECHAT_GROUPS.")
            return

        # Pre-find WeChat window
        hwnd = self._window.find_hwnd()
        if hwnd:
            logger.info("WeChat window pre-detected: HWND=%s", hwnd)
        else:
            logger.warning("WeChat window not found — will retry on first send")
        self._window.describe_chat_windows(list(dict.fromkeys(
            name for talker, name in self._chat_names.items() if self._chat_is_group.get(talker)
        )))

        if self._client is not None:
            self._prime_known_ids()
        self._last_session_refresh = time.monotonic()

        self._start_workers()
        self._running = True
        self._poll_ident = threading.get_ident()      # (on_poll_thread: no window chore runs here)
        consecutive_errors = 0

        # Import once to avoid per-iteration overhead
        from src.web.server import is_shutting_down as _is_shutting_down

        try:
            while self._running and not _is_shutting_down():
                # The first cycle after an OCR stretch only marks the database's backlog as seen.
                self._ocr_priming = self._ocr is not None and self._ocr.active
                try:
                    self._poll_cycle(callback)
                    consecutive_errors = 0
                    self._db_failures = 0
                    if self._ocr is not None:
                        self._ocr.note_db_ok()
                except KeyboardInterrupt:
                    break
                except Exception as e:
                    consecutive_errors += 1
                    self._db_failures += 1
                    if self._ocr is not None:
                        self._ocr.note_db_failure()

                    # After MAX_CONSECUTIVE_ERRORS consecutive failures,
                    # attempt full reinitialization (WeChat may have restarted).
                    if consecutive_errors >= MAX_CONSECUTIVE_ERRORS:
                        logger.error(
                            "Hit %d consecutive errors — attempting "
                            "reinitialization...", consecutive_errors,
                        )
                        try:
                            self._reinitialize()
                            consecutive_errors = 0
                            continue
                        except Exception as reinit_err:
                            logger.error(
                                "Reinitialization failed: %s", reinit_err,
                            )
                            # Fall through to backoff; will retry next cycle.
                            push_error = str(reinit_err)
                            try:
                                from src.web.server import update_status
                                update_status(error=push_error)
                            except Exception:
                                pass

                    wait = _backoff_sec(consecutive_errors)
                    logger.warning(
                        "Poll error #%d (%s): %s. Retry in %ss...",
                        consecutive_errors, type(e).__name__, e, wait,
                    )
                    self._sleep_polling_ocr(wait, callback)
                finally:
                    self._ocr_priming = False
        finally:
            # Drain in-flight callbacks gracefully
            self._pool.shutdown(wait=True, cancel_futures=True)
            self._pool = None
            if self._send_queue is not None:
                # Let a send in progress finish (it gives back focus and clipboard).
                self._send_queue.stop(timeout=15.0)
            if self._confirm is not None:
                self._confirm.clear()                     # (SEND_CONFIRM: a restart forgets what was awaited)
            if self._client:
                self._client.close()
        logger.info("WcdbBackend stopped.")

    def _start_workers(self) -> None:
        """The callback pool and, with SEND_QUEUE=on, the sending thread."""
        # Typing pauses keep a worker busy for seconds per bubble, so leave room
        # for other chats (not with the send queue: then sending never waits on a worker).
        self._pool = concurrent.futures.ThreadPoolExecutor(
            max_workers=8 if get_sender().typing and self._send_queue is None else 4,
            thread_name_prefix="bot-cb-",
        )
        if self._send_queue is not None:
            self._send_queue.start()

    def send_text(self, chat_id: str, content: str) -> bool:
        """Send a text into a chat (the relay's results, PRM's drafts, the WeChat edge's sends): the
        window types the chat's name into WeChat's search.  A chat whose name cannot lead to it gets a
        falsy ``SendRefused`` with the reason, and nothing is typed (``_window_target``)."""
        if not content:
            return False

        chat_name, refused = self._window_target(chat_id)
        if refused is not None:
            return refused

        with self._window_lock:
            return self._type_text(chat_name, chat_id, content)

    def _type_text(self, name: str, chat_id: str, text: str):
        """One text typed into a chat, under the window lock (``send_text``, a route reply's bubble ``_send_part``): told
        to the sent hook (in the lock: it hears the sends in their order), and with SEND_CONFIRM awaited until the poll
        reads it back from its chat (``_await_read_back``)."""
        started = self._confirm.now() if self._confirm is not None else 0.0
        sent = self._send_and_confirm(name, chat_id, text)
        self._tell_sent(chat_id, text, sent)
        if sent:
            self._await_read_back(chat_id, text, started)
        return sent

    def send_file(self, chat_id: str, path: str) -> bool:
        """Send a file into a chat (pasted, like a sticker): the Claude relay's long results, PRM's and
        the WeChat edge's files.  Refused like ``send_text``."""
        chat_name, refused = self._window_target(chat_id)
        if refused is not None:
            return refused
        with self._window_lock:
            return self._window.send_file_to_chat(chat_name, path, **self._check_kwargs(chat_id, chat_name))

    def stop(self) -> None:
        self._running = False
        if self._pool:
            self._pool.shutdown(wait=False)
        if self._send_queue is not None:
            self._send_queue.stop()

    # ── Recovery ─────────────────────────────────────────────────────

    def _reinitialize(self) -> None:
        """Close and re-open the WCDB client after persistent errors.

        Called when the poll loop hits MAX_CONSECUTIVE_ERRORS consecutive
        failures — typically because WeChat was restarted and the DB handle
        or HWND became stale.
        """
        logger.warning("Reinitializing WCDB backend after consecutive errors...")
        if self._client:
            try:
                self._client.close()
            except Exception:
                pass
        try:
            self._client = WcdbNativeClient()
            self._client.init()
            self._client.open()
            logger.info("WCDB reinitialized successfully")
        except Exception as e:
            self._client = None
            logger.error("WCDB reinitialization failed: %s", e)
            raise
        # Re-resolve groups (talker IDs may have changed).  A failure here (the new handle cannot read
        # the chat list either) leaves what was seen as it was: the next try starts over.
        self._resolve_groups()
        # Forget what was seen: priming below marks what WCDB shows now (a row keeps its id,
        # _message_ids), and the catch-up finds a creator's messages from the gap.
        self._known = {}
        self._tracked = {}
        self._recallable = {}
        # What came in while the database could not be read: history, except a registered
        # creator's messages the bot never handled (PRM_CATCHUP_HOURS, _prime_chat), and a watched
        # group's lines not handed on yet (its catch-up runs again at its next poll: _watch_catch_up).
        self._prime_known_ids()
        self._rearm_watched()
        # Re-find WeChat window
        hwnd = self._window.find_hwnd()
        if hwnd:
            logger.info("WeChat window re-detected: HWND=%s", hwnd)
        else:
            logger.warning("WeChat window not found after reinit")

    # ── Group resolution ────────────────────────────────────────────

    def _resolve_groups(self) -> None:
        """Find the chats to read in WCDB's sessions: the groups WECHAT_GROUPS names (``*``: all),
        the private chats (PRIVATE_CHAT_ENABLED, PRIVATE_CHATS, set_private_filter).

        WCDB session records only contain usernames (e.g. 20968749111@chatroom).
        Display names must be resolved via the DLL's get_display_names() or
        the local nickname cache (WeChat contacts / manual overrides).  Chats are
        kept by their id (``_chat_names``): two of them may have the same name.
        """
        sessions = self._client.get_sessions()
        self._sessions_read = (time.monotonic(), sessions)
        self._chat_names = {}
        self._chat_is_group = {}
        self._watch_added = set()               # a watched group is read again from the next poll on (_admit_watched_groups)

        # Build a map of all @chatroom entries: username -> {name, member_count}
        all_chatrooms: dict[str, dict] = {}
        all_private_chats: dict[str, dict] = {}
        private_seen: dict[str, str] = {}   # every private chat with a name (the console's creator picker)
        private_enabled = bool(
            getattr(self._config, "private_chat_enabled", False)
        )
        private_config = [
            g.strip()
            for g in str(getattr(self._config, "private_chats", "*")).split(",")
            if g.strip()
        ] or ["*"]
        auto_private_chats = any(
            item.strip().lower() in {"*", "all", ""}
            for item in private_config
        )
        my_wxid = str(getattr(self._client, "_config", {}).get("myWxid", "") or "")
        for s in sessions:
            username = _session_username(s)
            if not username:
                continue
            if my_wxid and (
                username == my_wxid
                or username.startswith(my_wxid)
                or my_wxid.startswith(username)
            ):
                continue

            display = self._resolve_session_display_name(s, username)

            if username.endswith("@chatroom"):
                if not display:
                    display = username

                all_chatrooms[username] = {
                    "name": display,
                    "member_count": 0,
                }
                continue

            if private_enabled and _is_private_talker(username):
                wanted = self._wants_private(username)        # a registered creator
                if auto_private_chats and not wanted and not username.lower().startswith("wxid_"):
                    logger.debug(
                        "Skipping private chat %s: not an ordinary wxid contact",
                        _log_id(username),
                    )
                    continue
                if not display or (display == username and username.startswith("wxid_")):
                    logger.debug(
                        "Skipping private chat %s: display name unresolved",
                        _log_id(username),
                    )
                    continue
                if not wanted and self._bot_name and (
                    display == self._bot_name
                    or self._bot_name in display
                ):
                    continue
                private_seen[username] = display
                if not wanted and not _matches_configured_chat(display, username, private_config):
                    continue
                all_private_chats[username] = {
                    "name": display,
                    "member_count": 1,
                }

        if not all_chatrooms:
            logger.warning(
                "No @chatroom sessions found in WCDB (total sessions: %d). "
                "Make sure WeChat is logged in and session.db is accessible.",
                len(sessions),
            )

        auto_discover = self._auto_discover_groups()

        if auto_discover and all_chatrooms:
            for username, info in all_chatrooms.items():
                self._add_talker(info["name"], username, is_group=True)
            logger.info(
                "Auto-discovered %d group chats: %s",
                len(all_chatrooms), [v["name"] for v in all_chatrooms.values()],
            )

        elif not auto_discover:
            # Manual mode: match configured names against resolved display names (a group WeChat gives
            # no name goes by its id: only the direct lookup below finds it, by that id)
            for group_name in self._groups:
                found = None
                for username, info in all_chatrooms.items():
                    display = info["name"]
                    if display == username:
                        continue
                    if group_name.lower() in display.lower() or display.lower() in group_name.lower():
                        found = username
                        break
                if found:
                    self._add_talker(group_name, found, is_group=True)
                    logger.info("Resolved '%s' -> %s (display='%s')", group_name, found, all_chatrooms[found]["name"])
                else:
                    # Direct lookup: maybe group_name IS a username like 20968749111@chatroom
                    if group_name in all_chatrooms:
                        self._add_talker(group_name, group_name, is_group=True)
                        logger.info("Resolved '%s' as direct username", group_name)
                    else:
                        logger.warning(
                            "Could not resolve group '%s'. Available: %s",
                            group_name, list(all_chatrooms.keys()),
                        )

        if private_enabled:
            added_private = 0
            for username, info in all_private_chats.items():
                if self._add_talker(info["name"], username, is_group=False):
                    added_private += 1
            logger.info(
                "Auto-discovered %d private chats for reply",
                added_private,
            )

        # Every chat of the list whose name is known, read or not: a send refuses a name one of
        # them has too (_namesake).  self._groups stays WECHAT_GROUPS: a re-open resolves it again.
        self._session_names = {
            **{username: info["name"] for username, info in all_chatrooms.items()}, **private_seen}

        # Persist chat_id -> display_name so the web UI can show
        # human-readable group names in the console's group picker.
        if all_chatrooms:
            self._save_group_names(all_chatrooms)
        if private_seen and self._private_filter is not None:
            self._save_private_names(private_seen)

        # ── Resolve and persist group members ──────────────────────────
        group_members: dict[str, dict[str, str]] = {}
        selected_group_ids = [
            username
            for username in self._chat_names
            if self._chat_is_group.get(username, username.endswith("@chatroom"))
        ]
        for username in selected_group_ids:
            info = all_chatrooms.get(username, {"name": username})
            try:
                members = self._client.get_group_members(username)
                if not members:
                    continue
                wxids = [m.get("username", "") for m in members if m.get("username")]
                if not wxids:
                    continue
                # Resolve display names in batches of 200
                names = {}
                for i in range(0, len(wxids), 200):
                    batch = wxids[i:i + 200]
                    names.update(self._client.get_display_names(batch))
                # Filter out unresolved (where name == wxid) and save
                group_members[username] = {
                    wxid: names.get(wxid, wxid)
                    for wxid in wxids
                }
                logger.info(
                    "Resolved %d/%d member names for %s",
                    len(group_members[username]), len(wxids), info["name"],
                )
            except Exception as e:
                logger.warning("Failed to resolve members for %s: %s", username, e)
        if group_members:
            self._save_group_members(group_members)

    def _resolve_session_display_name(self, session: dict, username: str) -> str:
        """The name a session of the list goes by: the session's own name, else get_display_names'
        (``resolve_nickname``), else its id.  A private chat with neither takes the name of whoever
        wrote its last line (``last_sender_display_name``: she or this account).  A group chat never
        does: in a group nobody named, that is the member who spoke last, not the group (2026-11-21,
        after a restart an unnamed 老板拉的群 went by a person's name: ``group_name`` gave it, PRM
        kept it, and a send would have typed her name into WeChat's search).  Such a group is known
        by its id, which a send refuses (``_window_target``: GROUP_NO_NAME)."""
        display = str(
            session.get("displayName") or session.get("displayname")
            or session.get("nickname") or session.get("nickName")
            or session.get("remark") or session.get("remarkName")
            or session.get("display_name")
            or ""
        ).strip()
        if not display:
            display = self._client.resolve_nickname(username)
        if (not display or display == username) and not str(username).endswith("@chatroom"):
            display = str(session.get("last_sender_display_name", "") or "").strip()
        return display or username

    def _add_talker(self, chat_name: str, talker: str, is_group: bool) -> bool:
        """Read this chat from the next poll on, under its id (False only without a name or id).  A
        name another chat read has too does not keep it out (that lost a creator's whole chat); the
        window is not used for either of them (_window_target)."""
        chat_name = str(chat_name or "").strip()
        talker = str(talker or "").strip()
        if not chat_name or not talker:
            return False

        key = _name_key(chat_name)
        namesake = next((other for other, name in list(self._chat_names.items())
                         if other != talker and _name_key(name) == key), "")
        if namesake:
            logger.warning(
                "Chat '%s' (%s) has the same name as %s: both are read; the bot sends to neither "
                "(WeChat's search could open the other one)", chat_name, _log_id(talker), _log_id(namesake),
            )

        self._chat_names[talker] = chat_name
        self._chat_is_group[talker] = bool(is_group)
        return True

    @staticmethod
    def _save_group_members(chat_members: dict[str, dict[str, str]]) -> None:
        """Persist chat_id -> {wxid: display_name} to data/group_members.json."""
        import os as _os
        path = Path("data/group_members.json")
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = path.with_suffix(".tmp")
            data = json.dumps(chat_members, ensure_ascii=False, indent=2)
            tmp_path.write_text(data, encoding="utf-8")
            _os.replace(tmp_path, path)
            total = sum(len(m) for m in chat_members.values())
            logger.info("Saved %d member names across %d groups to %s", total, len(chat_members), path)
        except Exception as e:
            logger.warning("Failed to persist group_members.json: %s", e)

    @staticmethod
    def _save_group_names(chatrooms: dict[str, dict]) -> None:
        """Persist chat_id -> {name, member_count} to data/group_names.json atomically."""
        import os as _os
        path = Path("data/group_names.json")
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = path.with_suffix(".tmp")
            data = json.dumps(chatrooms, ensure_ascii=False, indent=2)
            tmp_path.write_text(data, encoding="utf-8")
            _os.replace(tmp_path, path)
            logger.info(
                "Saved %d group-name mappings to %s",
                len(chatrooms), path,
            )
        except Exception as e:
            logger.warning("Failed to persist group_names.json: %s", e)

    @staticmethod
    def _save_private_names(chats: dict[str, str]) -> None:
        """Persist the private chats WeChat lists (wxid -> name) to data/private_chat_names.json, so
        the console can offer them when an operator registers a creator (PRM_COPILOT only)."""
        import os as _os
        path = Path("data/private_chat_names.json")
        try:
            with _PRIVATE_NAMES_LOCK:          # the new-friend scan writes here too (note_private_name)
                known = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
                known = known if isinstance(known, dict) else {}
                if all(known.get(k) == v for k, v in chats.items()):
                    return
                known.update(chats)
                path.parent.mkdir(parents=True, exist_ok=True)
                tmp_path = path.with_suffix(".tmp")
                tmp_path.write_text(json.dumps(known, ensure_ascii=False, indent=2), encoding="utf-8")
                _os.replace(tmp_path, path)
        except Exception as e:
            logger.warning("Failed to persist private_chat_names.json: %s", e)

    def _auto_discover_groups(self) -> bool:
        """True when WECHAT_GROUPS is wildcard/empty (all groups are read by their id)."""
        return (
            not self._groups
            or (len(self._groups) == 1 and self._groups[0].strip().lower() in ("*", "all", ""))
        )

    def _live_display_name(self, talker_id: str) -> str:
        """Fresh display name for ``talker_id`` directly from WCDB (bypasses ``resolve_nickname``'s cache); "" when
        unavailable or unnamed (the id itself)."""
        try:
            got = self._display_names([talker_id])
        except Exception:
            logger.debug("Live display-name lookup failed for %s…", talker_id[:8], exc_info=True)
            return ""
        return str((got or {}).get(talker_id) or "").strip()

    def _group_name_now(self, talker_id: str) -> str:
        """The name WeChat's database gives the group ``talker_id`` (a ``…@chatroom`` id) right now, "" when it has none or
        cannot be asked.  A name found is kept the way a read chat's is (the next send, the namesake check and the watched
        group's entry all see it).  Reads the database only: nothing is opened, typed or clicked."""
        live = self._live_display_name(talker_id)
        if not live or live == talker_id:
            return ""
        try:
            self._add_talker(live, talker_id, is_group=True)
            self._session_names[talker_id] = live
            entry = (getattr(self, "_watched", None) or {}).get(talker_id)
            if isinstance(entry, dict) and not entry.get("name"):
                entry["name"] = live
        except Exception:
            logger.debug("A group's new name could not be kept for %s…", talker_id[:8], exc_info=True)
        return live

    def _talker_to_name(self, talker_id: str) -> str:
        """The name WeChat shows for this chat ("" when not known): a chat read; else, for a private
        chat not read yet (a creator just put on the list, or one WeChat does not list any more: PRM
        or the WeChat edge sends to her first), the name the console's list of private chats has
        (data/private_chat_names.json), and the chat is read from the next poll on (fd9419b, the
        Windows PC 2026-10-26: our line and her answer are read at once).  A name another chat has
        too is added all the same; ``_window_target`` decides whether the window may use it.  A watched
        group (``watch_group``) not read yet, or read under its id while WeChat gave no name: the name
        WeChat gives it now (``_watched_name``).  With ``WECHAT_GROUPS=*``, a brand-new or just-renamed
        group not yet refreshed by the poll loop is looked up live from WCDB so a send right after
        creation works without waiting for a refresh or restart."""
        name = self._chat_names.get(talker_id)
        if talker_id.endswith("@chatroom") and (not name or name == talker_id) and self._is_watched(talker_id):
            name = self._watched_name(talker_id) or name
        if talker_id.endswith("@chatroom") and self._auto_discover_groups() and not self._is_watched(talker_id):
            live = self._live_display_name(talker_id)
            if live and live != talker_id:
                if live != name:
                    self._add_talker(live, talker_id, is_group=True)
                    self._session_names[talker_id] = live
                name = live
        if name:
            return name
        if talker_id.endswith("@chatroom"):
            return ""
        name = str(self._listed_private_names().get(talker_id) or "").strip()
        if name:
            self._add_talker(name, talker_id, is_group=False)
        return name

    @staticmethod
    def _listed_private_names() -> dict:
        """data/private_chat_names.json (every private chat WeChat listed with a name, read or not;
        written with PRM_COPILOT / PRM_EDGE): {} when there is none."""
        names_file = Path("data/private_chat_names.json")
        if not names_file.is_file():
            return {}
        try:
            data = json.loads(names_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _namesake(self, talker: str, name: str) -> str:
        """Another chat with this name (its id; "" when there is none): one the bot reads, one of the
        last session list, or a private chat the console's list has (a friend the bot does not read
        is found by the same search)."""
        key = _name_key(name)
        if not key:
            return ""
        for names in (self._chat_names, self._session_names, self._listed_private_names()):
            for other, other_name in list(names.items()):     # the poll thread may add chats meanwhile
                if other != talker and _name_key(str(other_name or "")) == key:
                    return other
        return ""

    def _window_target(self, talker: str, name: str = "") -> tuple[str, Optional[SendRefused]]:
        """The name to type into WeChat's search to reach this chat (a send, a reply, a screenshot),
        and why not (None: go ahead).  The window finds a chat only by that name and opens the first
        result (window_controller.navigate_to_chat; WeChat 4 cannot be asked which chat opened), so
        a name another chat has too could open that one: refused, nothing is typed (``NAMESAKE``: send
        it by hand, or give her a remark of her own).  ``name``: what to go by when the chat is not
        known (a message's ``group_name``).  A group known only by its id (WeChat gives it no name:
        nobody named it, or it is not read yet) is refused too (``GROUP_NO_NAME``): the search would
        be typed the id."""
        name = self._talker_to_name(talker) or str(name or "").strip()
        if talker.endswith("@chatroom") and (not name or name == talker):
            # (2026-12, the agent's sends go by the chat's own id: a group that got its name after it was read — the
            # operator named it because the bot asked him to — is looked up by that id once more, live, before it is
            # refused.  A group WeChat itself has no name for still cannot be reached: its search finds names only.)
            name = self._group_name_now(talker) or name
        if not name:
            logger.error("Cannot resolve chat_id=%s… to chat name", talker[:8])     # (an id's first characters only)
            return "", SendRefused(UNKNOWN_NAME)
        if name == talker and talker.endswith("@chatroom"):
            refused = SendRefused(GROUP_NO_NAME)
            logger.warning("Not using the WeChat window for %s…: %s", talker[:8], refused.reason)   # (no name in it)
            return name, refused
        other = self._namesake(talker, name)
        if other:
            refused = SendRefused(NAMESAKE.format(name=name))
            logger.warning("Not using the WeChat window for %s: %s (the other chat: %s)",
                           _log_id(talker), refused.reason, _log_id(other))
            return name, refused
        return name, None

    # ── OCR fallback ─────────────────────────────────────────────────

    def _register_groups_without_database(self) -> None:
        """Group names to chat ids when there is no database to look them up in.

        The id only has to lead back to the name: sending goes through the name.
        ``*`` (all groups) cannot be listed without the database.
        """
        for name in self._groups:
            if name and name != "*":
                self._add_talker(name, f"ocr:{name}", is_group=True)

    def _sleep_polling_ocr(self, seconds: float, callback: MessageCallback) -> None:
        """``time.sleep`` that, while the OCR fallback is on, also reads the screen."""
        if self._ocr is None or not self._ocr.active:
            time.sleep(seconds)
            return
        end = time.monotonic() + seconds
        while self._running and time.monotonic() < end:
            self._poll_ocr(callback)
            time.sleep(max(0.0, min(1.0, end - time.monotonic())))

    def _poll_ocr(self, callback: MessageCallback) -> None:
        for found in self._ocr.poll():
            ready = self._message_from_ocr(found)
            if ready is None:
                continue
            group_name, talker, standardized = ready
            msg_id = standardized["message_id"]
            known = self._known_set(talker)
            if msg_id in known:
                continue
            known.add(msg_id)
            # Not through the burst buffer: it holds a message until _poll_cycle flushes it (which
            # does not run while the database is down) and would merge different people's lines,
            # since every line has the same unknown speaker.  The looks are seconds apart anyway.
            self._dispatch_message(standardized, callback)

    def _group_for_title(self, title: str) -> tuple[str, str] | None:
        """``(name, chat id)`` of the group read that this window title is: the only one of that name,
        or (for a long name that the window shows cut off with an ellipsis) the only group that starts
        with what is shown.  Two groups of the name: None (the screen cannot tell which it is)."""
        groups = [(name, talker) for talker, name in list(self._chat_names.items())
                  if self._chat_is_group.get(talker)]
        wanted = _name_key(title)
        same = [group for group in groups if _name_key(group[0]) == wanted]
        if same:
            return same[0] if len(same) == 1 else None
        if wanted.endswith(("…", "...")):
            head = wanted.rstrip("….")
            if len(head) >= 3:
                starts = [group for group in groups if _name_key(group[0]).startswith(head)]
                if len(starts) == 1:
                    return starts[0]
        return None

    def _message_from_ocr(self, found):
        """``(group name, chat id, standard message)`` for a line read from the screen, or None.

        Only the groups in ``WECHAT_GROUPS`` are answered; a title with no member count is a
        private chat, which OCR does not serve.
        """
        text = str(found.text or "").strip()
        title = str(found.title_clean or "").strip()
        if not text or not title or not found.is_group:
            return None
        group = self._group_for_title(title)
        if group is None:
            return None
        group_name, talker = group
        timestamp = int(time.time())
        bot_names = {self._bot_name, getattr(self._config, "bot_display_name", None) or ""}
        bot_names.discard("")
        digest = hashlib.md5(f"ocr|{talker}|{text}|{timestamp}".encode("utf-8")).hexdigest()
        return group_name, talker, {
            "message_id": digest,
            "chat_id": talker,
            "group_name": group_name,
            "chat_name": group_name,
            "sender_id": OCR_SENDER,
            "sender_name": OCR_SENDER,
            "content": text,
            "msg_type": 1,
            "msg_subtype": 0,
            "server_id": "",
            "media_base_dir": "",
            "media_hint": "",
            "media_kind": "",
            "media_path": "",
            "file_name": "",
            "file_size": 0,
            "timestamp": timestamp,
            "is_at_mentioned": any(f"@{name}" in text for name in bot_names),
            # (the same keys as a database message: ``_at_me``.  Read off the screen there is no message source and no
            # sender id, so only BOT_DISPLAY_NAME as a whole name tells; PRM never takes such a line for a boss's ask)
            "at_me": _names_mentioned(text, bot_names),
            "is_group": True,
            "is_system_join": False,
            "new_member_id": "",
            "is_reply_to_bot": False,
            "quoted_sender_id": "",
            "quoted_sender_name": "",
            "quoted_content": "",
            "quoted_server_id": "",
            "quoted_type": "",
            "quoted_from_usr": "",
            "special": {},
            "_legacy_ids": [],                  # an OCR line's id was always made this way
        }

    # ── Message polling ──────────────────────────────────────────────

    def _poll_cycle(self, callback: MessageCallback) -> None:
        if self._client is None or not getattr(self._client, "is_open", False):
            raise RuntimeError("the WCDB database is not open")
        self._reads = [0, 0]
        self._refresh_private_chats_if_due()
        self._admit_catch_up_chats()
        self._admit_watched_groups()
        for talker, group_name in list(self._chat_names.items()):     # every chat read, by its id
            if not self._running:
                break
            self._poll_group(group_name, talker, callback)
        self._flush_due_bursts(callback)
        if self._confirm is not None:
            self._confirm.keep_chats(self._chat_names)   # (a chat read no more: what it awaited is never reported)
        made, failed = self._reads
        if made and failed == made:
            # Not one chat could be read: the database cannot be (a stale handle answers every call
            # with an error code).  Raised so the loop counts it: re-open, OCR fallback, db_readable.
            raise WcdbCallError("wcdb_get_messages", detail=(
                f"every chat read of this poll failed ({failed} of {made}): the WeChat database cannot be read"))
        # Check shutdown signal before sleeping so stop() is responsive
        if not self._running:
            return
        time.sleep(self._poll_sec)

    def set_private_filter(self, accept) -> None:
        """Also read the private chats ``accept(username)`` says yes to, whatever PRIVATE_CHATS
        says (PRM_COPILOT: the registered creators).  Needs PRIVATE_CHAT_ENABLED=true."""
        self._private_filter = accept
        self._tracked = {}

    def refresh_private_chats_soon(self) -> None:
        """The next poll looks for newly allowed private chats at once (a creator was registered)."""
        self._last_session_refresh = 0.0

    def set_catchup_floor(self, floor) -> None:
        """The WeChat edge (PRM_EDGE): ``floor(chat)`` is when it last handled a listed chat
        (``EdgeService.catchup_floor``; None: nothing kept).  With PRM_CATCHUP_HOURS on, the
        lines of a listed chat written after it are handed on after a restart (``_catchup``)."""
        self._catchup_floor = floor
        self._tracked = {}

    def set_own_message_hook(self, hook) -> None:
        """``hook(msg)`` hears this account's own lines in the private chats the filter wants
        (PRM_COPILOT: a registered creator's chat, where an operator may reply by hand)."""
        self._own_message_hook = hook

    def set_own_line_feed(self, feed) -> None:
        """``feed(msg)`` hears EVERY line of this account's own the poll loop finds, in any chat it reads (AGENT_MODE: the agent
        must learn that an operator answered by hand, whatever the chat), before the filters that decide whether the
        own-message hook hears it, and whether or not there is such a hook (src/relay/agent_events.py ``own_line``).  None:
        nothing (the default: the backend behaves as without it).  Its failure never disturbs the poll loop."""
        self._own_line_feed = feed

    def set_sent_hook(self, hook) -> None:
        """``hook(chat_id, text)`` hears each text the bot sent (``send_text``: the relay's, PRM's; a route reply's
        bubbles), once WeChat took it, in the order sent (under the window lock): 微信里审批草稿 (PRM_WECHAT_REVIEW) keeps
        the last thing the bot said in the admin's chat (src/prm/wechat_review.py ``note_sent``).  Files are not told."""
        self._sent_hook = hook

    def _tell_sent(self, chat_id: str, text: str, sent) -> None:
        hook = self._sent_hook
        if hook is None or not sent:
            return
        try:
            hook(str(chat_id or ""), str(text or ""))
        except Exception:
            logger.exception("The sent hook failed; sending goes on")

    def set_read_back_hook(self, hook) -> None:
        """``hook(chat_id, text, written)`` hears each text line of this account's own read back from a private chat the
        poll reads (``_poll_group``), with WeChat's time (``written``): 微信里审批草稿 learns when WeChat shows its
        notification (src/prm/wechat_review.py ``note_read_back``: a bare 「1」 written after it, on WeChat's clock)."""
        self._read_back_hook = hook

    def _tell_read_back(self, standardized: dict) -> None:
        hook = getattr(self, "_read_back_hook", None)
        if hook is None or standardized.get("is_group", True) or int(standardized.get("msg_type", 1) or 1) != 1:
            return
        try:
            hook(str(standardized.get("chat_id") or ""), str(standardized.get("content") or ""),
                 float(standardized.get("timestamp") or 0))
        except Exception:
            logger.exception("The read-back hook failed; polling goes on")

    # ── SEND_CONFIRM: did a typed text show in its chat? (src/wechat/send_confirm.py) ──

    def set_unconfirmed_hook(self, hook, *, admin_ok=None) -> None:
        """``hook(chat_id, text, sent_at)`` hears, once, each text the window typed (``send_text``, a route reply's
        bubble) that its chat never showed (SEND_CONFIRM on: not read back while the chat was read for SEND_CONFIRM_SEC;
        ``sent_at``: this PC's time of its first send).  The admin's own chat's are first sent again here
        (SEND_CONFIRM_RESENDS) and told only when none of them showed.  Called in a worker thread (it may send).
        ``admin_ok()`` (PrmService.admin_chat_ok): is ADMIN_WXID the admin's own chat now?  False (it is a registered
        creator's wxid, say): nothing is sent again there, a creator never gets a text twice."""
        self._unconfirmed_hook = hook
        self._admin_ok = admin_ok

    def chat_name(self, chat_id: str) -> str:
        """The name the bot knows a chat by ("" for none), quietly (no log): a chat read, else one of the last session
        list (the admin's line about a text that did not show, src/wechat/send_confirm.py ``UnshownTeller``)."""
        chat_id = str(chat_id or "")
        name = self._chat_names.get(chat_id) or self._session_names.get(chat_id) or ""
        return "" if name == chat_id else str(name)

    def _admin_chat(self) -> str:
        """ADMIN_WXID's own private chat ("" when none, a group's id, or one ``admin_ok`` says is no admin's chat)."""
        admin = str(getattr(self._config, "admin_wxid", "") or "").strip()
        if not admin or admin.endswith("@chatroom"):
            return ""
        check = getattr(self, "_admin_ok", None)
        if check is not None:
            try:
                if not check():
                    return ""
            except Exception:
                logger.exception("SEND_CONFIRM: could not tell whether ADMIN_WXID is the admin's own chat")
                return ""
        return admin

    def _await_read_back(self, chat_id: str, text: str, started: float, *, sent_at: Optional[float] = None,
                         tries: int = 1) -> None:
        """SEND_CONFIRM: a text the window reports as typed into ``chat_id`` (its send began at ``started``, the
        confirm's clock) is awaited until its line is read back, when it can be: the bot runs, this account's wxid is
        known (its own lines are told by it), and the poll reads the chat (a private chat it reads, a group WECHAT_GROUPS
        names or a watched one).  Not in a group the poll does not watch when the text has words its keyword filter
        drops (GROUP_FILTER_KEYWORDS, a join line: never read back): taken as shown.  A group's line is compared as the
        poll reads it (WCDB's ``wxid_…:`` prefix taken off)."""
        confirm = self._confirm
        chat_id = str(chat_id or "")
        if confirm is None or not self._running or not self.own_wxid() or chat_id not in self._chat_names:
            return
        key_text = text
        if self._chat_is_group.get(chat_id, chat_id.endswith("@chatroom")):
            if not self._is_watched(chat_id) and (any(word in text for word in GROUP_FILTER_KEYWORDS)
                                                  or _JOIN_PATTERN.search(text)):
                return
            key_text = _strip_wechat_group_sender_prefix(text)
        confirm.await_read_back(chat_id, text, started, sent_at=time.time() if sent_at is None else sent_at,
                                tries=tries, key_text=key_text)

    def _saw_own_line(self, talker: str, standardized: dict, my_wxid: str) -> None:
        """SEND_CONFIRM: a row of a poll (seen before or not) that is this account's own text line: it confirms an
        awaited text with its words (``SendConfirm.saw_own_line``)."""
        if (my_wxid and int(standardized.get("msg_type", 0) or 0) == 1
                and self._line_is_own(standardized, my_wxid)):
            self._confirm.saw_own_line(talker, str(standardized.get("message_id") or ""),
                                       str(standardized.get("content") or ""))

    def _chat_read_back(self, talker: str) -> None:
        """SEND_CONFIRM: ``talker`` was read just now (its poll is healthy): the clocks of its awaited texts run, and one
        that did not show in time is reported (``_not_shown``).  Nothing while the bot stops."""
        confirm = self._confirm
        if confirm is None or not self._running:
            return
        for pending in confirm.chat_read(talker):
            self._not_shown(pending)

    def _not_shown(self, pending: Pending) -> None:
        """A text not read back in time (the poll thread): one WARNING line (the chat id's first 8 characters, the
        text's length, never the text).  The admin's own chat's: sent again (``_send_again``, SEND_CONFIRM_RESENDS at
        most), an ERROR line after the last; anything else: told to the unconfirmed hook, never sent again (both in a
        worker thread: a send takes seconds)."""
        chat, chars = pending.chat, len(pending.text)
        if chat == self._admin_chat():
            if pending.tries <= SEND_CONFIRM_RESENDS:
                logger.warning("SEND_CONFIRM: %d chars sent to the admin's chat (%s…) did not show there within %d s; "
                               "sent again (%d of %d)", chars, chat[:8], SEND_CONFIRM_SEC, pending.tries,
                               SEND_CONFIRM_RESENDS)
                self._in_worker(self._send_again, pending)
                return
            logger.error("SEND_CONFIRM: %d chars for the admin's chat (%s…) did not show there after %d sends; "
                         "given up", chars, chat[:8], pending.tries)
        else:
            logger.warning("SEND_CONFIRM: %d chars sent to %s… did not show in the chat within %d s; not sent again",
                           chars, chat[:8], SEND_CONFIRM_SEC)
        self._in_worker(self._tell_unconfirmed, pending)

    def _in_worker(self, fn, *args) -> None:
        """``fn(*args)`` in the callback pool (never in the poll thread); nothing while the bot stops."""
        pool = self._pool
        if pool is None or not self._running:
            return
        try:
            pool.submit(fn, *args)
        except RuntimeError:                        # (the pool shut down meanwhile: the bot stops)
            pass

    def _send_again(self, pending: Pending) -> None:
        """A text for the admin's own chat that did not show, typed again (the same text; a worker thread).  Never told
        to the sent hook: 微信里审批草稿 noted it when it first went out, and its read-back now is that one's, as a
        notification that came late (src/prm/wechat_review.py ``note_read_back``).  Awaited as a send is, one try
        more; a window that cannot type it is a try too.  None typed: ERROR, and the hook hears it."""
        tries = pending.tries
        while self._running and tries <= SEND_CONFIRM_RESENDS:
            tries += 1
            name, refused = self._window_target(pending.chat)
            if refused is not None:
                break
            with self._window_lock:
                started = self._confirm.now()
                sent = self._send_and_confirm(name, pending.chat, pending.text)
                if sent:
                    self._await_read_back(pending.chat, pending.text, started, sent_at=pending.sent_at, tries=tries)
                    return
        if not self._running:
            return
        logger.error("SEND_CONFIRM: %d chars for the admin's chat (%s…) could not be sent again; given up",
                     len(pending.text), pending.chat[:8])
        self._tell_unconfirmed(pending)

    def _tell_unconfirmed(self, pending: Pending) -> None:
        hook = self._unconfirmed_hook
        if hook is None:
            return
        try:
            hook(pending.chat, pending.text, pending.sent_at)
        except Exception:
            logger.exception("The unconfirmed hook failed")

    def own_wxid(self) -> str:
        """This WeChat account's wxid ("" when not known yet): ``myWxid``, the name of WeChat 4's data folder, which
        carries a suffix (wxid_abc_b6ce) that its own lines and the group member lists do not (wxid_abc; new_friends
        ``is_me``).  ``group_members`` and ``boss_groups`` give this account's own entry under this id."""
        return str(getattr(self._client, "_config", {}).get("myWxid", "") or "") if self._client else ""

    # ── Readers beside the poll loop (src/wechat/new_friends.py) ─────

    def with_client(self, fn):
        """``fn(client)`` under the client lock: another reader of the WeChat database beside the
        poll loop (the new-friend scan), one call at a time so polling waits for one call at most.
        None while the database is not open."""
        with self._client_lock:
            client = self._client
            if client is None or not getattr(client, "is_open", False):
                return None
            return fn(client)

    def recent_sessions(self, max_age: float):
        """The session list the poll loop read last (``_refresh_private_chats_if_due``,
        ``_resolve_groups``) when it is at most ``max_age`` seconds old, else None."""
        seen = self._sessions_read
        if seen is None or time.monotonic() - seen[0] > max_age:
            return None
        return seen[1]

    def note_private_name(self, wxid: str, name: str) -> None:
        """A new friend's name (src/wechat/new_friends.py): a name lookup that missed before she was
        a contact is replaced (the poll loop then finds her chat), and with a private filter
        (PRM_COPILOT / PRM_EDGE) the console's and the Mac's lists of private chats offer her."""
        wxid, name = str(wxid or "").strip(), str(name or "").strip()
        if not wxid or not name or name == wxid:
            return
        remember = getattr(self._client, "remember_nickname", None)
        if callable(remember):
            remember(wxid, name)
        self._session_names[wxid] = name           # a send to someone else of her name is refused
        if self._private_filter is not None:
            self._save_private_names({wxid: name})

    # ── 三方群 (src/prm/three_party.py) ──────────────────────────────

    def chat_target(self, talker: str) -> tuple[str, str]:
        """The name the window types to reach this chat (``_window_target``, a send's) and why it may not be used
        ("" = it may): 三方群 searches her by that name in WeChat's 「发起群聊」 window, so a name another chat has too
        is refused as a send is."""
        name, refused = self._window_target(str(talker or ""))
        return name, (str(getattr(refused, "reason", "") or "不能用这个名字") if refused is not None else "")

    def group_ids(self) -> Optional[set]:
        """The group chats of WeChat's session list now (their ids), read beside the poll loop (``with_client``):
        what was there before a group is made.  None while the database cannot be read."""
        def read(client) -> set:
            return {str(s.get("username") or "") for s in client.get_sessions() or [] if isinstance(s, dict)
                    and str(s.get("username") or "").endswith("@chatroom")}
        try:
            return self.with_client(read)
        except Exception:
            logger.warning("三方群: the session list could not be read", exc_info=True)
            return None

    def find_group_with(self, member: str, known) -> Optional[dict]:
        """A group chat of the session list now that is not in ``known`` (``group_ids`` from before it was made) and
        has ``member`` (a wxid) among its members: ``{"chat", "name", "members"}`` (its id, the name WeChat gives it,
        how many are in it), or None (not there yet, or the database cannot be read)."""
        known = set(known or ())

        def read(client) -> Optional[dict]:
            for session in client.get_sessions() or []:
                chat = str((session or {}).get("username") or "") if isinstance(session, dict) else ""
                if not chat.endswith("@chatroom") or chat in known:
                    continue
                users = [str(m.get("username") or m.get("userName") or "") for m in client.get_group_members(chat) or []
                         if isinstance(m, dict)]
                if member in users:
                    names = client.get_display_names([chat]) or {}
                    return {"chat": chat, "name": str(names.get(chat) or ""), "members": len(users)}
            return None
        try:
            return self.with_client(read)
        except Exception:
            logger.warning("三方群: the new group could not be looked for", exc_info=True)
            return None

    # ── 老板拉的群 (src/prm/boss_groups.py) ───────────────────────────────
    # A boss (PRM_GROUP_WITH) makes a small group of himself, a creator who is his friend and this account; PRM takes
    # it over and drafts her lines there.  These readers run beside the poll loop (PRM's thread), one database call
    # per ``with_client`` (the poll loop waits for one call at most); the watch is the poll loop's.

    def contact_ids(self, names) -> dict:
        """Each name as PRM_GROUP_WITH writes it (a boss: a contact's name as this account sees it, the remark when
        one is set) -> the one wxid with that name, or None when nobody has it or more than one has (never a guess).
        Names compare as the same-name rule does (no spaces, no case: ``_name_key``).  Everyone the database shows
        with a name counts (``_people``): the private chats of the session list and of the console's list, and the
        members of every group of the session list (a boss is in each group he makes); this account never does.
        The keys are the names as given; all None while the database cannot be read.  Logs counts only."""
        asked = [str(name) for name in names or []]
        found: dict = {name: None for name in asked}
        keys = {name: _name_key(name) for name in asked if _name_key(name)}
        if not keys:
            return found
        people = self._people()
        if people is None:
            return found
        for name, key in keys.items():
            ids = {wxid for wxid, other in people.items() if _name_key(other) == key}
            found[name] = next(iter(ids)) if len(ids) == 1 else None
        logger.debug("老板拉的群: %d of %d name(s) are one contact's", sum(1 for v in found.values() if v),
                     len(found))
        return found

    def boss_groups(self, members_any, known, max_members) -> Optional[list]:
        """The group chats of the session list now that are not in ``known`` (PRM's baseline and the groups it has
        seen to) and have a wxid of ``members_any`` (the bosses') among their members, with at most ``max_members``
        members (this account included), the one begun last first::

            [{"chat": id, "name": its name in WeChat ("" when none), "members": [{"wxid", "name"}],
              "created_at": its oldest line's time or None, "history_complete": bool, "joined_at": float or None}]

        Members as ``group_members`` gives them.  From its latest CATCHUP_READ lines (read once a run, ``_history_of``):
        ``created_at``, the time of the oldest of them (when this account was added, for a new group: WeChat shows
        a new member nothing from before); ``history_complete``, fewer rows than CATCHUP_READ came back (the group's
        whole history was read); ``joined_at``, the time of WeChat's line among them that this account was added
        or invited, or made the group with others (``JOINED_LINE``; the oldest when there are more), None when none
        is there.  PRM takes over only a group that is really new for us.

        A group whose members or lines cannot be read now is given as ``{"chat": id, "unreadable": True}``, those two
        keys only, in its place by its session's time (it may be a boss's: PRM never counts it as looked at and asks
        again at the next call): its members answered with an error code, or with no member at all (a group always has
        this account: WeChat may not have written a new group's members yet), or its lines could not be read (an error
        code, the database closed while they were read).  None while the database cannot be read (the session list,
        or the database closed meanwhile).  Every new group's member list is read (who is in it, how many); names and
        lines are read only for the groups given (a big group's never are)."""
        from .new_friends import session_time

        wanted = {str(wxid).strip() for wxid in members_any or () if str(wxid or "").strip()}
        known = {str(chat) for chat in known or ()}
        try:
            limit = int(max_members)
        except (TypeError, ValueError):
            limit = 0
        unreadable = 0
        try:
            sessions = self.with_client(lambda client: client.get_sessions())
            if sessions is None:
                return None
            groups: dict[str, Optional[float]] = {}
            for session in sessions or []:
                chat = _session_username(session) if isinstance(session, dict) else ""
                if chat.endswith("@chatroom") and chat not in known and chat not in groups:
                    groups[chat] = session_time(session)
            found = []
            for chat, last_at in (groups.items() if wanted else ()):
                try:
                    rows = self.with_client(lambda client, chat=chat: client.get_group_members(chat))
                    if rows is None:
                        return None
                    members = _member_rows(rows)
                    if members and (len(members) > limit or not wanted & {wxid for wxid, _ in members}):
                        continue                # (no boss in it, or too many members: no boss group)
                    names = self._display_names([chat] + [wxid for wxid, _ in members]) if members else {}
                    if names is None:
                        return None
                except WcdbCallError:           # (an error code for this group: the others are read all the same)
                    members, names = [], {}
                history = self._history_of(chat) if members else None
                if history is None:             # (its members or its lines cannot be read now: asked again next call)
                    unreadable += 1
                    found.append(({"chat": chat, "unreadable": True}, last_at))
                    continue
                found.append(({"chat": chat, "name": names.get(chat, ""),
                               "members": self._members_out(members, names), **history}, last_at))
        except Exception:
            logger.warning("老板拉的群: the groups could not be looked at", exc_info=True)
            return None
        found.sort(key=lambda item: -float(item[0].get("created_at") or item[1] or 0))
        logger.debug("老板拉的群: %d new group(s) looked at, %d with a boss and at most %d members, %d not readable now",
                     len(groups), len(found) - unreadable, limit, unreadable)
        return [group for group, _ in found]

    def wechat_now(self) -> Optional[float]:
        """WeChat's clock now, as near as its database tells it (老板拉的群: PRM takes its baseline in it and compares a
        group's own WeChat times with it, ``joined_at`` / ``created_at``; this PC's clock may be hours off): the newest
        session time of the session list now, in seconds (``session_time``), taking each session's ``last_timestamp``
        (when its last line was written) before its ``sort_timestamp`` (the list's order key: it need not be a line's
        time, a draft may move it).  At most WeChat's now: on a quiet account, when anything was written last.  None
        while the database cannot be read, or when no session gives a time.  Quiet: no name is ever logged (a debug
        line when the session list cannot be read)."""
        from .new_friends import session_time

        try:
            sessions = self.with_client(lambda client: client.get_sessions())
        except Exception:
            logger.debug("老板拉的群: no session list to tell WeChat's time by", exc_info=True)
            return None
        if sessions is None:
            return None
        times = []
        for session in sessions or []:
            if not isinstance(session, dict):
                continue
            at = session_time({key: session[key] for key in ("last_timestamp", "lastTimestamp") if key in session})
            at = at if at is not None else session_time(session)
            if at is not None:
                times.append(at)
        return max(times) if times else None

    def group_members(self, chat: str) -> Optional[list]:
        """A group's members now, ``[{"wxid", "name"}]`` in the database's order: ``name`` = the name this account sees
        (get_display_names: the remark or her nickname), else one her member row gives (her nickname in the group),
        else ""; this account's own entry is under ``own_wxid()``.  None while the database cannot be read, or when it
        gives no member at all (a group always has this account: an empty list is a read that failed)."""
        chat = str(chat or "").strip()
        try:
            rows = self.with_client(lambda client: client.get_group_members(chat))
            members = _member_rows(rows) if rows is not None else []
            names = self._display_names([wxid for wxid, _ in members]) if members else None
        except Exception:
            logger.warning("老板拉的群: the members of %s… could not be read", chat[:8], exc_info=True)
            return None
        if names is None:
            return None
        return self._members_out(members, names)

    def watch_group(self, chat: str, since: float) -> None:
        """From the next poll on, read this group whatever WECHAT_GROUPS says, and hand its lines through the route as
        group messages (the standardized shape: ``is_group`` True, ``chat_id`` = the group, ``sender_id`` = the
        member's wxid …), each on its own and in order (in the poll thread); this account's own lines go to the
        own-message hook instead, and WeChat's lines there (no sender: joins, 拍一拍, a recall) go through the route
        too.  First, once, its catch-up: the lines written at ``since`` or later (``timestamp >= since``) that were not
        handed on before (stored by the route, or handed on in this run), oldest first (``_watch_catch_up``);
        ``watch_caught_up`` is True once it has run.  In memory: PRM watches every linked group again at start,
        ``since`` = its last handled line + 1 s (this account's lines are never stored: one read back before the
        stop, at that line's second or earlier, is not handed on again).  Watching a watched group again runs its
        catch-up again (nothing goes twice)."""
        chat = str(chat or "").strip()
        if not chat.endswith("@chatroom"):
            logger.warning("老板拉的群: %s… is no group chat; not watched", chat[:8])
            return
        try:
            since = float(since or 0)
        except (TypeError, ValueError):
            since = 0.0
        with self._catch_up_lock:
            entry = self._watched.setdefault(chat, {"since": since, "name": "", "looked_at": None})
            entry["since"] = min(float(entry["since"]), since)
            entry["caught_up"] = False                   # (watch_caught_up: until the catch-up below has run)
            pending = self._watch_pending.get(chat)
            self._watch_pending[chat] = since if pending is None else min(pending, since)
            self._unwatched.discard(chat)
        logger.info("老板拉的群: watching group %s… (its lines since %s are handed on once)", chat[:8],
                    time.strftime("%m-%d %H:%M", time.localtime(since)))

    def watch_caught_up(self, chat: str) -> bool:
        """Has the watch's catch-up for this group (``_watch_catch_up``: its lines since ``since`` handed on, the boss's
        introduction among them) run since the latest ``watch_group`` call?  False while it is still to run (the next
        poll; a group that cannot be read now, or a database that cannot, waits longer) or the group is not watched.
        PRM waits for it before it asks for the group 开场白."""
        chat = str(chat or "").strip()
        with self._catch_up_lock:
            entry = self._watched.get(chat)
            return bool(entry is not None and entry.get("caught_up"))

    def has_private_chat(self, wxid: str) -> bool:
        """Has this account a private chat with her that the window could reach (she is our friend)?  True when a place
        ``_window_target`` / ``_talker_to_name`` go by knows a name for her private chat: the chats read, the last
        session list, data/private_chat_names.json (the private chats WeChat listed before).  A name another chat has
        too still counts (her chat is there; a send to it is refused, ``NAMESAKE``, until she has a remark of her
        own).  Quiet: nothing is logged and nothing read from the database, and her chat is not read because of it
        (``chat_target`` logs an ERROR for a creator who is no friend of ours, and reads a chat it finds).  Never for a
        group, an official account, WeChat's own chats or this account."""
        from .new_friends import is_person_chat

        wxid = str(wxid or "").strip()
        if not is_person_chat(wxid, self.own_wxid()):
            return False
        return any(str(names.get(wxid) or "").strip()
                   for names in (self._chat_names, self._session_names, self._listed_private_names()))

    def unwatch_group(self, chat: str) -> None:
        """Stop the watch: from the next poll on the group is read only if WECHAT_GROUPS names it, as any group (its own
        lines to no hook, its lines silent); a catch-up not run yet is dropped."""
        chat = str(chat or "").strip()
        with self._catch_up_lock:
            was = self._watched.pop(chat, None)
            self._watch_pending.pop(chat, None)
            if was is not None:
                self._unwatched.add(chat)
        if was is not None:
            logger.info("老板拉的群: group %s… is not watched any more", chat[:8])

    # ── 接手任何合作群 (src/prm/group_link.py) ─────────────────────────────
    # An operator links any group to a creator from WeChat (「接群」): the groups to choose from, then what was said in
    # the one chosen, read once before the watch (``watch_group``) starts after it.  Beside the poll loop, one database
    # call per ``with_client``.

    def recent_groups(self, limit: int = 10, skip=(), name: str = "", sizes: bool = True) -> Optional[list]:
        """The group chats of WeChat's session list now that are not in ``skip`` (the groups PRM drafts in already), the
        one active last first (``_session_last_at``)::

            [{"chat": id, "name": its name in WeChat ("" when nobody named it), "size": members, this account too
              (None when they could not be read), "last_at": its session time (WeChat's clock) or None}]

        At most ``limit`` (0: all).  ``name``: only the groups of that name, whenever they were active (``_name_key``:
        no spaces, no case).  ``sizes`` False (PRM's own scan of every group, once a minute: BossGroups.auto_scan): no
        group's members are read, every ``size`` is None (two database calls in all: the session list and the names).
        None while the database cannot be read.  Quiet: a debug line of counts only."""
        skip = {str(chat) for chat in skip or ()}
        key = _name_key(name)
        try:
            limit = max(0, int(limit or 0))
        except (TypeError, ValueError):
            limit = 0
        out: list[dict] = []
        try:
            sessions = self.with_client(lambda client: client.get_sessions())
            if sessions is None:
                return None
            groups: dict[str, Optional[float]] = {}
            for session in sessions or []:
                chat = _session_username(session) if isinstance(session, dict) else ""
                if chat.endswith("@chatroom") and chat not in skip and chat not in groups:
                    groups[chat] = _session_last_at(session)
            order = sorted(groups, key=lambda chat: -(groups[chat] or 0))
            names = self._display_names(order) if order else {}
            if names is None:
                return None
            for chat in order:
                group_name = names.get(chat, "")
                if key and _name_key(group_name) != key:
                    continue
                try:
                    rows = self.with_client(lambda client, chat=chat: client.get_group_members(chat)) if sizes else None
                except WcdbCallError:            # (an error code for this group: its size is not known)
                    rows = None
                members = _member_rows(rows) if rows is not None else []
                out.append({"chat": chat, "name": group_name, "size": len(members) or None, "last_at": groups[chat]})
                if limit and len(out) >= limit:
                    break
        except Exception:
            logger.warning("接手的群: the groups could not be listed", exc_info=True)
            return None
        logger.debug("接手的群: %d group(s) of the session list, %d given", len(groups), len(out))
        return out

    def group_lines(self, chat: str, since: float, voices=()) -> Optional[list]:
        """A group's lines written at ``since`` or later (``timestamp >= since``), oldest first, from its latest
        CATCHUP_READ rows, standardized as a watched group's are (``_standardize(watched=True)``: no line left out by
        the keyword filter, the sender's prefix taken off): this account's own lines too (``is_own`` True, by the wxid
        alone: new_friends ``is_me``), WeChat's own lines (no sender) as they are, every other line marked
        ``_not_self_by_id``.  A voice message of a sender in ``voices`` is recognized (``_try_voice``), any other's is
        「[语音]」.  Nothing is marked seen or handed on: PRM reads a group an operator links by hand once
        (src/prm/group_link.py) and then watches it from the second after the newest line it read.  None when the
        lines cannot be read now (not a group, an error code, the database closed, this account's wxid not known yet:
        its lines could not be told).  Logs the group id's first characters and a count only."""
        from .new_friends import is_me

        chat = str(chat or "").strip()
        my_wxid = self.own_wxid()
        if not chat.endswith("@chatroom") or not my_wxid:
            return None
        try:
            since = float(since or 0)
        except (TypeError, ValueError):
            since = 0.0
        voices = {str(v).strip() for v in voices or () if str(v or "").strip()}
        out: list[dict] = []
        try:
            rows = self.with_client(lambda client: client.get_messages(talker=chat, limit=CATCHUP_READ))
            if rows is None:
                return None
            names = self.with_client(lambda client: client.get_display_names([chat]))
            group_name = " ".join(str((names or {}).get(chat) or "").split()) if isinstance(names, dict) else ""
            group_name = group_name if group_name and group_name != chat else chat
            for msg in reversed(list(rows or [])):
                if not isinstance(msg, dict):
                    continue
                standardized = self._standardize(msg, group_name, chat, resolve_voice=False, is_group=True,
                                                 watched=True)
                if standardized is None or int(standardized.get("timestamp") or 0) < since:
                    continue
                sender = str(standardized.get("sender_id") or "")
                if standardized.get("msg_type") == 34 and sender in voices:
                    standardized = self._standardize(msg, group_name, chat, is_group=True, watched=True) or standardized
                if sender and is_me(sender, my_wxid):
                    standardized["is_own"] = True
                else:
                    standardized["_not_self_by_id"] = True
                out.append(standardized)
        except Exception:
            logger.warning("接手的群: the lines of %s… could not be read", chat[:8], exc_info=True)
            return None
        logger.info("接手的群 %s…: %d line(s) since %s read", chat[:8], len(out),
                    time.strftime("%m-%d %H:%M", time.localtime(since)))
        return out

    # ── 读聊天 (CLAUDE_RELAY_READ_CHATS, src/relay/peek.py) ─────────────────────────
    # The Mac asks to read a chat of this account (what the boss just forwarded): read-only, beside the poll loop, one
    # database call per ``with_client``.  Nothing is marked seen, handed to the route or stored: the poller, PRM and
    # the dedup sets never notice a peek.  Logs debug lines only (the relay logs the one INFO line of a read).

    def recent_chats(self, limit: int = 20, query: str = "") -> Optional[list]:
        """The chats of WeChat's session list, the one active last first (``_session_last_at``)::

            [{"chat": id, "name": the name WeChat shows ("" when none is known), "kind": "group" | "private",
              "last_at": its session time (WeChat's clock) or None}]

        Groups and one-to-one chats with people only: no official account, WeCom contact, WeChat's own chats
        (文件传输助手 …) or this account itself (new_friends ``is_person_chat``).  A name from get_display_names (a
        remark before a nickname), else the one the poll loop or data/private_chat_names.json knows.  ``query``: only
        the chats whose name holds it (``_name_key``: no spaces, no case).  At most ``limit`` (0: all).  None while the
        database cannot be read."""
        from .new_friends import is_person_chat

        me = self.own_wxid()
        key = _name_key(query)
        try:
            limit = max(0, int(limit or 0))
        except (TypeError, ValueError):
            limit = 0
        try:
            sessions = self.with_client(lambda client: client.get_sessions())
            if sessions is None:
                return None
            chats: dict[str, Optional[float]] = {}
            for session in sessions or []:
                chat = _session_username(session) if isinstance(session, dict) else ""
                if chat and chat not in chats and (chat.endswith("@chatroom") or is_person_chat(chat, me)):
                    chats[chat] = _session_last_at(session)
            order = sorted(chats, key=lambda chat: -(chats[chat] or 0))
            names = self._display_names(order) if order else {}
            if names is None:
                return None
        except Exception:
            logger.warning("读聊天: the chats could not be listed", exc_info=True)
            return None
        known = {**self._listed_private_names(), **(getattr(self, "_session_names", None) or {})}
        out: list[dict] = []
        for chat in order:
            name = " ".join(str(names.get(chat) or known.get(chat) or "").split())
            name = "" if name == chat else name
            if key and key not in _name_key(name):
                continue
            out.append({"chat": chat, "name": name, "kind": "group" if chat.endswith("@chatroom") else "private",
                        "last_at": chats[chat]})
            if limit and len(out) >= limit:
                break
        logger.debug("读聊天: %d chat(s) of the session list, %d given", len(chats), len(out))
        return out

    def chat_lines(self, chat: str, last: int = 30, before: Optional[float] = None,
                   senders: bool = False, mentions: bool = False) -> Optional[dict]:
        """A chat's latest ``last`` lines (1..PEEK_LAST_MAX) written before ``before`` (a time, WeChat's clock; None:
        now), oldest first, and whether older ones are there: ``{"lines": [...], "more": bool}``.  Each line::

            {"id": its message id (the poller's), "at": its time, "who": "me" | the sender's name | "" (WeChat's own
             lines), "kind": text | image | record | file | voice | video | link | system | other, "text": its words
             (whole up to PEEK_TEXT_CHARS; 「[图片]」, 「[语音]」 (never recognized HERE; one the voice pipeline already
             recognized is 「[语音转写] its words」 and carries them as ``transcript`` too: ``_voice_heard``),
             「[文件] 名字」 …), "has_image": bool}

        and, for a reply, ``quote`` (the words it quotes); for a forwarded 聊天记录, ``record``: every entry of it
        (chat_record ``whole``: who, when, what, a record inside it too).  Standardized as the poller does (a group as
        ``group_lines`` reads one: ``watched=True``, the sender's prefix off, no line filtered out; a private chat as
        the poll loop reads it); a member's name the database does not give is 「（没有名字）…<wxid 最后 4 位>」.
        Reads at most PEEK_SCAN_MAX rows back (``_peek_rows``).  Read-only: nothing marked seen, handed on or stored.
        None when it cannot be read (not a group or a person's chat, this account's wxid not known yet, the database
        cannot be read now).  ``senders`` (PRM's draft jobs only, PRM_DRAFT_RECENT_CHAT, src/prm/recent_chat.py: never
        the relay's 读聊天, no wxid leaves this PC that way): each line also has ``sender`` (its sender's wxid, "" for
        WeChat's own lines) and a reply ``quote_kind`` / ``quote_text`` / ``quote_sender`` (src/edge/text.py
        ``quote_parts``, ``quote_sender``), a forwarded 聊天记录 ``parsed`` (chat_record ``parse``'s shape, as the poll loop
        hands it on: PRM_BOSS_PREMISE reads the boss's private chat so, src/prm/premise.py), a creator's profile link its
        ``profile`` (src/edge/text.py ``profile_of``; a 小红书 short link's ``ref``: 达人的平台号自己找 reads a boss's link
        back so, 2026-12-04).  ``mentions`` (PRM only,
        老板在群里 @ 我们没人管时提醒管理员, src/prm/boss_at_tell.py: the boss groups the route does not read): each line of a
        group also has ``at_me``, the poller's own test of an @ of this account (``_at_me``: the message source, else
        「@」 + this account's nickname or BOT_DISPLAY_NAME as a whole name); nothing else changes."""
        from .new_friends import is_me, is_person_chat

        chat = str(chat or "").strip()
        me = self.own_wxid()
        is_group = chat.endswith("@chatroom")
        if not me or not (is_group or is_person_chat(chat, me)):
            return None
        try:
            want = min(PEEK_LAST_MAX, max(1, int(last or 0)))
        except (TypeError, ValueError):
            want = 30
        try:
            before = None if before is None else float(before)
        except (TypeError, ValueError):
            before = None
        try:
            name = self._peek_name(chat)
            read = self._peek_rows(chat, lambda row: before is None or _row_time(row) < before, want)
            if read is None:
                return None
            rows, more = read
            lines = []
            pending = {}
            for row in reversed(rows):
                standardized = self._standardize(row, name, chat, resolve_voice=False, is_group=is_group,
                                                 watched=True if is_group else None, quiet=True)
                if standardized is not None:
                    line = self._peek_line(standardized, row, me, is_me, senders=senders, mentions=mentions)
                    lines.append(line)
                    sid = str(standardized.get("quoted_server_id") or "").strip()
                    if sid and sid != "0" and len(sid) <= 64 and line.get("quote") in ("", "[消息]", "[图片]", "[小程序]"):
                        pending.setdefault(sid, []).append(line)
            if pending:
                try:
                    self._resolve_quotes(chat, name, rows, pending, me, is_me)
                except Exception as exc:
                    logger.debug("引用原文暂不可读 (%s)", type(exc).__name__)
            self._peek_names(lines)
        except Exception:
            logger.warning("读聊天: the lines of %s… could not be read", chat[:8], exc_info=True)
            return None
        logger.debug("读聊天 %s…: %d line(s) read, more: %s", chat[:8], len(lines), more)
        return {"lines": lines, "more": more}

    def _resolve_quotes(self, chat, name, rows, pending, me, is_me):
        """One bounded scan for the whole page, including originals outside last/before. Never recurse or
        use the id in a quote as an image id. Group server ids stay inside the backend."""
        def server(row):
            return str(row.get("server_id") or row.get("serverId") or "").strip()

        matches = [row for row in rows if server(row) in pending]
        missing = pending.keys() - {server(row) for row in matches}
        if missing:
            read = self._peek_rows(chat, lambda row: server(row) in missing, len(missing))
            if read:
                matches.extend(read[0])
        group = chat.endswith("@chatroom")
        for row in matches:
            original = self._standardize(row, name, chat, resolve_voice=False, is_group=group,
                                         watched=True if group else None, quiet=True)
            if not original:
                continue
            src = self._peek_line(original, row, me, is_me)
            card = src.get("card")
            preview = card["title"] if card else src["text"]
            for line in pending[server(row)]:
                if src["id"] == line["id"] or src["at"] > line["at"]:
                    continue
                line.update(quoted_kind="card" if card else src["kind"],
                            quoted_preview=cards.preview(preview, 120))
                if card:
                    line["quoted_card"] = card
                if src["has_image"] or card:
                    line["quoted_image_id"] = src["id"]

    def chat_image(self, chat: str, message_id: str, item: str = "") -> Optional[str]:
        """A readable picture file (WeChat's .dat decoded, src/wechat/media.py, as the relay finds a task's picture:
        attachments ``picture_lookup``) for the picture message ``message_id`` of this chat, found among its latest
        PEEK_SCAN_MAX rows; a thumbnail when only that is there (no screenshot instead: nothing on the screen is
        touched); at most PEEK_PICTURE_MAX_BYTES.  None when there is no such picture message or its file is not on
        this PC (not downloaded yet), or the chat cannot be read.  With ``item`` (a ``pic`` of ``chat_lines``' record:
        「3」, 「3.2」): the picture inside the forwarded 聊天记录 ``message_id`` instead, only a file proven to be it
        (``record_picture``)."""
        from ..relay.attachments import picture_lookup
        from .media import find_recent_image_path
        from .new_friends import is_person_chat

        if str(item or "").strip():
            return self.record_picture(chat, message_id, item)[0]
        chat, wanted = str(chat or "").strip(), str(message_id or "").strip()
        is_group = chat.endswith("@chatroom")
        if not wanted or not (is_group or is_person_chat(chat, self.own_wxid())):
            return None
        try:
            found = self._peek_message(chat, wanted)
            if found is None:
                return None
            picture = found[0]
            if picture.get("media_kind") != "image" or int(picture.get("msg_type") or 0) != 3:
                return None
            path = find_recent_image_path(picture_lookup(self._config, max_bytes=PEEK_PICTURE_MAX_BYTES,
                                                         thumbnail=True), [picture])
        except Exception:
            logger.warning("读聊天: the picture of a message of %s… could not be found", chat[:8], exc_info=True)
            return None
        return path or None

    def chat_file(self, chat: str, message_id: str) -> Optional[dict]:
        """The file of the file message ``message_id`` (an appmsg of type 6) of this chat, found among its latest
        PEEK_SCAN_MAX rows (GET /relay/chat/file, src/relay/peek.py)::

            {"state": "found", "path": the file on this PC, "name": the message's file name, "size": the size its XML says}
            {"state": "absent" | "unproven", "name", "size"}     (nothing downloaded to this PC yet | several that could be it)
            {"state": "not_file"}                                 (the message is not a file message)

        The file is found as the relay finds a file it forwards for a task (src/relay/attachments.py ``resolve``: WeChat's
        ``msg/file/<YYYY-MM>/`` folder, a second copy ``name(1).ext``, the size the message's XML says) and PROVEN to be this
        message's (``prove_received_file``: one candidate only; the message's ``<md5>`` among several or when it has one):
        never the newest file of that name when two could be it.  None when there is no such message in this chat or the
        chat cannot be read.  No window is touched (WeChat downloads a file only when someone opens it), nothing is marked
        seen or stored: read-only, as ``chat_lines``."""
        from ..relay.attachments import prove_received_file
        from .new_friends import is_person_chat

        chat, wanted = str(chat or "").strip(), str(message_id or "").strip()
        if not wanted or not (chat.endswith("@chatroom") or is_person_chat(chat, self.own_wxid())):
            return None
        try:
            found = self._peek_message(chat, wanted)
            if found is None:
                return None
            message, row = found
            name = str(message.get("file_name") or "").strip()
            if int(message.get("msg_type") or 0) != APPMSG_TYPE or not name:
                return {"state": "not_file"}
            appmsg = _appmsg_of(str(row.get("message_content", row.get("content", ""))))
            md5 = _text_at(appmsg, "md5") or _text_at(appmsg, "appattach/md5")
            base = str(getattr(self._config, "wechat_data_dir", "") or "")
            if not base or not os.path.isdir(base):
                base = str(getattr(getattr(self, "_client", None), "_config", {}).get("dbPath", "") or "")
            state, path = prove_received_file(self._config, {**message, "media_base_dir": base}, md5)
        except Exception as e:                      # (the exception's text can carry a path or a file name: its type only)
            logger.warning("读聊天: the file of a message of %s… could not be looked for (%s)", chat[:8], type(e).__name__)
            return None
        answer = {"state": state, "name": name, "size": int(message.get("file_size") or 0)}
        if path is not None:
            answer["path"] = str(path)
        return answer

    def record_picture(self, chat: str, message_id: str, item: str, survey: bool = False,
                       report: Optional[dict] = None) -> tuple:
        """``(path, diag)`` of the picture ``item`` (``chat_lines``' ``pic``: 「3」, 「3.2」 a record deep) inside the
        forwarded 聊天记录 ``message_id`` of this chat (among its latest PEEK_SCAN_MAX rows): ``path`` a readable file
        proven to be that picture (src/wechat/record_pictures.py ``find``: its name carries one of the item's md5s or
        its dataid, or its picture's md5 is the item's, or the layout of its record's 「Rec」 folder; looked for in
        this chat's attach folder only), at most PEEK_PICTURE_MAX_BYTES, ``diag`` None; or ``(None, diag)`` when it is
        a picture of that record whose file is not found (``diag``: record_pictures' facts, shapes only; its
        ``unproven``: files that may be it are there, none proven); ``(None, None)`` when there is no such picture (no
        such message, not a 聊天记录, ``item`` names nothing or no picture of it) or the chat cannot be read.  A
        verified answer is remembered (PEEK_PICTURES_KEEP) while its file is there: the same picture is not searched
        twice.  ``survey``: a ``diag`` also says what the account's other chats' folders hold of it (record_pictures
        ``elsewhere``: slower; the Mac tool's ``--diag``).  ``report`` (tools/record_picture_probe.py): a dict told how
        a file found was found (record_pictures ``find``'s), the picture always looked for afresh.  Read-only, as
        ``chat_lines``."""
        from . import record_pictures
        from .media import CACHE_DIR
        from .new_friends import is_person_chat

        chat, wanted, item = str(chat or "").strip(), str(message_id or "").strip(), str(item or "").strip()
        readable = chat.endswith("@chatroom") or is_person_chat(chat, self.own_wxid())
        if not wanted or not chat_record.PIC_HANDLE.match(item) or not readable:
            return None, None
        memo = getattr(self, "_peek_pictures", None)
        if memo is None:
            memo = self._peek_pictures = {}
        key = (chat, wanted, item)
        if key in memo and report is None:
            source, path = memo[key]
            try:
                if os.path.isfile(source) and 0 < os.path.getsize(path) <= PEEK_PICTURE_MAX_BYTES:
                    from .media import note_source
                    note_source(path, source)      # (图片台账, 2026-12-08)
                    return path, None
            except OSError:
                pass
            memo.pop(key, None)
        try:
            found = self._peek_message(chat, wanted)
            if found is None:
                return None, None
            message, row = found
            if int(message.get("msg_type") or 0) != APPMSG_TYPE or edge_text.record_of(message) is None:
                return None, None
            appmsg = _appmsg_of(str(row.get("message_content", row.get("content", ""))))
            picture = chat_record.picture_item(appmsg, item)
            if picture is None:
                return None, None
            hints = {"local_id": row.get("local_id", row.get("localId")),
                     "server_id": row.get("server_id", row.get("serverId")), "create_time": _row_time(row),
                     "chat": chat}
            path, source, diag = record_pictures.find(self._peek_attach_folders(chat), picture,
                                                      record_at=float(message.get("timestamp") or 0),
                                                      cache_dir=CACHE_DIR, max_bytes=PEEK_PICTURE_MAX_BYTES,
                                                      hints=hints,
                                                      survey=self._peek_attach_roots() if survey else None,
                                                      record=chat_record.record_context(appmsg, item), report=report)
        except Exception:
            logger.warning("读聊天: a picture of a 聊天记录 of %s… could not be looked for", chat[:8], exc_info=True)
            return None, None
        if not path:
            return None, diag
        if len(memo) >= PEEK_PICTURES_KEEP:
            memo.clear()
        memo[key] = (source, path)
        from .media import note_source
        note_source(path, source)                  # (图片台账: when WeChat wrote it, 2026-12-08)
        return path, None

    def card_picture(self, chat: str, message_id: str) -> Optional[str]:
        """卡片上的运单号 (PRM_CARD_WAYBILL, src/prm/card_waybill.py): a readable picture file (WeChat's ``.dat`` decoded into
        media's cache, at most PEEK_PICTURE_MAX_BYTES) of the link or mini program card ``message_id`` of this chat (an
        appmsg of src/wechat/cards.py CARD_KINDS among its latest PEEK_SCAN_MAX rows): the card's own picture WeChat
        stored for THIS message, proven by its name or by what it is (``cards.find_picture``: a file of this chat's
        attach folders named by a name of the row's ``packed_info_data`` or by the thumbnail md5 of its XML; a file of
        WeChat's cache named by its local id and time; a file of those attach folders of about the thumbnail length of
        its XML whose decoded picture has the XML's thumbnail md5, as WeChat 4.1 keeps it: 2026-11-27).  None when there
        is no such card or no such file on this PC, or the chat cannot be read.  Never a file by its time alone, nothing
        on the screen.  Read-only, as ``chat_lines``; one log line of how it went (the chat's first 8 characters, shapes
        and counts)."""
        from .media import CACHE_DIR
        from .new_friends import is_person_chat

        chat, wanted = str(chat or "").strip(), str(message_id or "").strip()
        if not wanted or not (chat.endswith("@chatroom") or is_person_chat(chat, self.own_wxid())):
            return None
        try:
            found = self._peek_message(chat, wanted)
            if found is None:
                return None
            message, row = found
            special = message.get("special") if isinstance(message.get("special"), dict) else {}
            if (int(message.get("msg_type") or 0) != APPMSG_TYPE or edge_text.is_reply(message)
                    or str(special.get("type") or "") not in cards.CARD_KINDS):
                return None
            appmsg = _appmsg_of(str(row.get("message_content", row.get("content", ""))))
            names = [(name, "packed") for name in packed_names(row.get("packed_info_data", row.get("packedInfoData")))]
            names += [(md5, "md5") for md5 in cards.thumb_md5s(appmsg)]
            path, how = cards.find_picture(self._peek_attach_folders(chat), names, float(_row_time(row)),
                                           cache_dir=CACHE_DIR, max_bytes=PEEK_PICTURE_MAX_BYTES,
                                           accounts=[root.parent.parent for root in self._peek_attach_roots()],
                                           chat=chat, local_id=row.get("local_id", row.get("localId")),
                                           create_time=_row_time(row), lengths=cards.thumb_lengths(appmsg))
        except Exception:
            logger.warning("卡片上的运单号: the picture of a card of %s… could not be looked for", chat[:8], exc_info=True)
            return None
        logger.info("卡片上的运单号: the picture of a card of %s…: %s", chat[:8],
                    f"found, {how}" if path else f"not found ({how})")
        return path or None

    def _peek_message(self, chat: str, wanted: str) -> Optional[tuple]:
        """``(standardized, row)`` of the message ``wanted`` among the chat's latest PEEK_SCAN_MAX rows (as
        ``chat_lines`` standardizes them), None when it is not there or the chat cannot be read now."""
        is_group = chat.endswith("@chatroom")
        name = self._peek_name(chat)
        found: list[tuple] = []

        def take(row) -> bool:
            if found:
                return False
            quick = _row_id(row, chat)
            if quick and quick != wanted:       # (a row's id without standardizing it: _message_ids)
                return False
            standardized = self._standardize(row, name, chat, resolve_voice=False, is_group=is_group,
                                             watched=True if is_group else None, quiet=True)
            if standardized is not None and standardized.get("message_id") == wanted:
                found.append((standardized, row))
                return True
            return False

        if self._peek_rows(chat, take, 0) is None or not found:      # (0: it stops at the one found)
            return None
        return found[0]

    def _peek_attach_folders(self, chat: str) -> list:
        """This chat's own attach folders (``msg/attach/<md5 of the chat id>`` in ``_peek_attach_roots``)."""
        digest = hashlib.md5(chat.encode("utf-8")).hexdigest()
        return [root / digest for root in self._peek_attach_roots() if (root / digest).is_dir()]

    def _peek_attach_roots(self) -> list:
        """WeChat's ``msg/attach`` folders on this PC: below WeChat's data folder (WECHAT_DATA_DIR, else the
        database's folder, as ``_standardize`` finds a picture's base) and its ``wxid_*`` accounts, each once."""
        from .media import _candidate_bases

        configured = str(getattr(self._config, "wechat_data_dir", "") or "")
        bases = [configured] if configured and os.path.isdir(configured) else []
        client = getattr(self, "_client", None)
        db_path = str((getattr(client, "_config", None) or {}).get("dbPath", "") or "") if client is not None else ""
        if not bases and db_path:
            bases.append(db_path)
        roots: list = []
        for base in bases:
            for account in _candidate_bases(base):
                root = account / "msg" / "attach"
                if root.is_dir() and str(root).lower() not in {str(r).lower() for r in roots}:
                    roots.append(root)
        return roots

    def _peek_name(self, chat: str) -> str:
        """The name a peeked chat's lines are standardized with (a private chat's lines take it as her name)."""
        known = {**self._listed_private_names(), **(getattr(self, "_session_names", None) or {}),
                 **(getattr(self, "_chat_names", None) or {})}
        if known.get(chat):
            return str(known[chat])
        names = self._display_names([chat]) or {}
        return str(names.get(chat) or chat)

    def _peek_rows(self, chat: str, keep, want: int) -> Optional[tuple]:
        """``(rows, more)``: up to ``want`` of a chat's rows (newest first) that ``keep(row)`` takes, and whether more
        rows it would look at are there.  Read PEEK_PAGE at a time with WCDB's ``offset`` (its first page without one),
        each row once, PEEK_SCAN_MAX rows at most (``more`` True when stopped there).  A DLL that does not page (a page
        past the first gives only rows seen already) is read in one call of PEEK_SCAN_MAX rows from then on (said once
        in the log).  None when the database cannot be read now."""
        got: list[dict] = []
        seen: set = set()
        offset = 0
        paging = getattr(self, "_peek_paging", True)
        while offset < PEEK_SCAN_MAX:
            size = PEEK_PAGE if paging else PEEK_SCAN_MAX
            if offset:
                rows = self.with_client(lambda client, offset=offset, size=size:
                                        client.get_messages(talker=chat, limit=size, offset=offset))
            else:
                rows = self.with_client(lambda client, size=size: client.get_messages(talker=chat, limit=size))
            if rows is None:
                return None
            rows = [row for row in rows or [] if isinstance(row, dict)]
            fresh = []
            for row in rows:
                key = _row_id(row, chat) or _md5(f"{row.get('sender_username', '')}|{_row_time(row)}|"
                                                 f"{str(row.get('message_content', row.get('content', '')))[:200]}")
                if key not in seen:
                    seen.add(key)
                    fresh.append(row)
            if offset and rows and not fresh and paging:
                # the newest rows again: this DLL does not page; one read of PEEK_SCAN_MAX rows (the rows given
                # already are not given twice)
                self._peek_paging = paging = False
                logger.info("读聊天: WeChat's database gives no pages past the first (offset not honoured); "
                            "a chat is read in one call of up to %d rows from now on", PEEK_SCAN_MAX)
                offset = 0
                continue
            for row in fresh:
                if keep(row):
                    got.append(row)
                    if len(got) > want:
                        return got[:want], True
            if len(rows) < size:
                return got, False
            offset += size
        return got[:want], True

    def _peek_line(self, standardized: dict, row: dict, me: str, is_me, senders: bool = False,
                   mentions: bool = False) -> dict:
        """One line of ``chat_lines`` from the standardized message (and its row: a 聊天记录's XML); ``senders``: with
        its sender's wxid and what a reply quotes; ``mentions``: a group line with its ``at_me`` (``chat_lines``)."""
        msg_type = int(standardized.get("msg_type") or 0)
        sender = str(standardized.get("sender_id") or "")
        special = standardized.get("special") if isinstance(standardized.get("special"), dict) else {}
        text = edge_text.message_text(standardized)
        line = {"id": standardized.get("message_id", ""), "at": int(standardized.get("timestamp") or 0)}
        if edge_text.is_notice(standardized):
            who, kind = "", "system"
        else:
            who = "me" if sender and is_me(sender, me) else str(standardized.get("sender_name") or "")
            if edge_text.is_reply(standardized):
                kind = "text"
                quoted = _strip_wechat_group_sender_prefix(str(standardized.get("quoted_content") or ""))
                # (a quoted picture, link or record is its XML: only said to be a message)
                line["quote"] = "[消息]" if quoted.lstrip().startswith("<") else " ".join(quoted.split())[:300]
            elif msg_type == 1:
                kind = "text"
            elif msg_type == 3:
                kind = "image"
            elif msg_type == 34:
                kind, text = "voice", "[语音]"
                heard = self._voice_heard(row)        # (words the voice pipeline already has: handed on, never made here)
                if heard:
                    text, line["transcript"] = f"{VOICE_HEARD_MARK} {heard}", heard
            elif msg_type == 43:
                kind = "video"
            elif msg_type == APPMSG_TYPE and str(standardized.get("file_name") or "").strip():
                kind = "file"
            elif msg_type == APPMSG_TYPE and edge_text.record_of(standardized) is not None:
                kind = "record"
                record = chat_record.whole(_appmsg_of(str(row.get("message_content", row.get("content", "")))))
                title = str(special.get("title") or "")
                text = f"[聊天记录：{title}]" if title else "[聊天记录]"
                if record is not None:
                    line["record"] = record
            else:
                kind = PEEK_APPMSG_KINDS.get(str(special.get("type") or "")) if msg_type == APPMSG_TYPE else None
                kind = kind or "other"
        if msg_type == APPMSG_TYPE and special.get("type") in cards.CARD_KINDS and "quote" not in line:
            line["card"] = cards.summary(standardized)
        if who != "me" and who == sender and sender:
            who = ""                                  # (a name the database does not give: _peek_names fills it)
            line["_sender"] = sender
        line.update(who=who, kind=kind, text=text if len(text) <= PEEK_TEXT_CHARS else
                    text[:PEEK_TEXT_CHARS - 1] + "…", has_image=kind == "image")
        # The local row id is intentionally stable across server acknowledgement.
        # Expose only the two ids needed to bind replies to our own deliveries.
        if not standardized.get("is_group"):
            for key in ("server_id", "quoted_server_id"):
                value = str(standardized.get(key) or "").strip()
                if value and value != "0" and len(value) <= 64 and (key == "quoted_server_id" or who == "me"):
                    line[key] = value
        if mentions and standardized.get("is_group"):
            line["at_me"] = bool(standardized.get("at_me"))
        if senders:
            line["sender"] = sender if kind != "system" else ""
            if kind == "record":
                # (PRM_BOSS_PREMISE: the record as the poll loop hands it on, chat_record ``parse``: the ids WeChat wrote
                # of each person besides the names, src/prm/premise.py)
                line["parsed"] = special.get("record")
            profile = edge_text.profile_of(standardized) if kind in ("link", "other") else None
            if profile is not None:
                # (PRM_ACCOUNT_FIND, 2026-12-04: a creator's profile link read back, as the poll loop hands one on: its
                # platform, title and 小红书 user id; a 小红书 short link by a key of this process only, its address kept
                # in memory, src/edge/profile_links.py ``remember_short``)
                ref = profile_links.remember_short(edge_text._url(standardized)) if profile.get("short") else ""
                line["profile"] = {**profile, **({"ref": ref} if ref else {})}
            if "quote" in line:
                quoted_kind, quoted_words = edge_text.quote_parts(standardized)
                line.update(quote_kind=quoted_kind, quote_text=quoted_words[:PEEK_TEXT_CHARS],
                            quote_sender=edge_text.quote_sender(standardized))
        return line

    def _peek_names(self, lines: list) -> None:
        """The senders ``_peek_line`` found no name for: get_display_names, else 「（没有名字）…<wxid 最后 4 位>」 (the
        wxid itself never goes out; a 企业微信 member's by the last 4 of its digits: new_friends ``is_wecom``)."""
        from .new_friends import is_wecom

        unnamed = list(dict.fromkeys(line["_sender"] for line in lines if line.get("_sender")))
        names = (self._display_names(unnamed) or {}) if unnamed else {}
        for line in lines:
            sender = line.pop("_sender", "")
            if sender:
                tail = sender.split("@")[0] if is_wecom(sender) else sender
                line["who"] = names.get(sender) or f"（没有名字）…{tail[-4:]}"

    def _people(self) -> Optional[dict]:
        """wxid -> name of everyone the database shows with a name (``contact_ids``): the private chats of the session
        list now and of data/private_chat_names.json (a chat WeChat lists no more), and the members of every group
        of the session list; names from get_display_names (the database's now win over the list's).  Not this
        account, no group, official account or WeChat's own chat.  None while the database cannot be read."""
        from .new_friends import is_me, is_person_chat

        me = self.own_wxid()
        try:
            sessions = self.with_client(lambda client: client.get_sessions())
            if sessions is None:
                return None
            chats = list(dict.fromkeys(_session_username(s) for s in sessions or [] if isinstance(s, dict)))
            wxids = [chat for chat in chats if is_person_chat(chat, me)]
            for chat in chats:
                if not chat.endswith("@chatroom"):
                    continue
                rows = self.with_client(lambda client, chat=chat: client.get_group_members(chat))
                if rows is None:
                    return None
                wxids += [wxid for wxid, _ in _member_rows(rows)]
            wxids = [wxid for wxid in dict.fromkeys(wxids) if is_person_chat(wxid, me) and not is_me(wxid, me)]
            names = self._display_names(wxids)
        except Exception:
            logger.warning("老板拉的群: the contacts could not be read", exc_info=True)
            return None
        if names is None:
            return None
        listed = {str(wxid): " ".join(str(name or "").split())
                  for wxid, name in self._listed_private_names().items()
                  if is_person_chat(str(wxid), me) and str(name or "").strip()}
        return {**listed, **names}

    def _display_names(self, wxids: list) -> Optional[dict]:
        """get_display_names for these ids, NAMES_BATCH a call: {id: name} of the ones with a name (not the id
        itself).  None when the database closed meanwhile."""
        names: dict[str, str] = {}
        wxids = [str(wxid) for wxid in wxids if wxid]
        for start in range(0, len(wxids), NAMES_BATCH):
            batch = wxids[start:start + NAMES_BATCH]
            got = self.with_client(lambda client, batch=batch: client.get_display_names(batch))
            if got is None:
                return None
            for wxid, name in (got.items() if isinstance(got, dict) else ()):
                name = " ".join(str(name or "").split())
                if name and name != str(wxid):
                    names[str(wxid)] = name
        return names

    def _members_out(self, members: list, names: dict) -> list:
        """``[{"wxid", "name"}]`` of a group's member rows (``group_members``)."""
        from .new_friends import is_me

        me = self.own_wxid()
        return [{"wxid": me if me and is_me(wxid, me) else wxid, "name": names.get(wxid) or _row_name(row, wxid)}
                for wxid, row in members]

    def _history_of(self, chat: str) -> Optional[dict]:
        """What a group's latest CATCHUP_READ rows say (``boss_groups``), read once a run: ``{"created_at": the time
        of the oldest row (any row, WeChat's 「邀请你加入了群聊」 line included) or None, "history_complete": fewer rows
        came back, "joined_at": the time of the oldest of WeChat's lines (type 10000 / 10002) among them that match
        ``JOINED_LINE`` or None}``; a group without a line at all reads as complete, both times None (not kept: read
        again at the next call).  None when they cannot be read now (the database closed, an error code)."""
        if chat in self._group_history:
            return dict(self._group_history[chat])
        try:
            rows = self.with_client(lambda client: client.get_messages(talker=chat, limit=CATCHUP_READ))
        except Exception:
            logger.debug("老板拉的群: the lines of %s… could not be read", chat[:8], exc_info=True)
            return None
        if rows is None:
            return None
        rows = list(rows or [])
        times, joined = [], []
        for row in rows:
            at = _row_time(row) if isinstance(row, dict) else 0
            if at <= 0:
                continue
            times.append(at)
            if (_message_local_type(row) in edge_text.SYSTEM_TYPES
                    and JOINED_LINE.search(_system_text(str(row.get("message_content", row.get("content", "")))))):
                joined.append(at)
        history = {"created_at": float(min(times)) if times else None, "history_complete": len(rows) < CATCHUP_READ,
                   "joined_at": float(min(joined)) if joined else None}
        if times:
            self._group_history[chat] = dict(history)
        return history

    def _is_watched(self, chat: str) -> bool:
        """Is this group watched (``watch_group``)?"""
        return str(chat or "") in (getattr(self, "_watched", None) or {})

    def _watched_name(self, chat: str) -> str:
        """The name WeChat gives a watched group ("" when none): the last session list's, else get_display_names (asked
        at most once every SESSION_REFRESH_SEC while there is none: a new group may get its name later).  Kept once
        known; a group renamed later gets its new name from the session list (``_follow_watched_names``, 2026-11-14;
        a renamed contact is still found by the new name only after a restart)."""
        entry = (getattr(self, "_watched", None) or {}).get(chat)
        if entry is None:
            return ""
        if entry.get("name"):
            return str(entry["name"])
        name = str((getattr(self, "_session_names", None) or {}).get(chat) or "").strip()
        if not name or name == chat:
            looked_at = entry.get("looked_at")
            if looked_at is not None and time.monotonic() - looked_at < SESSION_REFRESH_SEC:
                return ""
            entry["looked_at"] = time.monotonic()
            try:
                got = self.with_client(lambda client: client.get_display_names([chat])) or {}
            except Exception:
                logger.debug("老板拉的群: no name for %s…", chat[:8], exc_info=True)
                got = {}
            name = " ".join(str(got.get(chat) or "").split()) if isinstance(got, dict) else ""
        if not name or name == chat:
            return ""
        entry["name"] = name
        return name

    def catch_up_chat(self, talker: str, name: str, since: float, sink) -> None:
        """Hand a private chat's messages written since ``since`` to ``sink(messages)`` on the chat's
        next poll, past the route (they may be stored already): a new friend just registered as a
        creator (PRM_COPILOT; ``sink`` is PrmService.take_new_friend through the new-friend service).
        Only the other party's words go (oldest first, standardized; not this account's lines,
        WeChat's system lines or friend notices); everything the chat shows then is marked seen, so
        nothing of it is handed on again.  A chat not read yet is read from the next poll on under
        ``name``."""
        with self._catch_up_lock:
            self._catch_up_requests[str(talker)] = (str(name or "").strip(), float(since), sink, time.monotonic())
        self._last_session_refresh = 0.0

    def _admit_catch_up_chats(self) -> None:
        """The chats of catch_up_chat requests that are not read yet are read from this cycle on."""
        if not self._catch_up_requests:
            return
        with self._catch_up_lock:
            pending = list(self._catch_up_requests.items())
        for talker, (name, _since, _sink, asked_at) in pending:
            if talker in self._chat_is_group:
                continue                                  # read already: its poll takes the request
            if time.monotonic() - asked_at > CATCH_UP_WAIT_SEC:
                with self._catch_up_lock:
                    self._catch_up_requests.pop(talker, None)
                logger.warning("Catch-up of a new friend's chat (%s…) given up: the chat could not be read",
                               talker[:8])
                continue
            if name:
                self._add_talker(name, talker, is_group=False)    # polled from this cycle on

    def _catch_up_new_friend(self, group_name: str, talker: str, request: tuple) -> bool:
        """A catch_up_chat request, in the poll thread before the chat's own poll: read the chat back
        (CATCHUP_READ messages), mark all of it seen, and hand the other party's messages since the
        request's time to its sink (stored first, so the restart catch-up counts them as handled).
        False when the chat could not be read (an error code: ``_read_messages``): the request waits for
        the next poll, and this poll leaves the chat alone (nothing is handed on before the catch-up)."""
        from .new_friends import is_friend_notice

        _name, since, sink, _asked = request
        try:
            messages = self._read_messages(talker, CATCHUP_READ)
        except Exception:
            with self._catch_up_lock:
                self._catch_up_requests.setdefault(talker, request)      # asked again at the next poll
            raise
        if messages is None:                          # this chat cannot be read now: nothing handed on
            with self._catch_up_lock:
                self._catch_up_requests.setdefault(talker, request)
            return False
        known = self._known_set(talker)
        my_wxid = self.own_wxid()
        picked, newest = [], None
        now = time.time()
        watched = self._wants_private(talker)                # registered: a recall in place is looked for
        for msg in reversed(messages or []):
            standardized = self._standardize(msg, group_name, talker, is_group=False)
            if standardized is None:
                continue
            ts = int(standardized.get("timestamp") or 0)
            newest = ts if newest is None else max(newest, ts)
            known.add(standardized["message_id"])
            if watched:
                self._note_recallable(talker, standardized, now)
            if (ts < since or self._is_own_line(standardized, my_wxid) or is_friend_notice(standardized)
                    or edge_text.is_notice(standardized)):     # WeChat's lines: a recall, 拍一拍 …
                continue
            if my_wxid:
                standardized["_not_self_by_id"] = True
            picked.append(standardized)
        if self._store is not None:
            for standardized in picked:
                try:
                    self._store.insert_message(standardized)
                except Exception:
                    logger.exception("Catch-up of a new friend: a message could not be stored")
        if newest is not None and self._tracked_chat(talker):
            self._note_read(talker, newest)
        logger.info("Catch-up of a new friend (%s…): %d message(s) since she was added handed on", talker[:8],
                    len(picked))
        try:
            sink(picked)
        except Exception:
            logger.exception("Catch-up of a new friend (%s…): the messages could not be handed on", talker[:8])
        return True

    # ── 老板拉的群: a watched group in the poll loop ─────────────────────

    def _admit_watched_groups(self) -> None:
        """The watched groups (``watch_group``) that are not read are read from this cycle on, under the name WeChat
        gives them (``_watched_name``; their id while it gives none, which a send refuses: ``_window_target``); one
        read under its id gets its name once WeChat gives one.  A group unwatched since that only the watch made
        read is read no more (a group WECHAT_GROUPS names stays)."""
        if not self._watched and not self._unwatched:
            return
        with self._catch_up_lock:
            watched = list(self._watched)
            dropped, self._unwatched = self._unwatched, set()
        for chat in dropped:
            if chat in self._watch_added and chat not in self._watched:
                self._watch_added.discard(chat)
                self._chat_names.pop(chat, None)
                self._chat_is_group.pop(chat, None)
        for chat in watched:
            current = self._chat_names.get(chat)
            if current and current != chat:
                continue                                   # read, under its name
            name = self._watched_name(chat)
            if current is None:
                self._add_talker(name or chat, chat, is_group=True)
                self._watch_added.add(chat)
                logger.info("老板拉的群: group %s… is read from now on%s", chat[:8],
                            "" if name else " (WeChat gives it no name yet: nothing is sent to it)")
            elif name:
                self._chat_names[chat] = name

    def _follow_watched_names(self, sessions) -> None:
        """A watched group renamed in WeChat is known, and sent to, by its new name from the next look at the session
        list on (every SESSION_REFRESH_SEC, in the poll thread), without a restart: the name the list gives it now
        replaces the one it was read under (``_chat_names``, what a send types into WeChat's search and checks the
        opened chat against).  Real use 2026-11-14: a creator's side renamed a linked group; reading it goes by its id
        and went on, but a send would have searched its old name until the bot was started again.  Only watched
        groups: one WECHAT_GROUPS names keeps the name it was found under (that list goes by names), a private chat
        too.  A group not read under a name yet is named by ``_admit_watched_groups``.  Neither name is logged."""
        watched = getattr(self, "_watched", None) or {}
        if not watched:
            return
        for session in sessions or []:
            chat = _session_username(session) if isinstance(session, dict) else ""
            entry = watched.get(chat)
            current = self._chat_names.get(chat)
            if entry is None or not current or current == chat:
                continue
            name = " ".join(str(self._resolve_session_display_name(session, chat) or "").split())
            if not name or name == chat or name == current:
                continue
            self._chat_names[chat] = name
            self._session_names[chat] = name
            entry["name"] = name
            logger.info("老板拉的群: group %s… was renamed in WeChat: it is known and sent to by its new name from now on",
                        chat[:8])

    def group_name(self, chat: str) -> str:
        """The name a group read by the bot goes by now ("" when it is not read, or WeChat gives it none): what a send
        would type, asked quietly (no log, nothing refused: ``chat_target`` is the question whether it may be used).
        A group nobody named is "" however its members are called (``_resolve_session_display_name``).  PRM keeps the
        name of a linked group that was renamed, and drops the one it kept once this says "" for a group read
        (src/prm/boss_groups.py ``_look_at_linked``)."""
        chat = str(chat or "")
        if not chat.endswith("@chatroom"):
            return ""
        name = str(self._chat_names.get(chat) or "")
        return "" if name == chat else name

    # ── 窗口里点开没下载的图 / 给没名字的群起名 (src/wechat/chat_chores.py, 2026-12-03) ─────────────────────────
    # PRM_OPEN_PICTURES (src/prm/open_pictures.py) and PRM_GROUP_AUTO_NAME (src/prm/group_auto_name.py): what the window
    # chores need from the database (the chat's name, the record's title, the message's thumbnail, a group's members),
    # then the chore itself, which takes the window lock (``ChatChores._ui_session``).  Without chores (the Mac, a bot
    # where neither switch is on): every one of these says ``no_chores`` and touches nothing.  Logs ids' first
    # characters only.

    def set_window_chores(self, chores) -> None:
        """The window chores (``ChatChores``) these methods hand their work to; None: none."""
        self._window_chores = chores

    def on_poll_thread(self) -> bool:
        """Is this the poll loop's thread (``start``)?  A watched group's lines and a new friend's catch-up are handed on
        there; a window chore never runs on it (review 2026-12-03 #6: the polling would stop for its seconds):
        PRM_OPEN_PICTURES puts an opening asked there off (src/prm/open_pictures.py ``blocked``)."""
        return getattr(self, "_poll_ident", None) == threading.get_ident()

    def _chore_target(self, chat: str) -> tuple:
        """``(name, None)`` to open this chat by in WeChat's search, or ``("", result)`` why not (``_window_target``'s
        refusals: no name, a namesake).  A chat not read by this run goes by the name WeChat's database gives it."""
        fallback = ""
        if not self._chat_names.get(chat):
            fallback = str((self._display_names([chat]) or {}).get(chat) or "")
        name, refused = self._window_target(chat, fallback)
        if refused is not None:                    # (its words may hold the chat's name: never handed on)
            return "", {"ok": False, "reason": "no_name",
                        "message": "这个聊天在微信里没有能搜到的名字（没有名字，或者和别的聊天重名），没有打开"}
        return name, None

    def _chore_others(self, chat: str) -> dict:
        """``{"is_group", "others"}`` for a window chore in this chat (chat_chores ``title_match``, real PC 2026-12-04): is
        it a group, and every other chat this account knows by a name (read by this run, the session list, the console's
        list of private chats), as ``(name, is_group)``: a title read with an OCR slip is taken only when none of them
        reads as well (as the send path's SEND_VERIFY_CHAT compares, ``_open_chat_check``)."""
        known = [(str(t), str(n or "")) for names in (self._chat_names, getattr(self, "_session_names", None) or {},
                                                        self._listed_private_names())
                 for t, n in list(names.items()) if str(t) != chat]
        others = list(dict.fromkeys(
            (n, bool(t.endswith("@chatroom") or self._chat_is_group.get(t))) for t, n in known if n and n != t))
        return {"is_group": bool(chat.endswith("@chatroom") or self._chat_is_group.get(chat)), "others": others}

    def _session_place(self, chat: str) -> Optional[int]:
        """Where this chat is in WeChat's session list, about (1: the one active last; ``recent_chats``: groups and
        people only, pinned chats not known); None when it cannot be told."""
        chats = self.recent_chats(limit=0)
        if not chats:
            return None
        for n, row in enumerate(chats, 1):
            if row.get("chat") == chat:
                return n
        return None

    def _newest_record_titled(self, chat: str, title: str) -> str:
        """The message id of the newest forwarded 聊天记录 of this chat titled ``title`` (among its latest PEEK_SCAN_MAX
        rows), "" when none is read."""
        key = _name_key(title)
        name = self._peek_name(chat)
        is_group = chat.endswith("@chatroom")
        hits: list = []

        def take(row) -> bool:
            if hits:
                return False
            standardized = self._standardize(row, name, chat, resolve_voice=False, is_group=is_group,
                                             watched=True if is_group else None, quiet=True)
            record = edge_text.record_of(standardized) if standardized is not None else None
            if record is not None and _name_key(str(record.get("title") or "")) == key:
                hits.append(str(standardized.get("message_id") or ""))
                return True
            return False

        self._peek_rows(chat, take, 0)
        return hits[0] if hits else ""

    def open_record_pictures(self, chat: str, message_id: str, present, *, wait: Optional[float] = None) -> dict:
        """PRM_OPEN_PICTURES: the forwarded 聊天记录 ``message_id`` of this chat opened in the WeChat window so WeChat
        downloads its pictures (``ChatChores.open_record``: until ``present()`` says the wanted file is there), only
        when it is the chat's newest record of its title (else nothing is clicked).  The chores' answer, or why not
        (``no_chores`` / ``not_found`` / ``no_name``).  Never raises."""
        chores = getattr(self, "_window_chores", None)
        chat, wanted = str(chat or "").strip(), str(message_id or "").strip()
        if chores is None:
            return {"ok": False, "reason": "no_chores", "message": ""}
        try:
            found = self._peek_message(chat, wanted) if wanted else None
            record = edge_text.record_of(found[0]) if found is not None else None
            if record is None or not str(record.get("title") or "").strip():
                return {"ok": False, "reason": "not_found", "message": "没找到这份聊天记录"}
            title = " ".join(str(record.get("title") or "").split())
            newest = self._newest_record_titled(chat, title) == wanted
            name, why = self._chore_target(chat)
            if why is not None:
                return why
        except Exception:
            logger.warning("窗口里点开图: the record of %s… could not be looked up", chat[:8], exc_info=True)
            return {"ok": False, "reason": "error", "message": ""}
        return chores.open_record(name, title, present, newest=newest, **self._chore_others(chat),
                                  **({"wait": wait} if wait is not None else {}))

    def open_chat_picture(self, chat: str, message_id: str, present, *, wait: Optional[float] = None) -> dict:
        """PRM_OPEN_PICTURES: the picture message ``message_id`` of this chat opened in the WeChat window so WeChat
        downloads it (``ChatChores.open_picture``: found on the screen by its own thumbnail, ``chat_image``, until
        ``present()`` says so).  The chores' answer, or why not.  Never raises."""
        chores = getattr(self, "_window_chores", None)
        chat, wanted = str(chat or "").strip(), str(message_id or "").strip()
        if chores is None:
            return {"ok": False, "reason": "no_chores", "message": ""}
        try:
            found = self._peek_message(chat, wanted) if wanted else None
            if found is None or int(found[0].get("msg_type") or 0) != 3:
                return {"ok": False, "reason": "not_found", "message": "没找到这条图片消息"}
            name, why = self._chore_target(chat)
            if why is not None:
                return why
        except Exception:
            logger.warning("窗口里点开图: the picture of %s… could not be looked up", chat[:8], exc_info=True)
            return {"ok": False, "reason": "error", "message": ""}
        before, started = self._picture_files(chat, wanted, found[0]), time.time()
        out = chores.open_picture(name, present, lambda: self.chat_image(chat, wanted), **self._chore_others(chat),
                                  **({"wait": wait} if wait is not None else {}))
        if isinstance(out, dict) and out.get("reason") in ("not_downloaded", "no_viewer"):
            try:                                   # (real PC 2026-12-04: did it come late, come elsewhere, or not?)
                after = self._picture_files(chat, wanted, found[0])
                lines = [f"diagnosis: the message's own files before: {_files_said(before)}; after: "
                         f"{_files_said(after)}",
                         f"diagnosis: files written under WeChat's account folder since the window was touched: "
                         f"{self._written_since(chat, started)}"]
                out = {**out, "steps": [*(out.get("steps") or []), *lines]}
                logger.info("窗口里点开图: the picture of %s… did not come: %s", chat[:8], " | ".join(lines))
            except Exception:
                logger.warning("窗口里点开图: the picture's files could not be looked at", exc_info=True)
        return out

    def open_chat_pictures(self, chat: str, present, *, wait: Optional[float] = None) -> dict:
        """PRM_PICTURE_FETCH (src/prm/picture_fetch.py, 2026-12-08): this chat opened in the WeChat window so WeChat
        downloads the pictures its pane shows (``ChatChores.show_chat``: until ``present()`` says so); nothing clicked in
        it.  The chores' answer, or why not (``no_chores`` / ``no_name``).  Never raises."""
        chores = getattr(self, "_window_chores", None)
        chat = str(chat or "").strip()
        if chores is None:
            return {"ok": False, "reason": "no_chores", "message": ""}
        try:
            name, why = self._chore_target(chat)
            if why is not None:
                return why
        except Exception:
            logger.warning("取图排队: the chat %s… could not be looked up", chat[:8], exc_info=True)
            return {"ok": False, "reason": "error", "message": ""}
        return chores.show_chat(name, present, **self._chore_others(chat), **({"wait": wait} if wait is not None else {}))

    def picture_present(self, chat: str, message_id: str) -> bool:
        """Is the picture message ``message_id``'s own full picture (not its thumbnail) on this PC now (as the relay
        looks for it: attachments ``resolve``)?  For tools/friend_admin.py --open-try (real PC 2026-12-04: the try
        asked nothing and always said 「not downloaded」).  Quiet; never raises."""
        from ..relay.attachments import picture_lookup
        from .media import find_recent_image_path, quietly

        try:
            found = self._peek_message(str(chat or ""), str(message_id or ""))
            if found is None or int(found[0].get("msg_type") or 0) != 3:
                return False
            with quietly():
                return bool(find_recent_image_path(picture_lookup(self._config), [found[0]]))
        except Exception:
            return False

    def _picture_files(self, chat: str, wanted: str, message: dict) -> list:
        """The files of this picture message in the chat's attach folders (named by the message: ``media_names`` /
        ``media_hint``), as ``(kind, size, mtime)``: kind 「_h」 (HD), 「plain」, 「_t」 (thumbnail).  Nothing of a
        name or a path."""
        from .media import _stem_and_rank, _walk_pictures

        names = [str(n).lower() for n in message.get("media_names") or [] if n]
        hint = re.sub(r"[^0-9a-zA-Z]", "", str(message.get("media_hint") or "")).lower()
        if not names and not hint:
            return []
        out = []
        for folder in self._peek_attach_folders(chat):
            for picture in _walk_pictures(folder, target_ts=int(message.get("timestamp") or time.time()),
                                          lookback_sec=0, hint=hint, budget=[20000], names=names):
                _, rank = _stem_and_rank(picture.path.name)
                try:
                    size = picture.path.stat().st_size
                except OSError:
                    size = -1
                out.append((("_h", "plain", "_t")[rank], size, picture.mtime))
        return sorted(out)

    def _written_since(self, chat: str, since: float) -> str:
        """How many files below WeChat's account folders were written since ``since`` (a second before it), by where
        (this chat's attach folder, another chat's, elsewhere) and by kind (「_h」 / 「_t」 / 「plain」 .dat, other
        suffix): counts only.  At most WRITTEN_SCAN files are looked at."""
        digest = hashlib.md5(chat.encode("utf-8")).hexdigest()
        counts: dict = {}
        looked = 0
        for root in {str(r.parent.parent): r.parent.parent for r in self._peek_attach_roots()}.values():
            for dirpath, dirnames, filenames in os.walk(root):
                for filename in filenames:
                    looked += 1
                    if looked > WRITTEN_SCAN:
                        break
                    path = os.path.join(dirpath, filename)
                    try:
                        if os.path.getmtime(path) < since - 1:
                            continue
                    except OSError:
                        continue
                    low = path.lower().replace("\\", "/")
                    where = ("this chat's attach" if f"/attach/{digest}/" in low else
                             "another chat's attach" if "/msg/attach/" in low else
                             "the cache" if "/cache/" in low else "elsewhere")
                    stem, ext = os.path.splitext(filename.lower())
                    kind = (("_h" if stem.endswith("_h") else "_t" if stem.endswith("_t") else "plain") + " .dat"
                            if ext == ".dat" else ext or "(no suffix)")
                    counts[(where, kind)] = counts.get((where, kind), 0) + 1
                if looked > WRITTEN_SCAN:
                    break
        said = ", ".join(f"{n} {kind} in {where}" for (where, kind), n in sorted(counts.items())) or "none"
        return said + (f" (only the first {WRITTEN_SCAN} files looked at)" if looked > WRITTEN_SCAN else "")


    def live_group_name(self, chat: str):
        """None means unreadable. Never treat a cached name or a read failure as an empty name."""
        names = self._display_names([chat])
        if names is None:
            return None
        if names.get(chat):
            return self._group_name_now(chat) or None
        return ""

    def name_group(self, chat: str, name: str, *, dry_run: bool = False) -> dict:
        """PRM_GROUP_AUTO_NAME: a group nobody named (WeChat's database gives it no name, read now) named ``name`` in
        the WeChat window (``ChatChores.name_group``: opened from the session list by the name WeChat makes of its
        members, checked by its title's member count and by its info panel).  Refused, nothing touched: a group with a
        name (``has_name``), a name another chat has (``namesake``), the members not readable (``unreadable``), a group
        further down the session list than NAME_PLACE_MAX (``too_far``: the chore scrolls a few screens at most).
        ``others``: the members of the other groups with no name (GROUP_OTHERS_MAX of the newest).  Never raises."""
        chores = getattr(self, "_window_chores", None)
        chat, name = str(chat or "").strip(), " ".join(str(name or "").split())
        if chores is None:
            return {"ok": False, "reason": "no_chores", "message": ""}
        if not chat.endswith("@chatroom") or not name:
            return {"ok": False, "reason": "invalid", "message": ""}
        try:
            named = self._display_names([chat])
            if named is None:
                return {"ok": False, "reason": "unreadable", "message": "微信数据库现在读不了"}
            if named.get(chat):
                return {"ok": False, "reason": "has_name", "message": "这个群已经有群名了"}
            if self._namesake(chat, name):
                return {"ok": False, "reason": "namesake", "message": "已经有别的聊天叫这个名字"}
            place = self._session_place(chat)
            if place is not None and place > NAME_PLACE_MAX:
                return {"ok": False, "reason": "too_far",
                        "message": f"这个群在聊天列表里太靠下了（第 {place} 个左右），往下翻也找不到，没有动窗口"}
            members = self.group_members(chat)
            if not members:
                return {"ok": False, "reason": "unreadable", "message": "群成员读不了"}
            mine = {_name_key(str(m.get("name") or "")) for m in members if m.get("name")}
            unnamed = [g for g in self.recent_groups(limit=0, skip={chat}, sizes=False) or [] if not g.get("name")]
            if len(unnamed) > GROUP_OTHERS_MAX:
                return {"ok": False, "reason": "too_many", "message": "没名字的群太多，分不清，不起名"}
            others = []
            for group in unnamed:                       # (every one: review 2026-12-03 #10)
                people = self.group_members(group["chat"])
                if people is None:
                    return {"ok": False, "reason": "unreadable", "message": "别的没名字的群的成员读不了"}
                names = [str(m.get("name") or "") for m in people if m.get("name")]
                if len({_name_key(n) for n in names} & mine) >= 2:     # (fewer in common: no row can fit both)
                    others.append(names)
        except Exception:
            logger.warning("给群起名: the group %s… could not be looked up", chat[:8], exc_info=True)
            return {"ok": False, "reason": "error", "message": ""}
        names = [str(m.get("name") or "") for m in members if m.get("name")]
        return chores.name_group(names, len(members), name, others=others, dry_run=dry_run)

    def _rearm_watched(self) -> None:
        """Every watched group's catch-up runs again at its next poll (the database was re-opened: what came in
        meanwhile was marked seen by priming); what was handed on or stored is not handed on again."""
        with self._catch_up_lock:
            for chat, entry in self._watched.items():
                since = float(entry.get("since") or 0)
                pending = self._watch_pending.get(chat)
                self._watch_pending[chat] = since if pending is None else min(pending, since)

    def _handed_set(self, talker: str) -> DedupSet:
        """The ids of a group's lines this run handed on (``_dispatch_message``, ``_tell_own_message``)."""
        handed = self._handed.get(talker)
        if handed is None:
            handed = self._handed[talker] = DedupSet(max_size=CHAT_KNOWN_SIZE)
        return handed

    def _line_is_own(self, standardized: dict, my_wxid: str) -> bool:
        """``_is_own_line``, except in a watched group: there by the wxid alone (new_friends ``is_me``), and a line
        without a sender (WeChat's own lines: a join, 拍一拍, a recall) is nobody's, handed on through the route,
        not to the own-message hook (``_is_own_line`` takes "" for this account's: it is a prefix of any id)."""
        chat = str(standardized.get("chat_id") or "")
        if not (standardized.get("is_group") and self._is_watched(chat)):
            return self._is_own_line(standardized, my_wxid)
        sender = str(standardized.get("sender_id") or "")
        if not sender:
            return False
        if my_wxid:
            from .new_friends import is_me
            return is_me(sender, my_wxid)
        return self._is_own_line(standardized, my_wxid)

    def _watch_catch_up(self, group_name: str, talker: str, since: float, callback: MessageCallback) -> bool:
        """A watched group's catch-up (``watch_group``), in the poll thread before the group's own poll: read it back
        (CATCHUP_READ), mark all of it seen, and hand on, oldest first, its lines written since ``since`` that were
        not handed on before: not stored (the route stores every line it gets first, step ``persist``), not handed on
        in this run (``_handed_set``), not held in a burst.  One by one in this thread (no burst merging, no worker
        pool, so the route hears them in order: ``_hand_on_watched``): this account's own to the own-message hook, the
        others' through the route.  ``since`` is compared as ``timestamp >= since``: PRM gives its last line handled
        + 1 s after a restart, so that line's second (this account's line read back then, never stored) is not
        handed on again.  Once all of it is handed on, ``watch_caught_up`` says so (unless ``watch_group`` asked
        again meanwhile).  False when the group could not be read (an error code): the catch-up waits for the next
        poll, and this poll leaves the group alone (nothing of it is handed on before the catch-up)."""
        messages = self._read_messages(talker, CATCHUP_READ)
        if messages is None:
            with self._catch_up_lock:
                if talker in self._watched:
                    pending = self._watch_pending.get(talker)
                    self._watch_pending[talker] = since if pending is None else min(pending, since)
            return False
        known = self._known_set(talker)
        handed = self._handed_set(talker)
        held = self._burst.held_ids()
        my_wxid = self.own_wxid()
        now = time.time()
        rows = []
        for msg in reversed(messages or []):
            standardized = self._standardize(msg, group_name, talker, resolve_voice=False, is_group=True)
            if standardized is not None:
                rows.append((msg, standardized))
        try:
            stored = self._stored_of(talker, [s for _, s in rows]) if self._store is not None else set()
        except Exception:
            logger.exception("Group catch-up: the message store could not be read for %s…", talker[:8])
            stored = set()
        picked = []
        for msg, standardized in rows:
            msg_id = standardized["message_id"]
            known.add(msg_id)
            self._note_recallable(talker, standardized, now)
            if (int(standardized.get("timestamp") or 0) >= since and msg_id not in stored and msg_id not in handed
                    and msg_id not in held):
                picked.append((msg, standardized))
        routed = own = 0
        done = True
        for msg, standardized in picked:
            if not self._running:
                done = False
                break                            # not handed on: PRM watches the group again at the next start
            if standardized.get("msg_type") == 34:
                standardized = self._standardize(msg, group_name, talker, is_group=True) or standardized
            handed.add(standardized["message_id"])
            if self._line_is_own(standardized, my_wxid):
                if my_wxid:
                    self._tell_own_message(standardized)
                    own += 1
                continue
            if my_wxid:
                standardized["_not_self_by_id"] = True
            self._hand_on_watched(standardized, callback, screenshot=False)
            routed += 1
        if done:
            with self._catch_up_lock:
                entry = self._watched.get(talker)
                if entry is not None and talker not in self._watch_pending:
                    entry["caught_up"] = True
        logger.info("Group catch-up (%s…): %d line(s) since %s handed on, %d of this account's to the hook",
                    talker[:8], routed, time.strftime("%m-%d %H:%M", time.localtime(since)), own)
        return True

    def _hand_on_watched(self, standardized: dict, callback: MessageCallback, *, screenshot: bool = True) -> None:
        """A watched group's line through the route, here in the poll thread (its catch-up, its poll, a recall in
        place): one by one in the order WeChat wrote them, never through the worker pool, where her picture and the
        words right after it, or the boss's line just before hers, could be handled out of order (PRM's job takes her
        lines and the context in the order it hears them).  Noted as handed on first (``_handed_set``).  The route
        never answers a group line, so nothing is sent from here; a picture not found on disk may still be taken from
        the chat window (``screenshot``, not for one read late)."""
        talker = str(standardized.get("chat_id") or "")
        group_name = str(standardized.get("group_name") or standardized.get("chat_name") or "")
        if not group_name or not talker:
            return
        self._handed_set(talker).add(str(standardized.get("message_id") or ""))
        self._handle_message(group_name, talker, standardized, callback, screenshot=screenshot)

    def db_readable(self) -> bool:
        """Can the WeChat database be read (fewer than 3 failed reads in a row)?"""
        return self._db_failures < 3

    def wechat_window_found(self) -> Optional[bool]:
        """Is WeChat's main window there?  None while a send holds the window (asked again later)."""
        if not self._window_lock.acquire(blocking=False):
            return None
        try:
            return self._window.find_hwnd(wake=False) is not None
        except Exception:
            return False
        finally:
            self._window_lock.release()

    # ── PC WeChat offline (src/wechat/presence.py) ──────────────────────

    def wechat_presence(self) -> dict:
        """Is PC WeChat logged in now (``presence.probe``: its process and its main window)?  Only on
        Windows; elsewhere there is no answer (``online`` None) and no gap is ever seen."""
        from . import presence
        if os.name != "nt":
            return {"online": None, "process": None, "started_at": None, "detail": "不是 Windows，不看电脑微信"}
        return presence.probe(self.wechat_window_found)

    def note_wechat_offline(self, since: float) -> None:
        """PC WeChat has not been online since ``since``: from now on, rows written since then that show
        up late in a creator's chat (WeChat brings them in when it is logged in again with 「同步最近的聊天
        记录」 ticked) are read back and handed on as catch-up (``_poll_group``), not left as history."""
        with self._catch_up_lock:
            self._gap_since = float(since) if self._gap_since is None else min(self._gap_since, float(since))
            self._gap_until = None
        logger.warning("PC WeChat is not online since %s: rows it brings in later are handed on",
                       time.strftime("%m-%d %H:%M", time.localtime(since)))

    def catch_up_after_gap(self, since: float) -> None:
        """PC WeChat is online again after not being online since ``since``: like after a restart, every
        registered (PRM_COPILOT) or listed (PRM_EDGE) creator's chat is read back (CATCHUP_READ) at its
        next poll and the rows written since then that this run has not seen are handed on in order;
        for GAP_WATCH_SEC more, rows it brings in later are read back the same way.  Needs
        PRM_CATCHUP_HOURS above 0, like the restart catch-up."""
        with self._catch_up_lock:
            self._gap_since = float(since) if self._gap_since is None else min(self._gap_since, float(since))
            self._gap_until = time.time() + GAP_WATCH_SEC
            self._gap_back_at = time.time()
        logger.info("PC WeChat is online again (offline since %s): the creators' chats are read back",
                    time.strftime("%m-%d %H:%M", time.localtime(since)))

    def _gap_watch(self, now: float) -> Optional[float]:
        """Since when PC WeChat was offline, while rows it brings in late are looked for; else None."""
        with self._catch_up_lock:
            if self._gap_since is None:
                return None
            if self._gap_until is not None and now > self._gap_until:
                self._gap_since = self._gap_until = None
                self._gap_back_at = 0.0
                self._gap_read_at = {}
                self._gap_looked = {}
                return None
            return self._gap_since

    def _gap_rows_unseen(self, talker: str, messages: list, known: DedupSet, since: float, now: float) -> bool:
        """Do these rows (WCDB's, newest first) hold one this run has not seen, written since the gap
        began and read late (more than MAX_AGE_SEC old): WeChat brought it in after logging in again?
        Looked at by the row's ``local_id`` and time only (no standardizing)."""
        line = since - GAP_MARGIN_SEC
        looked = self._gap_looked.get(talker) or set()
        for msg in messages or []:
            ts = _row_time(msg)
            if ts < line or now - ts <= MAX_AGE_SEC:
                continue
            row_id = _row_id(msg, talker)
            if row_id and row_id not in known and row_id not in looked:
                return True
        return False

    def _gap_catch_up(self, group_name: str, talker: str, since: float) -> bool:
        """Read a creator's chat back (CATCHUP_READ) for a gap: the rows ``_gap_plan`` picks go to
        ``_catchup[talker]`` (handed on right after, oldest first), the rest is marked seen.  False when
        the chat could not be read (an error code): it is read back at the next poll instead, and this
        poll leaves the chat alone (its late rows are not handed on as new ones meanwhile)."""
        with self._catch_up_lock:
            previous = self._gap_read_at.get(talker)
            self._gap_read_at[talker] = time.time()
        messages = self._read_messages(talker, CATCHUP_READ)
        if messages is None:
            with self._catch_up_lock:
                if previous is None:
                    self._gap_read_at.pop(talker, None)
                else:
                    self._gap_read_at[talker] = previous
            return False
        self._prime_chat(group_name, talker, messages, catch_up=True, gap_since=since)
        # a row that is no message (standardized to nothing) never asks for another read-back
        self._gap_looked.setdefault(talker, set()).update(i for i in (_row_id(m, talker) for m in messages or []) if i)
        return True

    def _gap_plan(self, talker: str, items: list[dict], since: float) -> set[str]:
        """The ids of rows (``items``: standardized, what WCDB shows now) to hand on for a gap: written
        since it began (GAP_MARGIN_SEC before), not seen by this run (``_known_set``: what the poll saw
        it handed on already, alone or in a burst), not held in a burst, not stored (PRM_COPILOT: an
        earlier run's).  Not the restart catch-up's floors: whatever came before the gap was read while
        WeChat was online, and an id that dropped out of the seen set must not go a second time."""
        known = self._known_set(talker)
        held = self._burst.held_ids()
        try:
            stored = self._stored_of(talker, items) if self._catchup_floor is None and self._store is not None else set()
        except Exception:
            logger.exception("Gap catch-up: the message store could not be read for %s…", talker[:8])
            stored = set()
        line = since - GAP_MARGIN_SEC
        return {s["message_id"] for s in items
                if s["message_id"] not in known and s["message_id"] not in held and s["message_id"] not in stored
                and int(s.get("timestamp") or 0) >= line}

    def _tell_own_message(self, standardized: dict) -> None:
        """This account's own line, found in a chat the poll loop reads: to the own-message hook (``_tell_own_hook``), then to
        the own-line feed (AGENT_MODE, ``set_own_line_feed``) when there is one."""
        self._tell_own_hook(standardized)
        feed = getattr(self, "_own_line_feed", None)
        if feed is not None:
            try:
                feed(standardized)
            except Exception:
                logger.exception("The own-line feed failed; polling goes on")

    def _tell_own_hook(self, standardized: dict) -> None:
        """This account's own line to the own-message hook: in a private chat the filter wants (a registered
        creator's: an operator replying by hand, the bot's own reply read back), and in a watched group
        (``watch_group``: the same, in the group); never in any other group."""
        hook = getattr(self, "_own_message_hook", None)
        if hook is None:
            return
        chat = str(standardized.get("chat_id", ""))
        if standardized.get("is_group", True):
            if not self._is_watched(chat):
                return
            self._handed_set(chat).add(str(standardized.get("message_id") or ""))
        elif not self._wants_private(chat):
            return
        try:
            hook(standardized)
        except Exception:
            logger.exception("The own-message hook failed; polling goes on")

    def _wants_private(self, username: str) -> bool:
        accept = self._private_filter
        if accept is None:
            return False
        try:
            return bool(accept(username))
        except Exception:
            logger.exception("The private chat filter failed for %s", _log_id(username))
            return False

    def _refresh_private_chats_if_due(self) -> None:
        """Discover private chats and (with WECHAT_GROUPS=*) group chats created or renamed after startup.

        Newly discovered chats are not primed: the first visible message is usually the message that
        created the session, and should be eligible for an immediate reply / agent event.
        """
        private_enabled = bool(getattr(self._config, "private_chat_enabled", False))
        auto_groups = self._auto_discover_groups()
        if not private_enabled and not auto_groups:
            return
        now = time.monotonic()
        if now - self._last_session_refresh < SESSION_REFRESH_SEC:
            return
        self._last_session_refresh = now
        self._tracked = {}                  # creators registered or removed meanwhile: asked again

        private_config = [
            g.strip()
            for g in str(getattr(self._config, "private_chats", "*")).split(",")
            if g.strip()
        ] or ["*"]
        auto_private_chats = any(
            item.strip().lower() in {"*", "all", ""}
            for item in private_config
        )

        try:
            with self._client_lock:
                sessions = self._client.get_sessions()
                self._sessions_read = (time.monotonic(), sessions)
                my_wxid = str(
                    getattr(self._client, "_config", {}).get("myWxid", "") or ""
                )
                chatroom_ids = [
                    u for s in sessions
                    for u in (_session_username(s),)
                    if u and u.endswith("@chatroom")
                ]
                live_group_names: dict[str, str] = {}
                if chatroom_ids and callable(getattr(self._client, "get_display_names", None)):
                    for start in range(0, len(chatroom_ids), NAMES_BATCH):
                        batch = chatroom_ids[start:start + NAMES_BATCH]
                        try:
                            got = self._client.get_display_names(batch)
                        except Exception:
                            got = None
                        for cid, nm in (got.items() if isinstance(got, dict) else ()):
                            nm = " ".join(str(nm or "").split())
                            if nm and nm != str(cid):
                                live_group_names[str(cid)] = nm

                added = 0
                added_groups = 0
                seen: dict[str, str] = {}
                group_seen: dict[str, str] = {}
                for s in sessions:
                    username = _session_username(s)
                    if not username:
                        continue
                    if username.endswith("@chatroom"):
                        display = (
                            str(s.get("displayName") or s.get("display_name") or "").strip()
                            or live_group_names.get(username)
                            or self._resolve_session_display_name(s, username)
                            or username
                        )
                        group_seen[username] = display
                        if auto_groups:
                            current = self._chat_names.get(username)
                            if current is None:
                                if self._add_talker(display, username, is_group=True):
                                    added_groups += 1
                            elif display != username and display != current and not self._is_watched(username):
                                self._chat_names[username] = display
                                logger.info(
                                    "Auto-discovered group %s… was renamed in WeChat: using new name from now on",
                                    username[:8],
                                )
                        continue
                    if (
                        not private_enabled
                        or username in self._chat_is_group
                        or not _is_private_talker(username)
                    ):
                        continue
                    if my_wxid and (
                        username == my_wxid
                        or username.startswith(my_wxid)
                        or my_wxid.startswith(username)
                    ):
                        continue
                    wanted = self._wants_private(username)    # a registered creator
                    if auto_private_chats and not wanted and not username.lower().startswith("wxid_"):
                        continue

                    display = self._resolve_session_display_name(s, username)
                    if not display or (
                        display == username and username.startswith("wxid_")
                    ):
                        continue
                    if not wanted and self._bot_name and (
                        display == self._bot_name
                        or self._bot_name in display
                    ):
                        continue
                    seen[username] = display
                    if not wanted and not _matches_configured_chat(
                        display, username, private_config,
                    ):
                        continue
                    if self._add_talker(display, username, is_group=False):
                        added += 1

                if group_seen:
                    self._session_names.update(group_seen)
                self._session_names.update(seen)       # read or not: a send refuses their names too
                self._follow_watched_names(sessions)
                if seen and self._private_filter is not None:
                    self._save_private_names(seen)
                if added_groups:
                    logger.info("Discovered %d new group chats", added_groups)
                if added:
                    logger.info(
                        "Discovered %d new private chats for reply",
                        added,
                    )
        except WcdbCallError as e:
            logger.warning("Failed to refresh sessions: %s", e)
        except Exception:
            logger.exception("Failed to refresh sessions")

    def _read_messages(self, talker: str, limit: int) -> Optional[list]:
        """WCDB's latest ``limit`` rows of a chat (newest first), read under the client lock.  An error
        code from the DLL (``WcdbCallError``) gives None and is counted for this poll cycle: a chat
        whose reads fail while the others read is that chat only (skipped, looked at again next poll;
        said once in the log); every read of a cycle failing is a failed read of the database
        (``_poll_cycle``).  A chat with nothing in it reads as [] (no failure).  Other errors raise."""
        self._reads[0] += 1
        try:
            with self._client_lock:
                messages = self._client.get_messages(talker=talker, limit=limit)
        except WcdbCallError as e:
            self._reads[1] += 1
            if talker not in self._unreadable:
                self._unreadable[talker] = str(e)
                logger.warning("WCDB could not read %s (%s): skipped until it can be; the other chats "
                               "are read", _log_id(talker), e)
            return None
        if self._unreadable.pop(talker, None) is not None:
            logger.info("WCDB reads %s again", _log_id(talker))
        return messages

    def _known_set(self, talker: str) -> DedupSet:
        """The message ids already seen in this chat (made empty on its first read)."""
        known = self._known.get(talker)
        if known is None:
            known = self._known[talker] = DedupSet(max_size=CHAT_KNOWN_SIZE)
        return known

    def _catchup_hours(self) -> int:
        """PRM_CATCHUP_HOURS (0: a creator's messages that came in while the bot was not
        reading stay history, as before)."""
        try:
            return max(0, int(getattr(self._config, "prm_catchup_hours", 0) or 0))
        except (TypeError, ValueError):
            return 0

    def _tracked_chat(self, talker: str) -> bool:
        """Is this a registered creator's private chat whose reading is kept track of, for the
        catch-up after a restart (``chat_read_marks``)?  Needs the message store; with the
        WeChat edge (PRM_EDGE) the edge's floor instead (``set_catchup_floor``: it stores none
        of these messages here).  Remembered until the next session refresh (a creator
        registered or removed is asked again then)."""
        tracked = self._tracked.get(talker)
        if tracked is None:
            edge = getattr(self._config, "prm_edge", "off") == "on"
            tracked = bool(
                (self._catchup_floor is not None if edge else self._store is not None)
                and not self._chat_is_group.get(talker, str(talker).endswith("@chatroom"))
                and self._wants_private(talker)
            )
            self._tracked[talker] = tracked
        return tracked

    def _is_own_line(self, standardized: dict, my_wxid: str) -> bool:
        """Did this account write it?  With the account's wxid known that is the whole test:
        a member whose display name is the account's must still be heard.  The name is only a
        fallback without the wxid."""
        if my_wxid:
            sender_id = standardized.get("sender_id", "")
            return sender_id == my_wxid or my_wxid.startswith(sender_id) or sender_id.startswith(my_wxid)
        sender_name = standardized.get("sender_name", "")
        return bool(self._bot_name and (self._bot_name in sender_name or sender_name in self._bot_name))

    def _prime_known_ids(self) -> None:
        """Mark currently visible WCDB messages as historical on startup (and after a
        re-initialisation).  PRM_CATCHUP_HOURS: in a registered creator's private chat the
        messages the bot never handled are kept for the chat's next poll instead (_prime_chat)."""
        primed = queued = 0
        self._catchup = {}
        catching_up = self._catchup_hours() > 0
        for talker, group_name in list(self._chat_names.items()):
            catch_up = catching_up and self._tracked_chat(talker)
            try:
                with self._client_lock:
                    messages = self._client.get_messages(talker=talker, limit=CATCHUP_READ if catch_up else 50)
            except Exception as e:
                logger.warning("Failed to prime WCDB state for %s: %s", group_name, e)
                continue
            marked, kept = self._prime_chat(group_name, talker, messages, catch_up=catch_up)
            primed += marked
            queued += kept
        logger.info("Primed WCDB state (%d historical messages skipped%s)", primed,
                    f"; {queued} message(s) of registered creators that came in while the bot was not "
                    "reading are handed on" if queued else "")

    def _prime_chat(self, group_name: str, talker: str, messages, *, catch_up: bool,
                    first_read: bool = False, gap_since: Optional[float] = None) -> tuple[int, int]:
        """Mark one chat's messages (``messages``: WCDB's list, newest first) as seen.  With
        ``catch_up`` (a registered creator's chat, PRM_CATCHUP_HOURS on) the ones
        ``_catchup_plan`` picks are kept, oldest first, for the chat's next poll instead;
        with ``gap_since`` (PC WeChat was offline since then: ``_gap_catch_up``) the ones
        ``_gap_plan`` picks.  Kept rows join those kept already, in time order.
        Returns ``(marked, kept)``."""
        is_group = self._chat_is_group.get(talker, talker.endswith("@chatroom"))
        known = self._known_set(talker)
        items = []
        for msg in reversed(messages or []):
            standardized = self._standardize(msg, group_name, talker, resolve_voice=False, is_group=is_group)
            if standardized is not None:
                items.append((msg, standardized))
        if gap_since is not None:
            picked = self._gap_plan(talker, [s for _, s in items], gap_since)
        else:
            picked = self._catchup_plan(talker, [s for _, s in items], first_read=first_read) if catch_up else set()
        kept, marked = [], 0
        now = time.time()
        watched = not is_group and self._wants_private(talker)      # a recall in place is looked for
        for msg, standardized in items:
            msg_id = standardized["message_id"]
            if watched:
                self._note_recallable(talker, standardized, now)
            if msg_id in picked:
                kept.append(msg)
            elif msg_id not in known:
                known.add(msg_id)
                marked += 1
        if kept:
            waiting = self._catchup.get(talker) or []
            have = {(str(m.get("local_id", m.get("localId", ""))), m.get("create_time", m.get("createTime")))
                    for m in waiting}
            more = [m for m in kept if (str(m.get("local_id", m.get("localId", ""))),
                                        m.get("create_time", m.get("createTime"))) not in have]
            self._catchup[talker] = sorted(waiting + more, key=_row_time)
            logger.info("Catch-up: %d message(s) in a registered creator's chat (%s…) came in while %s (the oldest "
                        "at %s); handed on in order", len(kept), talker[:8],
                        "PC WeChat was not online" if gap_since is not None else "the bot was not reading",
                        time.strftime("%m-%d %H:%M", time.localtime(min(
                            int(s.get("timestamp") or 0) for _, s in items if s["message_id"] in picked))))
        return marked, len(kept)

    def _catchup_plan(self, talker: str, items: list[dict], *, first_read: bool = False) -> set[str]:
        """The ids of a registered creator's messages (``items``: standardized, what WCDB shows
        now) that the bot never handled: they are handed on, the rest is history.

        The creator's lines: newer than the newest message stored for the chat (the route
        stores every message it handles first, step ``persist``) and not stored themselves
        (under their id, or one an older version made of the row: ``_stored_of``).
        This account's own lines (an operator typing on the phone; they are never stored):
        newer than that and than the chat's read mark (``chat_read_marks``: how far the bot
        has read the chat as a creator's).  Without a stored message the read mark is the
        line for the creator too; without a read mark this account's lines are history (the
        bot never kept track of the chat, or ran a version that did not).  Nothing to go by:
        history, as before.  The first read of a chat found after startup that the bot never
        read as a creator's (registered just now) keeps the old rule too: only the last
        MAX_AGE_SEC seconds are handed on, its older lines are history whatever was stored
        of it long ago.  A message a burst still holds (a re-initialisation) is the burst's.

        The WeChat edge (``set_catchup_floor``) stores none of a listed chat's messages here:
        every line (hers and this account's) written after the edge last handled the chat is
        handed on; nothing kept of the chat: history (the first read keeps the old rule).
        """
        if self._catchup_floor is not None:
            return self._edge_catchup_plan(talker, items, first_read=first_read)
        try:
            stored_at = self._store.last_stored_at(talker)
            mark = self._store.read_mark(talker)
            stored = self._stored_of(talker, items)
        except Exception:
            logger.exception("Catch-up: the message store could not be read for %s…; its messages are history",
                             talker[:8])
            return set()
        if first_read and mark is None:
            creator_floor = own_floor = None
        else:
            creator_floor = stored_at if stored_at is not None else mark
            own_floor = None if mark is None else max(mark, stored_at if stored_at is not None else mark)
        held = self._burst.held_ids()
        my_wxid = self.own_wxid()
        recent = time.time() - MAX_AGE_SEC
        picked = set()
        for standardized in items:
            msg_id = standardized["message_id"]
            if msg_id in stored or msg_id in held:
                continue
            ts = int(standardized.get("timestamp") or 0)
            floor = own_floor if self._is_own_line(standardized, my_wxid) else creator_floor
            if floor is not None and ts > floor:
                picked.add(msg_id)
            elif floor is None and first_read and ts >= recent:
                picked.add(msg_id)
        return picked

    def _edge_catchup_plan(self, talker: str, items: list[dict], *, first_read: bool) -> set[str]:
        """``_catchup_plan`` with the WeChat edge."""
        try:
            floor = self._catchup_floor(talker)
        except Exception:
            logger.exception("Catch-up: the edge could not tell when %s… was last handled; its messages are "
                             "history", talker[:8])
            return set()
        if floor is None and not first_read:
            return set()
        held = self._burst.held_ids()
        recent = time.time() - MAX_AGE_SEC
        return {s["message_id"] for s in items if s["message_id"] not in held
                and (int(s.get("timestamp") or 0) > floor if floor is not None
                     else int(s.get("timestamp") or 0) >= recent)}

    def _stored_of(self, talker: str, items: list[dict]) -> set[str]:
        """The ids of these messages (standardized) that the message store holds for the chat:
        under their id, or under an id a version up to 2026-10-27 made of the row
        (``_legacy_ids``; the first start after the update still finds what it handled)."""
        wanted: dict[str, str] = {}
        for standardized in items:
            for key in (standardized["message_id"], *(standardized.get("_legacy_ids") or ())):
                wanted.setdefault(key, standardized["message_id"])
        return {wanted[key] for key in self._store.stored_ids(list(wanted), chat_id=talker)}

    def _hand_on_missed(self, group_name: str, talker: str, messages: list[dict],
                        callback: MessageCallback) -> None:
        """The messages ``_prime_chat`` kept for a registered creator's chat, oldest first, one
        by one in this thread: no burst merging and no worker pool, so PRM hears them in order
        (its settle makes one draft job of them) and each is stored under its own id."""
        known = self._known_set(talker)
        my_wxid = self.own_wxid()
        handed = 0
        for msg in messages:
            if not self._running:
                break                                  # not handed: the next start finds it again
            standardized = self._standardize(msg, group_name, talker, is_group=False)
            if standardized is None or standardized["message_id"] in known:
                continue
            known.add(standardized["message_id"])
            if self._catchup_floor is not None:
                standardized["_catchup"] = True        # the edge forwards it although it is old
            if self._is_own_line(standardized, my_wxid):
                if my_wxid:
                    self._tell_own_message(standardized)
                continue
            if my_wxid:
                standardized["_not_self_by_id"] = True
            self._handle_message(group_name, talker, standardized, callback, screenshot=False)
            handed += 1
        logger.info("Catch-up: %d message(s) of a registered creator (%s…) handed on", handed, talker[:8])

    def _note_read(self, talker: str, newest: int) -> None:
        """Move the chat's read mark (``chat_read_marks``) to the newest message seen there.
        Not with the WeChat edge: its catch-up goes by the edge's own record."""
        if self._catchup_floor is not None or newest <= self._read_marks.get(talker, -1):
            return
        try:
            self._store.set_read_mark(talker, newest)
            self._read_marks[talker] = newest
        except Exception:
            logger.exception("Could not note how far %s… was read", talker[:8])

    # ── A message taken back: WeChat 4 rewrites its row in place ─────────

    def _recallable_rows(self, talker: str, now: float) -> dict[str, int]:
        """The chat's rows that may still be taken back (``_note_recallable``), the ones written
        more than RECALL_WINDOW_SEC ago dropped."""
        rows = self._recallable.get(talker)
        if not rows:
            return {}
        for msg_id in [i for i, ts in rows.items() if now - ts > RECALL_WINDOW_SEC]:
            del rows[msg_id]
        if not rows:
            del self._recallable[talker]
        return rows

    def _note_recallable(self, talker: str, standardized: dict, now: float) -> None:
        """An ordinary row (not one of WeChat's lines) of a watched private chat, written in the last
        RECALL_WINDOW_SEC: looked at again on every poll, in case WeChat rewrites it into a recall."""
        if edge_text.is_notice(standardized):
            return
        ts = int(standardized.get("timestamp") or 0)
        if now - ts > RECALL_WINDOW_SEC:
            return
        self._recallable.setdefault(talker, {})[standardized["message_id"]] = ts

    def _recall_in_place(self, talker: str, standardized: dict, now: float) -> Optional[dict]:
        """A row read before as an ordinary line that now is one of WeChat's lines: WeChat 4.1 takes a
        message back by rewriting its row (same ``local_id`` and time, so the same message id; type
        10000, ``<revokemsg><content>"小美" 撤回了一条消息</content>``; 2026-10-28 on the real
        machine), which the poll would skip as read.  Returns that line as a message of its own (once):
        its own id (made from the row's: the route's store and the edge's events take it as new),
        ``recalled_id`` = the id the row was handed on under, written now.  None otherwise."""
        rows = self._recallable.get(talker) or {}
        msg_id = standardized["message_id"]
        if msg_id not in rows or not edge_text.is_notice(standardized):
            return None
        del rows[msg_id]
        recall = dict(standardized)
        recall.update(message_id=_md5(f"recall|{talker}|{msg_id}"), recalled_id=msg_id, timestamp=int(now),
                      _legacy_ids=[])
        return recall

    def _hand_on_recall(self, recall: dict, callback: MessageCallback, my_wxid: str) -> None:
        """Hand on a line taken back (``_recall_in_place``) like any line of the chat: this account's
        to the own-message hook, hers through the route.  A burst still holding the line taken back
        goes first, so the line is never handed on after its recall."""
        for ready in self._burst.flush_holding(recall["recalled_id"]):
            self._dispatch_message(ready, callback)
        talker = str(recall.get("chat_id") or "")
        logger.info("A line in %s…'s chat was taken back (WeChat rewrote its row); handed on as WeChat's line",
                    talker[:8])
        if self._line_is_own(recall, my_wxid):
            if my_wxid:
                self._tell_own_message(recall)
            return
        if my_wxid:
            recall["_not_self_by_id"] = True
        if recall.get("is_group") and self._is_watched(talker):
            self._hand_on_watched(recall, callback)       # in order with the group's other lines
            return
        self._dispatch_message(recall, callback)

    def _poll_group(self, group_name: str, talker: str,
                    callback: MessageCallback) -> None:
        """Fetch messages for one group and dispatch new ones.

        Route callbacks are submitted to the thread pool so a slow send in
        one chat never blocks polling of the other chats.

        A registered creator's private chat (PRM_CATCHUP_HOURS): first what the bot never
        handled (``_prime_chat`` kept it at startup; on the first read of a chat found
        later, it is picked now), then the new messages; the newest message time seen goes
        to its read mark.

        A watched private chat (the private filter's: a registered creator, a listed one): a row
        read lately that WeChat rewrote into a recall is handed on as a system line of its own
        (``_recall_in_place``).

        A watched group (``watch_group``): first its catch-up, once (``_watch_catch_up``); then its
        new lines each on its own (no burst: every line is stored under its own id, so a catch-up
        after a restart knows what was handed on) and in order, here in the poll thread, not through
        the thread pool (``_hand_on_watched``), this account's to the own-message hook, a line
        without a sender (WeChat's) through the route; a recall in place is looked for as in a
        watched private chat, and an OCR stretch's backlog is handed on (OCR cannot tell her lines).
        """
        if self._catch_up_requests:
            with self._catch_up_lock:
                request = self._catch_up_requests.pop(talker, None)
            if request is not None and not self._catch_up_new_friend(group_name, talker, request):
                return                    # the chat cannot be read now: the request waits for the next poll
        if self._watch_pending:
            with self._catch_up_lock:
                since = self._watch_pending.pop(talker, None)
            if since is not None and not self._watch_catch_up(group_name, talker, since, callback):
                return                    # the group cannot be read now: its catch-up waits for the next poll
        messages = self._read_messages(talker, 50)
        if messages is None:
            return                        # an error code for this chat (_read_messages): nothing seen yet
        first_read = talker not in self._known
        known = self._known_set(talker)
        tracked = self._tracked_chat(talker)
        catching_up = tracked and self._catchup_hours() > 0
        if first_read and catching_up:
            self._prime_chat(group_name, talker, messages, catch_up=True, first_read=True)
        gap_since = self._gap_watch(time.time()) if catching_up and not first_read else None
        if gap_since is not None:
            # PC WeChat was offline: read the chat back once it is online again, and whenever rows written
            # since then show up late (synced from the phone), so they go oldest first, as catch-up
            with self._catch_up_lock:
                due = self._gap_read_at.get(talker, 0.0) < self._gap_back_at
            if due or self._gap_rows_unseen(talker, messages, known, gap_since, time.time()):
                if not self._gap_catch_up(group_name, talker, gap_since):
                    return                # read back at the next poll (its late rows are not new ones)
        missed = self._catchup.pop(talker, None)
        if missed:
            self._hand_on_missed(group_name, talker, missed, callback)
        if not messages:
            self._chat_read_back(talker)                 # (SEND_CONFIRM: read, and nothing in it)
            return

        is_group = self._chat_is_group.get(talker, talker.endswith("@chatroom"))
        watched_group = is_group and self._is_watched(talker)
        my_wxid = str(getattr(self._client, "_config", {}).get("myWxid", "") or "")
        now = time.time()
        recallable = self._recallable_rows(talker, now)
        watched = None                   # is a recall in place looked for here (asked once, on a new row)
        newest = None
        for msg in reversed(messages):
            if not self._running:
                break

            # Without the voice recognised: a row's id never depends on a voice message's words
            # (_message_ids), so the rows seen already need none.  Recognition (seconds with a local
            # whisper) runs once, for a new row below; one it fails on is not tried on every poll.
            standardized = self._standardize(msg, group_name, talker, resolve_voice=False, is_group=is_group)
            if standardized is None:
                continue
            ts = int(standardized.get("timestamp") or 0)
            newest = ts if newest is None else max(newest, ts)

            msg_id = standardized["message_id"]
            if self._confirm is not None:
                # SEND_CONFIRM: every own text line read, seen before or not (one marked seen by a re-open's priming,
                # an OCR stretch's backlog), confirms a text awaited in this chat
                self._saw_own_line(talker, standardized, my_wxid)
            if msg_id in known:
                if recallable and msg_id in recallable:
                    recall = self._recall_in_place(talker, standardized, now)
                    if recall is not None:
                        self._hand_on_recall(recall, callback, my_wxid)
                continue
            known.add(msg_id)
            if not is_group:
                if watched is None:
                    watched = self._wants_private(talker)
                if watched:
                    self._note_recallable(talker, standardized, now)
            elif watched_group:
                self._note_recallable(talker, standardized, now)
            if self._ocr_priming and not catching_up and not watched_group:
                # The backlog of an OCR stretch: seen, not answered (part of it was answered
                # from the screen).  OCR never reads a private chat: a creator's is handed on,
                # and so is a watched group's (OCR cannot tell who wrote a group's line).
                continue
            if standardized.get("msg_type") == 34:
                # a new voice message: now with its words (the id stays the one marked seen above)
                standardized = self._standardize(msg, group_name, talker, is_group=is_group) or standardized

            # Skip own messages.  With the account's wxid known that is the
            # whole test: a member whose display name is the account's must
            # still be heard.  The name is only a fallback without the wxid.
            # (A watched group: _line_is_own, a line without a sender is nobody's.)
            if self._line_is_own(standardized, my_wxid):
                if my_wxid:
                    self._tell_own_message(standardized)
                    self._tell_read_back(standardized)
                continue
            if my_wxid:
                # Tells the router's self_message step not to judge by the name.
                standardized["_not_self_by_id"] = True

            self._trim_dedup()

            if watched_group:
                # each line on its own, under its own id, in order: here, not through the worker pool
                self._hand_on_watched(standardized, callback)
                continue
            # A rapid same-sender run of text bubbles is one turn.
            for ready in self._burst.push(standardized):
                self._dispatch_message(ready, callback)
        if tracked and newest is not None:
            self._note_read(talker, newest)
        self._chat_read_back(talker)                     # (SEND_CONFIRM: this chat was read)

    def _flush_due_bursts(self, callback: MessageCallback) -> None:
        """Dispatch message bursts that have gone quiet long enough."""
        for standardized in self._burst.flush_due():
            self._dispatch_message(standardized, callback)

    def _dispatch_message(self, standardized: dict,
                          callback: MessageCallback) -> None:
        group_name = str(
            standardized.get("group_name")
            or standardized.get("chat_name")
            or ""
        )
        talker = str(standardized.get("chat_id") or "")
        if not group_name or not talker:
            return
        if standardized.get("is_group"):
            # handed on in this run, a burst's lines with it: a watched group's catch-up never hands one on again
            handed = self._handed_set(talker)
            for msg_id in (standardized.get("message_id"), *(standardized.get("_burst_message_ids") or ())):
                if msg_id:
                    handed.add(str(msg_id))

        if standardized.get("_burst_count", 1) > 1:
            logger.info(
                "Dispatching merged message burst: group='%s' sender='%s' count=%s",
                group_name,
                standardized.get("sender_name", "?"),
                standardized.get("_burst_count"),
            )

        # Fire-and-forget: callback (the route) + send run in
        # a thread pool worker so the poll loop continues immediately.
        if self._pool:
            self._pool.submit(
                self._handle_message,
                group_name, talker, standardized, callback,
            )
        else:
            # Fallback (pool already shut down): run inline
            self._handle_message(
                group_name, talker, standardized, callback,
            )

    def _handle_message(self, group_name: str, talker: str,
                        standardized: dict, callback: MessageCallback, *, screenshot: bool = True) -> None:
        """Execute callback and send reply (runs in thread pool worker).  ``screenshot``: a
        picture not found on disk may be taken from the chat window (not for one read late:
        the window shows the chat as it is now)."""
        if not self._running:
            return

        try:
            if screenshot and int(standardized.get("msg_type", 1) or 1) in IMAGE_MSG_TYPES:
                standardized["_capture_media_screenshot"] = (
                    lambda name=group_name, chat=talker: self._screenshot_of(name, chat)
                )
            logger.debug(
                "Handling message: msg_id=%s is_at=%s content=%.60s",
                standardized.get("message_id", "?"),
                standardized.get("is_at_mentioned"),
                mask_pii(standardized.get("content", "")),
            )
            cb_start = time.monotonic()
            reply = callback(standardized)
            logger.debug(
                "Message callback returned: reply=%s",
                repr(mask_pii(reply))[:100] if reply else "None",
            )
            cb_elapsed = time.monotonic() - cb_start
            if cb_elapsed > 0.5:
                logger.debug(
                    "Callback took %.2fs (msg_id=%s, group='%s')",
                    cb_elapsed, standardized["message_id"], group_name,
                )

            if reply:
                logger.info(
                    "Reply ready: group='%s' sender='%s' len=%d",
                    group_name, standardized["sender_name"], len(reply),
                )
                if self._send_queue is not None:
                    queued = self._send_queue.submit(
                        group_name, reply,
                        lambda part: self._send_part(group_name, talker, part),
                        send_file=lambda path: self._send_file_part(group_name, talker, path),
                        on_done=lambda sent: self._log_delivery(group_name, reply, sent),
                    )
                    if not queued:
                        self._log_delivery(group_name, reply, False)
                    return
                success = get_sender().deliver(
                    group_name, reply,
                    lambda part: self._send_part(group_name, talker, part),
                    alive=lambda: self._running,
                    send_file=lambda path: self._send_file_part(group_name, talker, path),
                )
                self._log_delivery(group_name, reply, success)
        except Exception:
                logger.exception(
                "Unhandled error in callback worker (group='%s', sender='%s')",
                    group_name, standardized.get("sender_name", "?"),
                )

    @staticmethod
    def _log_delivery(group_name: str, reply: str, success: bool) -> None:
        if success:
            logger.info(
                "Reply sent: group='%s' (%d chars)",
                group_name, len(reply),
            )
        else:
            logger.error(
                "Reply FAILED: group='%s' — check WeChat window",
                group_name,
            )

    def _send_part(self, group_name: str, talker: str, text: str) -> bool:
        """One bubble: the window lock is held per bubble, never while waiting between them.  Refused
        like ``send_text`` (a falsy ``SendRefused``, nothing typed) when the chat's name could open
        another chat (``_window_target``)."""
        name, refused = self._window_target(talker, group_name)
        if refused is not None:
            return refused
        with self._window_lock:
            return self._type_text(name, talker, text)

    def _send_file_part(self, group_name: str, talker: str, path: str) -> bool:
        """One sticker picture, under the window lock like a text bubble, and refused like one."""
        name, refused = self._window_target(talker, group_name)
        if refused is not None:
            return refused
        with self._window_lock:
            return self._window.send_file_to_chat(name, path, **self._check_kwargs(talker, name))

    def chat_screenshot(self, chat: str, name: str) -> Optional[bytes]:
        """Agent-only cropped read. Never enter the old media fallback's search/send navigation."""
        from .chat_screenshot import capture
        return capture(self, chat, name)

    def _screenshot_of(self, group_name: str, talker: str) -> str:
        """A picture message's ``_capture_media_screenshot``: the chat window's screenshot, or "" when
        the chat's name could open another chat (the picture would be someone else's)."""
        name, refused = self._window_target(talker, group_name)
        if refused is not None:
            return ""
        check = self._check_kwargs(talker, name)
        if check:                                  # SEND_VERIFY_CHAT: not another chat's picture either
            with self._window_lock:
                return self._window.capture_chat_media(name, **check)
        return self._capture_media_screenshot(name)

    def _capture_media_screenshot(self, group_name: str) -> str:
        """The relay's screenshot of a picture it cannot find on disk, serialized with
        normal WeChat navigation/sending."""
        with self._window_lock:
            return self._window.capture_chat_media(group_name)

    # ── SEND_VERIFY_CHAT: which chat did the search open? ─────────────

    def _check_kwargs(self, talker: str, name: str) -> dict:
        """``{"check": …}`` for a window operation in this chat when the open chat is checked, else {}."""
        check = self._open_chat_check(talker, name)
        return {"check": check} if check is not None else {}

    def _read_title(self, hwnd: int) -> str:
        """The chat title in WeChat's main window, read by OCR ("" when none is read)."""
        if getattr(self, "_title_reader", None) is None:
            from .ocr.reader import read_rows
            from .ocr.win_ocr import WindowsOcrEngine
            engine = WindowsOcrEngine(window=self._window)
            self._title_reader = lambda h: read_rows(engine.capture(h))["title"]
        return str(self._title_reader(hwnd) or "")

    def _open_chat_check(self, talker: str, name: str):
        """``check(hwnd)`` for the window (SEND_VERIFY_CHAT=on): the search opens its first result, which may
        be another chat (a name inside another's: 「Amy」 and 「Amy陈」 / 「Amy粉丝群」; one the bot does not
        read).  After the search the chat title is read from the screen (OCR) and compared:

        - the chat asked for: go ahead;
        - another chat the bot knows of (read, in the session list, in the console's list), or a group's
          title while a private chat was asked for: read again (VERIFY_LOOKS, the screen may lag), then a
          ``SendRefused`` (``WRONG_CHAT``): nothing is pasted;
        - a group asked for (老板拉的群) and a title without a member count that reads as a private chat the bot
          knows (read, in the session list, in the console's list: their names as ``title_verdict`` compares them;
          the group's own name too, when a private chat's reads the same): read again the same way, then a
          ``SendRefused`` (``NOT_A_GROUP``): nothing is pasted;
        - nothing readable, cut off, a name it does not know (for a group: also its own name or a contact's
          without a count, and a count OCR cut off: 「小美合作群(3」): go ahead, as without the check.

        A refusal is logged with the chat id's first 8 characters and the verdict only (the reason, with the
        names, goes back to the caller).  A screen that cannot be read at all (no OCR language, a window too
        small) is not tried again for VERIFY_OFF_SEC.  None (no check) when off, or with no way to read the
        screen (not Windows)."""
        if not getattr(self, "_verify_chat", True):
            return None
        if getattr(self, "_title_reader", None) is None and os.name != "nt":
            return None
        target = _ocr_key(name)
        known = [(str(t), n) for names in (self._chat_names, self._session_names, self._listed_private_names())
                 for t, n in list(names.items()) if t != talker]
        others = {_ocr_key(n) for _, n in known} - {target, ""}
        is_group = self._chat_is_group.get(talker, str(talker).endswith("@chatroom"))
        # (a group asked for: the private chats known, by their names as OCR reads them, the group's own name kept)
        private = ({_ocr_key(n) for t, n in known
                    if not t.endswith("@chatroom") and not self._chat_is_group.get(t)} - {""}) if is_group else set()

        def check(hwnd):
            if time.monotonic() < getattr(self, "_verify_off_until", 0.0):
                return None
            title, verdict = "", "unknown"
            for look in range(VERIFY_LOOKS):
                try:
                    title = self._read_title(hwnd)
                except Exception as e:
                    self._verify_off_until = time.monotonic() + VERIFY_OFF_SEC
                    logger.warning("SEND_VERIFY_CHAT: the chat title could not be read (%s); sends go on without "
                                   "the check for %d minutes", e, VERIFY_OFF_SEC // 60)
                    return None
                verdict = title_verdict(title, name, others, is_group, private)
                if verdict not in ("other", "group", "private"):
                    break
                if look + 1 < VERIFY_LOOKS:
                    time.sleep(VERIFY_PAUSE_SEC)
            if verdict == "ok":
                logger.info("SEND_VERIFY_CHAT: the open chat is %r, as asked", name)
                return None
            if verdict == "unknown":
                logger.info("SEND_VERIFY_CHAT: the open chat could not be confirmed (read %r); sent as before",
                            title[:30])
                return None
            reason = NOT_A_GROUP if verdict == "private" else WRONG_CHAT
            refused = SendRefused(reason.format(name=name, title=" ".join(title.split())[:40]))
            logger.warning("Not sending to %s…: SEND_VERIFY_CHAT read the open chat's title as %r (%s); nothing is "
                           "pasted", talker[:8], verdict, "NOT_A_GROUP" if verdict == "private" else "WRONG_CHAT")
            return refused
        return check

    # ── Voice recognition helpers ────────────────────────────────────

    def _get_voice(self):
        """Lazy-init the VoicePipeline (avoids import unless enabled)."""
        if self._voice is not None:
            return self._voice
        if self._voice_config is None:
            self._voice = False  # Sentinel: no config → disabled
            return False
        try:
            from src.voice import VoicePipeline
            self._voice = VoicePipeline(self._voice_config)
        except Exception:
            logger.exception("VoicePipeline init failed — voice disabled")
            self._voice = False
        return self._voice

    def _voice_heard(self, row: dict) -> str:
        """The words of a voice message that were ALREADY recognized ("" when there are none): the voice pipeline's own
        cache, by the message's server id, and only with VOICE_ASR_ENABLED on.  Nothing is decoded and no recognizer is
        asked here: 读聊天 stays a read (a voice message nobody recognized is 「[语音]」 as before)."""
        if not getattr(getattr(self, "_voice_config", None), "voice_asr_enabled", False):
            return ""
        voice = self._get_voice()
        cache = getattr(voice, "_cache", None) if voice else None
        svr_id = (row.get("msg_svr_id") or row.get("msgSvrId") or row.get("server_id") or row.get("serverId") or 0) \
            if isinstance(row, dict) else 0
        if cache is None or not svr_id:
            return ""
        try:
            heard = cache.get(str(svr_id))
        except Exception:
            logger.debug("读聊天: a voice message's words could not be looked up", exc_info=True)
            return ""
        return " ".join(str(heard or "").split())[:PEEK_TEXT_CHARS - len(VOICE_HEARD_MARK) - 1]

    def _try_voice(self, msg: dict, talker: str = "") -> Optional[str]:
        """Attempt voice recognition; return text or None on failure."""
        voice = self._get_voice()
        if not voice:  # False or None → disabled
            return None
        msg_svr_id = (
            msg.get("msg_svr_id") or msg.get("msgSvrId") or
            msg.get("server_id") or msg.get("serverId") or 0
        )
        if msg_svr_id and hasattr(voice, "_cache"):
            cached = voice._cache.get(str(msg_svr_id))
            if cached is not None:
                return cached
        voice_bytes = None
        if self._client and talker:
            local_id = msg.get("local_id") or msg.get("localId") or 0
            create_time = msg.get("create_time") or msg.get("createTime") or 0
            msg_svr_id = (
                msg.get("msg_svr_id") or msg.get("msgSvrId") or
                msg.get("server_id") or msg.get("serverId") or 0
            )
            # WeChat 4.0 may write media_0.db asynchronously with a 0.5-2s lag for long audio.
            # Retry a few times with short sleeps so long voice messages aren't prematurely dropped.
            is_recent = abs(time.time() - float(create_time)) < 30 if create_time else True
            max_attempts = 4 if is_recent else 1
            for attempt in range(max_attempts):
                try:
                    voice_bytes = self._client.get_voice_data(
                        talker, local_id, create_time, msg_svr_id
                    )
                    if voice_bytes:
                        logger.info(
                            "Retrieved %d voice bytes from WCDB for %s (local_id=%s, svr_id=%s%s)",
                            len(voice_bytes), talker, local_id, msg_svr_id,
                            f", attempt {attempt + 1}" if attempt > 0 else ""
                        )
                        break
                except Exception:
                    logger.debug("Failed to retrieve voice bytes from WCDB client", exc_info=True)
                if attempt + 1 < max_attempts:
                    time.sleep(0.5)
        try:
            return voice.process(msg, voice_bytes=voice_bytes)
        except Exception:
            logger.exception("VoicePipeline.process failed")
            return None

    # ── Message standardization ──────────────────────────────────────

    def _at_me(self, msg: dict, content: str, resolved: str, bot_names) -> bool:
        """Does this group line @-mention this account (``at_me``, 2026-11-23)?  The row's message source says whom it
        mentions (``_at_list``: this account's wxid, ``new_friends.is_me``; 「@所有人」's notify@all is nobody in
        particular) when the DLL gives one; else the words: 「@」 + a name of this account as a whole name
        (``_names_mentioned``): its own nickname (``_own_at_names``: what WeChat writes when somebody picks it in the
        group's member list, unless it has a nickname of its own there) or BOT_DISPLAY_NAME (``bot_names``, as
        ``is_at_mentioned`` has always read it).  Before, only BOT_DISPLAY_NAME (default 「群聊小助手」) was looked for,
        and anywhere in the words: in a group where this account goes by its nickname an @ of it was never seen."""
        from .new_friends import is_me

        said = _at_list(msg)
        my = str(getattr(self._client, "_config", {}).get("myWxid", "") or "") if self._client else ""
        if said and my and any(is_me(w, my) for w in said):
            return True
        if "@" not in str(content or "") and "@" not in str(resolved or ""):
            return False
        names = set(bot_names) | self._own_at_names()
        return _names_mentioned(content, names) or _names_mentioned(resolved, names)

    def _own_at_names(self) -> set:
        """This account's own nickname(s) as the database names it (each of ``_own_ids``), looked up once every
        OWN_NAMES_SEC (a miss is the id itself: no name)."""
        kept = getattr(self, "_own_names_kept", None)
        now = time.monotonic()
        if kept is not None and now - kept[0] < OWN_NAMES_SEC:
            return kept[1]
        names = set()
        my = str(getattr(self._client, "_config", {}).get("myWxid", "") or "") if self._client else ""
        for wxid in _own_ids(my):
            try:
                name = str(self._client.resolve_nickname(wxid) or "").strip()
            except Exception:
                logger.debug("This account's nickname could not be looked up", exc_info=True)
                name = ""
            if name and name != wxid:
                names.add(name)
        self._own_names_kept = (now, names)
        return names

    def _standardize(self, msg: dict, group_name: str,
                     talker: str, resolve_voice: bool = True,
                     is_group: bool | None = None, *, watched: Optional[bool] = None,
                     quiet: bool = False) -> Optional[dict]:
        """Convert WCDB raw message to standard format.

        A watched group (``watch_group``): no line is left out by the keyword filter below (it was made for
        WeChat's notices as text, and drops a member's own words too: 「谢谢老板邀请」), and the sender's
        ``<id>:`` prefix is taken off whatever the id looks like.  ``watched`` True reads a group so before it is
        watched (``group_lines``); None: as the watch says now.  ``quiet`` (读聊天, ``chat_lines``): the join line's
        INFO log, which names the member and the group, is a debug line (a peek logs no name), and a picture does not
        use up the three lines of a picture's fields the poller logs."""
        # WCDB message fields: sender_username, message_content, local_type, create_time
        if is_group is None:
            is_group = str(talker).endswith("@chatroom")
        watched_group = bool(is_group) and (self._is_watched(talker) if watched is None else bool(watched))
        sender = str(msg.get("sender_username", msg.get("senderUsername", msg.get("sender", ""))))
        if not sender and not is_group:
            sender = talker
        content = str(msg.get("message_content", msg.get("content", ""))).strip()
        local_type = _message_local_type(msg)
        msg_subtype = _message_subtype(msg)
        if local_type == 1:
            # WeChat 4 keeps a longer text zstd compressed and hex encoded (28b52ffd…): it is the
            # text, not a picture blob (a sent line read back must match itself, a long task too).
            unpacked = _decompress_zstd_hex(content)
            if unpacked:
                content = unpacked
        media_kind = ""
        media_path = ""
        media_base_dir = ""
        media_hint = _extract_media_hint(content)
        # The name WeChat 4 gave this picture's files (src/wechat/media.py ``packed_names``): the md5 in the XML is
        # not it (2026-11-24, WeChat 4.1), and by time alone six pictures of one second were one file.
        media_names = (packed_names(msg.get("packed_info_data", msg.get("packedInfoData")))
                       if local_type == 3 or _looks_like_wechat_blob(content) else [])
        # (not for a peek, ``quiet``: the poller's first pictures keep these three lines)
        if (local_type == 3 or _looks_like_wechat_blob(content)) and _PICTURE_FIELD_LOGS[0] < 3 and not quiet:
            # What WCDB gives for a picture decides how its file is found; names only, never content.
            _PICTURE_FIELD_LOGS[0] += 1
            logger.info("Picture message: fields %s; content is %s; md5 of the picture %s; the name of its file %s",
                        sorted(msg), "a hex blob" if _looks_like_wechat_blob(content) else "text",
                        "found" if media_hint else "NOT found",
                        "found in packed_info_data" if media_names
                        else "NOT found in packed_info_data (%s; files are matched by time only)"
                        % _shape_of(msg.get("packed_info_data", msg.get("packedInfoData"))))
        quote_info = (
            _extract_quote_appmsg(content, msg_subtype)
            if local_type == APPMSG_TYPE or msg_subtype == QUOTE_APPMSG_SUBTYPE
            else None
        )
        # A file someone sent: its name and size (the Claude relay forwards it to the Mac).
        file_info = (_extract_file_appmsg(content)
                     if local_type == APPMSG_TYPE and not quote_info else None) or {}
        # A link / mini program / card / location / system line: its title (the WeChat edge).
        special_info = (_special_info(content, local_type)
                        if local_type in (42, 48, 10000) or (local_type == APPMSG_TYPE and not quote_info
                                                            and not file_info) else {})

        # ── Voice recognition ──────────────────────────────────────
        # Voice messages (localType=34) have empty message_content;
        # we must recognise them BEFORE the empty-content check below.
        if quote_info:
            content = quote_info["content"]
        elif local_type == 34 and resolve_voice:
            voice_text = self._try_voice(msg, talker=talker)
            if voice_text:
                content = f"[语音] {voice_text}"
            else:
                content = "[语音]"
        elif local_type == 34:
            content = "[语音]"
        elif local_type != 1:
            content = format_nontext_content(local_type)
            if local_type in IMAGE_MSG_TYPES:
                media_kind = "emoji" if local_type == 47 else "image"
                try:
                    media_base = str(
                        getattr(self._config, "wechat_data_dir", "") or ""
                    )
                    if not media_base or not os.path.isdir(media_base):
                        media_base = str(
                            getattr(self._client, "_config", {}).get("dbPath", "")
                            or ""
                        )
                    media_base_dir = media_base
                    media_path = find_existing_media_path_from_message(
                        msg, media_base,
                    )
                except Exception:
                    logger.debug("Failed to resolve media path", exc_info=True)
        elif _looks_like_wechat_blob(content):
            content = "[图片]"
            local_type = 3
            media_kind = "image"
            try:
                media_base = str(
                    getattr(self._config, "wechat_data_dir", "") or ""
                )
                if not media_base or not os.path.isdir(media_base):
                    media_base = str(
                        getattr(self._client, "_config", {}).get("dbPath", "")
                        or ""
                    )
                media_base_dir = media_base
                media_path = find_existing_media_path_from_message(msg, media_base)
            except Exception:
                logger.debug("Failed to resolve media blob path", exc_info=True)
        elif not content:
            return None
        if edge_text.is_pat({"msg_type": local_type, "msg_subtype": msg_subtype, "special": special_info}):
            # 拍一拍 is WeChat's line, not a file: its words (src/edge/text.py is_notice)
            content = edge_text.notice_text({"msg_type": local_type, "msg_subtype": msg_subtype,
                                             "special": special_info})
        if is_group and local_type == 1 and not quote_info:
            content = _strip_wechat_group_sender_prefix(content)
            if watched_group:
                content = _strip_sender_prefix(content, sender)
            if not content:
                return None

        # ── System message handling ───────────────────────────────
        # Extract "xxx joined the group" events (recorded; groups are never answered).
        # Pattern matches:
        #   "张三"加入了群聊                    → 张三
        #   "张三"通过扫描二维码加入了群聊      → 张三
        #   "李四"邀请"张三"加入了群聊          → 张三 (last quoted name)
        # Using [^"]+ (cannot cross quote boundaries) instead of .+?
        # to avoid backtracking into the wrong quoted string.  (_JOIN_PATTERN)
        join_match = _JOIN_PATTERN.search(content)
        new_member_id: str = ""
        is_system_join: bool = False
        if is_group and join_match:
            new_member_id = join_match.group(1)
            is_system_join = True
            logger.log(
                logging.DEBUG if quiet else logging.INFO,
                "Join event detected: new_member=%s group=%s",
                new_member_id, group_name[:20],
            )

        # Filter other system messages (but NOT join events; nothing in a watched group)
        if is_group and not is_system_join and not watched_group:
            if any(kw in content for kw in GROUP_FILTER_KEYWORDS):
                return None

        # Parse timestamp
        ts = msg.get("create_time", msg.get("createTime", msg.get("timestamp", 0)))
        try:
            ts = int(ts)
        except (TypeError, ValueError):
            ts = int(time.time())

        # Resolve sender display name
        sender_name = self._client.resolve_nickname(sender)
        if not is_group and sender_name == sender:
            sender_name = group_name

        # Fallback: if WCDB DLL can't resolve (user not in contacts),
        # try the messages table for a previously seen display name
        if sender_name == sender and self._store is not None:
            prev = self._store.get_sender_display_name(sender)
            if prev:
                sender_name = prev

        # Resolve @mentions in content
        resolved_content = content
        if is_group and "@" in content:
            def _replace_at(match):
                at_wxid = match.group(0)[1:]
                name = self._client.resolve_nickname(at_wxid)
                return f"@{name}" if name != at_wxid else match.group(0)
            resolved_content = re.sub(r'@wxid_[a-zA-Z0-9]+', _replace_at, content)

        my_wxid = str(getattr(self._client, "_config", {}).get("myWxid", "") or "")
        quoted_sender_id = quote_info.get("quoted_sender_id", "") if quote_info else ""
        quoted_sender_name = quote_info.get("quoted_sender_name", "") if quote_info else ""
        quote_name_matches_bot = bool(
            is_group and self._bot_name and quoted_sender_name and (
                quoted_sender_name == self._bot_name
                or self._bot_name in quoted_sender_name
                or quoted_sender_name in self._bot_name
            )
        )
        quote_id_matches_bot = bool(
            is_group and my_wxid and quoted_sender_id and (
                quoted_sender_id == my_wxid
                or quoted_sender_id.startswith(my_wxid)
                or my_wxid.startswith(quoted_sender_id)
            )
        )
        # With both ids known the id decides: quoting a member whose display
        # name is the bot's is not quoting the bot.
        if my_wxid and quoted_sender_id:
            is_reply_to_bot = bool(quote_info and quote_id_matches_bot)
        else:
            is_reply_to_bot = bool(quote_info and (quote_name_matches_bot or quote_id_matches_bot))

        # Detect @mention of bot
        bot_names = {self._bot_name}
        if getattr(self, "_config", None) is not None and getattr(self._config, "bot_display_name", None):
            bot_names.add(self._config.bot_display_name)
        bot_names.discard("")

        is_at = bool(
            is_reply_to_bot
            or (
                is_group and any(
                    f"@{bn}" in resolved_content or f"@{bn}" in content
                    for bn in bot_names
                )
            )
        )
        # (老板在群里 @ 我们交代的事: an @ of this account itself, a quote of our line alone is none; BOT_DISPLAY_NAME is
        # no name WeChat writes after the 「@」 unless someone set it so)
        at_me = bool(is_group) and self._at_me(msg, content, resolved_content, bot_names)
        is_at = is_at or at_me
        logger.debug(
            "Standardized message: content=%r resolved=%r bot=%r is_at=%s quote_bot=%s",
            mask_pii(content)[:100], mask_pii(resolved_content)[:100], self._bot_name, is_at,
            is_reply_to_bot,
        )

        # The message id stays the same for the row whatever WeChat fills in later
        # (_message_ids).  A join line keeps its content-based id.  Not the recognised words of
        # a voice message: priming reads it without recognising it, and must get the same id.
        if is_system_join:
            msg_id = _md5(f"join|{talker}|{new_member_id}|{content}|{ts}")
            older_ids: list[str] = []
        else:
            msg_id, older_ids = _message_ids(
                msg, talker, sender, "[语音]" if local_type == 34 and not quote_info else content, ts)

        return {
            "message_id": msg_id,
            "chat_id": talker,
            "group_name": group_name,
            "chat_name": group_name,
            "sender_id": str(sender),
            "sender_name": str(sender_name),
            "content": resolved_content,
            "msg_type": local_type,
            # an app message's kind from the high 32 bits of local_type (62: 拍一拍, 57: a reply), else 0
            "msg_subtype": msg_subtype,
            "server_id": str(msg.get("server_id", msg.get("serverId", "")) or ""),
            "media_base_dir": media_base_dir,
            # (a picture's own file name first: it is what finds the file, and what the message store keeps)
            "media_hint": (media_names[0] if media_names and media_kind == "image" else media_hint) or str(
                msg.get("server_id", msg.get("serverId", "")) or ""
            ),
            **({"media_names": media_names} if media_names and media_kind == "image" else {}),
            "media_kind": media_kind,
            "media_path": media_path,
            "file_name": file_info.get("name", ""),
            "file_size": file_info.get("size", 0),
            "timestamp": ts,
            "is_at_mentioned": is_at,
            "at_me": at_me,
            "is_group": bool(is_group),
            "is_system_join": is_system_join,
            "new_member_id": new_member_id,
            "is_reply_to_bot": is_reply_to_bot,
            "quoted_sender_id": quoted_sender_id,
            "quoted_sender_name": quoted_sender_name,
            "quoted_content": quote_info.get("quoted_content", "") if quote_info else "",
            "quoted_server_id": quote_info.get("quoted_server_id", "") if quote_info else "",
            "quoted_type": quote_info.get("quoted_type", "") if quote_info else "",
            "quoted_from_usr": quote_info.get("quoted_from_usr", "") if quote_info else "",
            "special": special_info,
            # The ids versions up to 2026-10-27 made of this row (the message store may hold them).
            "_legacy_ids": older_ids,
        }

    def _trim_dedup(self) -> None:
        """DedupSet handles this internally."""
        pass

    # ── Message sending ──────────────────────────────────────────────

    def _send_and_confirm(self, group_name: str, talker: str,
                          content: str) -> bool:
        """Send via WeChatWindowController (fire-and-forget).

        Returns True if the keyboard send action completed successfully.
        No confirmation polling — the window controller already retries
        on failure, and polling WCDB adds 3s of latency for marginal gain.
        With SEND_VERIFY_CHAT a chat the search opened that is positively
        another one is not pasted into (a falsy ``SendRefused``).
        """
        return self._window.send_to_chat(group_name, content, **self._check_kwargs(talker, group_name))
