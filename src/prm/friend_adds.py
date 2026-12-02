"""加百应达人微信 (``PRM_FRIEND_ADD``, default off; CODEBASE_REFERENCE 功能 R).

A creator invited by a 百应 邀约卡 who left her contact becomes ONE WeChat friend request, made by the existing
``FriendManager.add_friend`` after an operator confirmed it in the console (or the admin said 「加达人 N」); once she
accepted and an operator said it is her, she is registered as a creator with her 抖音号 (``creator_links``), so the Mac
drafts her replies with her invite in mind.  It is no draft: she has no wxid yet, so no party, so the record lives in
a table of its own (``friend_adds``, src/prm/store.py) with states of its own.

Where a record comes from:

- ``paste``: an operator types her 抖音号 and the 微信号 / 手机号 she left (合作单 page); with no number she is waited
  for (``waiting``: she adds us).
- ``offer_from_buyin``: the 百应 inbox's hook (``PrmService.on_buyin_contact``, its default).  The inbox
  (``PrmService._buyin_contacts``) calls it for each new 联系方式卡片 (source "buyin_card") and each line of hers with a
  contact typed in (source "buyin_text", ``contact.first_contacts``) of a conversation that is ours: one WE invited
  (the Mac's ledger match gave ``invited``) or a registered creator's (``party_id``: nothing to add, she is a WeChat
  friend already; nothing is stored).  Another person's conversations never reach it (only counted there).  The
  event is the one agreed with webot-04 on 2026-10-29 (``creator.uid`` is the page's buyinId; ``contact`` the full
  values from ``card/msgs`` or her words, or ``{"unavailable": true, "why": older | not-answered | read-failed |
  no-card-id | own}``).

The safety rules (design §6):

- one confirmation is one ``add_friend`` call: under one lock the switch, the friend manager, nothing else adding,
  ``PRM_FRIEND_ADD_GAP_SEC`` since the last one, fewer than ``PRM_FRIEND_ADD_DAILY_MAX`` today and the auto-accept not
  paused are checked and the record goes to ``adding`` (compare-and-set); then one thread calls the admin handler's
  ``add_friend_checked`` once.  Anything missing is refused at once with the reason, never queued;
- WeChat's risk prompt pauses the auto-accept the way the admin's 添加好友 does (``add_friend_checked``), the record is
  ``blocked`` and every add waits until the admin says 自动同意好友 开; nothing is retried by itself, ever; a bot
  stopped in the middle finds the record ``unsure`` at its next start;
- the full numbers are on disk only in ``friend_adds.wechat / phone`` (``add_friend`` needs them): cleared when she is
  linked or dropped, 14 days after a request she did not accept, 7 days after nobody touched the record, 30 days at
  most; the logs, the console, the events and the admin's answers only ever have the masked form.

The remark (备注, user 2026-10-29: creators' WeChat names are random and differ from their 百应 names): a record is made
with the remark she should get in our WeChat (``remark_for``: ``PRM_FRIEND_ADD_REMARK``, default 「抖音-{昵称}」, her 百应
nickname or her 抖音号, at most 16 characters, made unique among the records not yet deleted); the add hands it to
``add_friend``, which types it into the 「备注」 field of WeChat 4.0's application window only when OCR shows that field
(``remark_set``: whether it did).  The display name WeChat then gives her is that remark.  When she is linked and the
remark is not on her by our request (she added us, the field was not seen, a chat picked by hand), ``remark_set`` is
false and the console suggests setting it on the phone (``remark_hint``) until an operator says it is done
(``remark_done``); nothing is automated there.

Who she is once she accepted (design §7): the new-friend scan (src/wechat/new_friends.py) hands every new friend to
``on_new_friend``; it only writes a ``candidate`` on the one record she fits best, with how sure (``sure``: the 微信号
she gave is the new friend's wxid, or her name on our side is this record's remark, used by no other open record, or
she accepted our request and our greeting in the new chat is this record's own
greeting, word for word, used by no other open record (only a ``{昵称}`` template makes greetings differ: since
2026-11-03 the default has no nickname, so the remark is what tells her apart); ``likely``: she accepted our
request and this is the only one waiting for that, or a friend appeared within 2 minutes of an add that saw no application window; ``possible``: she
added us and her greeting names her 百应 nickname, her 抖音号 or 百应 / 抖音 / 邀约, or her WeChat name is like her 百应
nickname) and why.  Never more: linking is an operator's 「是她，登记并关联」 (user, 2026-10-29); 「不是她」 clears it and
that friend is not offered for the record again.  Two new friends as sure for one record: the one it holds is marked
``tie`` (nobody links it by itself).

加微信在微信里 (2026-11-16, src/prm/friend_add_wechat.py): with PRM_FRIEND_ADD_AUTO_LINK on the bot itself links a
candidate it is sure of (``link`` with ``auto``: the record's ``reason`` AUTO_REASON, what the link changed kept in its
candidate's ``auto`` so that the admin's 「不是她 N」 can undo it, ``undo_auto``); with PRM_FRIEND_ADD_WECHAT on the others
are asked about in the admin's chat (``due``, ``mark_told``: a candidate asked about once).  The numbers stay this
module's: no notice, event, log or relay job ever has a full one.

自动加 (PRM_FRIEND_ADD_AUTO, default off; 2026-11-20, the operator: 「控制台显示了发起邀约的微信号就自动去添加好友，不用我
人去手动点一次」): a record the 百应 inbox offered with a number while the switch is on is marked at that moment (its
``auto_add``: ``{"at"}``, kept in the database, so a restart neither forgets it nor adds anything again) and the bot
itself confirms it: ``auto_sweep`` (PRM's sender thread, every AUTO_ROUND_SEC) takes the oldest marked record (state
offered, a number there, no add_friend call ever made for it) and calls ``confirm`` with ``by`` AUTO_ACTOR: the lock,
the gap, the day's cap, the pause, the compare-and-set, the remark and the greeting are the manual ones.  Outside
PRM_FRIEND_ADD_AUTO_HOURS (default 09:00-22:00, this PC's clock), while the gap is not over, another add runs, the cap
is reached or the auto-accept is paused, the record simply waits for a later round (``_auto_wait``; the console's
card says why: ``auto_notes``); one that cannot go on for a reason that will not pass by itself is left for a person
(``auto_add.left``, the reason on the card; the admin told once, unless a person did it: 显示完整 / 改号, or she is
确定是她 already).  Never the backlog (records made before the switch was on), never ``paste`` records, never one an
operator dropped, edited or looked at in full, never a second request (one add_friend call a record, as always).
The admin's chat (``_tell``) hears one line when an automatic request went out and one when an automatic add did
not work (the reason; a bot stopped in the middle of one: told once it runs again), never "waiting for the gap";
numbers only masked.  The switch off: the marks still waiting are dropped at the next start (ordinary manual
records then); a click on a waiting record adds it at once, and it is never added automatically after that.
"""

from __future__ import annotations

import logging
import re
import sys
import threading
import time
from typing import Callable, Optional

from . import contact, gates
from .anchor import made_up
from .contact import KINDS, LABELS, PHONE, WECHAT, ContactError, masked_contact, parse_contact, parse_contacts
from .platforms import creator_account_ok

logger = logging.getLogger(__name__)

# ── states (src/prm/store.py friend_adds.state) ─────────────────────────────
OFFERED, NEEDS_VIEW, WAITING, ADDING, REQUESTED = "offered", "needs_view", "waiting", "adding", "requested"
NOT_FOUND, KNOWN, FAILED, UNSURE, BLOCKED = "not_found", "known", "failed", "unsure", "blocked"
LINKED, DROPPED, EXPIRED = "linked", "dropped", "expired"
OPEN = (OFFERED, NEEDS_VIEW, WAITING, ADDING, REQUESTED, NOT_FOUND, KNOWN, FAILED, UNSURE, BLOCKED)
ENDED = (LINKED, DROPPED, EXPIRED)
STATES = {
    OFFERED: "待确认", NEEDS_VIEW: "要在百应里看了号码再填", WAITING: "等她加我们", ADDING: "正在加",
    REQUESTED: "已发申请，等她通过", NOT_FOUND: "微信里搜不到", KNOWN: "已经是微信好友", FAILED: "没发出去",
    UNSURE: "不确定申请发出去没有", BLOCKED: "微信提示操作频繁，已暂停", LINKED: "已登记并关联", DROPPED: "不加",
    EXPIRED: "过期了（号码已清除）",
}
CAN_ADD_FROM = (OFFERED, FAILED, BLOCKED)          # unsure: an operator says 没发出去 first (-> failed)
NOT_ASKED = (*CAN_ADD_FROM, NEEDS_VIEW, NOT_FOUND, WAITING)   # no request of ours went out: its greeting is still to use
SOURCES = {"paste": "运营手动填的", "buyin_card": "百应私信里的联系方式卡片", "buyin_text": "她在百应私信里打的字"}
USES = (WECHAT, PHONE)

# What add_friend's ``reason`` says about the request (friend_manager.add_friend): surely not sent, or not known.
SURE_NOT_SENT = ("invalid", "no_ocr", "no_window", "aborted", "no_search_box", "no_search_entry", "no_add_button",
                 "no_manager", "not_started")
REASONS = {
    "ok": "已发出好友申请",
    "not_found": "微信里搜不到这个号：号可能不对，或者她关了「可以通过微信号 / 手机号搜到我」",
    "already_friend": "她已经是微信好友，不用加",
    "invalid": "号码不对，什么也没搜",
    "no_ocr": "这台电脑的屏幕识别（OCR）用不了，什么也没做",
    "no_window": "没找到微信窗口，或者切不到前台，什么也没做",
    "aborted": "微信窗口的状态不对，中途停了，申请没发出去",
    "no_search_box": "没认出微信的搜索框，什么也没输入",
    "no_search_entry": "搜索结果里没有「网络查找」，没有发申请",
    "no_add_button": "没找到「添加到通讯录」按钮，没有发申请",
    "no_manager": "这台电脑没有好友管理组件（要 Windows 版微信窗口）",
    "not_started": "机器人没能开始加（详见日志），什么也没做",
    "not_sent": "申请窗口还开着，申请可能没发出去",
    "no_dialog": "没出现填附言的申请窗口：她可能设了「加我为朋友时不需要验证」（那就已经加上了），也可能是界面不一样",
    "error": "加好友时出错了（详见日志），不确定申请发出去没有",
    "risk": "微信提示「操作过于频繁」，已经停了：自动同意好友和控制台加好友都暂停，过几个小时由管理员发「自动同意好友 开」再继续",
    "restart": "加好友时机器人停了，不确定申请发出去没有",
    "by_phone": "运营说在手机上加了",
    "unsure_sent": "运营在微信里看过：申请发出去了",
    "unsure_not_sent": "运营在微信里看过：申请没发出去",
    "requested_days": "申请发出去 14 天她还没通过，号码按规定清除了",
    "untouched_days": "7 天没人处理，号码按规定清除了",
    "max_days": "留了 30 天，号码按规定清除了",
    "registered_by_hand": "在「登记达人」里填了这个抖音号，一起关联了",
    "auto_linked": "机器人按「确定是她」自己关联的（PRM_FRIEND_ADD_AUTO_LINK），管理员回「不是她」能撤销",
    "auto_undone": "自动关联被管理员撤销了（「不是她」）：这位新好友不再当作这一条的人",
}
AUTO_REASON, UNDONE_REASON = "auto_linked", "auto_undone"
AUTO_ACTOR = "auto"                # ``link``'s actor of the bot's own link (the log; the deal's events say "system")
AUTO_EVIDENCE = 3                  # the evidence an automatic link keeps in the deal's record, at most (each EVIDENCE_CHARS)
EVIDENCE_CHARS = 60

# ── settings (src/config.py; the tests' config objects have none: the defaults) ─
DAILY_MAX_DEFAULT, DAILY_MAX_RANGE = 10, (1, 30)
GAP_SEC_DEFAULT, GAP_SEC_RANGE = 120, (30, 3600)
GREETING_DEFAULT = "您好，我是{品牌}，百应上联系您的～"     # no nickname (user 2026-11-03); {昵称} still works
GREETING_UNTIL_1103 = "您好{昵称}，我是{品牌}，百应上联系您的～"   # the default before: ``start`` re-makes what it made
GREETING_MAX = 30                  # WeChat's own limit is not known yet (design §13): kept short
NICK_CHARS = 8                     # of her 百应 nickname in the greeting
NICKNAME_CHARS = 30
BRAND_CHARS = 20
REQUESTED_DAYS = 14                # a request she did not accept: its numbers go, the record expires
UNTOUCHED_DAYS = 7                 # a record nobody touched: its numbers go
VALUES_MAX_DAYS = 30               # however it stands
LINK_DAYS = 30                     # an expired record can still be linked this long after it was made
ADD_WAIT_SEC = 180                 # the admin's 加达人 N waits this long for the window action
SWEEP_SEC = 600
CLOSED_SHOWN = 20                  # ended records the console lists
ADMIN_LISTED = 10
INVITED_KEYS = ("aweme_id", "invited_at", "plan_id", "attempt", "category", "products", "commission_rate")
CATEGORY_LABELS = {"small": "小达人", "mid": "中大博主", "big": "大主播/专场型"}   # tools/creator_invite's three
SURE, LIKELY, POSSIBLE = "sure", "likely", "possible"
LEVELS = {SURE: "确定是她", LIKELY: "很可能是她", POSSIBLE: "可能是她"}
LEVEL_RANK = {POSSIBLE: 1, LIKELY: 2, SURE: 3}
HINT_WORDS = ("百应", "抖音", "邀约", "精选联盟")           # in her greeting when she adds us: she may be one of ours
NO_DIALOG_SEC = 120               # a friend this soon after an add that saw no application window may be that one
HOW_LABELS = {"requested": "通过了我们的申请", "manual": "加了我们（手动通过的）", "auto_accept": "加了我们（机器人自动通过的）",
              "unknown": "加上了（说不清是怎么加的）"}
REMARK_DEFAULT = "抖音-{昵称}"       # PRM_FRIEND_ADD_REMARK's default; "" there: no remark
REMARK_MAX = 16                    # the whole remark (WeChat's own limit is not known: kept short)
REMARK_TAIL = 4                    # a remark another record has gets "-" and the last 4 characters of her 抖音号
REMARK_KEPT = (*OPEN, LINKED, EXPIRED)   # the records whose remarks a new one must not repeat (all but dropped ones)
DAY = 86400
# 自动加 (PRM_FRIEND_ADD_AUTO): which records, how often, and what makes one wait for a later round
AUTO_SOURCES = ("buyin_card", "buyin_text")     # offered by the 百应 inbox (never ``paste``: an operator typed those)
AUTO_HOURS_DEFAULT = "09:00-22:00"              # PRM_FRIEND_ADD_AUTO_HOURS when unset (or not HH:MM-HH:MM)
AUTO_ROUND_SEC = 10                             # the round looks this often; one record a round
AUTO_WAIT_KINDS = ("hours", "no_manager", "paused", "busy", "gap", "daily", "race")   # passes by itself: it waits
AUTO_HEAD = "机器人会自动加（PRM_FRIEND_ADD_AUTO）"
AUTO_STOPPED = f"{AUTO_HEAD}：机器人现在没有运行"
AUTO_LEFT_HEAD = "机器人没有自动加，要你处理"
AUTO_REVEALED = "运营看过完整号码（可能在手机上加了）：这一条不再自动加，要加就点「添加该达人微信」"
AUTO_SURE = "已经有一位新好友确定是她：不用再发申请，确认是她就行"
AUTO_CONSOLE = "控制台「待审批 › 加微信」"
# (``link``: a registered creator whose wxid is no WeChat id, 合作单挂在群上's anchor or 老板私聊交代的事's placeholder: the
# console lists her among the chats to choose; she is no chat a new friend can be)
NO_CHAT_WHY = "这位达人的合作单挂在群上（或者是从老板私聊登记的），不是一个微信私聊：请选她通过申请以后的那个私聊"


class FriendAddError(ValueError):
    """An action that cannot be done now (the message says why, in Chinese).  ``kind``: what stopped it, for the
    bot's own add (自动加: AUTO_WAIT_KINDS wait for a later round; "" or anything else does not pass by itself)."""

    def __init__(self, message: str = "", kind: str = ""):
        super().__init__(message)
        self.kind = kind


def _clip(value, limit: int) -> str:
    return " ".join(str(value if value is not None else "").split())[:limit]


def greeting_for(template, nickname, brand) -> str:
    """The greeting a record starts with: ``PRM_FRIEND_ADD_GREETING`` with ``{昵称}`` her 百应 nickname (its first 8
    characters; none when a number is in it) and ``{品牌}`` ``PRM_FRIEND_ADD_BRAND`` (this PC's .env; without one,
    「我是{品牌}，」 is left out), at most 30 characters (a shorter nickname, or none, when it would be longer)."""
    template = _clip(template, 200) or GREETING_DEFAULT
    brand = _clip(brand, BRAND_CHARS)
    nick = _clip(nickname, 200)
    if contact.has_masked(nick) or contact.find_contacts(nick):
        nick = ""
    if not brand:
        template = re.sub(r"我是\{品牌\}[，,、]?\s*", "", template).replace("{品牌}", "")
    text = template
    for chars in (NICK_CHARS, 4, 0):
        text = _clip(template.replace("{昵称}", nick[:chars]).replace("{品牌}", brand), 200)
        if len(text) <= GREETING_MAX:
            return text
    return text[:GREETING_MAX]


def _same(text) -> str:
    """A name as WeChat shows it, for comparing: one line, blanks collapsed."""
    return " ".join(str(text or "").split())


def remark_text(template, nickname, aweme_id, suffix: str = "") -> str:
    """The remark (备注) a record asks for: ``PRM_FRIEND_ADD_REMARK`` with ``{昵称}`` her 百应 nickname (blanks collapsed;
    her 抖音号 when the nickname is empty or holds a masked number), clipped so that the whole remark, ``suffix``
    included, is at most REMARK_MAX characters.  "" when the template is empty (no remark) or she has neither."""
    template = _clip(template, 100)
    if not template:
        return ""
    nick = _clip(nickname, 200)
    if not nick or contact.has_masked(nick) or contact.find_contacts(nick):
        nick = _clip(aweme_id, 200)
    room = REMARK_MAX - len(template.replace("{昵称}", "")) - len(suffix)
    if not nick or room <= 0:
        return ""
    return _same(template.replace("{昵称}", nick[:room], 1) + suffix)


def _remark_on_her(record: dict, wxid: str) -> bool:
    """Is the record's remark on her in our WeChat once she is linked to ``wxid``?  Only when the new friend that is her
    candidate is that chat and either her name on our side is the remark, or she came by accepting our request
    (``how`` requested) and the request carried it (``remark_set``).  Otherwise (she added us; the field was not seen;
    a chat an operator picked by hand, how she came not known) not."""
    remark = _same(record.get("remark"))
    candidate = record.get("candidate") or {}
    if not remark or str(candidate.get("wxid") or "") != str(wxid or ""):
        return False
    return _same(candidate.get("name")) == remark or (bool(record.get("remark_set")) and candidate.get("how") == "requested")


def check_greeting(text) -> str:
    """A greeting an operator typed, as add_friend gets it (one line); FriendAddError when it is too long."""
    text = _clip(text, 400)
    if len(text) > GREETING_MAX:
        raise FriendAddError(f"附言最多 {GREETING_MAX} 个字（现在 {len(text)} 个）")
    return text


def invited_of(value) -> dict:
    """The invite the Mac's ledger match gave a 百应 conversation (dy-im-inbox: ``{aweme_id, invited_at, plan_id,
    attempt, category, products, commission_rate}``), only those keys and only plain values; {} when there is none
    (no valid 抖音号: not ours)."""
    if not isinstance(value, dict):
        return {}
    aweme = str(value.get("aweme_id") or "").strip()
    if not creator_account_ok(aweme):
        return {}
    out = {"aweme_id": aweme}
    for key in ("invited_at", "plan_id", "attempt", "category"):
        if isinstance(value.get(key), (str, int, float)) and not isinstance(value.get(key), bool) and str(value[key]):
            out[key] = _clip(value[key], 64)
    products = value.get("products")
    if isinstance(products, list):
        out["products"] = [_clip(p, 40) for p in products if isinstance(p, (str, int)) and not isinstance(p, bool)][:10]
    rate = value.get("commission_rate")
    if isinstance(rate, (int, float)) and not isinstance(rate, bool) and 0 <= rate <= 80:
        out["commission_rate"] = rate
    return out


def _norm(text) -> str:
    """A text compared word for word: one line per line, blanks collapsed, lower case."""
    return "\n".join(" ".join(line.split()) for line in str(text or "").split("\n") if line.strip()).lower()


def _local_midnight(now: float) -> float:
    t = time.localtime(now)
    return time.mktime((t.tm_year, t.tm_mon, t.tm_mday, 0, 0, 0, 0, 0, -1))


def _clock_text(at) -> str:
    try:
        return time.strftime("%m-%d %H:%M", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def clear_clipboard_if(text: str) -> bool:
    """Windows: empty the clipboard when it still holds ``text`` (add_friend pastes the number and does not put the
    clipboard back; normally the greeting is pasted after it).  False elsewhere or when it holds something else."""
    if sys.platform != "win32" or not text:
        return False
    try:
        import win32clipboard

        win32clipboard.OpenClipboard()
        try:
            if not win32clipboard.IsClipboardFormatAvailable(win32clipboard.CF_UNICODETEXT):
                return False
            if str(win32clipboard.GetClipboardData(win32clipboard.CF_UNICODETEXT) or "").strip() != text:
                return False
            win32clipboard.EmptyClipboard()
            return True
        finally:
            win32clipboard.CloseClipboard()
    except Exception:
        logger.debug("FriendAdds: the clipboard could not be looked at", exc_info=True)
        return False


def _spawn(fn: Callable[[], None]) -> None:
    threading.Thread(target=fn, name="prm-friend-add", daemon=True).start()


def _on(config, name: str) -> bool:
    return str(getattr(config, name, "off") or "off").strip().lower() == "on"


def wechat_switches(config) -> tuple[bool, bool]:
    """加微信在微信里 (src/prm/friend_add_wechat.py): ``(auto_link, ask)``: PRM_FRIEND_ADD_AUTO_LINK and
    PRM_FRIEND_ADD_WECHAT as they count: only with PRM_FRIEND_ADD on, never on the Mac's edge side (WECHAT_BACKEND=edge:
    the admin's chat is read on Windows there).  A config object without them, an older caller's: off."""
    if not _on(config, "prm_friend_add") or str(getattr(config, "wechat_backend", "") or "") == "edge":
        return False, False
    return _on(config, "prm_friend_add_auto_link"), _on(config, "prm_friend_add_wechat")


def auto_switch(config) -> bool:
    """自动加: PRM_FRIEND_ADD_AUTO as it counts: only with PRM_FRIEND_ADD on, never on the Mac's edge side
    (WECHAT_BACKEND=edge: no WeChat window to drive there).  A config object without it, an older caller's: off."""
    return (_on(config, "prm_friend_add") and _on(config, "prm_friend_add_auto")
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def auto_hours(config) -> tuple:
    """PRM_FRIEND_ADD_AUTO_HOURS as ``gates.night_window`` reads it (the hours the bot adds by itself, this PC's
    clock); AUTO_HOURS_DEFAULT when unset or not HH:MM-HH:MM (said in the log; the config check refuses it at start)."""
    raw = str(getattr(config, "prm_friend_add_auto_hours", "") or "").strip() or AUTO_HOURS_DEFAULT
    try:
        return gates.night_window(raw) or gates.night_window(AUTO_HOURS_DEFAULT)
    except ValueError:
        logger.warning("FriendAdds: PRM_FRIEND_ADD_AUTO_HOURS is not HH:MM-HH:MM (like 09:00-22:00); %s is used",
                       AUTO_HOURS_DEFAULT)
        return gates.night_window(AUTO_HOURS_DEFAULT)


def auto_pending(record: dict) -> bool:
    """Is this record one the bot is to add by itself (自动加)?  Marked when the 百应 inbox offered it with the switch
    on (``auto_add.at``), not tried nor left for a person since, still 待确认 with a number, from the 百应 inbox."""
    mark = record.get("auto_add") or {}
    return (bool(mark.get("at")) and not mark.get("tried_at") and not mark.get("left")
            and record["state"] == OFFERED and record.get("source") in AUTO_SOURCES
            and bool(record.get("wechat") or record.get("phone")))


class FriendAdds:
    """The records, the confirmation and the one add per confirmation (see the module's doc).

    ``register(wxid, name, note, link=...)`` is ``PrmService.register``; ``attach`` gives it the admin handler (its
    ``add_friend_checked`` and whether there is a friend manager), the auto-accept service (whether it is paused) and
    the admin's notifier, once the bot started its friend management (Bot.run).  ``spawn(fn)`` runs the add (a
    thread) and ``clear_clipboard(text)`` empties the clipboard after it when it still holds the number: seams for
    tests."""

    def __init__(self, store, config=None, *, clock: Callable[[], float] = time.time,
                 register: Optional[Callable[..., dict]] = None, spawn: Callable = _spawn,
                 clear_clipboard: Callable[[str], bool] = clear_clipboard_if):
        self._store = store
        self._clock = clock
        self._register = register
        self.spawn = spawn
        self.clear_clipboard = clear_clipboard
        self._enabled = str(getattr(config, "prm_friend_add", "off") or "off") == "on"
        self._daily_max = self._int(config, "prm_friend_add_daily_max", DAILY_MAX_DEFAULT, DAILY_MAX_RANGE)
        self._gap_sec = self._int(config, "prm_friend_add_gap_sec", GAP_SEC_DEFAULT, GAP_SEC_RANGE)
        self._template = _clip(getattr(config, "prm_friend_add_greeting", "") or GREETING_DEFAULT, 200) or GREETING_DEFAULT
        self._brand = _clip(getattr(config, "prm_friend_add_brand", "") or "", BRAND_CHARS)
        self._remark_template = _clip(getattr(config, "prm_friend_add_remark", REMARK_DEFAULT), 100)   # "": no remark
        self._admin = None
        self._auto = None
        self._notify: Optional[Callable[[str], object]] = None
        self._lock = threading.RLock()               # a confirmation's checks and its compare-and-set; links
        self._last_sweep = 0.0
        self._new_friends = None                     # the new-friend scan (``recent()``), for match_recent
        # 加微信在微信里 (``undo_auto``): ``unlink(party_id, account, actor)`` is PrmService.unlink_creator (the
        # console's 取消关联), given by the service
        self._unlink: Optional[Callable[..., dict]] = None
        # 自动加 (PRM_FRIEND_ADD_AUTO): the switch as it counts, its hours, the last round, the reason the queue waits for
        # (logged when it changes)
        self._auto_on = auto_switch(config)
        self._auto_hours = auto_hours(config)
        self._last_auto = 0.0
        self._auto_kind = ""
        # ``admin_ok()``: is ADMIN_WXID an admin's own chat (PrmService.admin_chat_ok: not a group, not a creator's)?
        # The bot's own adds tell it only then (set by the service; None: told as the other lines are)
        self._admin_ok: Optional[Callable[[], bool]] = None
        if _on(config, "prm_friend_add_auto") and not self._auto_on:
            logger.warning("FriendAdds: PRM_FRIEND_ADD_AUTO is on but does nothing here (%s)",
                           "PRM_FRIEND_ADD is off" if not self._enabled else "the Mac's edge side has no WeChat window")

    @staticmethod
    def _int(config, name: str, default: int, bounds: tuple) -> int:
        try:
            value = int(getattr(config, name, default))
        except (TypeError, ValueError):
            value = default
        return min(max(value, bounds[0]), bounds[1])

    # ── wiring (Bot.run) ──────────────────────────────────────────────────

    def set_new_friends(self, source) -> None:
        """The new-friend scan (Bot._start_new_friends): its ``recent()`` friends are looked at again when a record
        is made or sent after she became a friend (``match_recent``)."""
        self._new_friends = source

    def attach(self, admin=None, auto=None, notify: Optional[Callable[[str], object]] = None) -> None:
        """The admin handler (``add_friend_checked``, ``can_add_friends``), the auto-accept service (``paused_why``)
        and the admin's notifier (a risk prompt during a console add is told to the admin)."""
        self._admin, self._auto, self._notify = admin, auto, notify

    def set_unlink(self, unlink: Optional[Callable[..., dict]]) -> None:
        """``unlink(party_id, account, actor)``: the console's 取消关联 (PrmService.unlink_creator), for ``undo_auto``."""
        self._unlink = unlink

    def set_admin_ok(self, admin_ok: Optional[Callable[[], bool]]) -> None:
        """``admin_ok()``: PrmService.admin_chat_ok, asked before each line about the bot's own adds (自动加) is said:
        never in a group's chat or a creator's own (ADMIN_WXID set wrong)."""
        self._admin_ok = admin_ok

    @property
    def enabled(self) -> bool:
        return self._enabled

    @property
    def auto_on(self) -> bool:
        """自动加 (PRM_FRIEND_ADD_AUTO) counts: with PRM_FRIEND_ADD, not on the Mac's edge side."""
        return self._auto_on

    def can_add(self) -> bool:
        """The switch is on and this PC has the friend manager (a WeChat window to drive)."""
        return self._enabled and self._admin is not None and bool(getattr(self._admin, "can_add_friends", False))

    def _paused_why(self) -> str:
        paused = getattr(self._auto, "paused_why", None)
        if not callable(paused):
            return ""
        try:
            return str(paused() or "")
        except Exception:
            logger.debug("FriendAdds: the auto-accept pause could not be read", exc_info=True)
            return ""

    # ── lifecycle ─────────────────────────────────────────────────────────

    def start(self) -> int:
        """A bot stopped while it added (``adding``): not known whether the request went out (``unsure``); the
        attempts it left open end the same way (one the bot made by itself, 自动加: the admin is told at its next round,
        ``auto_add.owed``).  The switch PRM_FRIEND_ADD_AUTO off: the marks still waiting are dropped (``auto_add`` {}:
        ordinary manual records).  Then ``renew_greetings``.  Returns how many records went unsure."""
        now = self._clock()
        moved = 0
        for record in self._store.friend_adds(states=(ADDING,)):
            mark = dict(record.get("auto_add") or {})
            last = next(iter(self._store.friend_attempts(add_id=record["id"])), None)
            if last is not None and last["by"] == AUTO_ACTOR:
                mark["owed"] = "restart"
            if self._store.move_friend_add(record["id"], (ADDING,), UNSURE, now=now, reason="restart", auto_add=mark):
                moved += 1
                logger.warning("FriendAdds: #%d was being added when the bot stopped: unsure", record["id"])
        for attempt in self._store.friend_attempts(unfinished=True):
            self._store.finish_friend_attempt(attempt["id"], "restart", now=now)
        if not self._auto_on:
            dropped = 0
            for record in self._store.friend_adds(states=(OFFERED,)):
                if auto_pending(record) and self._store.update_friend_add(
                        record["id"], now=float(record["updated_at"]), states=(OFFERED,), auto_add={}):
                    dropped += 1
            if dropped:
                logger.info("FriendAdds: PRM_FRIEND_ADD_AUTO is off: %d record(s) waiting for the bot's own add are "
                            "ordinary ones again", dropped)
        self.renew_greetings()
        return moved

    def renew_greetings(self) -> int:
        """A record no request of ours went out for (``NOT_ASKED``) whose greeting is the text the old default made
        (``GREETING_UNTIL_1103``: her nickname after 您好) gets the text the setting makes now (user 2026-11-03: the cards
        already waiting say 「您好，我是…」 too).  A greeting an operator typed stays, and so does the record's 7-day clock
        (``updated_at``).  Returns how many."""
        renewed = 0
        for record in self._store.friend_adds(states=NOT_ASKED):
            nickname = record.get("nickname") or ""
            old, new = greeting_for(GREETING_UNTIL_1103, nickname, self._brand), self.greeting(nickname)
            if record.get("greeting") == old != new and self._store.update_friend_add(
                    record["id"], now=float(record["updated_at"]), states=(record["state"],), greeting=new):
                renewed += 1
        if renewed:
            logger.info("FriendAdds: %d greeting(s) not sent yet no longer have her nickname", renewed)
        return renewed

    # ── where a record comes from ─────────────────────────────────────────

    def greeting(self, nickname: str = "") -> str:
        return greeting_for(self._template, nickname, self._brand)

    def remark_for(self, nickname, aweme_id) -> str:
        """The remark a new record asks for (``remark_text``), never one that a record not yet deleted (open, linked or
        expired; any case) has: then "-" and the last 4 characters of her 抖音号 go after it, and when that is taken
        too, or there is no 抖音号 to tell her by, there is no remark ("": two chats of the same name are not sent
        to, src/wechat/wcdb_backend.py).  Called under the lock that makes the record."""
        base = remark_text(self._remark_template, nickname, aweme_id)
        if not base:
            return ""
        taken = {_same(r.get("remark")).lower() for r in self._store.friend_adds(states=REMARK_KEPT) if r.get("remark")}
        if base.lower() not in taken:
            return base
        aweme = str(aweme_id or "").strip()
        tailed = remark_text(self._remark_template, nickname, aweme, suffix=f"-{aweme[-REMARK_TAIL:]}") if aweme else ""
        if tailed and tailed.lower() not in taken:
            return tailed
        logger.info("FriendAdds: another record has the same remark and her 抖音号 does not tell them apart: no remark")
        return ""

    def offer_from_buyin(self, event) -> Optional[dict]:
        """The 百应 inbox's hook (``PrmService.on_buyin_contact``, ``_buyin_contacts``): one call per new contact card
        (source "buyin_card") or line of hers with a contact typed in ("buyin_text") of a conversation that is ours;
        returns ``{"id", "state", "masked"}`` or None (the switch is off, not our invite, a registered creator: she is
        a WeChat friend already and her deal has the masked line; nothing to add; our own number she sent back).  The
        same (conversation, message) again gives the same record, and so does another one of hers while hers is open
        (one open record per 抖音号)."""
        if not self._enabled or not isinstance(event, dict):
            return None
        invited = invited_of(event.get("invited"))
        if self._party_id(event.get("party_id")) is not None:
            logger.info("FriendAdds: a registered creator left a contact in 百应; nothing to add")
            return None                               # (the 百应 inbox recorded the masked line in her deal)
        if not invited:
            return None                               # another person's conversation: never stored
        given = event.get("contact") if isinstance(event.get("contact"), dict) else {}
        if given.get("unavailable") and str(given.get("why") or "") == "own":
            return None                               # the card held only our own number (the Mac emptied it)
        values = {}
        for kind in KINDS:
            try:
                value = parse_contact(kind, given.get(kind))
            except ContactError:
                logger.warning("FriendAdds: a %s from 百应 is not one the bot can search for; left out", LABELS[kind])
                value = ""
            if value:
                values[kind] = value
        unavailable = bool(given.get("unavailable")) and not values
        if not values and not unavailable:
            return None
        cid = _clip(event.get("conversation_id"), 128)
        mid = _clip(event.get("message_id"), 128)
        creator = event.get("creator") if isinstance(event.get("creator"), dict) else {}
        aweme = str(creator.get("aweme_id") or invited.get("aweme_id") or "").strip()
        aweme = aweme if creator_account_ok(aweme) else ""
        source = "buyin_text" if event.get("source") == "buyin_text" else "buyin_card"
        now = self._clock()
        with self._lock:
            known = self._store.friend_add_by_message(cid, mid) if mid else None
            if known is not None:
                return self._summary(known)
            fields = dict(source=source, conversation_id=cid, message_id=mid, aweme_id=aweme,
                          creator_uid=_clip(creator.get("uid"), 40), nickname=contact.clean_name(creator.get("nickname")),
                          masked=masked_contact(values), unavailable=unavailable, invited=invited)
            # (自动加: a number the inbox offers while PRM_FRIEND_ADD_AUTO is on is marked now, ``auto_sweep``)
            mark = {"auto_add": {"at": now}} if self._auto_on and values else {}
            same = self._open_for(aweme)
            if same is not None:
                if same["state"] == NEEDS_VIEW and values:
                    self._store.move_friend_add(same["id"], (NEEDS_VIEW,), OFFERED, now=now, unavailable=False,
                                                masked=masked_contact(values), **self._values(values), **mark)
                    same = self._store.friend_add(same["id"])
                return self._summary(same)
            record, made = self._store.add_friend_add(
                state=OFFERED if values else NEEDS_VIEW, now=now, greeting=self.greeting(fields["nickname"]),
                remark=self.remark_for(fields["nickname"], aweme), **self._values(values), **fields, **mark)
        if made:
            logger.info("FriendAdds: #%d %s from 百应 (%s)%s", record["id"], record["state"],
                        contact.masked_line(values, head=source), "; the bot adds it itself" if mark else "")
            self.match_recent()
        return self._summary(record)

    def paste(self, aweme_id, nickname="", contact_values=None, greeting=None, *, actor: str = "console") -> dict:
        """An operator types what a creator left in 百应 (合作单 page): her 抖音号 (required), her nickname, her 微信号 /
        手机号 (none: she is waited for, ``waiting``) and the greeting (else the default one)."""
        if not self._enabled:
            raise FriendAddError("加百应达人微信没打开（高级设置 › 达人副驾驶 › PRM_FRIEND_ADD）")
        aweme = str(aweme_id or "").strip()
        if not creator_account_ok(aweme):
            raise FriendAddError("要填她的抖音号（字母、数字、下划线、点或短横线，最多 40 个）")
        try:
            values = parse_contacts(contact_values or {})
        except ContactError as e:
            raise FriendAddError(str(e)) from e
        nick = contact.clean_name(nickname)
        text = check_greeting(greeting) if greeting not in (None, "") else self.greeting(nick)
        now = self._clock()
        with self._lock:
            same = self._open_for(aweme)
            if same is not None:
                raise FriendAddError(f"抖音号 {aweme} 已经有一条没处理完的 #{same['id']}（{STATES[same['state']]}）")
            linked = self._store.creator_links(account=aweme)
            if linked:
                party = self._store.party(linked[0]["party_id"]) or {}
                raise FriendAddError(f"抖音号 {aweme} 已经关联了登记达人「{party.get('name') or linked[0]['party_id']}」")
            record, _ = self._store.add_friend_add(
                state=OFFERED if values else WAITING, now=now, source="paste", aweme_id=aweme, nickname=nick,
                masked=masked_contact(values), greeting=text, remark=self.remark_for(nick, aweme),
                **self._values(values))
        logger.info("FriendAdds: #%d %s by %s (paste, %s)", record["id"], record["state"], actor,
                    contact.masked_line(values, head="paste") if values else "no number")
        self.match_recent()
        return {"ok": True, "id": record["id"], "state": record["state"]}

    @staticmethod
    def _values(values: dict) -> dict:
        return {kind: values.get(kind, "") for kind in KINDS}

    def _party_id(self, value) -> Optional[int]:
        try:
            party = self._store.party(int(value)) if value is not None and not isinstance(value, bool) else None
        except (TypeError, ValueError):
            return None
        return int(party["id"]) if party else None

    def _open_for(self, aweme: str) -> Optional[dict]:
        """The open record of this 抖音号 (one at a time)."""
        if not aweme:
            return None
        return next(iter(self._store.friend_adds(states=OPEN, aweme_id=aweme)), None)

    @staticmethod
    def _summary(record: dict) -> dict:
        return {"id": record["id"], "state": record["state"], "masked": dict(record.get("masked") or {})}

    # ── the one add ───────────────────────────────────────────────────────

    def today(self, now: Optional[float] = None) -> int:
        """add_friend calls made from here today (this PC's calendar day; the console's and the admin's 加达人 N)."""
        now = self._clock() if now is None else now
        return len(self._store.friend_attempts(since=_local_midnight(now)))

    def _last_at(self) -> Optional[float]:
        last = next(iter(self._store.friend_attempts()), None)
        return float(last["at"]) if last else None

    def _busy(self) -> Optional[dict]:
        return next(iter(self._store.friend_adds(states=(ADDING,))), None)

    def blocked_why(self, now: Optional[float] = None) -> str:
        """Why no add can start now ("" when one can): the switch, the friend manager, the auto-accept's pause,
        another add, the gap, the day's cap."""
        return self._blocker(self._clock() if now is None else now)[1]

    def _blocker(self, now: float, auto: bool = False) -> tuple:
        """``blocked_why`` with what it is (``(kind, why)``; ``("", "")`` when an add can start): off, no_manager,
        paused, busy, gap, daily.  ``auto``: said for the bot's own add (自动加), not for a person's click."""
        if not self._enabled:
            return "off", "加百应达人微信没打开（PRM_FRIEND_ADD）"
        if not self.can_add():
            return "no_manager", ("这台电脑还没有好友管理组件（要 Windows 版微信窗口）" if auto else
                                  "这台电脑没有好友管理组件（要 Windows 版微信窗口），不能在这里加：可以复制号码在手机上加")
        paused = self._paused_why()
        if paused:
            return "paused", f"自动同意好友暂停着（{paused}）：控制台加好友也停着，管理员发「自动同意好友 开」以后再加"
        busy = self._busy()
        if busy is not None:
            return "busy", f"另一个加好友正在进行（#{busy['id']}），等它结束再{'加' if auto else '点'}"
        last = self._last_at()
        if last is not None and now - last < self._gap_sec:
            wait = int(self._gap_sec - (now - last)) + 1
            return "gap", f"离上一次加好友（{_clock_text(last)}）不到 {self._gap_sec // 60 or 1} 分钟，再等 {wait} 秒"
        done = self.today(now)
        if done >= self._daily_max:
            return "daily", f"今天已经加了 {done} 个，到了每天的上限 {self._daily_max}（PRM_FRIEND_ADD_DAILY_MAX），明天再加"
        return "", ""

    def confirm(self, add_id, *, by: str = "console", greeting=None, use=None, wait: bool = False) -> dict:
        """An operator's 「添加该达人微信」 (``by`` console) or the admin's 加达人 N (``by`` admin, ``wait``: the answer
        says how it went), or the bot's own (``by`` AUTO_ACTOR, ``auto_sweep``: its mark gets ``tried_at`` in the same
        compare-and-set): one add_friend call (with the record's remark), or a refusal saying why (FriendAddError's
        ``kind``).  ``use``: the 微信号 or the 手机号.  The answer has the remark and, once the add is done,
        ``remark_set``."""
        if not self._enabled:
            raise FriendAddError("加百应达人微信没打开（PRM_FRIEND_ADD）", "off")
        now = self._clock()
        with self._lock:
            record = self._record(add_id)
            if record["state"] not in CAN_ADD_FROM:
                raise FriendAddError(self._why_not_addable(record), "state")
            kind, problem = self._blocker(now, auto=by == AUTO_ACTOR)
            if problem:
                raise FriendAddError(problem, kind)
            use = use if use in USES else (WECHAT if record["wechat"] else PHONE)
            target = record.get(use) or ""
            if not target:
                raise FriendAddError(f"#{record['id']} 没有{LABELS[use]}可以加" + ("（号码已经按规定清除了）"
                                                                            if record.get("cleared_at") else ""), "number")
            text = check_greeting(greeting) if greeting is not None else record["greeting"]
            tried = {"auto_add": {**(record.get("auto_add") or {}), "tried_at": now}} if by == AUTO_ACTOR else {}
            if not self._store.move_friend_add(record["id"], (record["state"],), ADDING, now=now, greeting=text,
                                               reason="", remark_set=False, **tried):
                raise FriendAddError("这条刚刚被处理了，刷新看看", "race")
            attempt = self._store.add_friend_attempt(record["id"], by=by, kind=use, now=now)
        shown = contact.masked(use, target)
        logger.info("FriendAdds: #%d adding by %s (%s %s)", record["id"], by, LABELS[use], shown)
        finished = threading.Event()

        def run() -> None:
            try:
                self._add(record["id"], attempt, use, target, text, by, record.get("remark") or "")
            finally:
                finished.set()

        try:
            self.spawn(run)
        except Exception:                             # (no thread: add_friend was never called)
            logger.exception("FriendAdds: #%d the add could not be started", record["id"])
            self._store.move_friend_add(record["id"], (ADDING,), FAILED, now=self._clock(), reason="not_started")
            self._store.finish_friend_attempt(attempt, "not_started", now=self._clock())
            finished.set()
            if by == AUTO_ACTOR:
                self._tell_auto(self._auto_result_text(record["id"], FAILED, "not_started", use, target))
        if wait:
            finished.wait(ADD_WAIT_SEC)
        after = self._store.friend_add(record["id"]) or record
        return {"ok": True, "id": after["id"], "state": after["state"], "reason": after.get("reason", ""),
                "target": shown, "greeting": text, "remark": record.get("remark") or "",
                "remark_set": bool(after.get("remark_set"))}

    def _add(self, add_id: int, attempt: int, use: str, target: str, text: str, by: str, remark: str = "") -> None:
        """The add itself (in its own thread): one ``add_friend_checked`` (with the remark), its reason into the
        record's state and whether the remark went into the application window (``remark_set``).  Its ``message``
        holds the number: it is never stored nor logged; nor is the remark (her nickname)."""
        try:
            result = self._admin.add_friend_checked(target, text, remark=remark)
        except Exception:
            logger.exception("FriendAdds: #%d add_friend failed", add_id)
            result = {"ok": False, "reason": "error"}
        result = result if isinstance(result, dict) else {"ok": False, "reason": "error"}
        reason = "ok" if result.get("ok") else str(result.get("reason") or "error")[:40]
        try:
            self.clear_clipboard(target)
        except Exception:
            logger.debug("FriendAdds: the clipboard could not be cleared", exc_info=True)
        now = self._clock()
        state = (REQUESTED if reason == "ok" else NOT_FOUND if reason == "not_found" else KNOWN
                 if reason == "already_friend" else BLOCKED if reason == "risk" else FAILED
                 if reason in SURE_NOT_SENT else UNSURE)
        extra = {"requested_at": now} if state == REQUESTED else {}
        remark_set = bool(remark) and bool(result.get("remark_set"))
        self._store.move_friend_add(add_id, (ADDING,), state, now=now, reason=reason, remark_set=remark_set, **extra)
        self._store.finish_friend_attempt(attempt, reason, now=now)
        log = logger.warning if state in (BLOCKED, UNSURE) else logger.info
        log("FriendAdds: #%d %s (%s; %s %s%s)", add_id, state, reason, LABELS[use], contact.masked(use, target),
            "; the remark was typed" if remark_set else "; the remark was not typed" if remark else "")
        if by == AUTO_ACTOR:                          # (自动加: the admin hears how the bot's own add went, once)
            self._tell_auto(self._auto_result_text(add_id, state, reason, use, target))
        elif state == BLOCKED and by != "admin":
            self._tell(f"控制台加百应达人微信（#{add_id}）时微信提示「操作过于频繁」：自动同意好友和控制台加好友都暂停了。"
                       "先别再加好友、同意好友，过几个小时再发「自动同意好友 开」继续。")
        if state in (REQUESTED, KNOWN, UNSURE):
            self.match_recent()                       # (she may have been quicker than the scan)

    def _tell_auto(self, text: str) -> None:
        """A line about the bot's own add (自动加): ``_tell``, only while ADMIN_WXID is an admin's own chat
        (``admin_ok``); else only a line in the log (no number in it)."""
        try:
            ok = self._admin_ok is None or bool(self._admin_ok())
        except Exception:
            logger.debug("FriendAdds: whether the admin's chat can be told could not be read", exc_info=True)
            ok = False
        if not ok:
            logger.info("FriendAdds: ADMIN_WXID is no admin's own chat: a line about the bot's own add is not said")
            return
        self._tell(text)

    def _tell(self, text: str) -> None:
        if self._notify is None:
            return
        try:
            self._notify(text)
        except Exception:
            logger.warning("FriendAdds: the admin could not be told", exc_info=True)

    def _record(self, add_id) -> dict:
        try:
            record = self._store.friend_add(int(add_id))
        except (TypeError, ValueError):
            record = None
        if record is None:
            raise FriendAddError("没有这一条加微信的记录")
        return record

    def _why_not_addable(self, record: dict) -> str:
        state = record["state"]
        if state == ADDING:
            return f"#{record['id']} 已经在加了"
        if state == REQUESTED:
            return f"#{record['id']} 已经发过申请（{_clock_text(record.get('requested_at'))}），等她通过"
        if state == UNSURE:
            return f"#{record['id']} 不确定上次发出去没有：先到微信里看一眼，点「发出去了」或「没发出去」"
        if state == NOT_FOUND:
            return f"#{record['id']} 上次微信里搜不到：改了号再加，或者请她加我们"
        if state == NEEDS_VIEW:
            return f"#{record['id']} 还没有号码：在百应里看了再填"
        return f"#{record['id']} {STATES.get(state, state)}，不能加"

    # ── 自动加 (PRM_FRIEND_ADD_AUTO): the bot confirms a marked record itself ─────────

    def auto_queue(self) -> list[dict]:
        """The records waiting for the bot's own add, oldest first (``auto_pending``; never one that had an add_friend
        call already, whoever made it: no second request, ever)."""
        return [r for r in reversed(self._store.friend_adds(states=(OFFERED,)))
                if auto_pending(r) and not self._store.friend_attempts(add_id=r["id"])]

    def _auto_wait(self, now: float) -> tuple:
        """Why the bot's own add waits now (``(kind, why)``; ``("", "")``: it may go): outside its hours, then what
        stops a person's click too (``_blocker``); all of these pass by themselves."""
        if not gates.in_night(self._auto_hours, now):
            return "hours", (f"只在 {gates.night_window_text(self._auto_hours)} 之间自动加（PRM_FRIEND_ADD_AUTO_HOURS，"
                             "这台电脑的时间），到点再加")
        return self._blocker(now, auto=True)

    def auto_sweep(self, now: Optional[float] = None) -> Optional[dict]:
        """自动加's round (PrmService.tick, every AUTO_ROUND_SEC): the oldest record of ``auto_queue`` is confirmed by
        the bot (``confirm`` with ``by`` AUTO_ACTOR), unless something makes it wait (``_auto_wait``: the next round
        looks again; logged when the reason changes) or she is 确定是她 already (left for a person, quietly); a refusal
        that does not pass by itself leaves it for a person (``_auto_leave``, the admin told).  One record a round.
        Also tells the admin of a bot's own add a restart cut off (``_tell_owed``).  ``{"added", "left", "waiting",
        "why"}``, None when it did not look (off, not due)."""
        if not self._auto_on:
            return None
        now = self._clock() if now is None else now
        if self._last_auto and now - self._last_auto < AUTO_ROUND_SEC:
            return None
        self._last_auto = now
        self._tell_owed()
        out = {"added": None, "left": None, "waiting": 0, "why": ""}
        told = ""
        with self._lock:                              # (no person's click, offer or link between the look and the add)
            queue = self.auto_queue()
            if not queue:
                self._auto_kind = ""
                return out
            record = queue[0]
            sure = (record.get("candidate") or {}).get("level") == SURE    # (she is our friend already: no request)
            kind = "" if sure else self._auto_wait(now)[0]
            if sure:
                self._auto_leave(record, AUTO_SURE, now, tell=False)
                out.update(left=record["id"], waiting=len(queue) - 1)
            elif not kind:
                try:
                    self.confirm(record["id"], by=AUTO_ACTOR)
                except FriendAddError as e:
                    if e.kind in AUTO_WAIT_KINDS:
                        kind = e.kind
                    else:
                        told = self._auto_leave(record, str(e), now, tell=True)
                        out.update(left=record["id"], waiting=len(queue) - 1)
                else:
                    out.update(added=record["id"], waiting=len(queue) - 1)
        if told:
            self._tell_auto(told)                     # (outside the lock: the notifier drives the WeChat window)
        if not kind:
            self._auto_kind = ""
            return out
        if kind != self._auto_kind:
            logger.info("FriendAdds: %d record(s) wait for the bot's own add (%s; #%d first)", len(queue), kind,
                        record["id"])
        self._auto_kind = kind
        return {**out, "waiting": len(queue), "why": kind}

    def _auto_leave(self, record: dict, why: str, now: float, *, tell: bool) -> str:
        """The bot does not add this record by itself: ``auto_add.left`` (the card says why; the record's 7-day clock
        stays).  Returns what the admin is to be told once (``tell``; "" when a person did it or she is 确定是她
        already)."""
        mark = {**(record.get("auto_add") or {}), "left": _clip(why, 200), "left_at": now, **({} if tell else {"quiet": True})}
        if not self._store.update_friend_add(record["id"], now=float(record["updated_at"]), states=(OFFERED,),
                                             auto_add=mark):
            return ""
        logger.info("FriendAdds: #%d is left for a person: the bot does not add it itself", record["id"])
        if not tell:
            return ""
        return f"加微信 #{record['id']} 没有自动加（{self._auto_who(record)}）：{_clip(why, 200)}。要人处理：{AUTO_CONSOLE}"

    def _tell_owed(self) -> None:
        """The bot's own adds a restart cut off (``start``: ``auto_add.owed``), told once the admin's notifier is there
        (Bot.run attaches it after the PRM started); one an operator settled meanwhile is not told."""
        if self._notify is None:
            return
        for record in self._store.friend_adds(states=(UNSURE,)):
            mark = dict(record.get("auto_add") or {})
            if not mark.pop("owed", None):
                continue
            if self._store.update_friend_add(record["id"], now=float(record["updated_at"]), states=(UNSURE,),
                                             auto_add=mark):
                last = next(iter(self._store.friend_attempts(add_id=record["id"])), None)
                self._tell_auto(f"加微信 #{record['id']} 自动加的时候机器人停了，不确定申请发出去没有"
                                f"（{self._auto_who(record, last['kind'] if last else None)}）。先到微信里看一眼，"
                                f"再在{AUTO_CONSOLE}点「发出去了」或「没发出去」")

    @staticmethod
    def _auto_who(record: dict, kind: Optional[str] = None, shown: str = "") -> str:
        """Her in the admin's chat: 百应达人「昵称」 (numbers masked, ``clean_name``) and the number used, masked."""
        nick = contact.clean_name(record.get("nickname"), 20)
        masked = dict(record.get("masked") or {})
        kind = kind if kind in USES else (WECHAT if masked.get(WECHAT) else PHONE)
        shown = shown or masked.get(kind) or ""
        return (f"百应达人「{nick}」" if nick else "百应达人（没有昵称）") + (f"，{LABELS[kind]} {shown}" if shown else "")

    def _auto_result_text(self, add_id: int, state: str, reason: str, use: str, target: str) -> str:
        """How the bot's own add went, for the admin's chat: the request went out, WeChat's risk prompt, or what a
        person has to do now (the reason; never tried again by itself).  The number only masked."""
        record = self._store.friend_add(add_id) or {}
        who = self._auto_who(record, use, contact.masked(use, target))
        if state == REQUESTED:
            return f"加微信 #{add_id} 已自动发好友申请：{who}；今天已加 {self.today()}/{self._daily_max}"
        if state == BLOCKED:
            return (f"自动加百应达人微信（#{add_id}）时微信提示「操作过于频繁」：自动同意好友、控制台加好友和自动加都暂停了。"
                    "先别再加好友、同意好友，过几个小时再发「自动同意好友 开」继续。")
        said = REASONS.get(reason, reason)
        if state == UNSURE:
            return (f"加微信 #{add_id} 自动加了，但不确定申请发出去没有（{who}）：{said}。先到微信里看一眼，"
                    f"再在{AUTO_CONSOLE}点「发出去了」或「没发出去」（不会自动再试）")
        return f"加微信 #{add_id} 自动加没加上（{who}）：{said}。要人处理：{AUTO_CONSOLE}（不会自动再试）"

    def auto_notes(self, now: Optional[float] = None) -> dict:
        """The console's line of each record waiting for the bot's own add (``record_out``'s ``reason_text``):
        record id -> 「机器人会自动加（PRM_FRIEND_ADD_AUTO）：…」 (why it waits, or how many are before it).  {} while
        the switch does not count."""
        if not self._auto_on:
            return {}
        now = self._clock() if now is None else now
        queue = self.auto_queue()
        if not queue:
            return {}
        why = self._auto_wait(now)[1]
        out = {}
        for i, record in enumerate(queue):
            said = why or "几秒内就加"
            if i:
                said = f"前面还有 {i} 条在等" + (f"；{why}" if why else "")
            out[record["id"]] = f"{AUTO_HEAD}：{said}"
        return out

    def auto_status(self, now: Optional[float] = None) -> dict:
        """自动加 for the console's status (``status``): on, its hours, how many wait, why the first one waits."""
        now = self._clock() if now is None else now
        if not self._auto_on:
            return {"on": False}
        queue = self.auto_queue()
        return {"on": True, "hours": gates.night_window_text(self._auto_hours, "-"), "waiting": len(queue),
                "why": self._auto_wait(now)[1] if queue else ""}

    # ── an operator's other answers ───────────────────────────────────────

    def act(self, add_id, action: str, data: Optional[dict] = None, *, actor: str = "console") -> dict:
        """The console's actions on a record (``POST /api/prm/friend-adds``); FriendAddError says why one cannot be
        done.  ``reveal`` answers with the full numbers (written down); every other answer has them masked."""
        data = data if isinstance(data, dict) else {}
        if action == "add":
            return self.confirm(add_id, by=actor, greeting=data.get("greeting"), use=data.get("use"))
        if action == "reveal":
            return self.reveal(add_id, actor=actor)
        if action == "link":
            return self.link(add_id, data.get("wxid"), data.get("name"), actor=actor)
        moves = {
            "sent_by_phone": ((OFFERED, NEEDS_VIEW, WAITING, NOT_FOUND, FAILED, BLOCKED), REQUESTED, "by_phone"),
            "sent_already": ((UNSURE,), REQUESTED, "unsure_sent"),
            "not_sent": ((UNSURE,), FAILED, "unsure_not_sent"),
            "wait_her": ((OFFERED, NEEDS_VIEW, NOT_FOUND, FAILED, BLOCKED), WAITING, ""),
        }
        now = self._clock()
        with self._lock:
            record = self._record(add_id)
            if action in moves:
                froms, to, reason = moves[action]
                if record["state"] not in froms:
                    raise FriendAddError(f"#{record['id']} 现在是「{STATES.get(record['state'], record['state'])}」，不能这样改")
                extra = {"requested_at": now} if to == REQUESTED else {}
                if action == "sent_already":
                    last = next(iter(self._store.friend_attempts(add_id=record["id"])), None)
                    extra = {"requested_at": float(last["at"]) if last else now}
                if not self._store.move_friend_add(record["id"], (record["state"],), to, now=now, reason=reason, **extra):
                    raise FriendAddError("这条刚刚被处理了，刷新看看")
            elif action == "edit":
                self._edit(record, data, now)
            elif action == "drop":
                if record["state"] not in OPEN or record["state"] == ADDING:
                    raise FriendAddError(f"#{record['id']} 现在是「{STATES.get(record['state'], record['state'])}」，不能记成不加")
                if not self._store.move_friend_add(record["id"], (record["state"],), DROPPED, now=now, closed_at=now):
                    raise FriendAddError("这条刚刚被处理了，刷新看看")
                self._store.clear_friend_add_values(record["id"], now=now)
            elif action == "link_on_accept":
                self._store.update_friend_add(record["id"], now=now, link_on_accept=bool(data.get("on")))
            elif action == "remark_done":                 # an operator set her remark on the phone (Step 2)
                if record["state"] != LINKED or not record.get("remark") or record.get("remark_set"):
                    raise FriendAddError(f"#{record['id']} 现在没有要在手机上设的备注")
                self._store.update_friend_add(record["id"], now=now, remark_set=True)
            elif action == "not_her":
                wxid = str((record.get("candidate") or {}).get("wxid") or "")
                if not wxid:
                    raise FriendAddError(f"#{record['id']} 现在没有可能是她的新好友")
                self._store.update_friend_add(record["id"], now=now, candidate={},
                                              rejected=[*(record.get("rejected") or []), wxid][-20:])
            else:
                raise FriendAddError(f"不认识的操作 {action}")
            after = self._store.friend_add(record["id"])
        logger.info("FriendAdds: #%d %s by %s -> %s", after["id"], action, actor, after["state"])
        if action in ("sent_by_phone", "sent_already", "wait_her", "edit", "not_her"):
            self.match_recent()
        return {"ok": True, "id": after["id"], "state": after["state"]}

    def _edit(self, record: dict, data: dict, now: float) -> None:
        """改号 / 填号码 (not found, no number read, failed, waiting for her, not added yet): the values given replace
        those of their kind; the record waits for a confirmation again."""
        if record["state"] not in (OFFERED, NEEDS_VIEW, NOT_FOUND, FAILED, WAITING):
            raise FriendAddError(f"#{record['id']} 现在是「{STATES.get(record['state'], record['state'])}」，不能改号")
        try:
            given = parse_contacts(data.get("contact") or {})
        except ContactError as e:
            raise FriendAddError(str(e)) from e
        if not given:
            raise FriendAddError("要填她的微信号或手机号")
        values = {kind: given.get(kind) or record.get(kind) or "" for kind in KINDS}
        values = {k: v for k, v in values.items() if v}
        # (自动加: a number an operator typed is a person's record from now on: no mark, ``auto_add`` {})
        if not self._store.move_friend_add(record["id"], (record["state"],), OFFERED, now=now, reason="",
                                           unavailable=False, masked=masked_contact(values), cleared_at=None,
                                           auto_add={}, **self._values(values)):
            raise FriendAddError("这条刚刚被处理了，刷新看看")

    def reveal(self, add_id, *, actor: str = "console") -> dict:
        """The full numbers for the operator's own page (显示完整 / 复制号码): every look is written down (``reveals``).
        A record waiting for the bot's own add (自动加) is not added by itself after that (she may be added on the
        phone now: never a second request), ``auto_add.left`` says so on the card; the admin is not told (a person
        did it)."""
        now = self._clock()
        with self._lock:
            record = self._record(add_id)
            if not record["wechat"] and not record["phone"]:
                raise FriendAddError("号码已经按规定清除了" if record.get("cleared_at") else "这条没有号码")
            reveals = [*(record.get("reveals") or []), {"at": now, "actor": str(actor)[:20]}][-50:]
            left = ({"auto_add": {**record["auto_add"], "left": AUTO_REVEALED, "left_at": now, "quiet": True}}
                    if auto_pending(record) else {})
            self._store.update_friend_add(record["id"], now=now, reveals=reveals, **left)
        logger.info("FriendAdds: #%d numbers shown in full (%s)", record["id"], actor)
        return {"ok": True, "id": record["id"], "wechat": record["wechat"], "phone": record["phone"]}

    def link(self, add_id, wxid, name=None, *, actor: str = "console", auto: Optional[dict] = None) -> dict:
        """「是她，登记并关联」: an operator's decision (the console's, or the admin's 「是她 N」, src/prm/
        friend_add_wechat.py).  She is registered with her 抖音号 (``PrmService.register`` with ``link``: the party,
        ``creator_links`` and the deal's event before her catch-up is asked for); a record whose 「她通过以后按这份邀约登记」
        is off only keeps which chat she is.  The record ends ``linked``, its numbers cleared, ``remark_set`` whether its
        remark is on her (``_remark_on_her``; the answer's ``remark_hint`` is the remark to set on the phone when it is
        not).  ``auto`` (PRM_FRIEND_ADD_AUTO_LINK, ``{"evidence": [...]}``): the bot's own link of a candidate it is sure
        of (actor AUTO_ACTOR): the deal's ``friend_add_link`` event is the system's and says so and on which evidence,
        the record's ``reason`` is AUTO_REASON and its candidate keeps what the link changed (``auto``: the state, reason,
        ``remark_set`` and ``closed_at`` before, whether it registered her, whether the 抖音号's link is its own) for
        ``undo_auto``.  The answer's ``new``: she was registered by this link (no active creator had that wxid)."""
        now = self._clock()
        with self._lock:
            record = self._record(add_id)
            if not self._linkable(record, now):
                raise FriendAddError(f"#{record['id']} 现在是「{STATES.get(record['state'], record['state'])}」，不能关联")
            wxid = str(wxid or "").strip()
            if not wxid:
                raise FriendAddError("要选是哪个聊天（她的 wxid）")
            if made_up(wxid):                  # (合作单挂在群上 / 老板私聊交代的事: no WeChat chat behind such a wxid)
                raise FriendAddError(NO_CHAT_WHY)
            party, before, link_new = None, None, False
            if record["link_on_accept"]:
                if self._register is None:
                    raise FriendAddError("达人副驾驶没有运行，现在不能登记")
                aweme = record["aweme_id"]
                invited = record.get("invited") or {}
                link = {"account": aweme, "nickname": record["nickname"], "add_id": record["id"], "source": "friend_add",
                        "invited_at": invited.get("invited_at", ""), "plan_id": invited.get("plan_id", "")}
                if record["creator_uid"] and record["source"].startswith("buyin"):
                    link.update(uid=record["creator_uid"], uid_source="buyin_im")
                if auto is not None:
                    link.update(auto=True, evidence=[_clip(e, EVIDENCE_CHARS) for e in auto.get("evidence") or []
                                                     if isinstance(e, str)][:AUTO_EVIDENCE])
                elif actor == "admin":                 # (the admin's 「是她 N」: the deal's record names the admin)
                    link["actor"] = "admin"
                before = self._store.party_by_wxid(wxid)
                link_new = bool(aweme) and (before is None or not any(
                    int(row["party_id"]) == int(before["id"]) for row in self._store.creator_links(account=aweme)))
                note = f"百应邀约 · 抖音号 {aweme}" if aweme else "百应达人"
                party = self._register(wxid, _clip(name, NICKNAME_CHARS) or record["nickname"] or f"百应达人 {aweme}",
                                       note, link=link if aweme else None)
            deal = self._store.deal_of(party["id"], now) if party else None
            on_her = _remark_on_her(record, wxid)
            extra = {}
            if auto is not None:
                candidate = dict(record.get("candidate") or {})
                candidate["auto"] = {"at": now, "was": record["state"], "reason": record.get("reason") or "",
                                     "remark_set": bool(record.get("remark_set")), "closed_at": record.get("closed_at"),
                                     "party_new": party is not None and before is None,
                                     "link_new": party is not None and link_new}
                extra = {"reason": AUTO_REASON, "candidate": candidate}
            if not self._store.move_friend_add(
                    record["id"], (record["state"],), LINKED, now=now, wxid=wxid, linked_at=now, closed_at=now,
                    party_id=party["id"] if party else None, deal_id=deal["id"] if deal else None, remark_set=on_her,
                    **extra):
                raise FriendAddError("这条刚刚被处理了，刷新看看")
            self._store.clear_friend_add_values(record["id"], now=now)
        logger.info("FriendAdds: #%d linked by %s to %s… (%s%s)", record["id"], actor, wxid[:8],
                    f"party {party['id']}" if party else "not registered",
                    "; the remark is to be set on the phone" if record.get("remark") and not on_her else "")
        return {"ok": True, "id": record["id"], "state": LINKED, "party_id": party["id"] if party else None,
                "deal_id": deal["id"] if deal else None, "new": party is not None and before is None,
                "catch_up": bool((party or {}).get("catch_up")),
                "remark_hint": "" if on_her else record.get("remark") or ""}

    def undo_auto(self, add_id, *, actor: str = "admin") -> dict:
        """The admin's 「不是她 N」 after the bot's own link (``link`` with ``auto``), undone as far as it can be: her 抖音号's
        link goes through the console's 取消关联 (``unlink``, PrmService.unlink_creator: only a link this one made), the
        new friend is never offered for the record again (``rejected``), and the record is open again in the state it had
        (an expired one expires again; one whose 抖音号 got another open record meanwhile is expired: one open record a
        抖音号).  Not undone: her registration (a creator it registered stays one), the numbers (cleared at the link, as
        always), what was drafted for her.  ``{"ok", "id", "state", "wxid", "name", "party_id", "deal_id", "aweme_id",
        "unlinked": True / False / None (nothing of hers to unlink), "party_new", "other": the other open record's id or
        None}``; FriendAddError when the record is not one the bot linked."""
        now = self._clock()
        with self._lock:
            record = self._record(add_id)
            candidate = dict(record.get("candidate") or {})
            auto = candidate.get("auto") if isinstance(candidate.get("auto"), dict) else None
            if record["state"] != LINKED or record.get("reason") != AUTO_REASON or auto is None:
                raise FriendAddError(f"#{record['id']} 不是机器人自己关联的")
            wxid, party_id, aweme = str(record.get("wxid") or ""), record.get("party_id"), record["aweme_id"]
            unlinked = None
            if party_id and auto.get("link_new") and aweme and self._unlink is not None:
                try:
                    unlinked = bool((self._unlink(int(party_id), aweme, actor) or {}).get("ok"))
                except Exception:
                    logger.exception("FriendAdds: #%d the 抖音号's link could not be undone", record["id"])
                    unlinked = False
            was = auto.get("was")
            was = was if was in (*OPEN, EXPIRED) and was not in (ADDING, BLOCKED) else WAITING
            other = next((r for r in self._store.friend_adds(states=OPEN, aweme_id=aweme) if r["id"] != record["id"]),
                         None) if aweme else None
            back = EXPIRED if other is not None else was
            closed = (auto.get("closed_at") or now) if back == EXPIRED else None
            rejected = [*(record.get("rejected") or []), wxid][-20:] if wxid else list(record.get("rejected") or [])
            if not self._store.move_friend_add(record["id"], (LINKED,), back, now=now, wxid="", party_id=None,
                                               deal_id=None, linked_at=None, closed_at=closed, reason=UNDONE_REASON,
                                               remark_set=bool(auto.get("remark_set")), candidate={},
                                               rejected=rejected):
                raise FriendAddError("这条刚刚被处理了，刷新看看")
        logger.info("FriendAdds: #%d the bot's own link to %s… undone by %s: %s again%s", record["id"], wxid[:8], actor,
                    back, "" if unlinked is None else "; the 抖音号's link removed" if unlinked else
                    "; the 抖音号's link was not there any more")
        return {"ok": True, "id": record["id"], "state": back, "wxid": wxid, "name": candidate.get("name") or "",
                "party_id": party_id, "deal_id": record.get("deal_id"), "aweme_id": aweme, "unlinked": unlinked,
                "party_new": bool(auto.get("party_new")), "other": other["id"] if other is not None else None}

    def auto_why_not(self, record: dict) -> str:
        """Why the bot does not link this record's candidate by itself ("" = it may; PRM_FRIEND_ADD_AUTO_LINK): she is
        not 确定, another new friend is as sure (``tie``), her chat is a creator's an operator stopped (停用), or her
        抖音号 is linked to another registered creator.  Said in the admin's chat when she is asked about instead."""
        candidate = record.get("candidate") or {}
        if candidate.get("level") != SURE:
            return "不是「确定是她」"
        if candidate.get("tie"):
            return "还有一个新好友也一样对得上这一条"
        wxid = str(candidate.get("wxid") or "")
        party = self._store.party_by_wxid(wxid, include_inactive=True) if wxid else None
        if party is not None and not party.get("active"):
            return "这个聊天是在达人名单里停用过的达人"
        aweme = record.get("aweme_id") or ""
        if aweme and record.get("link_on_accept"):
            mine = int(party["id"]) if party is not None else None
            if any(int(row["party_id"]) != mine for row in self._store.creator_links(account=aweme)):
                return "这个抖音号已经关联了另一位达人"
        return ""

    def due(self, now: Optional[float] = None, wait: float = 60.0) -> list[dict]:
        """加微信在微信里's round (src/prm/friend_add_wechat.py): the records whose candidate waits for it: linkable (open
        and not being added, or expired lately), a candidate found ``wait`` seconds ago or more (a second new friend of
        the same look has been placed by then: ``tie``) that was neither asked about in WeChat (``told_at``) nor looked at
        (``looked_at``); oldest first."""
        now = self._clock() if now is None else now
        out = []
        for record in reversed(self._store.friend_adds(states=(*OPEN, EXPIRED))):
            candidate = record.get("candidate") or {}
            if not candidate.get("wxid") or candidate.get("told_at") or candidate.get("looked_at"):
                continue
            if not self._linkable(record, now) or now - float(candidate.get("found_at") or 0) < wait:
                continue
            out.append(record)
        return out

    def mark_told(self, add_id, wxid, now: Optional[float] = None, *, asked: bool = True) -> bool:
        """The record's candidate ``wxid`` was asked about in the admin's chat (``told_at``; ``asked`` False: only looked
        at, ``looked_at``: nothing to say of it).  False when the candidate changed meanwhile, or the record cannot be
        linked any more (an operator linked or dropped it meanwhile)."""
        now = self._clock() if now is None else now
        with self._lock:
            record = self._store.friend_add(int(add_id))
            candidate = dict((record or {}).get("candidate") or {})
            if (record is None or str(candidate.get("wxid") or "") != str(wxid or "")
                    or not self._linkable(record, now)):
                return False
            candidate["told_at" if asked else "looked_at"] = now
            return self._store.update_friend_add(record["id"], now=float(record["updated_at"]), candidate=candidate)

    def _linkable(self, record: dict, now: float) -> bool:
        if record["state"] == EXPIRED:
            return now - float(record["created_at"]) <= LINK_DAYS * DAY
        return record["state"] in OPEN and record["state"] not in (ADDING, BLOCKED)

    # ── the numbers' time (design §6.10) and the records' ─────────────────

    def sweep(self, now: Optional[float] = None, retention_days: int = 90, force: bool = False) -> int:
        """Clear the numbers that are due (14 days after a request she did not accept, 7 days untouched, 30 days at
        most; a record that cannot go on without them expires) and delete the records ended ``retention_days`` ago.
        At most once every SWEEP_SEC (``force``: now).  Returns how many records changed."""
        now = self._clock() if now is None else now
        if not force and now - self._last_sweep < SWEEP_SEC:
            return 0
        self._last_sweep = now
        changed = 0
        with self._lock:
            for record in self._store.friend_adds(states=OPEN):
                why = self._due(record, now)
                if not why:
                    continue
                if record["state"] in (WAITING, KNOWN) and why == "untouched_days":
                    changed += int(self._store.clear_friend_add_values(record["id"], now=now))
                    continue                          # (still waiting for her: only the numbers go)
                if self._store.move_friend_add(record["id"], (record["state"],), EXPIRED, now=now, reason=why,
                                               closed_at=now):
                    self._store.clear_friend_add_values(record["id"], now=now)
                    changed += 1
                    logger.info("FriendAdds: #%d expired (%s): its numbers cleared", record["id"], why)
            changed += self._store.delete_friend_adds(closed_before=now - max(1, int(retention_days)) * DAY)
        self.match_recent()
        return changed

    @staticmethod
    def _due(record: dict, now: float) -> str:
        if record["state"] == ADDING:
            return ""
        if now - float(record["created_at"]) >= VALUES_MAX_DAYS * DAY:
            return "max_days"
        if record["state"] == REQUESTED and now - float(record.get("requested_at") or record["updated_at"]) >= REQUESTED_DAYS * DAY:
            return "requested_days"
        if record["state"] != REQUESTED and now - float(record["updated_at"]) >= UNTOUCHED_DAYS * DAY:
            if record["state"] in (WAITING, KNOWN) and not record["wechat"] and not record["phone"]:
                return ""
            return "untouched_days"
        return ""

    # ── who she is (design §7): candidates, never a link ──────────────────

    def on_new_friend(self, event) -> Optional[dict]:
        """A new friend of this account (the scan's ``on_found``, copilot mode): the candidate it became, or None.  A
        database error raises: the scan hands the event on again at its next look."""
        if not self._enabled or not isinstance(event, dict) or not str(event.get("wxid") or "").strip():
            return None
        return self._place(dict(event), self._clock())

    def match_recent(self) -> int:
        """Look again at the scan's new friends of the last days (a record made, or sent, after she became a friend):
        how many got a candidate.  Never raises."""
        if not self._enabled or self._new_friends is None:
            return 0
        try:
            friends = list(self._new_friends.recent())
        except Exception:
            logger.debug("FriendAdds: the new friends could not be read", exc_info=True)
            return 0
        placed = 0
        for friend in sorted(friends, key=lambda f: float(f.get("added_at") or 0)):
            try:
                placed += int(self._place(dict(friend), self._clock()) is not None)
            except Exception:
                logger.warning("FriendAdds: a new friend could not be looked at", exc_info=True)
        return placed

    def _place(self, friend: dict, now: float) -> Optional[dict]:
        """The record ``friend`` fits best gets her as its ``candidate`` (only one record at the best level; one with a
        better candidate keeps it; a friend an operator said is not her is never offered for it again)."""
        wxid = str(friend.get("wxid") or "").strip()
        with self._lock:
            if any(r.get("wxid") == wxid for r in self._store.friend_adds(states=(LINKED,))):
                return None                           # linked already: that chat is somebody's
            records = [r for r in self._store.friend_adds(states=(*OPEN, EXPIRED)) if self._linkable(r, now)]
            judged = []
            for record in records:
                if wxid in (record.get("rejected") or []):
                    continue
                verdict = self._judge(record, friend, records)
                if verdict is not None:
                    judged.append((record, *verdict))
            if not judged:
                return None
            best = max(LEVEL_RANK[level] for _, level, _ in judged)
            top = [item for item in judged if LEVEL_RANK[item[1]] == best]
            if len(top) > 1:
                logger.info("FriendAdds: a new friend fits %d records equally; none is given her", len(top))
                return None
            record, level, evidence = top[0]
            held = record.get("candidate") or {}
            if held.get("wxid") == wxid and held.get("level") == level:
                return None                           # (told already)
            if held.get("wxid") and held.get("wxid") != wxid and LEVEL_RANK.get(held.get("level"), 0) >= LEVEL_RANK[level]:
                if held.get("level") == level == SURE and not held.get("tie"):
                    # (two new friends as sure for one record: the bot links neither by itself, PRM_FRIEND_ADD_AUTO_LINK)
                    self._store.update_friend_add(record["id"], now=now, candidate={**held, "tie": True})
                    logger.info("FriendAdds: #%d another new friend is as sure as the one it holds: nobody is linked "
                                "by itself", record["id"])
                return None                           # a candidate as good or better stays
            candidate = {"wxid": wxid, "name": _clip(friend.get("name") or friend.get("remark"), 40),
                         "how": str(friend.get("how") or "unknown"),
                         "how_label": HOW_LABELS.get(str(friend.get("how") or ""), HOW_LABELS["unknown"]),
                         "level": level, "level_label": LEVELS[level], "evidence": evidence,
                         "at": friend.get("added_at"), "found_at": now}
            if held.get("wxid") == wxid:              # (the same friend, judged anew: asked about once, a tie stays)
                candidate.update({k: held[k] for k in ("told_at", "tie") if held.get(k)})
            self._store.update_friend_add(record["id"], now=now, candidate=candidate)
        logger.info("FriendAdds: #%d a new friend %s… may be her (%s)", record["id"], wxid[:8], level)
        return candidate

    def _judge(self, record: dict, friend: dict, records: list) -> Optional[tuple]:
        """How sure it is that ``friend`` is the creator of ``record``: ``(level, [why…])`` or None."""
        wxid = str(friend.get("wxid") or "")
        how = str(friend.get("how") or "")
        added_at = float(friend.get("added_at") or 0)
        if record.get("wechat") and record["wechat"].lower() == wxid.lower():
            return SURE, ["她给的微信号就是这个新好友的微信号"]
        remark = _same(record.get("remark"))
        if remark and remark in (_same(friend.get("name")), _same(friend.get("remark"))):
            if not [r for r in self._store.friend_adds(states=OPEN)
                    if r["id"] != record["id"] and _same(r.get("remark")).lower() == remark.lower()]:
                return SURE, ["她在我们这边显示的名字就是加她时写的备注"]
        asked = self._store.friend_attempts(add_id=record["id"])        # (newest first)
        sent_at = float(record.get("requested_at") or 0) or (float(asked[0]["at"]) if asked else 0)
        if how == "requested" and record["state"] in (REQUESTED, UNSURE, EXPIRED) and sent_at:
            ours = _norm(friend.get("own_greeting"))
            mine = _norm(record.get("greeting"))
            if ours and mine and (ours == mine or mine in ours.split("\n")):
                same = [r for r in records if _norm(r.get("greeting")) == mine]
                if len(same) == 1:
                    return SURE, ["她通过了我们的申请，新私聊里我方的打招呼和这份附言一字不差"]
            waiting = [r for r in records if r["state"] in (REQUESTED, UNSURE)]
            if record["state"] in (REQUESTED, UNSURE) and len(waiting) == 1 and (not added_at or added_at >= sent_at - 60):
                return LIKELY, ["她通过了我们的申请，现在只有这一条在等她通过"]
        if (record["state"] == UNSURE and record.get("reason") == "no_dialog" and asked
                and 0 <= added_at - float(asked[0]["at"]) <= NO_DIALOG_SEC):
            return LIKELY, ["加完以后 2 分钟内成了新好友（她可能设了加好友不用验证）"]
        if how != "requested":
            said = _norm(friend.get("verify_text"))
            nick = _norm(record.get("nickname"))
            words = [w for w in (nick if len(nick) >= 2 and not contact.has_masked(nick) else "",
                                 _norm(record.get("aweme_id")), *HINT_WORDS) if w]
            hits = [w for w in words if w in said]
            if hits:
                return POSSIBLE, [f"她加我们时的验证消息里有「{hits[0]}」"]
            name = _norm(friend.get("name"))
            if len(nick) >= 2 and len(name) >= 2 and not contact.has_masked(nick) and (nick in name or name in nick):
                return POSSIBLE, ["她的微信名字和百应昵称像"]
        return None

    def linked_by_register(self, party: dict, account: str, wxid: str) -> int:
        """登记达人 with her 抖音号 (``PrmService.register``'s ``link``, source register: an operator registered her by
        hand, say after picking the new friend this record pointed at): the open records of that 抖音号 end
        ``linked`` too (their numbers cleared).  Returns how many."""
        now = self._clock()
        done = 0
        with self._lock:
            deal = self._store.deal_of(party["id"], now)
            for record in self._store.friend_adds(states=(*OPEN, EXPIRED), aweme_id=account):
                if record["state"] == ADDING or not self._linkable(record, now):
                    continue
                if self._store.move_friend_add(record["id"], (record["state"],), LINKED, now=now, wxid=wxid,
                                               linked_at=now, closed_at=now, party_id=party["id"], deal_id=deal["id"],
                                               reason="registered_by_hand", remark_set=_remark_on_her(record, wxid)):
                    self._store.clear_friend_add_values(record["id"], now=now)
                    done += 1
                    logger.info("FriendAdds: #%d linked: she was registered by hand with this 抖音号", record["id"])
        return done

    # ── the console, the admin ────────────────────────────────────────────

    def status(self, now: Optional[float] = None) -> dict:
        now = self._clock() if now is None else now
        last = self._last_at()
        busy = self._busy()
        return {"enabled": self._enabled, "can_add": self.can_add(), "today": self.today(now), "cap": self._daily_max,
                "gap_sec": self._gap_sec, "last_at": last,
                "next_at": last + self._gap_sec if last is not None and now - last < self._gap_sec else None,
                "wait_sec": int(last + self._gap_sec - now) + 1 if last is not None and now - last < self._gap_sec else 0,
                "paused_why": self._paused_why(), "busy_id": busy["id"] if busy else None,
                "blocked_why": self.blocked_why(now) if self._enabled else "", "greeting_max": GREETING_MAX,
                "default_greeting": self.greeting(""), "brand_set": bool(self._brand), "auto": self.auto_status(now)}

    def admin_pending_text(self) -> str:
        """「待加达人」: the open records, at most ADMIN_LISTED, numbers masked."""
        if not self._enabled:
            return "加百应达人微信没打开（PRM_FRIEND_ADD）"
        rows = [r for r in self._store.friend_adds(states=OPEN)][:ADMIN_LISTED]
        if not rows:
            return "没有待加的百应达人"
        lines = ["待加的百应达人（号码打码；发「加达人 编号」加，「不加达人 编号」不加）："]
        for r in rows:
            shown = "、".join(f"{LABELS[k]} {v}" for k, v in (r.get("masked") or {}).items()) or "没有号码"
            when = f" {_clock_text(r['requested_at'])}" if r["state"] == REQUESTED and r.get("requested_at") else ""
            lines.append(f"#{r['id']} {r['nickname'] or '（没有昵称）'} {r['aweme_id'] or ''} {shown} {STATES[r['state']]}{when}")
        return "\n".join(lines)

    def admin_add(self, add_id) -> str:
        """「加达人 N」: the console's confirmation, the same checks; the answer after the window action."""
        if not self._enabled:
            return "加百应达人微信没打开（PRM_FRIEND_ADD）"
        try:
            out = self.confirm(add_id, by="admin", wait=True)
        except FriendAddError as e:
            return f"没有加：{e}"
        state, reason = out["state"], out.get("reason") or ""
        head = f"#{out['id']} "
        if state == REQUESTED:
            said = [f"附言：{out['greeting']}"] if out["greeting"] else []
            if out.get("remark"):
                said.append(f"备注：{out['remark']}" if out.get("remark_set") else "备注没填上（申请窗口里没认出「备注」栏）")
            done = f"已向 {out['target']} 发好友申请（{head.strip()}" + "".join(f"，{x}" for x in said) + "）"
            return f"{done}；今天已加 {self.today()}/{self._daily_max}"
        if state == ADDING:
            return f"{head}还在加（微信窗口还在操作），等一会儿发「待加达人」看结果"
        return f"{head}{STATES.get(state, state)}：{REASONS.get(reason, reason)}"

    def admin_drop(self, add_id) -> str:
        """「不加达人 N」."""
        if not self._enabled:
            return "加百应达人微信没打开（PRM_FRIEND_ADD）"
        try:
            self.act(add_id, "drop", actor="admin")
        except FriendAddError as e:
            return f"没有改：{e}"
        return f"#{int(add_id)} 记成不加了（号码已清除）"


# ── the console's view (GET /api/prm: src/prm/service.py snapshot; also read while the bot is stopped) ─────

def _values_until(record: dict) -> Optional[float]:
    """When the record's full numbers will be cleared at the latest (design §6.10); None when there are none."""
    if not record.get("wechat") and not record.get("phone"):
        return None
    due = [float(record["created_at"]) + VALUES_MAX_DAYS * DAY]
    if record["state"] == REQUESTED:
        due.append(float(record.get("requested_at") or record["updated_at"]) + REQUESTED_DAYS * DAY)
    elif record["state"] in OPEN and record["state"] != ADDING:
        due.append(float(record["updated_at"]) + UNTOUCHED_DAYS * DAY)
    return min(due)


def invited_out(invited: dict) -> dict:
    """The invite of a record for the console: when the card went out, which plan, its category, how many products,
    the 专属佣金 on the card."""
    invited = invited if isinstance(invited, dict) else {}
    if not invited:
        return {}
    out = {k: invited[k] for k in ("invited_at", "plan_id", "attempt", "category", "commission_rate") if k in invited}
    if invited.get("category"):
        out["category_label"] = CATEGORY_LABELS.get(str(invited["category"]), str(invited["category"]))
    if isinstance(invited.get("products"), list):
        out["products"] = len(invited["products"])
    return out


def remark_hint(record: dict) -> str:
    """The remark an operator should set on her phone (Step 2): a linked record whose remark is not on her ("" else)."""
    return (record.get("remark") or "") if record["state"] == LINKED and not record.get("remark_set") else ""


def auto_line(record: dict) -> str:
    """自动加 on the record's card as the database says it (the stopped console's): a 待确认 record left for a person
    says why; one still waiting for the bot's own add, that the bot is not running.  "" for any other record."""
    mark = record.get("auto_add") or {}
    if record["state"] != OFFERED or not mark.get("at"):
        return ""
    if mark.get("left"):
        return f"{AUTO_LEFT_HEAD}：{mark['left']}"
    return AUTO_STOPPED if auto_pending(record) else ""


def record_out(record: dict, now: float, greetings: dict, note: Optional[str] = None) -> dict:
    """One record for the console: never a full number (``masked``; ``has_wechat`` / ``has_phone`` say whether it is
    still there for 添加 / 显示完整).  ``greetings``: greeting -> the open records' ids that have it (the same greeting
    twice: after she accepted, nobody can tell which one she is).  A linked record stays on the page (``listed``) while
    it suggests setting her remark on the phone (``remark_hint``).  自动加 (``auto_add``: ``{"waiting", "line"}``):
    ``note`` is the running bot's line for a record waiting for its own add ("" = it does not wait; None: the stopped
    console's, ``auto_line``); the line is the ``reason_text`` of a 待确认 record too (the card shows it)."""
    linkable = (record["state"] == EXPIRED and now - float(record["created_at"]) <= LINK_DAYS * DAY) or (
        record["state"] in OPEN and record["state"] not in (ADDING, BLOCKED))
    is_open = record["state"] in OPEN
    has_values = bool(record.get("wechat") or record.get("phone"))
    same = [i for i in greetings.get(" ".join(str(record.get("greeting") or "").split()), []) if i != record["id"]]
    hint = remark_hint(record)
    pending = auto_pending(record)
    if note is None:                                  # (the stopped console: what the database says)
        line, waiting = auto_line(record), pending
    else:                                             # (the running bot: "" for a mark it does not act on)
        line, waiting = note or ("" if pending else auto_line(record)), bool(note)
    reason_text = REASONS.get(record.get("reason", ""), record.get("reason", ""))
    return {
        "id": record["id"], "state": record["state"], "state_label": STATES.get(record["state"], record["state"]),
        "source": record["source"], "source_label": SOURCES.get(record["source"], record["source"]),
        "conversation_id": record.get("conversation_id", ""), "aweme_id": record["aweme_id"],
        "nickname": record["nickname"], "masked": dict(record.get("masked") or {}),
        "has_wechat": bool(record.get("wechat")), "has_phone": bool(record.get("phone")),
        "cleared": bool(record.get("cleared_at")) and not has_values, "unavailable": bool(record.get("unavailable")),
        "greeting": record.get("greeting", ""), "same_greeting": same if is_open else [],
        "remark": record.get("remark", ""), "remark_set": bool(record.get("remark_set")), "remark_hint": hint,
        "invited": invited_out(record.get("invited") or {}),
        "candidate": dict(record.get("candidate") or {}), "party_id": record.get("party_id"),
        "deal_id": record.get("deal_id"), "wxid": record.get("wxid", ""),
        "link_on_accept": bool(record.get("link_on_accept")), "reason": record.get("reason", ""),
        "reason_text": line if line and not reason_text else reason_text,
        "auto_add": {"waiting": waiting, "line": line},
        "created_at": record["created_at"], "updated_at": record["updated_at"],
        "requested_at": record.get("requested_at"), "linked_at": record.get("linked_at"),
        "closed_at": record.get("closed_at"), "values_until": _values_until(record),
        "open": is_open, "can_link": linkable,
        "listed": is_open or (linkable and bool((record.get("candidate") or {}).get("wxid"))) or bool(hint),
    }


def friend_adds_out(store, now: Optional[float] = None, closed: int = CLOSED_SHOWN,
                    notes: Optional[dict] = None) -> list[dict]:
    """The console's records: every open one and the latest ``closed`` that ended, newest first.  ``notes``: the
    running bot's 自动加 lines (``FriendAdds.auto_notes``; None: the stopped console, ``auto_line``)."""
    now = time.time() if now is None else now
    open_records = store.friend_adds(states=OPEN)
    ended = store.friend_adds(states=ENDED, limit=closed)
    greetings: dict = {}
    for record in open_records:
        text = " ".join(str(record.get("greeting") or "").split())
        if text:
            greetings.setdefault(text, []).append(record["id"])
    rows = sorted([*open_records, *ended], key=lambda r: -int(r["id"]))
    out = []
    for record in rows:
        item = record_out(record, now, greetings, None if notes is None else notes.get(record["id"], ""))
        last = next(iter(store.friend_attempts(add_id=record["id"])), None)
        item["last_attempt"] = ({"at": last["at"], "by": last["by"], "kind": last["kind"], "reason": last["reason"]}
                                if last else None)
        out.append(item)
    return out


def stopped_status(store, *, enabled: bool, daily_max: int = DAILY_MAX_DEFAULT, gap_sec: int = GAP_SEC_DEFAULT,
                   now: Optional[float] = None) -> dict:
    """``FriendAdds.status`` for a stopped bot (the console reads the database itself): nothing can be added."""
    now = time.time() if now is None else now
    attempts = store.friend_attempts() if store is not None else []
    today = len([a for a in attempts if float(a["at"]) >= _local_midnight(now)])
    return {"enabled": bool(enabled), "can_add": False, "today": today,
            "cap": min(max(int(daily_max), DAILY_MAX_RANGE[0]), DAILY_MAX_RANGE[1]),
            "gap_sec": min(max(int(gap_sec), GAP_SEC_RANGE[0]), GAP_SEC_RANGE[1]),
            "last_at": float(attempts[0]["at"]) if attempts else None, "next_at": None, "wait_sec": 0,
            "paused_why": "", "busy_id": None, "blocked_why": "机器人没有运行" if enabled else "",
            "greeting_max": GREETING_MAX, "default_greeting": "", "brand_set": False}
