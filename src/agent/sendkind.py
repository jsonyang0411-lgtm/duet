"""Kind ``send``: a text (and files) typed into a WeChat chat through the bot's send door.

Like every kind it only runs from ``Proposals.operator_line`` on the operator's own 「执行 N」.  The tool
(``tools/wechat_tools.py``) checks the words and the files and previews through ``SendKind.preview``; what is typed is
what the card showed, one message at a time (at most two: the owner's rule is short replies).

Every message is one ``Relay.deliver`` with its own ``send_id`` (``<approval key>-<n>``): the bot never sends one id
twice, so a retry cannot double a message.  A message that went is never taken back and a chat of another name than
the one on the card is never written to.
"""

from __future__ import annotations

import hashlib
import re
import uuid
from pathlib import Path
from typing import Any, Callable, List, Tuple

from .base import ToolError
from .kinds import Kind, Outcome, Preview, plain, safe
from .wechat import Relay, RelayError

MAX_CHARS, MAX_MESSAGES, MAX_FILES, MAX_FILE_BYTES = 1500, 2, 9, 20 * 1024 * 1024
DELIVER_WAIT_SEC = 90.0                 # one message, from handing it over to its end
NOT_FOR_OTHERS = ("寄样单", "填表")        # order files hold her address, plan files a sheet's cells: never sent to anybody
OWN_CHAT = "这是店主自己的聊天：跟店主说话直接在回答里说，不用提议发送。"
_CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f-\x9f؜‎‏  ‪-‮⁦-⁩]")
_BRACES = re.compile(r"[{}｛｝]")
_MASKED = re.compile(r"〈(?:手机|证件)[0-9０-９]*〉")
_PHONE = re.compile(r"(?<![0-9])1[3-9][0-9]{9}(?![0-9])")
_BETWEEN = re.compile(r"(?<=[0-9])[ \-－·.](?=[0-9])")
_BLANK = re.compile(r"\n\s*\n")
_TOKEN = re.compile(r"^(?:sent_so_far=\d+/\d+; )?([A-Za-z_]+)")
REASONS = {"chat_changed": "这个聊天的 ref 现在指到别的聊天了", "chat_gone": "聊天列表里找不到这个聊天了",
           "not_allowed": "机器人的「读聊天」设置不让发到这个聊天", "ttl_sec": "过了时限没来得及发，已经作废",
           "upload_missing": "附件在机器人那边不见了", "files_unsupported": "这个机器人发不了文件",
           "note_failed": "机器人那边记账没成功，没发", "send_error": "微信那边出错了，可能已经发出去了",
           "not_sent": "微信没有收下", "NAMESAKE": "有两个同名的聊天，机器人不敢选", "GROUP_NO_NAME": "这个群没有群名，找不到它",
           "WRONG_CHAT": "微信打开的不是这个聊天", "NOT_A_GROUP": "这个名字的聊天不是群", "UNKNOWN_NAME": "找不到这个名字的聊天",
           "bookkeeping_failed": "机器人那边记账出了错，可能已经发出去了", "restart": "机器人重启了，不知道发出去没有"}
UNSURE = {"indeterminate": "微信那边可能已经发出去了", "partial": "只发出去了一部分（话和文件各一半）",
          "queued": "机器人还没来得及发，也可能还在发", "sending": "机器人还没来得及发，也可能还在发",
          "unknown": "连不上机器人，不知道它收到没有"}


def clean_text(value: Any) -> str:
    """The words as they will be typed, or ``ToolError`` saying what is wrong with them."""
    if not isinstance(value, str):
        raise ToolError("text 要是一段文字（只发文件时写空字符串）。")
    text = value.replace("\r\n", "\n").strip()
    if _CONTROL.search(text):
        raise ToolError("要发的话里有控制字符（换行以外）：不收。")
    if _BRACES.search(text):
        raise ToolError("要发的话里有花括号：像是没填的占位符（{…}），发出去就是原样的字。写成最后要发的话。")
    if _MASKED.search(text):
        raise ToolError("要发的话里有〈手机N〉〈证件N〉这样的占位符：它是给你读聊天时看的，不是要发的字，也别把号码写进给达人的话。")
    if _PHONE.search(_BETWEEN.sub("", text)):
        raise ToolError("要发的话里有手机号：卡片上会打码，店主看不全，不发。要给她号码请让店主自己发。")
    if len(text) > MAX_CHARS:
        raise ToolError(f"要发的话有 {len(text)} 个字，最多 {MAX_CHARS}：分短一点（一两句就够）。")
    return text


def split_messages(text: str) -> List[str]:
    """At most two messages, cut at blank lines; more parts than that: the first, and the rest joined into the second."""
    parts = [p.strip() for p in _BLANK.split(text) if p.strip()]
    return parts if len(parts) <= MAX_MESSAGES else [parts[0], "\n\n".join(parts[1:])]


def file_entry(workspace: Path, rel: str) -> dict:
    """A file of the work folder as the proposal keeps it (path, hash, size); ``ToolError`` when it must not be sent."""
    path = Path(workspace) / rel
    if rel.split("/")[0] in NOT_FOR_OTHERS or path.name.startswith("."):
        raise ToolError(f"{rel} 是单子文件（里面有收件人的地址或表格的内容），不能发给别人。")
    try:
        size = path.stat().st_size
        data = path.read_bytes() if 0 < size <= MAX_FILE_BYTES else None
    except OSError:
        data = None
    if not data:
        raise ToolError(f"{rel} 是空的、读不了，或者超过 {MAX_FILE_BYTES // 1024 // 1024} MB：不能发。")
    return {"path": rel, "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}


def _reason(error: str) -> str:
    found = _TOKEN.match(error or "")
    return REASONS.get(found.group(1), "") if found else ""


class SendKind(Kind):
    name = "send"

    def __init__(self, settings, relay: Any = None) -> None:
        super().__init__(settings)
        self._relay = relay

    def relay(self) -> Relay:
        if self._relay is None:
            self._relay = Relay(self.s)
        return self._relay

    def make_key(self, item: dict) -> str:
        return uuid.uuid4().hex                          # the send ids are ``<key>-<n>``: new for every approval

    def title(self, payload: dict) -> str:
        name = plain(payload.get("name") or "")[:20]
        return f"发微信 · 群「{name}」" if payload.get("chat_kind") == "group" else f"发微信 · 「{name}」私聊"

    def targets(self, payload: dict, run: Any) -> List[str]:
        words = hashlib.sha256("\n".join(payload["messages"]).encode("utf-8")).hexdigest()[:16]
        return [f"wechat|{payload['ref']}|{words}"]

    # ── the chat as it is now ──
    def look(self, payload: dict, same_name: bool = True) -> Tuple[dict, str, str]:
        """``(chat, dead, down)``: the chat the ref names now; ``dead`` a sentence when this can never be sent (the chat is
        gone, is the operator's own, or has another name than on the card); ``down`` when it only cannot be sent now."""
        relay, ref = self.relay(), payload["ref"]
        try:
            health = relay.health()
        except RelayError as e:
            return {}, "", f"机器人现在联系不上：{e}"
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
        if same_name and old is not None and old != name:
            return {"name": name, "kind": kind}, f"这个聊天改名了：提议的时候叫「{old}」，现在叫「{name}」，不发了（怕是换了别的聊天）。", ""
        return {"name": name, "kind": kind}, "", ""

    def verify(self, payload: dict) -> str:
        for f in payload.get("files") or []:
            try:
                entry = file_entry(Path(self.s.workspace), f["path"])
            except ToolError:
                return f"文件 {f['path']} 不见了，或者不能发了"
            if entry["sha256"] != f["sha256"]:
                return f"文件 {f['path']} 在提议以后被改过"
        return self.look(payload)[1]

    def guard(self, item: dict) -> str:
        _, dead, down = self.look(item["payload"])
        return down or dead

    def preview(self, payload: dict, held: Any = None) -> Preview:
        chat, dead, down = self.look(payload, same_name=False)
        if dead or down:
            return Preview(False, problems=[dead or down])
        name, group = chat["name"], chat["kind"] == "group"
        msgs, files = payload["messages"], payload.get("files") or []
        lines = [f"发到：群「{name}」" if group else f"发到：「{name}」的私聊"] + (["群里的人都看得到"] if group else [])
        lines += [f"第 {i} 条（共 {len(msgs)} 条）：{m}" for i, m in enumerate(msgs, 1) if m]
        if files:
            lines.append("附件：" + "、".join(Path(f["path"]).name for f in files))
        lines.append("发出去就收不回来；要发的就是上面的字，一个字不改。")
        return Preview(True, [safe(x) for x in lines], None, payload={"name": name, "chat_kind": chat["kind"]},
                       images=[f["path"] for f in files])

    # ── the execution ──
    def execute(self, item: dict, key: str, say: Callable, held: Any) -> Outcome:
        p, relay = item["payload"], self.relay()
        msgs, files = p["messages"], [str(Path(self.s.workspace) / f["path"]) for f in p.get("files") or []]
        went, status, error = 0, "sent", ""
        for i, text in enumerate(msgs, 1):
            say(f"正在发第 {i} 条（共 {len(msgs)} 条）…")
            try:
                status, error = relay.deliver(f"{key}-{i}", p["ref"], text, files if i == len(msgs) else [], DELIVER_WAIT_SEC)
            except RelayError as e:                     # (nothing was handed over: it did not go)
                status, error = "failed", str(e)
            if status != "sent":
                break
            went += 1
        record = {"sent": went, "total": len(msgs), "status": status}
        if went == len(msgs):
            more = f"，带 {len(files)} 个文件" if files else ""
            return Outcome("done", [f"已发出去：{went} 条{more}。"], "已发出去", record, "已发出去")
        why = _reason(error) or plain(error)[:80]
        definite = status in ("failed", "expired")
        if went == 0 and definite:
            return Outcome("failed", [f"没有发出去，什么都没发：{why or '机器人没说为什么'}。"], "没发出去，什么都没发", record,
                           "没发出去")
        said = (f"发出去了 {went} 条，" if went else "") + f"第 {went + 1} 条" + (
            f"没有发出去（{why}）" if definite else f"不确定（{UNSURE.get(status, status)}）")
        return Outcome("unknown", [f"{said}：先到微信里看一眼，别重发同样的话；看过了回「已处理 {item['bundle']} 的 {item['n']}」。"],
                       f"{said}：不要再提同样的事，等店主核对", record, said)
