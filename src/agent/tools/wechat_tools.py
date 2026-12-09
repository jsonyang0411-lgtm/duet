"""The WeChat door's two tools: ``propose_wechat_send`` (WRITE: a reply into a chat, proposed, never sent by the tool) and
``notify_operator`` (LOCAL: a line for the operator, queued for the door to deliver; it can only reach the operator).

The tool never touches the send door or the relay's ``send``: it previews through ``SendKind.preview`` (read-only: the
chat's current name, the operator's own chat refused) and files the proposal with ``ctx.proposals.propose``.  The words go
out only when the operator answers 「执行 N」, read by code.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, List

from .. import proposals as P
from ..base import LOCAL, WRITE, Ctx, Registry, Tool, ToolError, ToolResult
from ..sendkind import ATTACH_TYPES, MAX_FILES, SendKind, clean_text, file_entry, sheets_of, split_messages
from ..words import looks_like_card
from . import write_tools as W

_REF = re.compile(r"^[0-9a-f]{12}$")
NOTE_MAX = 4000
OTHER_CHAT = "注意：这次看的是另一个聊天，这条要发到的不是它"


def _files(ctx: Ctx, value: Any, to_creator: bool = True) -> List[dict]:
    if value in (None, ""):
        return []
    if not isinstance(value, list) or len(value) > MAX_FILES or not all(isinstance(v, str) for v in value):
        raise ToolError(f"files 写工作目录里的文件（最多 {MAX_FILES} 个）。")
    sheets = sheets_of(ctx.settings) if to_creator else None
    return [file_entry(Path(ctx.workspace), W._inside(ctx, v), sheets, to_creator) for v in dict.fromkeys(value)]


def _send(settings, ctx: Ctx, args: dict) -> ToolResult:
    W._need(ctx)
    W._only(args, ("chat", "text", "files"))
    ref = str(args.get("chat") or "").strip().lower()
    if not _REF.match(ref):
        raise ToolError("chat 写聊天的 ref（chat_list 给的那 12 位，或者这一轮开头给你的）。")
    messages, files = split_messages(clean_text(args.get("text") if args.get("text") is not None else "")), _files(ctx, args.get("files"))
    if not messages and not files:
        raise ToolError("没有要发的内容：text 和 files 至少写一样。")
    payload = {"ref": ref, "messages": messages or [""], "files": files}
    kind = SendKind(settings)
    pv = P.preview_now(kind, payload)
    if not pv.ok:
        raise ToolError(P.refusal(pv), untrusted=True)          # (the refusal may quote a chat's name)
    payload = {**payload, **pv.payload}
    lines = ([OTHER_CHAT] if ctx.focus and ctx.focus != ref else []) + pv.lines          # (a look at one chat proposed into another)
    return ToolResult(ctx.proposals.propose(ctx, kind.name, kind.title(payload), lines, payload, run=None, images=pv.images))


def _notify(ctx: Ctx, args: dict) -> ToolResult:
    W._only(args, ("text", "files"))
    text = args.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ToolError("text 要写，是要告诉店主的话。")
    if len(text) > NOTE_MAX:
        raise ToolError(f"太长了（最多 {NOTE_MAX} 个字）：只写他要定的那件事。")
    if looks_like_card(text):
        raise ToolError("别在话里写「确认卡」，也别写「执行 编号」「取消 编号」「#编号」这样的话：确认卡由程序自己列在你的话前面，批准只看那张卡，"
                        "店主看着卡片自己回。")
    if ctx.notify is None:
        raise ToolError("这一次没有通到店主的地方：把话写在最后的回答里。")
    files = [str(Path(ctx.workspace).resolve() / f["path"]) for f in _files(ctx, args.get("files"), to_creator=False)]
    ctx.notify(text.strip(), files)
    return ToolResult("已经交给程序，会发到店主的微信里。店主的回答不会回到这一轮：这一条要自己说得清楚（哪个聊天、哪位达人、要他定什么）；"
                      "你接着做别的事。")


def register(registry: Registry, settings) -> None:
    registry.add(Tool(
        "propose_wechat_send",
        "为店主列一张「往微信聊天里发话」的确认卡。chat 写聊天的 ref（chat_list 给的，或者这一轮开头给你的）；text 是要发的话，"
        "会原样一个字一个字打出去：不能有花括号占位符、〈手机N〉、手机号，最多 1500 字；按空行分成最多两条发（话越短越好，写法看「话术」那张卡）；"
        "files 是工作目录里要一起发的文件（最多 9 个，每个 20 MB 内，只能是 png jpg jpeg gif webp pdf xlsx xls docx pptx zip；"
        "不能是 对图单/ 寄样单/ 填表/ 里的东西；要说的话写在 text 里）。预览会查聊天现在叫什么、是群还是私聊；"
        "店主自己的聊天不能提议（跟店主说话直接在回答里说）。只是预览：现在什么都没有发，要等店主自己回「执行 <编号>」。你不能替他回，也别说已经发了。",
        {"type": "object", "properties": {
            "chat": {"type": "string", "description": "聊天的 ref（12 位十六进制）"},
            "text": {"type": "string", "description": "要发的话，原样发；空行把它分成两条"},
            "files": {"type": "array", "maxItems": MAX_FILES, "items": {"type": "string"}, "description": "工作目录里的文件，跟在最后一条后面发"}},
         "required": ["chat", "text"], "additionalProperties": False},
        WRITE, lambda ctx, args: _send(settings, ctx, args)))
    registry.add(Tool(
        "notify_operator",
        "给店主发一条消息（在他自己的微信里），用在只有他能答的问题，或者看着不对劲的事。text 要自己说得清楚（哪个聊天、哪位达人、要他定什么），"
        "因为他的回答不会回到你这一轮；files 是工作目录里要给他看的图。没事别打扰他：达人说「好的」「收到」不用告诉他。",
        {"type": "object", "properties": {"text": {"type": "string"}, "files": {"type": "array", "maxItems": MAX_FILES, "items": {"type": "string"}}},
         "required": ["text"], "additionalProperties": False},
        LOCAL, _notify))
