"""加微信在微信里 (PRM_FRIEND_ADD_AUTO_LINK / PRM_FRIEND_ADD_WECHAT, default off; 2026-11-16, the operator: going to the
console only to click 「是她」 is a nuisance).

What the bot is sure of it does itself; what needs a person is asked in the admin's own chat (ADMIN_WXID) and answered
there with a short reply, as 微信里审批草稿 (src/prm/wechat_review.py) and 「接群」 (src/prm/group_link.py) do.  Both need
PRM_FRIEND_ADD (src/prm/friend_adds.py ``wechat_switches``) and are never on on the Mac's edge side.

The round (``sweep``, PRM's sender thread, every ROUND_SEC): each 加微信 record whose candidate (``FriendAdds._place``)
was found AUTO_WAIT_SEC ago or more (a second new friend of the same look is placed by then) and was neither asked about
nor looked at yet (``FriendAdds.due``):

- PRM_FRIEND_ADD_AUTO_LINK on and she is 确定是她 for it (``SURE``: she is that for this one record only, ``_place``):
  linked as 「是她，登记并关联」 does it (``FriendAdds.link`` with ``auto``: the deal's ``friend_add_link`` event is the
  system's and says it was automatic and on which evidence), unless ``FriendAdds.auto_why_not`` says no (another new
  friend as sure: ``tie``; a stopped creator's chat; her 抖音号 linked to another creator) or her chat can be no
  creator's (``check_wxid``: a group, the admin, a cc user); the admin is told once (``linked_text``): which record, who,
  why, and that 「不是她 N」 undoes it;
- else, with PRM_FRIEND_ADD_WECHAT on: she is asked about once (``ask_text``): the record's number, the new friend's
  name and the 百应 nickname, how sure and why, the two answers (and why the bot did not link her itself, when it is
  sure and PRM_FRIEND_ADD_AUTO_LINK is on);
- else: looked at, nothing said (``FriendAdds.mark_told`` with ``asked`` False).

Nothing at all while there is no admin's own chat to tell (``PrmService.admin_chat_ok``: no sender, ADMIN_WXID empty,
a group's id or a registered creator's wxid): nothing is linked, asked or sent then.  The lines go through the one queue
of the lines for the admin's chat (BossGroups ``owe``: AUTO_TELL_MAX a round, a line WeChat did not take tried again,
kept across a restart while a switch is on).

The admin's answers (``admin_command``; src/admin.py hands typed lines over while a switch is on, Bot._wire_friend_adds):
「是她 N」 links the candidate the WeChat line named (``FriendAdds.link``, actor admin: the console's 「是她，登记并关联」,
its checks); 「不是她 N」 is the console's 「不是她」 (``FriendAdds.act`` not_her) for a candidate asked about, and undoes the
bot's own link (``FriendAdds.undo_auto``: her 抖音号's link through the console's 取消关联, the friend never offered for the
record again, the record open again; she stays a registered creator, her drafts stay).  Only typed text in the admin's
own one-to-one chat, written lately (admin_commands ``message_how`` / ``message_age``, as 合作单指令): a voice message or
a quote gets one line saying to type it, a line WeChat read late one saying it was not done; a candidate that changed
since the line was sent is not acted on.

Names as the admin's chat shows them: the new friend's name and the 百应 nickname one line, phone numbers, labelled 微信号
and ids masked, her 抖音号 and UID by their last characters, any number of the record's own (her 微信号, her phone, the
new friend's wxid) masked wherever it shows (``_hide``); never a full number nor a wxid.  The log: record ids, wxids'
first characters and counts only.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from typing import Callable, Optional

from . import contact
from .admin_commands import _ended, message_age, message_how
from .boss_groups import FRIEND_ADD_TAG
from .contact import PHONE, WECHAT
from .friend_adds import (AUTO_ACTOR, AUTO_REASON, LEVELS, LINKED, STATES, SURE, FriendAddError, wechat_switches)
from .store import PartyError
from .wechat_review import _mask_ids, _tail

logger = logging.getLogger(__name__)

AUTO_WAIT_SEC = 60             # a candidate is decided on this long after it was found (a second friend placed by then)
ROUND_SEC = 10                 # the round looks this often
ACTOR = "admin"                # the actor of the admin's answers (the log; FriendAdds.act / link)
NAME_CHARS = 20                # a name in the admin's chat
YES, NO = "是她", "不是她"
_COMMAND = re.compile(r"^(不是她|是她)\s*[#＃]?\s*(\d{1,9})$")
_VOICE = re.compile(r"^\[语音\]\s*(.*)$", re.S)

HELP_LINE = "\n  是她 <编号> / 不是她 <编号>     加微信的新好友是不是她（是她 = 登记并关联；自动关联错了回「不是她」撤销）"
RELAY_LINE = "\n是她 编号 / 不是她 编号（加微信：新好友是不是她；机器人自动关联错了回「不是她」撤销）"
VOICE_TEXT = "「是她」「不是她」要打字发（语音不算，免得听错）：比如「{example}」"
QUOTE_TEXT = "引用的消息不算：不引用，直接打字发「{example}」"
OTHER_TEXT = "只认打字发的「是她 编号」「不是她 编号」：比如「{example}」"
TOO_OLD_TEXT = "这条「{example}」是 {minutes} 分钟前写的（微信这会儿才读到），太久了，没做：要做的话请再发一次"
MORE_TEXT = "一条消息只放一个「是她」或「不是她」、一行写完：都没处理，请分开发"
ERROR_TEXT = "处理「是她」「不是她」的时候出错了（详见日志）：请到控制台「待审批 › 加微信」看一下"
CONSOLE = "到控制台「待审批 › 加微信」看"


def parse(text) -> Optional[tuple]:
    """``(verb, number, more)`` of a typed 「是她 N」 / 「不是她 N」 (one 「。」 and any 「！!～~」 after it; a question or a
    hesitation is none: admin_commands ``_ended``), or None.  ``more``: the message has more lines (refused whole)."""
    lines = str(text or "").replace("　", " ").strip().split("\n")
    first = lines[0].strip()
    bare = _ended(first)
    if bare is None:
        return None
    m = _COMMAND.fullmatch(bare)
    if m is None:
        return None
    return m.group(1), int(m.group(2)), any(line.strip() for line in lines[1:])


class FriendAddWechat:
    """加微信在微信里 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, ``friend_adds``,
    ``boss_groups`` for the queue, ``wechat_review`` for names as the admin's chat shows them, ``admin_chat_ok``,
    ``_local`` for WeChat's times, ``_reserved``)."""

    help_line = HELP_LINE                          # the admin's 「帮助」 names the commands in it (src/admin.py)

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.auto_link, self.ask = wechat_switches(config)
        self._admin = str(getattr(config, "admin_wxid", "") or "").strip()
        self._lock = threading.Lock()              # one answer at a time
        self._last = 0.0

    @property
    def on(self) -> bool:
        """PRM_FRIEND_ADD_AUTO_LINK or PRM_FRIEND_ADD_WECHAT counts (with PRM_FRIEND_ADD, not on the Mac's edge side)."""
        return self.auto_link or self.ask

    # ── the round (PrmService.tick) ───────────────────────────────────────

    def sweep(self, now: Optional[float] = None) -> Optional[dict]:
        """One round when due (ROUND_SEC): ``{"linked", "asked", "looked"}``, None when it did not look (off, not due, no
        admin's chat to tell)."""
        if not self.on:
            return None
        now = self._clock() if now is None else now
        if self._last and now - self._last < ROUND_SEC:
            return None
        self._last = now
        if not self._service.admin_chat_ok():
            return None                                # (nothing linked, asked or sent: the review's rule)
        out = {"linked": 0, "asked": 0, "looked": 0}
        for record in self._service.friend_adds.due(now, AUTO_WAIT_SEC):
            try:
                what = self._decide(record, now)
            except Exception:
                logger.exception("PRM: 加微信 #%d: its candidate could not be looked at; again at the next round",
                                 record["id"])
                continue
            out[what] += 1
        if out["linked"] or out["asked"]:
            logger.info("PRM: 加微信: %d linked by the bot itself, %d asked about in the admin's chat", out["linked"],
                        out["asked"])
        return out

    def _decide(self, record: dict, now: float) -> str:
        """One record's candidate: "linked" (by the bot itself, told), "asked" (told, the answers awaited) or "looked"."""
        adds = self._service.friend_adds
        candidate = dict(record.get("candidate") or {})
        why = ""
        if self.auto_link and candidate.get("level") == SURE:
            why = adds.auto_why_not(record) or self._chat_why_not(candidate.get("wxid"))
            if not why:
                try:
                    out = adds.link(record["id"], candidate["wxid"], candidate.get("name"), actor=AUTO_ACTOR,
                                    auto={"evidence": candidate.get("evidence") or []})
                except (FriendAddError, PartyError) as e:
                    logger.warning("PRM: 加微信 #%d: the bot could not link its candidate itself (%s)", record["id"],
                                   type(e).__name__)
                    why = "登记的时候被拒了，请人看一下"
                else:
                    self._owe(record, self.linked_text(record, candidate, out))
                    return "linked"
        if not self.ask:
            adds.mark_told(record["id"], candidate.get("wxid"), now, asked=False)
            return "looked"
        if not adds.mark_told(record["id"], candidate.get("wxid"), now):
            return "looked"                            # (the candidate changed meanwhile: the next round)
        self._owe(record, self.ask_text(record, candidate, why))
        return "asked"

    def _chat_why_not(self, wxid) -> str:
        """Why this chat can be no creator's ("" = it can): a group, the admin, a cc user, no wxid (``check_wxid``)."""
        from .service import check_wxid                    # (the service imports this module)
        try:
            check_wxid(str(wxid or ""), getattr(self._service, "_reserved", set()))
        except PartyError:
            return "这个聊天不能登记成达人"
        return ""

    def _owe(self, record: dict, text: str) -> None:
        self._service.boss_groups.owe(f"friend_add:{record['id']}", text, FRIEND_ADD_TAG)

    # ── what the admin's chat is told ─────────────────────────────────────

    def _hide(self, record: dict, candidate: dict, text) -> str:
        """``text`` as the admin's chat may show it: the record's own numbers (her 微信号, her phone) and the new friend's
        wxid masked wherever they show (any case), her 抖音号 and UID by their last characters, any other phone number,
        labelled 微信号 or id after a label masked (wechat_review ``_mask_ids``)."""
        text = str(text if text is not None else "")
        for value, kind in ((record.get("wechat"), WECHAT), (candidate.get("wxid"), WECHAT), (record.get("phone"), PHONE)):
            value = str(value or "").strip()
            if len(value) >= 5:
                text = re.sub(re.escape(value), contact.masked(kind, value), text, flags=re.IGNORECASE)
        ids = sorted({str(i).strip() for i in (record.get("aweme_id"), record.get("creator_uid")) if str(i or "").strip()},
                     key=len, reverse=True)
        return " ".join(_mask_ids(text, ids).split())

    def _friend(self, record: dict, candidate: dict) -> str:
        return contact.clean_name(self._hide(record, candidate, candidate.get("name")), NAME_CHARS) or "（没有名字）"

    def _nickname(self, record: dict, candidate: dict) -> str:
        nick = contact.clean_name(self._hide(record, candidate, record.get("nickname")), NAME_CHARS)
        aweme = str(record.get("aweme_id") or "").strip()
        named = f"百应达人「{nick}」" if nick else "这位百应达人"
        return named + (f"（抖音号 {_tail(aweme)}）" if aweme else "")

    def _evidence(self, record: dict, candidate: dict) -> str:
        return "；".join(self._hide(record, candidate, e) for e in candidate.get("evidence") or []) or "（没有写原因）"

    def _who(self, record: dict, out: dict) -> str:
        """Whom the link went to: her 称呼 as the admin's chat shows it (``WechatReview.creator_name``), new or not, her
        deal's number; or that the record only keeps which chat she is."""
        party = self._service.store.party(int(out["party_id"])) if out.get("party_id") else None
        if party is None:
            return "这一条不登记，只记下了是哪个聊天"
        name = self._service.wechat_review.creator_name(party, out.get("deal_id"))
        how = "新登记的" if out.get("new") else "已登记的，只补了关联"
        return f"达人「{name}」（{how}，合作单 {out.get('deal_id')} 号）"

    @staticmethod
    def _after(out: dict) -> str:
        bits = []
        if out.get("catch_up"):
            bits.append("她加上以后说的话派了一份草稿，在「待审批」里等你看")
        if out.get("remark_hint"):
            bits.append(f"建议在手机微信里给她设备注「{contact.clean_name(out['remark_hint'], NAME_CHARS)}」")
        return "".join(f"；{b}" for b in bits)

    def linked_text(self, record: dict, candidate: dict, out: dict) -> str:
        """The bot linked a candidate itself: which record, who (the new friend, the creator), why, how to undo."""
        n = record["id"]
        keep = "（她登记的达人身份不撤，要停用到控制台）" if out.get("party_id") else ""
        return self._hide(record, candidate,
                          f"加微信 #{n} 已自动关联（确定是她：{self._evidence(record, candidate)}）：新好友"
                          f"「{self._friend(record, candidate)}」就是{self._nickname(record, candidate)}→ "
                          f"{self._who(record, out)}{self._after(out)}。不对就回「{NO} {n}」撤销关联{keep}")

    def ask_text(self, record: dict, candidate: dict, why: str = "") -> str:
        """A candidate asked about: the record's number, the new friend, the 百应 nickname, how sure and why, the answers
        (and why the bot did not link her itself, ``why``)."""
        n = record["id"]
        level = LEVELS.get(str(candidate.get("level") or ""), "可能是她")
        level = level[:-1] if level.endswith("她") else level
        why = f"（没自动关联：{why}）" if why else ""
        yes = "（只记下是哪个聊天，这一条不登记）" if not record.get("link_on_accept") else "（登记并关联）"
        return self._hide(record, candidate,
                          f"加微信 #{n}：新好友「{self._friend(record, candidate)}」{level}{self._nickname(record, candidate)}："
                          f"{self._evidence(record, candidate)}{why}。是她就回「{YES} {n}」{yes}，不是就回「{NO} {n}」")

    # ── the admin's answers (src/admin.py ``_command``) ───────────────────

    def admin_command(self, text, msg: Optional[dict] = None) -> Optional[Callable[[], str]]:
        """The command ``text`` is (``run()`` answers it), or None (it goes on as it is).  ``msg``: the admin's message
        (only typed text in the admin's own one-to-one chat, written lately, runs one; a voice message or a quote is
        answered that it must be typed, an old line that it was too old; anybody else's, nothing); without it (the relay
        asking whether a line is a command: ``AdminCommandHandler.is_command``) only the words count."""
        if not self.on:
            return None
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
        verb, number, more = typed
        example = f"{verb} {number}"
        age = message_age(msg, self._clock(), getattr(self._service, "_local", None))
        if age is not None:
            logger.info("PRM: 加微信: an answer read %.0f s after it was written; not acted on", age)
            return lambda: TOO_OLD_TEXT.format(example=example, minutes=max(1, int(round(age / 60))))
        if how:
            template = {"voice": VOICE_TEXT, "quote": QUOTE_TEXT}.get(how, OTHER_TEXT)
            return lambda: template.format(example=example)
        if more:
            return lambda: MORE_TEXT
        return lambda: self._run(self.admin_yes if verb == YES else self.admin_no, number)

    def _run(self, fn: Callable[[int], str], number: int) -> str:
        try:
            with self._lock:
                return fn(number)
        except Exception:
            logger.exception("PRM: 加微信: the admin's answer failed")
            return ERROR_TEXT

    def _record(self, number: int) -> Optional[dict]:
        return self._service.store.friend_add(int(number))

    def admin_yes(self, number: int) -> str:
        """「是她 N」: the candidate the WeChat line named is her (``FriendAdds.link``, actor admin)."""
        record = self._record(number)
        if record is None:
            return f"没有加微信 #{number} 这一条"
        candidate = dict(record.get("candidate") or {})
        if record["state"] == LINKED:
            if record.get("reason") == AUTO_REASON:
                return f"#{number} 已经自动关联好了（新好友「{self._friend(record, candidate)}」）：不对的话回「{NO} {number}」撤销"
            return f"#{number} 已经关联过了"
        if not candidate.get("wxid") or not candidate.get("told_at"):
            return f"#{number} 现在没有在微信里问你的新好友（换了人的话会再发一条）：{CONSOLE}"
        try:
            out = self._service.friend_adds.link(record["id"], candidate["wxid"], candidate.get("name"), actor=ACTOR)
        except (FriendAddError, PartyError) as e:
            return f"没关联：{self._hide(record, candidate, str(e))}"
        friend = self._friend(record, candidate)
        if not out.get("party_id"):
            return f"好的，#{number} 记下了：新好友「{friend}」就是她（这一条不登记，只记下是哪个聊天）"
        aweme = str(record.get("aweme_id") or "").strip()
        return self._hide(record, candidate, f"好的，#{number} 登记并关联了：新好友「{friend}」→ {self._who(record, out)}"
                          + (f"，抖音号 {_tail(aweme)}" if aweme else "") + self._after(out))

    def admin_no(self, number: int) -> str:
        """「不是她 N」: the console's 「不是她」 for the candidate asked about; after the bot's own link: undone
        (``FriendAdds.undo_auto``), saying exactly what was undone and what was not."""
        adds = self._service.friend_adds
        record = self._record(number)
        if record is None:
            return f"没有加微信 #{number} 这一条"
        candidate = dict(record.get("candidate") or {})
        friend = self._friend(record, candidate)
        if record["state"] == LINKED:
            if record.get("reason") != AUTO_REASON:
                return f"#{number} 是有人确认关联的，不是机器人自动关联的：要取消请到控制台"
            party = self._service.store.party(int(record["party_id"])) if record.get("party_id") else None
            try:
                out = adds.undo_auto(record["id"], actor=ACTOR)
            except FriendAddError as e:
                return f"没撤销：{self._hide(record, candidate, str(e))}"
            return self._hide(record, candidate, self._undone_text(record, candidate, party, out))
        if not candidate.get("wxid") or not candidate.get("told_at"):
            return f"#{number} 现在没有在微信里问你的新好友（换了人的话会再发一条）：{CONSOLE}"
        try:
            out = adds.act(record["id"], "not_her", actor=ACTOR)
        except FriendAddError as e:
            return f"没改：{self._hide(record, candidate, str(e))}"
        return (f"好的：#{number} 的新好友「{friend}」不是她，以后不再当作 #{number} 的人；"
                f"#{number} 还在「{STATES.get(out['state'], out['state'])}」")

    def _undone_text(self, record: dict, candidate: dict, party: Optional[dict], out: dict) -> str:
        """What 「不是她 N」 undid of the bot's own link, and what it did not."""
        n = record["id"]
        done = [f"新好友「{self._friend(record, candidate)}」不再是 #{n} 的人，以后也不再当作 #{n} 的人"]
        name = self._service.wechat_review.creator_name(party, record.get("deal_id")) if party else ""
        aweme = _tail(str(out.get("aweme_id") or ""))
        if out.get("unlinked"):
            done.append(f"抖音号 {aweme} 不再关联到达人「{name}」")
        state = STATES.get(out["state"], out["state"])
        if out.get("other"):
            done.append(f"#{n} 记成过期（这个抖音号已经有一条没处理完的 #{out['other']}）")
        else:
            done.append(f"#{n} 回到「{state}」（号码关联时已经按规定清掉了，要再加得重新填号）")
        kept = []
        if party is not None:
            kept.append(f"她还是登记的达人「{name}」（{'这次自动关联时新登记的' if out.get('party_new') else '原来就登记了'}；"
                        "不是达人的话到控制台「达人名单」停用）")
            kept.append("已经派的草稿照旧")
        if out.get("unlinked") is False:
            kept.append(f"抖音号 {aweme} 的关联已经不在了（可能有人在控制台取消过）")
        return f"撤销了 #{n} 的自动关联：" + "；".join(done) + "。" + (("没撤销的：" + "；".join(kept) + "。") if kept else "")
