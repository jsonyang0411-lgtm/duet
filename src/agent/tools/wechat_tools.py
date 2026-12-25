"""The WeChat door's tools: ``propose_wechat_send`` (WRITE: a reply into a chat, proposed, never sent by the tool),
``propose_scheduled_send`` (WRITE: the same for a LATER time: approved once, written to the schedule, sent by the door when due),
``notify_operator`` (LOCAL: a line for the operator, queued for the door to deliver; it can only reach the operator) and
``chat_scope`` (LOCAL: says whether the door should look at a chat at all: queued like a notice, applied by the door after
the look; the terminal door only prints it).

The tool never touches the send door or the relay's ``send``: it previews through ``SendKind.preview`` (read-only: the
chat's current name, the operator's own chat refused) and files the proposal with ``ctx.proposals.propose``.  The words go
out only when the operator answers 「执行 N」, read by code.
"""

from __future__ import annotations

import re
import tempfile
from pathlib import Path
from typing import Any, List

from .. import cooperation, critic, wechat
from .. import proposals as P
from .. import scheduler
from ..base import LOCAL, READ, WRITE, Ctx, Registry, Tool, ToolError, ToolResult
from ..dossier import chat_belongs_to_account, is_linked
from ..sendkind import (MAX_CHARS, MAX_FILE_BYTES, MAX_FILES, MAX_MESSAGES, SendKind, assets_of, clean_text, file_entry, sheets_of,
                        split_messages)
from ..settings import own_phones, return_address_of
from ..words import internal_file, looks_like_card, public_courier, without_paths
from . import write_tools as W
from .local_tools import IMAGE_EXTS

_REF = re.compile(r"^[0-9a-f]{12}$")
NOTE_MAX = 4000
WHY_MAX = 60
SCOPES = ("ours", "ignore")
NOTIFY_LEVELS = ("info", "need_decision")
OTHER_CHAT = "注意：这次看的是另一个聊天，这条要发到的不是它"
LINKED = "这个聊天连着达人的档案，不能标成不看"
NOT_HERS = "注意：这个聊天没有连在这位达人的档案上"          # (a look for a parcel proposed into a chat the creator's dossier does not link)


def _files(ctx: Ctx, value: Any, to_creator: bool = True) -> List[dict]:
    if value in (None, ""):
        return []
    if not isinstance(value, list) or len(value) > MAX_FILES or not all(isinstance(v, str) for v in value):
        raise ToolError(f"files 写工作目录里的文件（最多 {MAX_FILES} 个）。")
    sheets = sheets_of(ctx.settings) if to_creator else None
    assets = assets_of(ctx.settings)
    out = []
    for v in dict.fromkeys(value):
        parts = [p for p in v.replace("\\", "/").split("/") if p]
        if to_creator and parts and parts[0] == "assets":               # (the shop's own material: not in the work folder, read only)
            out.append(file_entry(Path(ctx.workspace), "/".join(parts), sheets, True, assets))
        else:
            out.append(file_entry(Path(ctx.workspace), W._inside(ctx, v), sheets, to_creator, assets))
    return out


NO_RETURN_ADDRESS = ("这台电脑还没有配店铺的官方退样地址（config.json 的 agent.return_address）：append_return_address 用不了。"
                     "不要自己写地址和电话：照私人卡「退样地址」抄（playbook_read），没有那张卡就告诉店主，请他自己发。")


def _with_return_address(settings, messages: List[str]) -> List[str]:
    """The reply with the shop's official return address after it, as a message of its own (joined to the second one when the
    reply already has two).  The address is the operator's own text in this machine's config.json, typed as it stands: CODE
    puts it there, so a model never retypes a receiver, a street or a phone number (P8.6)."""
    address = return_address_of(settings)
    if not address:
        raise ToolError(NO_RETURN_ADDRESS)
    address = "\n".join(line for line in clean_text(address, own_phones(settings)).split("\n") if line.strip())
    if any(address in m for m in messages):
        return messages                                         # (the reply already has it, word for word)
    if len(messages) < MAX_MESSAGES:
        return messages + [address]
    joined = messages[:-1] + [messages[-1] + "\n" + address]
    if len(joined[-1]) > MAX_CHARS:
        raise ToolError(f"话加上退样地址超过 {MAX_CHARS} 个字了：把话写短一点。")
    return joined


def _send(settings, ctx: Ctx, args: dict) -> ToolResult:
    W._need(ctx)
    W._only(args, ("chat", "text", "files", "auto_ok", "append_return_address"))
    ref = str(args.get("chat") or "").strip().lower()
    if not _REF.match(ref):
        raise ToolError("chat 写聊天的 ref（chat_list 给的那 12 位，或者这一轮开头给你的）。")
    append = args.get("append_return_address")
    if append is not None and not isinstance(append, bool):
        raise ToolError("append_return_address 只能是 true 或 false。")
    messages = split_messages(clean_text(args.get("text") if args.get("text") is not None else "", own_phones(settings)))
    messages = [public_courier(m) for m in messages]
    files = _files(ctx, args.get("files"))
    if append:
        messages = _with_return_address(settings, messages)
    if not messages and not files:
        raise ToolError("没有要发的内容：text 和 files 至少写一样。")
    return _file_send(settings, ctx, {"ref": ref, "messages": messages or [""], "files": files, "auto_ok": args.get("auto_ok") is True})


def _schedule(settings, ctx: Ctx, args: dict) -> ToolResult:
    """A send for a LATER time: the same checks on the words and the files as ``propose_wechat_send``; the time must be at
    least a minute and at most seven days ahead.  Approved once, it is written to the schedule and goes by itself when due."""
    W._need(ctx)
    W._only(args, ("chat", "text", "deliver_at", "files"))
    ref = str(args.get("chat") or "").strip().lower()
    if not _REF.match(ref):
        raise ToolError("chat 写聊天的 ref（chat_list 给的那 12 位，或者这一轮开头给你的）。")
    messages = split_messages(clean_text(args.get("text") if args.get("text") is not None else "", own_phones(settings)))
    messages = [public_courier(m) for m in messages]
    files = _files(ctx, args.get("files"))
    if not messages and not files:
        raise ToolError("没有要发的内容：text 和 files 至少写一样。")
    try:
        at = scheduler.parse_deliver_at(args.get("deliver_at"), scheduler.wall())
    except ValueError as e:
        raise ToolError(str(e)) from None
    return _file_send(settings, ctx, {"ref": ref, "messages": messages or [""], "files": files, "auto_ok": False, "deliver_at": at})


def _file_send(settings, ctx: Ctx, payload: dict) -> ToolResult:
    ref = payload["ref"]
    if ctx.by == "look" and ctx.exchange_reply and ref == ctx.focus:
        if (ctx.exchange_filed or payload["messages"] != [ctx.exchange_reply]
                or payload.get("files") or payload.get("deliver_at")):
            raise ToolError("本轮只提醒她自行重选，不重复提议或承诺多寄。")
        payload["exchange"] = cooperation.reply_token(settings, ref, ctx.exchange_reply)
    elif ctx.by == "look" and ref == ctx.focus and cooperation.is_promise(payload["messages"]):
        problem = cooperation.promise_guard(settings, ref)
        if problem:
            raise ToolError(problem)
        payload["selection_reply"] = True
    if ctx.by == "pipeline":
        payload.update(pipeline=ctx.pipeline, auto_ok=False)
    kind = SendKind(settings)
    pv = P.preview_now(kind, payload)
    if not pv.ok:
        raise ToolError(P.refusal(pv), untrusted=True)          # (the refusal may quote a chat's name)
    payload = {**payload, **pv.payload}
    seen = critic.gate(ctx, payload.get("files") or [], to_creator=True)      # (P13: refuses a fixable file for rework)
    if ctx.by == "ships":
        words = " ".join(payload["messages"])
        numbers = re.findall(r"[A-Za-z0-9-]*[0-9]{5,}[A-Za-z0-9-]*", words)
        payload["verified_waybill"] = bool(ctx.waybills and sorted(numbers) == sorted(ctx.waybills))
    warn_other = bool(ctx.focus and ctx.focus != ref)
    warn_not_hers = bool(ctx.by in ("ships", "sites") and not _hers(settings, ref, ctx.focus_account))
    if ctx.delegated and (warn_other or warn_not_hers or seen.flagged):
        raise ToolError("请先核实收件聊天、达人归属和附件质量，修正后再提议。")
    if warn_other or warn_not_hers or seen.flagged:
        payload["auto_ok"] = False
    lines = ([OTHER_CHAT] if warn_other else []) + ([NOT_HERS] if warn_not_hers else []) + pv.lines + seen.lines
    images = list(dict.fromkeys(list(pv.images) + seen.images))
    return ToolResult(ctx.proposals.propose(ctx, kind.name, kind.title(payload), lines, payload, run=None, images=images))


def _hers(settings, ref: str, account: str) -> bool:
    """Does a dossier link this chat to a creator who has ``account`` (what the ERP said about the parcel)?  A dossier that cannot be
    read, or no account, is "no": the card says so."""
    try:
        return chat_belongs_to_account(Path(settings.agent_home) / "dossiers.db", ref, account)
    except Exception:
        return False


def _notify_files(ctx: Ctx, value: Any) -> List[str]:
    """Files for ``notify_operator`` (to the operator ONLY): workspace files as before, plus comparison-sheet images
    inside ``sheets_of(ctx.settings)`` (e.g. ``assistant.json``'s ``sheets_dir``)."""
    if value in (None, ""):
        return []
    if not isinstance(value, list) or len(value) > MAX_FILES or not all(isinstance(v, str) for v in value):
        raise ToolError(f"files 写工作目录里或对图单文件夹里的文件（最多 {MAX_FILES} 个）。")
    sheets_root = sheets_of(ctx.settings).resolve()
    work_root = Path(ctx.workspace).resolve()
    assets = assets_of(ctx.settings)
    out: List[str] = []
    for v in dict.fromkeys(value):
        if internal_file(v):
            raise ToolError("短清单请直接发精炼文字，多款表请生成 .xlsx 或图片，不能发 .md、.txt 或 .json。")
        cand = Path(v.strip())
        if cand.is_absolute():
            try:
                real = cand.resolve()
                real.relative_to(sheets_root)
            except (OSError, ValueError, RuntimeError):
                real = None
            if real is not None:
                if real.name.startswith(".") or real.suffix.lower() not in IMAGE_EXTS or not real.is_file():
                    raise ToolError(f"{v} 不是能发给店主的对图单图片。")
                size = real.stat().st_size
                if not 0 < size <= MAX_FILE_BYTES:
                    raise ToolError(f"{v} 是空的或者超过 {MAX_FILE_BYTES // 1024 // 1024} MB：不能发。")
                out.append(str(real))
                continue
        entry = file_entry(work_root, W._inside(ctx, v), None, False, assets)
        if internal_file(entry["path"]):
            raise ToolError("请直接发精炼文字，或生成 .xlsx 或图片。")
        out.append(str(work_root / entry["path"]))
    return out


def _notify(ctx: Ctx, args: dict) -> ToolResult:
    W._only(args, ("text", "files", "level"))
    level = args.get("level") if args.get("level") not in (None, "") else "need_decision"
    if ctx.delegated and level == "need_decision" and not args.get("files"):
        raise ToolError("全权托管中，未打扰店主。先用工具核实再决定，缺必要信息向对方追问。异常告警可用 info。")
    if level not in NOTIFY_LEVELS:
        raise ToolError("level 只能写 info（只是告诉他一声进展）或 need_decision（要他拍板；不写就是这个）。")
    text = args.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ToolError("text 要写，是要告诉店主的话。")
    if len(text) > NOTE_MAX:
        raise ToolError(f"太长了（最多 {NOTE_MAX} 个字）：只写他要定的那件事。")
    if ctx.by == "look":
        limit = getattr(ctx.settings, "notice_chars", 150)
        text = re.sub(r"\n(或回[「“]?全对[」”]?)$", r"；\1", text.strip())
        if len(text) > limit or len(text.splitlines()) > 4:
            raise ToolError(f"请重写为最多 4 行、{limit} 字。只写结果、缺什么、一个下一步。不要拆发、复述确认卡或推荐未经核实的操作。")
    if looks_like_card(text):
        raise ToolError("别在话里写「确认卡」，也别写「执行 编号」「取消 编号」「#编号」这样的话：确认卡由程序自己列在你的话前面，批准只看那张卡，"
                        "店主看着卡片自己回。")
    if ctx.notify is None:
        raise ToolError("这一次没有通到店主的地方：把话写在最后的回答里。")
    files = _notify_files(ctx, args.get("files"))
    seen = critic.gate(ctx, critic.files_of(ctx, files), to_creator=False)      # (P13: the operator gets reviewed files too)
    original = without_paths(text.strip())
    text = cooperation.routine_report(ctx, original)
    corrected = text != original
    text += "\n" + "\n".join(seen.lines) if seen.lines else ""
    files = list(dict.fromkeys(files + [str(Path(ctx.workspace).resolve() / r) for r in seen.images]))[:MAX_FILES]
    if level == "info" and not seen.flagged:
        ctx.notify(text, files, "info")          # (a plain report: it holds no automatic work back)
    else:
        ctx.notify(text, files)
    if corrected:
        return ToolResult("未向店主追问合作方式，其他内容和附件如有已排入通知。继续办理，不等答复。" + cooperation.ROUTINE)
    if ctx.by == "operator":
        return ToolResult("已把要发给店主的文件/内容并入本次回复；直接写简洁的最终回答即可，不必复述一遍，也不要报本机文件路径。")
    return ToolResult("已经交给程序，会发到店主的微信里。店主的回答不会回到这一轮：这一条要自己说得清楚（哪个聊天、哪位达人、要他定什么）；"
                      "你接着做别的事。")


def _chat_scope(ctx: Ctx, args: dict) -> ToolResult:
    """Queue "look at this chat" (``ours``) or "never mind this chat" (``ignore``) with a one-line reason.  The mark is only QUEUED
    (through ``ctx.scope``, the way ``notify_operator`` queues its message): the WeChat door applies it after the look / the
    operator's turn, the terminal door prints it and writes nothing.  A chat a dossier links is never ``ignore``; in a look at one
    chat only that chat can be marked; the operator's own chat can never be marked (the door refuses it).  A chat this run cut
    off a dossier is not ``ignore`` in the same run, except in the operator's own session (``ctx.by == "operator"``)."""
    W._only(args, ("chat", "scope", "why"))
    ref = str(args.get("chat") or "").strip().lower()
    if not _REF.match(ref):
        raise ToolError("chat 写聊天的 ref（chat_list 给的那 12 位，或者这一轮开头给你的）。")
    scope = args.get("scope")
    if scope not in SCOPES:
        raise ToolError("scope 只能写 ours（跟我们的达人和合作有关，要看）或者 ignore（明显无关，不用看）。")
    why = " ".join(str(args.get("why") if args.get("why") is not None else "").split())
    if not why:
        raise ToolError("why 要写：一句话说为什么这样标（最多 %d 个字）。" % WHY_MAX)
    if len(why) > WHY_MAX:
        raise ToolError(f"why 太长了（最多 {WHY_MAX} 个字）：一句话就够。")
    if looks_like_card(why):
        raise ToolError("别在 why 里写「确认卡」，也别写「执行 编号」「取消 编号」「#编号」这样的话。")
    if ctx.focus and ref != ctx.focus:
        raise ToolError(f"这一轮是在看另一个聊天（{ctx.focus}）：只能标正在看的这个。")
    if scope == "ignore" and ref in ctx.unlinked and ctx.by != "operator":
        # (P8.6: in the operator's own chat 「这个群解绑、以后不看」 is ONE sentence of his and both halves are his to say; a look
        # that cut a chat off a dossier by itself still may not drop the chat in the same run)
        raise ToolError("这个聊天这一轮刚从档案里断开过：同一轮里不能再标成不看。断错了就连回去，或者告诉店主，由他定。")
    if scope == "ignore":
        try:
            linked = is_linked(Path(ctx.settings.agent_home) / "dossiers.db", ref)
        except Exception:                                       # (cannot read the dossiers: "no" cannot be said)
            raise ToolError("现在读不了达人档案，没法确认这个聊天有没有连着达人：先不标成不看，在最后的小结里说一声。") from None
        if linked:
            raise ToolError(LINKED + "。她的聊天不能不看；要是连错了，在小结里告诉店主，由他定。")
    if ctx.scope is None:
        raise ToolError("这一次没有通到记标记的地方：在最后的回答里说一声就行。")
    return ToolResult(str(ctx.scope(ref, scope, why)))


def _screenshot(ctx: Ctx, args: dict) -> ToolResult:
    settings = ctx.settings
    if not settings.chat_screenshot_enabled:
        raise ToolError("本机未开启聊天区截图。")
    if settings.provider.get("vision") is False:
        raise ToolError("当前模型不能看图，未操作微信。")
    W._only(args, ("chat",))
    ref = str(args.get("chat") or ctx.focus).strip()
    if not _REF.fullmatch(ref) or (ctx.focus and ref != ctx.focus):
        raise ToolError("只能查看本轮目标聊天，需明确聊天 ref。")
    if not ctx.focus and (ctx.by not in ("", "operator") or ref not in ctx.screenshot_reads):
        raise ToolError("请先用 chat_read 读取明确的目标 ref，再决定是否需要截图。")
    if ctx.screenshot_calls >= settings.chat_screenshot_per_turn:
        raise ToolError("本轮截图次数已用完，不再重试。")
    folder = (settings.runs_dir / ctx.session).resolve()
    if (folder.parent != settings.runs_dir.resolve() or folder == ctx.workspace.resolve()
            or ctx.workspace.resolve() in folder.parents):
        raise ToolError("截图临时目录未隔离。")
    ctx.screenshot_calls += 1
    try:
        data = wechat.fetch_screenshot(settings, ref)
    except wechat.RelayError as exc:
        raise ToolError(str(exc), untrusted=True) from None
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile(dir=folder, suffix=".jpg", delete=False) as output:
        path = Path(output.name)
        ctx.screenshots.append(path)
        output.write(data)
    return ToolResult("仅供本轮分析的聊天区截图，不是原图。核对发送者、时间和上下文，勿转发、勿猜号码。",
                      images=[path], untrusted=True)


def register(registry: Registry, settings) -> None:
    registry.add(Tool(
        "wechat_chat_screenshot",
        "只在聊天文字、引用、原图和封面仍不足时看当前聊天消息区。只读，不点开图片或链接。"
        "后台只看本轮目标，店主会话先用 chat_read 读目标 ref。失败不要循环调用。",
        {"type": "object", "properties": {"chat": {"type": "string"}}, "required": [], "additionalProperties": False},
        READ, _screenshot, parallel_safe=False))
    registry.add(Tool(
        "propose_wechat_send",
        "为店主列一张「往微信聊天里发话」的确认卡。chat 写聊天的 ref（chat_list 给的，或者这一轮开头给你的）；text 是要发的话，"
        "会原样一个字一个字打出去：不能有花括号占位符、〈手机N〉、手机号（店铺自己公开的退样 / 售后电话除外），最多 1500 字；"
        "按空行分成最多两条发（话越短越好，写法看「话术」那张卡）；要给她退样地址就写 append_return_address=true，"
        "程序把店里配好的官方退样地址（收件人、电话、地址）原样接在后面，你不用也不要自己写地址和电话，含电话请发私聊；"
        "files 是要一起发的文件（最多 9 个，每个 20 MB 内，只能是 png jpg jpeg gif webp pdf xlsx xls docx pptx zip）：只能来自 outbox/"
        "（工具做好的：填好的表、手卡的图）或者 assets/（店里自己的素材：货盘图、店铺卡、商品图，用 asset_list 找）；别人发来的文件（文件/、图片/）不能直接转发，"
        "不能是 对图单/ 寄样单/ 填表/ 里的东西；要说的话写在 text 里。填表工具做出来的文件，确认卡上会列出里面改了什么。预览会查聊天现在叫什么、是群还是私聊；"
        "店主自己的聊天不能提议（跟店主说话直接在回答里说）。现在只是提议，程序按授权核验后自动发或等店主回「执行 <编号>」。你不能替他回，也别说已经发了。",
        {"type": "object", "properties": {
            "chat": {"type": "string", "description": "聊天的 ref（12 位十六进制）"},
            "text": {"type": "string", "description": "要发的话，原样发；空行把它分成两条"},
            "files": {"type": "array", "maxItems": MAX_FILES, "items": {"type": "string"}, "description": "outbox/ 里的文件或 assets/ 里店里的素材，跟在最后一条后面发"},
            "auto_ok": {"type": "boolean", "description": "核实后可独立先发的日常回复填 true。依赖建单或写入结果的回复留 false。日常自动下拿不准或需拍板时留 false 并用 notify_operator 的 need_decision 私信店主"},
            "append_return_address": {"type": "boolean", "description": "true = 程序在这段话后面接上店铺的官方退样地址（config.json 的 agent.return_address；没配会告诉你）"}},
         "required": ["chat", "text"], "additionalProperties": False},
        WRITE, lambda ctx, args: _send(settings, ctx, args)))
    registry.add(Tool(
        "notify_operator",
        "只在后台看达人聊天或查发货时给店主发微信消息，用在只有他能答的问题或异常情况。正在和店主私聊对话时直接写最终回答即可，"
        "不必调这个工具（除非要顺带发工作目录或对图单里的图）；不要把本机文件路径报给店主。后台通知最多 4 行，写结果和一个要点，别列过程或重复群名，"
        "因为他的回答不会回到你这一轮；files 是要给他看的 outbox/ 成品（PPT、Excel、手卡图）或对图单图片。没事别打扰他：达人说「好的」「收到」不用告诉他。",
        {"type": "object", "properties": {
            "text": {"type": "string"}, "files": {"type": "array", "maxItems": MAX_FILES, "items": {"type": "string"}},
            "level": {"type": "string", "enum": list(NOTIFY_LEVELS),
                      "description": "info = 只是同步进展，不用他回（不拦自动办理）；need_decision = 要他拍板（不写就是这个，这一轮的事会等他）"}},
         "required": ["text"], "additionalProperties": False},
        LOCAL, _notify))
    registry.add(Tool(
        "propose_scheduled_send",
        "为店主列一张「定时往微信聊天里发话」的确认卡：店主说了「明天 9 点把链接发给某某群」这样的话才用。chat、text、files 的规矩和 propose_wechat_send 一样；"
        "deliver_at 写哪一刻发（这台电脑的时间，「YYYY-MM-DD HH:MM」，也收 ISO 的写法），至少 1 分钟以后、最多 7 天以后。店主批准一次，到点程序自己发，"
        "发出以后告诉店主；到点以前他回「取消定时 编号」可以撤回。只是预览：现在什么都没有发、也还没排上，要等店主自己回「执行 <编号>」。",
        {"type": "object", "properties": {
            "chat": {"type": "string", "description": "聊天的 ref（12 位十六进制）"},
            "text": {"type": "string", "description": "要发的话，原样发；空行把它分成两条"},
            "deliver_at": {"type": "string", "description": "哪一刻发：YYYY-MM-DD HH:MM（这台电脑的时间），1 分钟到 7 天以内"},
            "files": {"type": "array", "maxItems": MAX_FILES, "items": {"type": "string"}, "description": "outbox/ 里的文件或 assets/ 里店里的素材，跟在最后一条后面发"}},
         "required": ["chat", "text", "deliver_at"], "additionalProperties": False},
        WRITE, lambda ctx, args: _schedule(settings, ctx, args)))
    registry.add(Tool(
        "chat_scope",
        "标一个聊天要不要看：scope=ours 是跟我们的达人和合作有关（要看）；scope=ignore 是明显无关（朋友闲聊、跟生意无关的群、服务号、广告），"
        "以后这个聊天有动静程序就不再叫你看了。chat 写聊天的 ref；why 一句话说为什么（必填，最多 60 个字）。只是记下来：这一轮 / 这一句话结束以后才生效。"
        "连着达人档案的聊天不能标 ignore（会被拒绝）；店主自己的聊天不能标。拿不准就别标，在小结里说清楚。标错了店主会让你改回 ours。",
        {"type": "object", "properties": {
            "chat": {"type": "string", "description": "聊天的 ref（12 位十六进制）"},
            "scope": {"type": "string", "enum": list(SCOPES), "description": "ours = 要看；ignore = 不用看"},
            "why": {"type": "string", "description": "一句话的原因，最多 60 个字"}},
         "required": ["chat", "scope", "why"], "additionalProperties": False},
        LOCAL, _chat_scope))
