"""Kind ``send``: a text (and files) typed into a WeChat chat through the bot's send door.

Like every kind it only runs from ``Proposals.operator_line`` on the operator's own 「执行 N」.  The tool
(``tools/wechat_tools.py``) checks the words and the files and previews through ``SendKind.preview``; what is typed is
what the card showed, one message at a time (at most two: the owner's rule is short replies).

Every message is one ``Relay.deliver`` with its own ``send_id`` (``<approval key>-<n>``): the bot never sends one id
twice, so a retry cannot double a message.  Only a verified group rename on the same ref may change the display name.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import unicodedata
import uuid
from pathlib import Path
from typing import Any, Callable, List, Optional, Tuple

from ..huopan import (conflicting_platforms, is_catalogue_request, is_category_chart, is_huopan,
                      requested_platform, top30_path, top30_platform)
from ..wechat.send_target import PRIVATE_BLOCKS
from . import changes, cooperation, scheduler
from .base import ToolError
from .kinds import Kind, Outcome, Preview, plain, safe, state_name
from .settings import autonomy_of, compact_cards, own_phones
from .phones import foreign_phone_in, mask_phones, phone_in, phone_spans, texts_of   # noqa: F401 (the ONE phone reader; the tools import it from here)
from .wechat import Relay, RelayError
from .words import framed

MAX_CHARS, MAX_MESSAGES, MAX_FILES, MAX_FILE_BYTES = 1500, 2, 9, 20 * 1024 * 1024
DELIVER_WAIT_SEC = 90.0                 # one message, from handing it over to its end
DUPLICATE_DONE_SEC = 30 * 60.0          # the same words to the same chat, after they went, are proposed again no sooner than this
NOT_FOR_OTHERS = ("对图单", "寄样单", "填表")  # folders (at any depth): order files hold her address, plan files a sheet's cells,
                                              # comparison sheets are for the operator: never sent to anybody
ATTACH_TYPES = ("png", "jpg", "jpeg", "gif", "webp", "pdf", "xlsx", "xls", "docx", "pptx", "zip")   # (words belong in the message)
OWN_CHAT = "这是店主自己的聊天：跟店主说话直接在回答里说，不用提议发送。"
_CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f-\x9f؜‎‏  ‪-‮⁦-⁩]")
_INVISIBLE = "\u3164\u115f\u1160\u2800\u034f\u180e\u17b4\u17b5\uffa0"      # (look like a space or like nothing, are not format characters)
_BRACES = re.compile(r"[{}｛｝]")
_MASKED = re.compile(r"〈(?:手机|证件)[0-9０-９]*〉")
_BLANK = re.compile(r"\n\s*\n")
_TOKEN = re.compile(r"^(?:sent_so_far=\d+/\d+; )?([A-Za-z_]+)")
REASONS = {"chat_changed": "这个聊天的 ref 现在指到别的聊天了", "chat_gone": "聊天列表里找不到这个聊天了",
           "not_allowed": "机器人的「读聊天」设置不让发到这个聊天", "ttl_sec": "过了时限没来得及发，已经作废",
           "upload_missing": "附件在机器人那边不见了", "files_unsupported": "这个机器人发不了文件",
           "note_failed": "机器人那边记账没成功，没发", "send_error": "微信那边出错了，可能已经发出去了",
           "not_sent": "微信没有收下", "NAMESAKE": "有两个同名的聊天，机器人不敢选", "GROUP_NO_NAME": "这个群在微信里还没有群名（按它的 ref 找过了，微信只能按名字打开聊天）：请在微信里起个群名，30 分钟内会重新核对待发消息",
           "AMBIGUOUS_NAME": "无法用微信号或完整群名定位", "UNVERIFIED_TITLE": "无法确认微信窗口或焦点",
           "WRONG_CHAT": "微信打开的不是这个聊天", "NOT_A_GROUP": "这个名字的聊天不是群", "UNKNOWN_NAME": "找不到这个名字的聊天",
           "bookkeeping_failed": "机器人那边记账出了错，可能已经发出去了", "restart": "机器人重启了，不知道发出去没有"}
UNSURE = {"indeterminate": "微信那边可能已经发出去了", "partial": "只发出去了一部分（话和文件各一半）",
          "queued": "机器人还没来得及发，也可能还在发", "sending": "机器人还没来得及发，也可能还在发",
          "unknown": "连不上机器人，不知道它收到没有"}


def clean_text(value: Any, own: Any = ()) -> str:
    """The words as they will be typed, or ``ToolError`` saying what is wrong with them.  The checks read the NFKC form; what is
    typed is the words as written (NFKC would turn 「，」 into 「,」).  ``own`` (P8.6, ``settings.own_phones``): the shop's own
    public numbers, 11 digits each; a text may carry these (the return warehouse's phone in the return address) and no other."""
    if not isinstance(value, str):
        raise ToolError("text 要是一段文字（只发文件时写空字符串）。")
    text = value.replace("\r\n", "\n").strip()
    norm = unicodedata.normalize("NFKC", text)
    if _CONTROL.search(text) or _CONTROL.search(norm):
        raise ToolError("要发的话里有控制字符（换行以外）：不收。")
    if any(unicodedata.category(c) == "Cf" or c in _INVISIBLE for c in norm):
        raise ToolError("要发的话里有看不见的字符（零宽空格、方向标记这类）：不收。")
    if _BRACES.search(norm):
        raise ToolError("要发的话里有花括号：像是没填的占位符（{…}），发出去就是原样的字。写成最后要发的话。")
    if _MASKED.search(norm):
        raise ToolError("要发的话里有〈手机N〉〈证件N〉这样的占位符：它是给你读聊天时看的，不是要发的字，也别把号码写进给达人的话。")
    if foreign_phone_in(text, own):
        raise ToolError("要发的话里有手机号：卡片上会打码，店主看不全，不发。要给她号码请让店主自己发。"
                        + ("（店铺自己公开的退样 / 售后电话可以发，这个号码不是其中之一。）" if own else ""))
    if len(text) > MAX_CHARS:
        raise ToolError(f"要发的话有 {len(text)} 个字，最多 {MAX_CHARS}：分短一点（一两句就够）。")
    return text


def split_messages(text: str) -> List[str]:
    """At most two messages, cut at blank lines; more parts than that: the first, and the rest joined into the second."""
    parts = [p.strip() for p in _BLANK.split(text) if p.strip()]
    return parts if len(parts) <= MAX_MESSAGES else [parts[0], "\n\n".join(parts[1:])]


def sheets_of(settings) -> Path:
    """The assistant's own folder of comparison sheets (``<home>/assistant.json``'s ``sheets_dir``, else
    ``<home>/assistant/sheets``): nothing in it is ever sent to a creator; the WeChat door sends its sheets to the operator."""
    home = Path(settings.home)
    try:
        mine = json.loads((home / "assistant.json").read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        mine = {}
    configured = mine.get("sheets_dir") if isinstance(mine, dict) else None
    if isinstance(configured, str) and configured.strip():
        return Path(os.path.expanduser(configured.strip()))
    return home / "assistant" / "sheets"


OTHERS_FILE = "别人发来的文件不能直接转发：要发就先用填表工具做出一份，或者请店主自己转"
FROM_OTHERS = ("文件", "图片")          # what lands in the work folder from a chat: never forwarded as it is
SOURCES = ("outbox", "assets")        # where an attachment may come from: what a tool made, and the shop's own material


def assets_of(settings) -> Optional[Path]:
    """The shop's own material folder (``<prm_workspace>/assets``, read only), resolved; None when it is not configured."""
    configured = os.path.expanduser(str((getattr(settings, "config", None) or {}).get("prm_workspace") or "").strip())
    if not configured:
        return None
    try:
        folder = (Path(configured) / "assets").resolve()
        return folder if folder.is_dir() else None
    except (OSError, RuntimeError):
        return None


def attach_path(workspace: Path, assets: Optional[Path], rel: str) -> Path:
    """The file an attachment's ``rel`` (``outbox/…`` of the work folder, ``assets/…`` of the shop's material) is, symlinks
    resolved and confined to that folder; ``ToolError`` when it is neither (or leaves its folder by a link)."""
    parts = [p for p in str(rel).replace("\\", "/").split("/") if p]
    if len(parts) < 2 or any(p in (".", "..") for p in parts) or parts[0] not in SOURCES:
        raise ToolError(f"{rel} 不在能发的地方：只有 outbox/ 里做好的文件和 assets/ 里店里自己的素材能当附件。")
    if parts[0] == "assets":
        if assets is None:
            raise ToolError("这台电脑没有设店里的素材文件夹（config.json 的 prm_workspace）：assets/ 里的东西现在发不了。")
        root = Path(assets).resolve()
    else:
        root = (Path(workspace) / "outbox").resolve()
    try:
        real = root.joinpath(*parts[1:]).resolve()
        real.relative_to(root)
    except (OSError, ValueError, RuntimeError):
        raise ToolError(f"{rel} 不在 {parts[0]}/ 里面（或者是指到外面去的链接）：不能发。") from None
    return real


def file_entry(workspace: Path, rel: str, sheets: Optional[Path] = None, to_creator: bool = True, assets: Optional[Path] = None) -> dict:
    """A file as the proposal keeps it (path, hash, size); ``ToolError`` when it must not be sent.  To a creator's chat the file
    comes ONLY from ``outbox/`` of the work folder (what a tool made) or ``assets/`` of the shop's own material (``assets``: its
    folder); never from ``文件/`` (somebody else's files), ``图片/`` (chat pictures) or anywhere else; one of the types above, and
    nothing in a folder of orders / plans / comparison sheets (at any depth) or in ``sheets``.  To the operator (``to_creator``
    False): any folder of the work folder and any type, but the order and plan files still stay out."""
    path = Path(workspace) / rel
    blocked = NOT_FOR_OTHERS if to_creator else NOT_FOR_OTHERS[1:]
    parts = rel.replace("\\", "/").split("/")
    if any(part in blocked for part in parts) or path.name.startswith("."):
        raise ToolError(f"{rel} 是单子文件（里面有收件人的地址、表格的内容，或者是给店主看的对图单），不能发给别人。")
    if to_creator:
        if parts[0] in FROM_OTHERS:
            raise ToolError(f"{rel}：{OTHERS_FILE}。")
        path = attach_path(workspace, assets, rel)
    if to_creator and path.suffix.lower().lstrip(".") not in ATTACH_TYPES:
        raise ToolError(f"{rel} 这种文件不能发（能发的：{' '.join(ATTACH_TYPES)}）：要说的话写在 text 里。")
    if to_creator and sheets is not None:
        try:
            real, folder = path.resolve(), Path(sheets).resolve()
        except (OSError, RuntimeError):
            real = folder = None
        if real is not None and (real == folder or folder in real.parents):
            raise ToolError(f"{rel} 是助手自己的对图单，不能发给别人。")
    try:
        size = path.stat().st_size
        data = path.read_bytes() if 0 < size <= MAX_FILE_BYTES else None
    except OSError:
        data = None
    if not data:
        raise ToolError(f"{rel} 是空的、读不了，或者超过 {MAX_FILE_BYTES // 1024 // 1024} MB：不能发。")
    return {"path": rel, "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}


def target_refusal(error):
    """Only trust the protocol code. The rest could contain private or hostile OCR text."""
    code, _, detail = re.sub(r"^sent_so_far=\d+/\d+; ", "", error or "").partition(":")
    if code == "AMBIGUOUS_NAME":
        return PRIVATE_BLOCKS.get(detail.strip(), REASONS[code])
    if code in ("UNVERIFIED_TITLE", "WRONG_CHAT", "NOT_A_GROUP", "NAMESAKE", "UNKNOWN_NAME"):
        return REASONS[code]
    return ""


def blocked_delivery(name, reason, partial):
    if partial:
        return f"发给{framed(name)}的后续内容已拦截（{reason}）。已有部分发出，请核对微信，勿重发。"
    if reason == REASONS["AMBIGUOUS_NAME"] or reason in PRIVATE_BLOCKS.values():
        return f"发给{framed(name)}前已拦截（{reason}），未发任何文字或附件。私聊不按备注搜索，请核对后手动发。"
    return f"发给{framed(name)}前已拦截（{reason}），未发任何文字或附件。请先在微信设唯一备注或手动发。"


def _reason(error: str) -> str:
    found = _TOKEN.match(error or "")
    return REASONS.get(found.group(1), "") if found else ""


def _why(error: str) -> Tuple[str, str]:
    """``(for the operator, for the model)``: the bot's reason as a Chinese sentence.  An error text of the bot that is not one
    of its known codes is shown to the operator only when it is Chinese, and never to the model (it is not ours to vouch for)."""
    known = _reason(error)
    other = plain(error)[:80]
    return known or (other if re.search("[\u4e00-\u9fff]", other) else "") or "机器人没说清为什么", known or "没说清为什么"


NO_NAME_WORDS = ("", "（没有名字）", "(没有名字)", "（没有群名）", "(没有群名)", "（空）")


def nameless(name: Any) -> bool:
    """Is this what a chat WITHOUT a name of its own is shown as (empty, a placeholder, or a raw ``…@chatroom`` id)?  Such a
    chat is known by its ref alone: a send goes by the ref, and its getting a name later is no rename to be afraid of (the
    ref cannot point at another chat: the bot refuses a ref that changed, ``chat_changed``)."""
    text = " ".join(str(name or "").split())
    return text in NO_NAME_WORDS or text.endswith("@chatroom")


def files_key(payload: dict) -> List[Tuple[str, str]]:
    """The files of a send as ``duplicate`` compares them: ``(path, sha256)`` of each, sorted."""
    files = payload.get("files") if isinstance(payload, dict) else None
    return sorted((str(f.get("path") or ""), str(f.get("sha256") or "")) for f in (files or []) if isinstance(f, dict))


def confirmed_rename(relay, ref, old_kind, chat):
    """A changed display name alone is insufficient. Re-read the exact group and latest system rename."""
    if old_kind != "group" or chat.get("kind") != "group" or chat.get("ref") != ref or not chat.get("name"):
        return False
    try:
        page = relay.chat(ref, 30)
        current = page["chat"]
        if any(current.get(k) != chat.get(k) for k in ("ref", "kind", "name")):
            return False
        for line in reversed(page["lines"]):
            if line.get("kind") != "system":
                continue
            words = str(line.get("text") or "").strip()
            if re.search("修改.*群.*名|群.*名.*改", words):
                return bool(re.fullmatch(r'.*?(?:修改了?群(?:聊)?名(?:称)?为|将群(?:聊)?名(?:称)?修改为)\s*[“「"]'
                                         + re.escape(chat["name"]) + r'[”」"]。?', words))
    except (RelayError, KeyError, TypeError, AttributeError):
        pass
    return False

def catalogue_review(ctx, payload: dict) -> bool:
    """按本轮原话或当前私聊已核实的百应关联选平台，发送文案不能给自己授权。"""
    files = payload.get("files") or []
    if len(files) != 1:
        return any(is_huopan(f["path"]) for f in files)
    path = files[0]["path"]
    platform = top30_platform(path)
    if not platform and not is_category_chart(path):
        return is_huopan(path)
    request = ctx.shared_request if ctx.by in ("", "operator") else ""
    if ctx.by == "look" and ctx.focus == payload["ref"]:
        request = ctx.focus_request
    if not platform:
        if is_catalogue_request(request):
            raise ToolError("本轮要的是当季货盘，请只附一张对应平台的 TOP30 图，不能用分类图代替。")
        return True
    wanted = requested_platform(request)
    if wanted and wanted != platform:
        raise ToolError(f"货盘与本轮指定的平台不一致，请只附 {top30_path(wanted)}。")
    if ctx.by == "look" and ctx.focus == payload["ref"] and ctx.friend_buyin:
        if conflicting_platforms(request) or (wanted and wanted != "dy"):
            return True
        if platform != "dy":
            raise ToolError(f"已核实本私聊的百应关联，请只附 {top30_path('dy')}。")
        wanted = "dy"
    return not wanted or conflicting_platforms(" ".join(payload["messages"]))


def huopan_problem(settings, payload: dict) -> str:
    """预览、批准、定时到点共用。只拒绝错版，不能替换已审批的附件。"""
    files = payload.get("files") or []
    if not any(is_huopan(f["path"]) for f in files):
        return ""
    single = files[0]["path"] if len(files) == 1 else ""
    if is_category_chart(single):
        return ""
    platform = top30_platform(single)
    if platform:
        words = " ".join(payload["messages"])
        stated = requested_platform(words)
        if stated and stated != platform:
            return f"货盘与发送文案的平台不一致，请核对后只附 {top30_path(stated)}。"
        if re.search(r"Excel|表格|分类图|TOP\s*12", words, re.I):
            return "当季货盘只附一张 TOP30 图，请核对文案中提及的其他附件。"
        return ""
    assets = assets_of(settings)
    if assets and any((assets / Path(top30_path(p)).relative_to("assets")).is_file() for p in ("dy", "xhs", "tb")):
        return "当季货盘只附对应平台的一张 TOP30 图片，不要夹带其他版本、表格或其他附件。"
    return ""


class SendKind(Kind):
    name = "send"
    names_others = True

    def __init__(self, settings, relay: Any = None, schedule: Any = None) -> None:
        """``schedule``: the ``scheduler.Scheduler`` a send for a later time (payload ``deliver_at``) is written to when it
        is approved (None: one over this settings' ``agent.db``, made when first needed)."""
        super().__init__(settings)
        self._relay = relay
        self._schedule = schedule

    def schedule(self) -> Any:
        if self._schedule is None:
            self._schedule = scheduler.Scheduler(self.s)
        return self._schedule

    def relay(self) -> Relay:
        if self._relay is None:
            self._relay = Relay(self.s)
        return self._relay

    def make_key(self, item: dict) -> str:
        return uuid.uuid4().hex                          # the send ids are ``<key>-<n>``: new for every approval

    def duplicate(self, payload: dict, others: List[dict], now: float) -> str:
        """The same words WITH THE SAME FILES to the same chat are already on a card (or went a moment ago): a sentence, else
        ``""``.  The files are compared by path and content (P11: the same words with a picture added or changed are new)."""
        for o in others:
            their = o["payload"]
            if their.get("ref") != payload.get("ref") or their.get("messages") != payload.get("messages") \
                    or their.get("deliver_at") != payload.get("deliver_at") or files_key(their) != files_key(payload):
                continue
            at = f"确认卡 #{o['bundle']} 第 {o['n']} 项"
            if o["state"] == "done" and payload.get("deliver_at"):
                if float(payload["deliver_at"]) > now:
                    return f"同样的定时已经排好了（{at}）：不用再提议一次。"
                continue
            if o["state"] == "done":
                if now - float(o["updated_at"]) <= DUPLICATE_DONE_SEC:
                    return f"这些话半小时内刚发过（{at}）：不用再提议一次。"
                continue
            return f"同样的话已经在{at}上了（{state_name(o['state'])}）：不用再提议一次，等店主回。"
        return ""

    def title(self, payload: dict) -> str:
        name = framed(payload.get("name") or "")
        what = f"定时发微信（{scheduler.fmt_when(payload['deliver_at'])}）" if payload.get("deliver_at") else "发微信"
        return f"{what} · 群{name}" if payload.get("chat_kind") == "group" else f"{what} · {name}私聊"

    def targets(self, payload: dict, run: Any) -> List[str]:
        words = hashlib.sha256("\n".join(payload["messages"]).encode("utf-8")).hexdigest()[:16]
        later = f"|@{int(float(payload['deliver_at']))}" if payload.get("deliver_at") else ""
        return [f"wechat|{payload['ref']}|{words}{later}"]

    # ── the chat as it is now ──
    def look(self, payload: dict, same_name: bool = True) -> Tuple[dict, str, str]:
        """``(chat, dead, down)``: the chat the ref names now; ``dead`` a sentence when this can never be sent (the chat is
        gone, is the operator's own, or has another name than on the card); ``down`` when it only cannot be sent now."""
        relay, ref = self.relay(), payload["ref"]
        try:
            health = relay.health()
        except RelayError as e:
            return {}, "", ("机器人现在联系不上" if e.status == 0 else f"机器人现在联系不上：{e}")
        if "agent_send:1" not in (health.get("features") or []):
            return {}, "", "机器人那边没有打开发送门（AGENT_SEND）：现在发不了。"
        try:
            chat = relay.resolve(ref)
        except RelayError as e:
            if e.status in (403, 404):
                return {}, f"这个聊天找不到了，或者机器人不让发到那里：{e}", ""
            return {}, "", f"现在查不了这个聊天：{e}"
        name, kind = str(chat.get("name") or ""), "group" if chat.get("kind") == "group" else "private"
        if ref == str((health.get("agent") or {}).get("admin_ref") or ""):
            return {"name": name, "kind": kind}, OWN_CHAT, ""
        old = payload.get("name")
        if payload.get("chat_kind") and payload["chat_kind"] != kind:
            return {}, "聊天类型已变，请核对后重新提议。", ""
        if same_name and old is not None and old != name and not nameless(old) and not confirmed_rename(
                relay, ref, payload.get("chat_kind"), chat):
            return {"name": name, "kind": kind}, f"这个聊天改名了：提议的时候叫{framed(old)}，现在叫{framed(name)}，不发了（怕是换了别的聊天）。", ""
        return {"name": name, "kind": kind}, "", ""

    def _entry(self, rel: str) -> dict:
        return file_entry(Path(self.s.workspace), rel, sheets_of(self.s), assets=assets_of(self.s))

    def _file(self, rel: str) -> Path:
        return attach_path(Path(self.s.workspace), assets_of(self.s), rel)

    def verify(self, payload: dict) -> str:
        for f in payload.get("files") or []:
            try:
                entry = self._entry(f["path"])
            except ToolError:
                return f"文件 {f['path']} 不见了，或者不能发了"
            if entry["sha256"] != f["sha256"]:
                return f"文件 {f['path']} 在提议以后被改过"
        if payload.get("deliver_at") and float(payload["deliver_at"]) <= scheduler.wall():
            return f"定的时间（{scheduler.fmt_when(payload['deliver_at'])}）已经过了"
        return huopan_problem(self.s, payload) or cooperation.check_reply(self.s, payload) or self.look(payload)[1]

    def guard(self, item: dict) -> str:
        _, dead, down = self.look(item["payload"])
        return down or dead or cooperation.check_reply(self.s, item["payload"])

    def preview(self, payload: dict, held: Any = None) -> Preview:
        problem = huopan_problem(self.s, payload)
        if problem:
            return Preview(False, problems=[problem])
        chat, dead, down = self.look(payload, same_name=False)
        if dead or down:
            return Preview(False, problems=[dead or down], retry=down if not dead else "")
        name, group = chat["name"], chat["kind"] == "group"
        msgs, files = payload["messages"], payload.get("files") or []
        where = f"群{framed(name)}" if group else f"{framed(name)}的私聊"
        later = payload.get("deliver_at")
        compact = compact_cards(self.s)                    # (P12: the title says where; what is sent is said once)
        if compact:
            lines = [f"将在 {scheduler.fmt_when(later)} 自动发到 {where}"] if later else []
        else:
            lines = [f"将在 {scheduler.fmt_when(later)} 自动发到 {where}" if later else f"发到：{where}"] + (["群里的人都看得到"] if group else [])
        if later and scheduler.in_quiet_hours(float(later), autonomy_of(self.s)["quiet_hours"]):
            lines.append("注意：这个时间在静默时段里；你批准了就照这个时间发（静默只拦程序自己要发的）")
        if compact:
            lines += [(f"内容：{m}" if len(msgs) == 1 else f"内容 {i}/{len(msgs)}：{m}") for i, m in enumerate(msgs, 1) if m]
        else:
            lines += [f"第 {i} 条（共 {len(msgs)} 条）：{m}" for i, m in enumerate(msgs, 1) if m]
        images = [f["path"] for f in files]
        if files:
            lines.append("附件：" + "、".join(Path(f["path"]).name for f in files))
            inside, problems, pictures = self._inside(files, compact)
            if problems:
                return Preview(False, problems=problems)
            lines += inside
            images += pictures
        if compact:
            if later:
                lines.append("批准一次，到点自动发；到点前撤回回「取消定时 编号」（编号批准后告诉你）")
        else:
            lines.append("批准一次，到点自动发，不再问；到点以前要撤回就回「取消定时 编号」（编号批准以后告诉你）。要发的就是上面的字，一个字不改。"
                         if later else "发出去就收不回来；要发的就是上面的字，一个字不改。")
        own = own_phones(self.s)                           # (the shop's own public numbers are shown whole: he checks them)
        return Preview(True, [safe(x, keep=own) for x in lines], None, payload={"name": name, "chat_kind": chat["kind"]},
                       images=list(dict.fromkeys(images)))

    def _inside(self, files: List[dict], compact: bool = False) -> Tuple[List[str], List[str], List[str]]:
        """``(card lines, problems, pictures)`` on what is INSIDE the attached office files: a copy a fill tool made has its record
        (``changes.py``: where it came from, the writes, the pictures put in), listed on the card; an office-type file without a
        record that matches its bytes is said to be unlistable.  A picture of the record that is not the one put in any more (the
        file at that path changed since) is a refusal: the card would show another picture than the one inside."""
        out: List[str] = []
        problems: List[str] = []
        pictures: List[str] = []
        office = [f for f in files if changes.office_type(f["path"])]
        for f in office:
            if f["path"].replace("\\", "/").startswith("assets/"):
                if Path(f["path"]).suffix.lower() == ".pdf":
                    out.append("店铺 PDF 不是填表工具做出来的，内容请在发送前打开核对。")
                continue
            name = Path(f["path"]).name
            try:
                real = self._file(f["path"])
            except ToolError:
                continue                                            # (verify says what is wrong with it)
            if len(office) > 1:
                out.append(f"关于 {name}：")
            state, record = changes.check(real)
            if state != "ok":
                out.append(changes.NO_RECORD)
                continue
            out += changes.card_lines(record, compact)
            for pic in record.get("pictures") or []:
                pic_path = str(pic.get("path") or "")
                try:
                    if pic_path.startswith("assets/"):
                        where = attach_path(Path(self.s.workspace), assets_of(self.s), pic_path)
                    else:
                        where = (Path(self.s.workspace).resolve() / pic_path).resolve()
                        where.relative_to(Path(self.s.workspace).resolve())
                    same = changes.sha256_of(where) == pic.get("sha256")
                except (OSError, ValueError, RuntimeError, ToolError):
                    same = False
                if not same:
                    problems.append(f"{name} 里放的图 {pic.get('path')} 已经不是填表的时候那一张了（换过或者删了）：卡上没法给店主看里面的图，重新做一份。")
                else:
                    pictures.append(pic_path)
        return out, problems, pictures

    # ── the execution ──
    def execute(self, item: dict, key: str, say: Callable, held: Any) -> Outcome:
        p = item["payload"]
        msgs, files = p["messages"], p.get("files") or []
        if p.get("deliver_at"):
            return self._put_on_schedule(item, msgs, files)
        relay = self.relay()
        went, status, error, uploads = 0, "sent", "", []
        try:
            for f in files:                                # (each file's bytes are read once and hashed as they go up: before any word is typed)
                uploads.append(relay.upload(self._file(f["path"]), f["sha256"]))
        except (RelayError, ToolError) as e:               # (nothing was typed: it did not go)
            status, error = "failed", str(e)
        else:
            for i, text in enumerate(msgs, 1):
                say(f"正在发第 {i} 条（共 {len(msgs)} 条）…")
                try:
                    status, error = relay.deliver(f"{key}-{i}", p["ref"], text, [], DELIVER_WAIT_SEC,
                                                  uploads=uploads if i == len(msgs) else [])
                except RelayError as e:                     # (nothing was handed over: it did not go)
                    status, error = "failed", str(e)
                if status != "sent":
                    break
                went += 1
        record = {"sent": went, "total": len(msgs), "status": status}
        if went == len(msgs):
            more = f"，带 {len(files)} 个文件" if files else ""
            return Outcome("done", [f"已发出去：{went} 条{more}。"], "已发出去", record, "已发出去")
        refused = target_refusal(error)
        if refused and status in ("failed", "partial"):
            partial = bool(went or status == "partial")
            record["target_refused"] = True
            if refused in PRIVATE_BLOCKS.values():
                record["contact_blocked"] = True
            line = blocked_delivery(p.get("name", ""), refused, partial)
            if partial:
                line += f"核实后回「已处理 {item['bundle']} 的 {item['n']}」。"
            return Outcome("unknown" if partial else "failed", [line],
                           "已拦截后续发送，部分已发，勿重发" if partial else "发前已拦截，未发任何内容，不自动重试",
                           record, line)
        why, said_why = _why(error)
        definite = status in ("failed", "expired")
        if went == 0 and definite:
            if (p.get("chat_kind") == "group" and nameless(p.get("name"))
                    and _reason(error) == REASONS["GROUP_NO_NAME"] and not p.get("resumed_from")):
                record["wait_name"] = True
            return Outcome("failed", [f"没有发出去，什么都没发：{why}。"], "没发出去，什么都没发", record, "没发出去")
        state = f"没有发出去（{why}）" if definite else f"不确定（{UNSURE.get(status, '状态不明')}）"
        said = (f"发出去了 {went} 条，" if went else "") + f"第 {went + 1} 条" + state
        note = (f"发出去了 {went} 条，" if went else "") + f"第 {went + 1} 条" + (
            f"没有发出去（{said_why}）" if definite else f"不确定（{UNSURE.get(status, '状态不明')}）")
        return Outcome("unknown", [f"{said}：先到微信里看一眼，别重发同样的话；看过了回「已处理 {item['bundle']} 的 {item['n']}」。"],
                       f"{note}：不要再提同样的事，等店主核对", record, said)

    def _put_on_schedule(self, item: dict, msgs: List[str], files: List[dict]) -> Outcome:
        """The approval of a send for a later time: nothing is typed now.  The words, the files (path and hash, as approved) and
        the time go into ``scheduled_sends``; the WeChat door's poller sends them when the time has come and tells the operator."""
        p = item["payload"]
        at = float(p["deliver_at"])
        if at <= scheduler.wall():
            return Outcome("failed", ["没有排上：定的时间已经过了，什么都没发。"], "没排上：定的时间已经过了", {}, "定的时间已经过了")
        where = f"群{framed(p.get('name') or '')}" if p.get("chat_kind") == "group" else f"{framed(p.get('name') or '')}的私聊"
        row = self.schedule().add(scheduler.OPERATOR_SCHEDULE, p["ref"], str(p.get("name") or ""), msgs, files, at,
                                  delegation=item.get("delegation", ""),
                                  bundle=int(item.get("bundle") or 0), chat_kind=str(p.get("chat_kind") or "private"))
        when = scheduler.fmt_when(at)
        return Outcome("done", [f"已排好定时 #{row}：{when} 自动发到{where}（现在还没发）。到点以前要撤回就回「取消定时 {row}」。"],
                       f"已排好定时 #{row}，{when} 自动发（现在还没有发出去，别跟她说已经发了）", {"scheduled": row, "deliver_at": at},
                       f"已排好定时 #{row}")
