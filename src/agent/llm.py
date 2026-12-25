"""The model client: one request to a chat model, in either of two wire protocols.

``openai`` is any OpenAI-compatible chat/completions endpoint with tools; ``anthropic`` is the messages endpoint.
loop.py keeps the history in the neutral format of README.md and never learns which protocol is spoken.  What a
provider needs back verbatim in later requests (a reasoning text, thinking blocks) rides in the assistant message's
opaque ``extra``.

Notes on the providers (their documentation, read 2026-12-09):

* DeepSeek-style endpoints answer ``message.reasoning_content`` when thinking is on, and WITH tools every later request
  must carry it back unchanged (a missing one is an HTTP 400); with thinking off nothing comes back.  Kimi-style
  endpoints use the same field name.  Both are kept in ``extra["reasoning_content"]`` and written back as they came.
* ``thinking: {"type": "disabled"}`` and ``temperature`` are sent by default (the drafting code does the same: fast,
  repeatable answers).  A server that does not know one of them answers 400 naming it: it is dropped for the rest of
  this client's life and the request is made again.  ``provider["thinking"] = "default"`` leaves thinking to the
  server.
* Tried for real on 2026-12-09 (deepseek-flash, openai protocol): tool calls and picture input work with thinking
  disabled; with the server's own default a tool-call reply came back with reasoning_content once and without once,
  and a request that carried it back was accepted.
* ``max_tokens`` is the output cap on both protocols (Kimi calls it deprecated but still takes it).
* The messages endpoint (P8.5; measured on the PC: a 59-character closing answer cost 2,222 output tokens and 61 s
  because nothing said how much to think, and a 40k–58k token context was computed afresh by every request):

  - ``provider["thinking"]``: ``off`` asks for ``{"type": "disabled"}``; ``low``, or ``default`` with a
    ``thinking_budget``, asks for ``{"type": "enabled", "budget_tokens": N}`` (``low`` is ``LOW_BUDGET``; never with a
    ``temperature``, which that mode does not take, and only when ``max_tokens`` is bigger than the budget);
    ``default`` alone names nothing.  The newest models of that vendor refuse both shapes (HTTP 400): what was refused
    is dropped for the life of the client and ``off`` / ``low`` then ask for ``output_config: {"effort": "low"}``, the
    one lever those models have, and that is dropped too by a server that does not know it.
  - ``provider["prompt_cache"]`` (on by default): ``cache_control`` breakpoints on the system text, the last tool
    definition and the last block of the newest message: three, the endpoint allows four.  The prefix up to each is
    read from the server's cache by the next request of the same conversation instead of being computed again.
  - A gateway that names the field it does not know in its 400 loses that field.  One that only says "bad request"
    (this endpoint only: before this stage its requests carried none of these fields, so a deployment that worked
    must go on working) is asked once more with no optional field at all: when that request is answered, the fields
    of the refused one that the server had never answered are dropped for good; when it is refused as well the first
    refusal is the caller's, as before.  A field the server has answered once is never doubted again, so an ordinary
    400 costs no second request.
  - ``Client.background()`` is the same client with ``provider["background_thinking"]`` as its level (the door's
    looks at a chat: short, routine, many at once); what was learnt about the server is shared.
* Streaming (P9.1; ``provider["stream"]``, on by default): the request asks for ``"stream": true`` (and, on the openai
  protocol, ``stream_options: {"include_usage": true}`` so the last event carries the token counts) with ``Accept:
  text/event-stream``, and the answer is read as server-sent events, so a long answer keeps the connection busy instead
  of leaving it silent until a proxy or the server drops it.  ``timeout_sec`` is how long the server may take to begin
  answering; after that every read of the stream may wait ``stream_idle_sec`` for the next bytes (the socket's own
  timeout), the whole answer is at most ``ANSWER_MAX`` bytes as before, and it may take ``STREAM_TOTAL_FACTOR`` ×
  ``timeout_sec`` in all from the request (流式总时限：上游一直吐心跳或停不下来时到点算 ``timeout``).  The events are put back together into the
  very JSON a plain request answers and read by the same code (``_openai_reply`` / ``_anthropic_reply``), so the two ways
  give the same ``Reply``.  A server that answers ``application/json`` anyway is read as before (and one whose answer is
  events under another Content-Type is read as events once it has come whole); one that answers HTTP 400
  naming ``stream_options`` loses that field and is asked again, one naming ``stream`` is asked without streaming: both
  for the rest of this client's life (``_dropped``, like the fields above).  A stream that ends before its last event is a
  ``network`` error, an event that is not JSON a ``bad_answer``, a stall a ``timeout``: ``chat`` asks again as for any.
  Assumed of the servers, not tried here: the openai usage comes in an event of its own or the last one (whichever
  carries ``usage`` last wins), and a gateway's 400 about streaming says the word ``stream`` / ``stream_options``.

The key is read from its file for each request and lives in a local variable only: never in an object, a log or an
exception text.  Standard library only (Pillow is used for pictures when it is installed).
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import io
import json
import math
import os
import re
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from contextvars import ContextVar
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple, Union

from . import live_status
from .settings import DEFAULT_PROVIDER

ANSWER_MAX = 8 << 20            # bytes of an answer read at most
IMAGE_SIDE = 1568               # longest side sent, px
IMAGE_MAX_BYTES = 5 << 20       # a picture sent as it is must not be bigger
IMAGE_READ_MAX = 40 << 20       # a file bigger than this is not even read
# 长图切块（``cut_long``）：整张压到 IMAGE_SIDE 时，1080×6000 的长截图只剩 26%，千川表格的小字读不出
CUT_RATIO = 2.5                 # 长边超过短边这么多倍（且超过 IMAGE_SIDE）才切：手机竖屏截图约 2.2 倍，照常整张发
PIECE_RATIO = 2.0               # 每块的长边约为短边的这么多倍，和一张手机截图差不多：压到 IMAGE_SIDE 后还剩七成多
PIECE_OVERLAP = 0.08            # 相邻两块重叠短边的这一比例（1080 宽约 86 像素，够一行表格），不把一行数字切断
PIECES_MAX = 6                  # 最多切几块：再长的图每块变长、压得更狠，但一次请求的图数和 token 有个头
RETRY_KINDS = ("timeout", "network", "rate")
RETRY_PAUSE = 2.0
RATE_BACKOFF_SEC = (2.0, 6.0, 15.0)   # HTTP 429 / 529: asked again after each of these (``provider["rate_backoff_sec"]``)
RATE_BACKOFF_CAP_SEC = 30.0     # … or after the server's own Retry-After when that is longer, up to here (``rate_backoff_cap_sec``)
RATE_STAGGER_SEC = 1.0          # requests that waited out one cooldown together start this far apart (behind the one that was refused)
RATE_STAGGER_MAX = 8            # … the ninth and later ones all start with the eighth
OPTIONAL_FIELDS = ("thinking", "temperature", "cache_control", "output_config")   # a 400 may cost a request each of these
NAMED_BY = {"thinking": ("thinking", "budget_tokens"), "temperature": ("temperature",),     # how a 400 names each one
            "cache_control": ("cache_control", "cache control"), "output_config": ("output_config", "effort")}
EVERY_OPTIONAL = frozenset(("thinking.disabled", "thinking.enabled", "temperature", "cache_control", "output_config"))
THINKING_LEVELS = ("default", "off", "low")
LOW_BUDGET = 1024               # ``thinking: "low"``: the smallest budget the messages endpoint takes
CACHE_MARK = {"type": "ephemeral"}
CACHEABLE = ("text", "image", "tool_use", "tool_result", "document")   # (a thinking block cannot carry a breakpoint)
STATUS_KIND = {401: "auth", 402: "auth", 403: "auth", 408: "timeout", 429: "rate", 529: "rate"}
EMPTY = "（空）"
STREAM_IDLE_SEC = 60.0          # ``provider["stream_idle_sec"]`` when it names none: the longest silence inside a stream
STREAM_TOTAL_FACTOR = 5         # 一次流式答复从发出请求起最多 timeout_sec 的这么多倍（默认 120 秒 → 10 分钟）
STREAM_READ = 64 << 10          # bytes asked of the socket per read of a stream
STREAM_ERROR_KIND = {"overloaded_error": "rate", "rate_limit_error": "rate", "authentication_error": "auth",
                     "permission_error": "auth", "invalid_request_error": "refused", "timeout_error": "timeout"}
NAMES_STREAM_OPTIONS = re.compile(r"stream_options|include_usage", re.I)   # how a 400 names each streaming field
NAMES_STREAM = re.compile(r"\bstream\b|\bstreaming\b|event-stream", re.I)    # (not "upstream", not "stream_options")


class ModelError(Exception):
    """The model could not be asked or did not answer.  ``kind``: auth | rate | timeout | network | refused |
    bad_answer.  ``text`` is a plain Chinese sentence for the operator; it never holds the key."""

    def __init__(self, kind: str, text: str, detail: str = "", status: int = 0, retry_after: float = 0.0) -> None:
        super().__init__(text)
        self.kind, self.text, self.detail, self.status, self.retry_after = kind, text, detail, status, retry_after
        self.timing: Dict[str, int] = {}


class _EmptyLength(ModelError):
    """No usable response or tool call was returned before the output cap."""


@dataclass
class Reply:
    text: str
    tool_calls: List[Dict[str, Any]] = field(default_factory=list)   # {"id", "name", "args"}
    message: Dict[str, Any] = field(default_factory=dict)            # the assistant message to append (neutral format)
    usage: Dict[str, int] = field(default_factory=lambda: {"in": 0, "out": 0})
    stop: str = "end"                                                 # "end" | "tools" | "length"
    timing: Dict[str, int] = field(default_factory=dict, compare=False)


_PROGRESS = ContextVar("chat_progress", default=None)


@contextmanager
def observe_progress(callback):
    """仅通知当前调用的阶段，流式片段内容留在客户端内。"""
    token = _PROGRESS.set(callback)
    try:
        yield
    finally:
        _PROGRESS.reset(token)


class _ChatTiming:
    """从 chat 入口计毫秒。等待按实际耗时累计，流式时间点只保留最后一次 HTTP 尝试。

    同一次读取内的事件共用到达时间。推理耗时只累计连续两次推理增量之间的间隔，
    不含首包前的等待，也不推算服务端内部耗时。计时字典只存数值。
    """

    def __init__(self) -> None:
        self.start = time.monotonic()
        self.attempts = self.gate_wait_ms = self.retry_wait_ms = 0
        self.stream: Dict[str, int] = {}
        self.last_reasoning: Optional[int] = None
        self.chunk_ms = 0

    def elapsed(self) -> int:
        return round((time.monotonic() - self.start) * 1000)

    def attempt(self, sent: float) -> None:
        self.attempts += 1
        self.stream = {"attempt_start_ms": round((sent - self.start) * 1000)}
        self.last_reasoning = None

    def mark(self, kind: str) -> None:
        observer = _PROGRESS.get()
        if observer:
            observer(kind)
        self.stream.setdefault(f"first_{kind}_ms", self.chunk_ms)
        if kind == "reasoning" and self.last_reasoning is not None and self.chunk_ms > self.last_reasoning:
            self.stream["reasoning_ms"] = self.stream.get("reasoning_ms", 0) + self.chunk_ms - self.last_reasoning
        self.last_reasoning = self.chunk_ms if kind == "reasoning" else None

    def result(self) -> Dict[str, int]:
        return {**self.stream, "attempts": self.attempts, "gate_wait_ms": self.gate_wait_ms,
                "retry_wait_ms": self.retry_wait_ms, "total_ms": self.elapsed()}


# 同一个客户端及其不同思考档位会被多个线程共用，计时只属于当前一次调用。
_CHAT_TIMING: ContextVar[Optional[_ChatTiming]] = ContextVar("chat_timing", default=None)


# ── pictures ───────────────────────────────────────────────────────────────────────────────────────────────────

def _sniff(raw: bytes) -> str:
    if raw[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    if raw[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return ""


def _pillow():
    try:
        from PIL import Image, ImageOps
    except Exception:   # (not installed, or broken)
        return None
    return Image, ImageOps


def _shrink(lib, raw: bytes) -> Optional[Tuple[str, bytes]]:
    """Upright, long side <= IMAGE_SIDE, JPEG q85 (PNG kept when it has transparency); None when Pillow cannot."""
    Image, ImageOps = lib
    try:
        with Image.open(io.BytesIO(raw)) as opened:
            try:
                im = ImageOps.exif_transpose(opened)
            except Exception:
                im = opened
            alpha = im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info
            if max(im.size) > IMAGE_SIDE:
                f = IMAGE_SIDE / max(im.size)
                resample = getattr(getattr(Image, "Resampling", Image), "LANCZOS")
                im = im.resize((max(1, round(im.width * f)), max(1, round(im.height * f))), resample)
            buf = io.BytesIO()
            if alpha:
                im.convert("RGBA").save(buf, "PNG", optimize=True)
                return "image/png", buf.getvalue()
            im.convert("RGB").save(buf, "JPEG", quality=85)
            return "image/jpeg", buf.getvalue()
    except Exception:
        return None


class _ImageCache:
    def __init__(self):
        self.lock = threading.Lock()
        self.entries = OrderedDict()
        self.size = 0

    def _trim(self, provider):
        count = provider.get("image_cache_max", DEFAULT_PROVIDER["image_cache_max"])
        limit = provider.get("image_cache_bytes", DEFAULT_PROVIDER["image_cache_bytes"])
        while len(self.entries) > count or self.size > limit:
            self.size -= self.entries.popitem(last=False)[1][2]

    def get(self, key, digest, provider):
        with self.lock:
            self._trim(provider)
            entry = self.entries.get(key)
            if entry is not None and entry[0] == digest:
                self.entries.move_to_end(key)
                return entry[1]
        return None

    def put(self, key, digest, result, provider):
        # Both strings are ASCII. Count the digest as well as the encoded data.
        size = len(digest) + len(result[0]) + len(result[1])
        if size > provider.get("image_cache_bytes", DEFAULT_PROVIDER["image_cache_bytes"]):
            return
        with self.lock:
            old = self.entries.pop(key, None)
            if old is not None:
                self.size -= old[2]
            self.entries[key] = digest, result, size
            self.size += size
            self._trim(provider)


_IMAGES = _ImageCache()


def encode_image(path: Any, vision: bool = True) -> Union[Tuple[str, str], str]:
    """``(media type, base64 text)`` of a picture file, or a Chinese sentence saying why the model gets none."""
    return _encode_image(path, vision, DEFAULT_PROVIDER)


def _encode_image(path: Any, vision: bool, provider: dict) -> Union[Tuple[str, str], str]:
    cache = provider.get("image_cache", True)
    name = Path(str(path)).name

    def sentence(why: str) -> str:
        return f"（图片「{name}」没有发给模型：{why}）"

    if not vision:
        return sentence("这个模型看不了图片")
    try:
        stamp = os.stat(path)
        if stamp.st_size > IMAGE_READ_MAX:
            return sentence("文件太大")
        with open(path, "rb") as f:
            raw = f.read(IMAGE_READ_MAX + 1)
        if len(raw) > IMAGE_READ_MAX:
            return sentence("文件太大")
        if cache:
            key = (os.path.realpath(str(path)), stamp.st_mtime_ns, stamp.st_size, bool(vision), IMAGE_SIDE, IMAGE_MAX_BYTES)
            # A copy can preserve mtime and byte length, even for different pixels. Authenticate
            # the hit against the very bytes to be encoded; never hold the lock across I/O or Pillow.
            digest = hashlib.sha256(raw).digest()
            hit = _IMAGES.get(key, digest, provider)
            if hit is not None:
                return hit
    except OSError:
        return sentence("文件打不开")
    mime = _sniff(raw)
    if not mime:
        return sentence("不是常见的图片格式（支持 jpeg、png、webp、gif）")
    lib = _pillow()
    shrunk = _shrink(lib, raw) if lib else None
    if shrunk:
        mime, raw = shrunk
    if len(raw) > IMAGE_MAX_BYTES:
        return sentence("超过 5 MB" + ("" if lib else "，又没有装图片库，缩不了"))
    result = mime, base64.b64encode(raw).decode("ascii")
    if cache:
        _IMAGES.put(key, digest, result, provider)
    return result


def cut_long(path: Any, folder: Any) -> List[Path]:
    """很长或很宽的图沿长边切成几块（按原图顺序，相邻块重叠 ``PIECE_OVERLAP``，最多 ``PIECES_MAX`` 块），存进 ``folder``；
    普通比例的图、没装 Pillow 或读不了的图原样返回 ``[path]``，之后照旧由 ``encode_image`` 压缩。"""
    original = Path(str(path))
    lib = _pillow()
    if lib is None:
        return [original]
    Image, ImageOps = lib
    try:
        with Image.open(original) as opened:
            try:
                im = ImageOps.exif_transpose(opened)
            except Exception:
                im = opened
            short, long_ = min(im.size), max(im.size)
            if long_ <= IMAGE_SIDE or long_ <= short * CUT_RATIO:
                return [original]
            if im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info:   # 透明处垫白（截图的 PNG）
                rgba = im.convert("RGBA")
                flat = Image.new("RGB", rgba.size, "white")
                flat.paste(rgba, mask=rgba.split()[-1])
                im = flat
            else:
                im = im.convert("RGB")
            overlap = round(short * PIECE_OVERLAP)
            count = min(PIECES_MAX, math.ceil((long_ - overlap) / (short * PIECE_RATIO - overlap)))
            span = math.ceil((long_ + (count - 1) * overlap) / count)
            tall = im.height >= im.width
            digest = hashlib.sha1(original.read_bytes()).hexdigest()[:8]
            out = Path(str(folder))
            out.mkdir(parents=True, exist_ok=True)
            pieces = []
            for n in range(count):
                start = round(n * (long_ - span) / (count - 1))
                box = (0, start, short, start + span) if tall else (start, 0, start + span, short)
                dest = out / f"{original.stem}-{digest}-{n + 1}.jpg"
                im.crop(box).save(str(dest), "JPEG", quality=90)
                pieces.append(dest)
            return pieces
    except Exception:   # (Pillow 读不了、磁盘写不了：照旧整张发)
        return [original]


# ── the neutral message format → each protocol ─────────────────────────────────────────────────────────────────

def _blocks(message: Dict[str, Any]) -> List[Dict[str, Any]]:
    content = message.get("content")
    return [{"type": "text", "text": content}] if isinstance(content, str) else list(content or [])


def _parse_args(raw: Any) -> Dict[str, Any]:
    """A tool call's arguments; text that is not a JSON object becomes ``{"_raw": text}`` (the loop tells the model)."""
    if isinstance(raw, dict):
        return raw
    text = raw if isinstance(raw, str) else ""
    if not text.strip():
        return {}
    try:
        value = json.loads(text)
    except ValueError:
        return {"_raw": text}
    return value if isinstance(value, dict) else {"_raw": text}


def _neutral(text: str, calls: List[Dict[str, Any]], extra: Dict[str, Any], stop: str, usage: dict) -> Dict[str, Any]:
    content: List[Dict[str, Any]] = [{"type": "text", "text": text}] if text else []
    content += [{"type": "tool_use", "id": c["id"], "name": c["name"], "args": c["args"]} for c in calls]
    if not calls and not text.strip():
        if stop == "length":
            error = _EmptyLength("bad_answer", "模型输出达到 max_tokens 上限，未返回正文或工具调用。")
            error.usage = usage
            raise error
        raise ModelError("bad_answer", "模型的答复是空的。")
    message: Dict[str, Any] = {"role": "assistant", "content": content}
    if extra:
        message["extra"] = extra
    return message


def _to_openai(system: str, messages: List[Dict[str, Any]], vision: bool, provider: dict = DEFAULT_PROVIDER) -> List[Dict[str, Any]]:
    def image(path: Any) -> Dict[str, Any]:
        got = _encode_image(path, vision, provider)
        if isinstance(got, str):
            return {"type": "text", "text": got}
        return {"type": "image_url", "image_url": {"url": f"data:{got[0]};base64,{got[1]}"}}

    out: List[Dict[str, Any]] = [{"role": "system", "content": system}]
    for m in messages:
        blocks = _blocks(m)
        if m.get("role") == "assistant":
            text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
            calls = [{"id": b["id"], "type": "function", "function": {
                "name": b["name"], "arguments": json.dumps(b.get("args") or {}, ensure_ascii=False)}}
                for b in blocks if b.get("type") == "tool_use"]
            msg: Dict[str, Any] = {"role": "assistant", "content": text or (None if calls else "")}
            if calls:
                msg["tool_calls"] = calls
            reasoning = (m.get("extra") or {}).get("reasoning_content")
            if isinstance(reasoning, str) and reasoning:
                msg["reasoning_content"] = reasoning
            out.append(msg)
            continue
        tool_messages, pictures, parts = [], [], []   # a tool message cannot hold pictures: they follow, as a user message
        for b in blocks:
            if b.get("type") == "tool_result":
                tool_messages.append({"role": "tool", "tool_call_id": b["id"], "content": b.get("text") or EMPTY})
                pictures += [image(p) for p in b.get("images") or []]
            elif b.get("type") == "text":
                parts.append({"type": "text", "text": b.get("text", "")})
            elif b.get("type") == "image":
                parts.append(image(b.get("path")))
        out += tool_messages
        if pictures:
            parts = [{"type": "text", "text": "（上面工具结果附的图片）"}] + pictures + parts
        if parts:
            plain = all(p["type"] == "text" for p in parts)
            out.append({"role": "user", "content": "\n".join(p["text"] for p in parts) if plain else parts})
    merged: List[Dict[str, Any]] = []   # two user messages in a row (a note after a card…) become one
    for m in out:
        if merged and m["role"] == "user" and merged[-1]["role"] == "user":
            a, b = merged[-1]["content"], m["content"]
            as_list = lambda c: c if isinstance(c, list) else [{"type": "text", "text": c}]
            merged[-1] = {"role": "user", "content": a + "\n\n" + b if isinstance(a, str) and isinstance(b, str)
                          else as_list(a) + as_list(b)}
        else:
            merged.append(m)
    return merged


def _to_anthropic(messages: List[Dict[str, Any]], vision: bool, provider: dict = DEFAULT_PROVIDER) -> List[Dict[str, Any]]:
    def image(path: Any) -> Dict[str, Any]:
        got = _encode_image(path, vision, provider)
        if isinstance(got, str):
            return {"type": "text", "text": got}
        return {"type": "image", "source": {"type": "base64", "media_type": got[0], "data": got[1]}}

    out: List[Dict[str, Any]] = []
    for m in messages:
        blocks = _blocks(m)
        if m.get("role") == "assistant":
            raw = (m.get("extra") or {}).get("anthropic_content")   # thinking blocks must go back as they came
            out.append({"role": "assistant", "content": raw or [
                {"type": "tool_use", "id": b["id"], "name": b["name"], "input": b.get("args") or {}}
                if b.get("type") == "tool_use" else {"type": "text", "text": b.get("text", "")}
                for b in blocks if b.get("type") in ("text", "tool_use") and (b.get("type") != "text" or b.get("text"))]})
            continue
        results, rest = [], []   # tool results come first in the message
        for b in blocks:
            if b.get("type") == "tool_result":
                pictures = [image(p) for p in b.get("images") or []]
                text = b.get("text") or EMPTY
                item = {"type": "tool_result", "tool_use_id": b["id"],
                        "content": [{"type": "text", "text": text}] + pictures if pictures else text}
                if b.get("error"):
                    item["is_error"] = True
                results.append(item)
            elif b.get("type") == "text" and b.get("text"):
                rest.append({"type": "text", "text": b["text"]})
            elif b.get("type") == "image":
                rest.append(image(b.get("path")))
        if results or rest:
            out.append({"role": "user", "content": results + rest})
    return out


# ── optional request fields ────────────────────────────────────────────────────────────────────────────────────

def _whole(value: Any) -> int:
    """A count out of a provider's settings or a server's answer: 0 for anything that is not a whole number >= 0."""
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def _mark_cache(body: Dict[str, Any]) -> None:
    """The prompt-cache breakpoints of a messages request, at most three (the endpoint allows four): the system text
    (tools + system: the same for every conversation of the day), the last tool definition (the tools alone, which
    outlive the date in the system text) and the last cacheable block of the newest message (the conversation so far:
    the next request of this turn reads it instead of paying for it again).  Nothing of the caller's is changed: the
    blocks that get a mark are copies."""
    system = body.get("system")
    if isinstance(system, str) and system.strip():
        body["system"] = [{"type": "text", "text": system, "cache_control": dict(CACHE_MARK)}]
    tools = body.get("tools")
    if isinstance(tools, list) and tools:
        body["tools"] = tools[:-1] + [{**tools[-1], "cache_control": dict(CACHE_MARK)}]
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages or not isinstance(messages[-1].get("content"), list):
        return
    content = messages[-1]["content"]
    for at in range(len(content) - 1, -1, -1):
        block = content[at]
        if isinstance(block, dict) and block.get("type") in CACHEABLE and (block.get("type") != "text" or block.get("text")):
            marked = content[:at] + [{**block, "cache_control": dict(CACHE_MARK)}] + content[at + 1:]
            body["messages"] = messages[:-1] + [{**messages[-1], "content": marked}]
            return


def _cache_marked(body: Dict[str, Any]) -> bool:
    system, tools, messages = body.get("system"), body.get("tools"), body.get("messages")
    blocks = list(system) if isinstance(system, list) else []
    blocks += list(tools) if isinstance(tools, list) else []
    for m in messages if isinstance(messages, list) else []:
        blocks += m["content"] if isinstance(m, dict) and isinstance(m.get("content"), list) else []
    return any(isinstance(b, dict) and "cache_control" in b for b in blocks)


def _optional_in(body: Dict[str, Any]) -> List[str]:
    """What of a request body a server may not know, by the names ``Client._dropped`` remembers: ``thinking.disabled`` /
    ``thinking.enabled`` (a server may take one shape and not the other), ``temperature``, ``output_config``,
    ``cache_control``."""
    sent = []
    if isinstance(body.get("thinking"), dict):
        sent.append("thinking." + str(body["thinking"].get("type")))
    sent += [name for name in ("temperature", "output_config") if name in body]
    if _cache_marked(body):
        sent.append("cache_control")
    return sent


def _number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and abs(value) != float("inf")


class RateGate:
    """The cooldown every request of one client shares (P8.6).  The looks ask from several threads: when the server tells
    one of them to slow down (429 / 529), the others would each walk into the same refusal a moment later and each start a
    back-off of its own.  ``hold`` notes until when the server asked for quiet; ``pause`` is how long a request that is
    about to start should wait for it: the rest of the cooldown (when the refused request itself goes again), and
    ``RATE_STAGGER_SEC`` more for itself and for every request already waiting, so they do not all start in the same
    instant either."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock, self._lock = clock, threading.Lock()
        self._until, self._queue = 0.0, 0

    def hold(self, seconds: float) -> None:
        with self._lock:
            self._until = max(self._until, self._clock() + max(0.0, float(seconds)))

    def pause(self) -> float:
        with self._lock:
            left = self._until - self._clock()
            if left <= 0:
                self._queue = 0
                return 0.0
            self._queue = min(self._queue + 1, RATE_STAGGER_MAX)
            return left + self._queue * RATE_STAGGER_SEC


# ── server-sent events (P9.1) ──────────────────────────────────────────────────────────────────────────────────

class SSEParser:
    """Server-sent events out of the bytes of a stream, however they were cut into reads: ``feed`` gives back the events
    whose blank line has come, as ``(event name, data)``.  Lines end in LF, CRLF or a lone CR; a line that starts with
    ``:`` is a comment (a keep-alive); several ``data:`` lines of one event are joined by LF.  Lines are decoded only
    when whole, so a character whose UTF-8 bytes were split between two reads is read as one."""

    def __init__(self) -> None:
        self._buffer = b""
        self._event = ""
        self._data: List[str] = []

    def feed(self, chunk: bytes) -> List[Tuple[str, str]]:
        self._buffer += chunk
        events: List[Tuple[str, str]] = []
        while True:
            lf, cr = self._buffer.find(b"\n"), self._buffer.find(b"\r")
            if lf < 0 and cr < 0:
                break
            if cr >= 0 and (lf < 0 or cr < lf):        # a CR: CRLF, or a lone CR (unless its LF may be in the next read)
                if cr + 1 == len(self._buffer):
                    break
                end, skip = cr, (2 if self._buffer[cr + 1:cr + 2] == b"\n" else 1)
            else:
                end, skip = lf, 1
            line, self._buffer = self._buffer[:end], self._buffer[end + skip:]
            self._line(line.decode("utf-8", "replace"), events)
        return events

    def close(self) -> List[Tuple[str, str]]:
        """The end of the stream: an event that had data but no blank line yet is given too (marked by the caller as cut
        short when it is not whole JSON)."""
        events: List[Tuple[str, str]] = []
        if self._buffer:
            line, self._buffer = self._buffer.rstrip(b"\r"), b""
            self._line(line.decode("utf-8", "replace"), events)
        self._line("", events)
        return events

    def _line(self, line: str, events: List[Tuple[str, str]]) -> None:
        if not line:
            if self._data:
                events.append((self._event or "message", "\n".join(self._data)))
            self._event, self._data = "", []
            return
        if line.startswith(":"):
            return
        name, _, value = line.partition(":")
        if value.startswith(" "):
            value = value[1:]
        if name == "data":
            self._data.append(value)
        elif name == "event":
            self._event = value


def _stream_error(error: Any) -> ModelError:
    """An ``error`` the server put inside a stream (after its HTTP 200): its type says the kind, as a status would."""
    error = error if isinstance(error, dict) else {"message": str(error or "")}
    kind = STREAM_ERROR_KIND.get(str(error.get("type") or ""), "network")
    detail = " ".join(str(error.get("message") or error.get("type") or "").split())[:300]
    said = {"rate": "模型那边忙不过来（流式答复中途）", "auth": "密钥不对，或者没有权限（流式答复中途）",
            "refused": "模型不接受这次请求（流式答复中途）", "timeout": "模型那边超时了（流式答复中途）"}.get(kind, "模型的服务器在流式答复中途出错了")
    return ModelError(kind, f"{said}" + (f"：{detail}" if detail and kind in ("refused", "network") else "") + "。", detail=detail)


class OpenAIStream:
    """The chunks of a chat/completions stream put back into the JSON a plain request answers."""

    def __init__(self) -> None:
        self.text: List[str] = []
        self.reasoning: List[str] = []
        self.finish: Any = None
        self.usage: Any = None
        self.calls: Dict[int, Dict[str, Any]] = {}
        self.done = False

    def take(self, chunk: Dict[str, Any], timing: Optional[_ChatTiming] = None) -> None:
        if chunk.get("error"):
            raise _stream_error(chunk["error"])
        if isinstance(chunk.get("usage"), dict):
            self.usage = chunk["usage"]
        choices = chunk.get("choices")
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            return                                   # (the usage event has no choices)
        choice = choices[0]
        delta = choice.get("delta") if isinstance(choice.get("delta"), dict) else {}
        if isinstance(delta.get("content"), str):
            self.text.append(delta["content"])
            if timing and delta["content"]:
                timing.mark("text")
        if isinstance(delta.get("reasoning_content"), str):
            self.reasoning.append(delta["reasoning_content"])
            if timing and delta["reasoning_content"]:
                timing.mark("reasoning")
        for n, piece in enumerate(delta.get("tool_calls") or []):
            if not isinstance(piece, dict):
                continue
            if timing and piece:
                timing.mark("tool")
            at = piece["index"] if isinstance(piece.get("index"), int) else n
            call = self.calls.setdefault(at, {"id": "", "name": "", "arguments": ""})
            fn = piece.get("function") if isinstance(piece.get("function"), dict) else {}
            for name, value in (("id", piece.get("id")), ("name", fn.get("name"))):
                if isinstance(value, str) and value and value != call[name]:   # (some gateways repeat them in every chunk)
                    call[name] += value
            if isinstance(fn.get("arguments"), str):
                call["arguments"] += fn["arguments"]
        if choice.get("finish_reason"):
            self.finish = choice["finish_reason"]

    def answer(self) -> Dict[str, Any]:
        msg: Dict[str, Any] = {"role": "assistant", "content": "".join(self.text) or None}
        if self.reasoning:
            msg["reasoning_content"] = "".join(self.reasoning)
        if self.calls:
            msg["tool_calls"] = [{"id": c["id"] or None, "type": "function", "function": {"name": c["name"], "arguments": c["arguments"]}}
                                 for _, c in sorted(self.calls.items())]
        data: Dict[str, Any] = {"choices": [{"index": 0, "message": msg, "finish_reason": self.finish}]}
        if self.usage is not None:
            data["usage"] = self.usage
        return data

    @property
    def whole(self) -> bool:
        """``[DONE]`` came, or at least the finish reason (a server that closes without ``[DONE]``)."""
        return self.done or self.finish is not None


class AnthropicStream:
    """The events of a messages stream put back into the JSON a plain request answers: every block, thinking and
    redacted thinking with their signatures included, as the server would have answered it."""

    def __init__(self) -> None:
        self.blocks: Dict[int, Dict[str, Any]] = {}
        self.partial: Dict[int, List[str]] = {}       # a tool_use's input as it comes, in pieces of JSON text
        self.message: Dict[str, Any] = {}
        self.usage: Dict[str, Any] = {}
        self.stop_reason: Any = None
        self.done = False

    def take(self, event: Dict[str, Any], timing: Optional[_ChatTiming] = None) -> None:
        kind = event.get("type")
        if kind == "error":
            raise _stream_error(event.get("error"))
        if kind == "message_start":
            message = event.get("message") if isinstance(event.get("message"), dict) else {}
            self.message = {k: v for k, v in message.items() if k not in ("content", "usage")}
            self.usage.update(message.get("usage") if isinstance(message.get("usage"), dict) else {})
        elif kind == "content_block_start":
            at, block = event.get("index"), event.get("content_block")
            if isinstance(at, int) and isinstance(block, dict):
                self.blocks[at] = _copy_block(block)
                if timing and block.get("type") == "tool_use":
                    timing.mark("tool")
                elif timing and block.get("type") == "text" and block.get("text"):
                    timing.mark("text")
                elif timing and block.get("type") == "thinking" and block.get("thinking"):
                    timing.mark("reasoning")
        elif kind == "content_block_delta":
            at, delta = event.get("index"), event.get("delta")
            block = self.blocks.get(at) if isinstance(at, int) else None
            if block is None or not isinstance(delta, dict):
                return
            what = delta.get("type")
            for name, field_name in (("text_delta", "text"), ("thinking_delta", "thinking"), ("signature_delta", "signature")):
                if what == name and isinstance(delta.get(field_name), str):
                    block[field_name] = str(block.get(field_name) or "") + delta[field_name]
                    if timing and delta[field_name] and field_name in ("text", "thinking"):
                        timing.mark("text" if field_name == "text" else "reasoning")
            if what == "input_json_delta" and isinstance(delta.get("partial_json"), str):
                self.partial.setdefault(at, []).append(delta["partial_json"])
        elif kind == "content_block_stop":
            if isinstance(event.get("index"), int):
                self._finish(event["index"])
                if timing:
                    timing.last_reasoning = None
        elif kind == "message_delta":
            delta = event.get("delta") if isinstance(event.get("delta"), dict) else {}
            if delta.get("stop_reason"):
                self.stop_reason = delta["stop_reason"]
            usage = event.get("usage") if isinstance(event.get("usage"), dict) else {}
            self.usage.update({k: v for k, v in usage.items() if v is not None})   # (the counts so far, not more of them)
        elif kind == "message_stop":
            self.done = True

    def _finish(self, at: int) -> None:
        pieces = self.partial.pop(at, None)
        block = self.blocks.get(at)
        if pieces is None or block is None:
            return
        raw = "".join(pieces)
        if not raw.strip():
            return                                    # (no arguments: the ``{}`` of content_block_start stays)
        try:
            block["input"] = json.loads(raw)
        except ValueError:
            block["input"] = raw                      # (cut off by max_tokens: ``_anthropic_reply`` makes it ``_raw``)

    def answer(self) -> Dict[str, Any]:
        for at in list(self.partial):
            self._finish(at)
        blocks = [b for _, b in sorted(self.blocks.items()) if not (b.get("type") == "text" and not b.get("text"))]
        return {**self.message, "type": "message", "role": "assistant", "content": blocks,
                "stop_reason": self.stop_reason, "usage": dict(self.usage)}

    @property
    def whole(self) -> bool:
        return self.done or self.stop_reason is not None


def _copy_block(block: Dict[str, Any]) -> Dict[str, Any]:
    return json.loads(json.dumps(block))


def _looks_like_events(raw: bytes) -> bool:
    """An answer that is not JSON begins as server-sent events do (a field or a comment)."""
    return raw.lstrip(b"\xef\xbb\xbf \t\r\n").startswith((b"data:", b"event:", b":"))


def _socket_of(answer: Any) -> Any:
    """The socket under an ``http.client`` answer (for its read timeout), or None where it cannot be reached."""
    raw = getattr(getattr(answer, "fp", None), "raw", None)
    sock = getattr(raw, "_sock", None)
    return sock if callable(getattr(sock, "settimeout", None)) else None


class _ConnectionPool:
    """Idle only. A socket is checked out to one request, including its entire response body."""

    def __init__(self):
        self.lock = threading.Condition()
        self.idle = {}
        self.reaping = False

    def take(self, origin, ttl):
        with self.lock:
            group = self.idle.get(origin)
            while group:
                start, deadline, conn = group.pop()
                if min(deadline, start + ttl) > time.monotonic() and conn.sock is not None:
                    return conn
                conn.close()
        return None

    def put(self, origin, conn, ttl, limit):
        with self.lock:
            group = self.idle.setdefault(origin, [])
            now = time.monotonic()
            group.append((now, now + ttl, conn))
            while len(group) > limit:
                group.pop(0)[2].close()
            if not self.reaping:
                self.reaping = True
                threading.Thread(target=self._reap, name="llm-keepalive", daemon=True).start()
            self.lock.notify()

    def _reap(self):
        # One sleeper across all origins. A shorter configured TTL may wake it early.
        with self.lock:
            while self.idle:
                now = time.monotonic()
                for origin, group in list(self.idle.items()):
                    for item in group[:]:
                        if item[1] <= now:
                            group.remove(item)
                            item[2].close()
                    if not group:
                        del self.idle[origin]
                if self.idle:
                    deadline = min(item[1] for group in self.idle.values() for item in group)
                    self.lock.wait(max(0, deadline - now))
            self.reaping = False


_POOL = _ConnectionPool()

# Winsock may report a stale keep-alive socket as WSAECONNABORTED (10053).
# BadStatusLine also covers RemoteDisconnected. Leave timeouts and other errors alone.
_STALE_CONNECTION_ERRORS = (http.client.BadStatusLine, BrokenPipeError, ConnectionResetError, ConnectionAbortedError)


class _DirectResponse(http.client.HTTPResponse):
    """Only a failure BEFORE receiving the status line can retry a reused socket."""

    _saw_status = False

    def _read_status(self):
        result = super()._read_status()
        # HTTPResponse.status is not set yet for an interim 100 Continue.
        self._saw_status = True
        return result

    def begin(self):
        try:
            super().begin()
        except _STALE_CONNECTION_ERRORS as exc:
            if self._saw_status:
                raise http.client.HTTPException("interrupted response headers") from exc
            raise


@contextmanager
def _direct(request, timeout, provider):
    url = urllib.parse.urlsplit(request.full_url)
    tls = url.scheme == "https"
    origin = url.scheme, url.hostname, url.port or (443 if tls else 80)
    cls = http.client.HTTPSConnection if tls else http.client.HTTPConnection
    ttl = provider.get("keepalive_idle_sec", DEFAULT_PROVIDER["keepalive_idle_sec"])
    limit = provider.get("keepalive_max", DEFAULT_PROVIDER["keepalive_max"])
    conn = _POOL.take(origin, ttl)
    try:
        while True:
            reused = conn is not None
            if not reused:
                conn = cls(origin[1], origin[2], timeout=timeout)
                conn.response_class = _DirectResponse
            try:
                if reused:
                    conn.timeout = timeout
                    conn.sock.settimeout(timeout)   # a previous stream may have changed this
                conn.request("POST", request.selector or "/", request.data, dict(request.header_items()))
                answer = conn.getresponse()
                break
            except _STALE_CONNECTION_ERRORS:
                # Never replay a fresh request here.
                if not reused:
                    raise
                conn.close()
                conn = None
        with answer:
            yield answer
            drained = answer.isclosed() and answer.length in (None, 0) and not answer.will_close
        if drained and conn.sock is not None:
            _POOL.put(origin, conn, ttl, limit)
            conn = None
    finally:
        if conn is not None:
            conn.close()


# ── the client ─────────────────────────────────────────────────────────────────────────────────────────────────

class Client:
    def __init__(self, settings: Any, sleep: Callable[[float], None] = time.sleep) -> None:
        self.provider = dict(settings.provider)   # the key FILE's path is in here, never the key
        self._sleep = sleep
        self._dropped: set = set()                 # optional request fields this server does not know (``_optional_in``)
        self._taken: set = set()                   # … and the ones a request that was answered carried: it does know them
        self._lock = threading.Lock()              # the looks ask from several threads: both sets are read and written under it
        self._gate = RateGate()                    # … and one cooldown after a 429 / 529 (``variant`` clients share it)

    def variant(self, thinking: str) -> "Client":
        """This client asking with another thinking level.  What was learnt about the server (``_dropped``, ``_taken``)
        is the same sets for both, under one lock; a level this code does not know, or the one it already has, is this client itself."""
        if thinking not in THINKING_LEVELS or thinking == self.provider.get("thinking"):
            return self
        other = Client.__new__(type(self))
        other.__dict__.update(self.__dict__)       # (the same sets, lock, rate gate and ``_sleep``)
        other.provider = {**self.provider, "thinking": thinking}
        return other

    def background(self) -> "Client":
        """The client of the door's own looks: ``provider["background_thinking"]`` when it names a level, else this one.
        A look is a session of its own from its first request to its last, so a conversation never changes level."""
        return self.variant(str(self.provider.get("background_thinking") or ""))

    def _off(self) -> frozenset:
        with self._lock:
            return frozenset(self._dropped)

    def _drop(self, names: Any) -> None:
        with self._lock:
            self._dropped.update(names)

    def chat(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], tool_choice: str = "auto") -> Reply:
        """One request.  ``tool_choice="none"`` keeps the tool definitions but forbids calling them.

        A timeout or a network error is asked again once.  A rate limit (429 / 529) is asked again after each of
        ``rate_backoff_sec`` (2 s, 6 s, 15 s; the server's Retry-After when it is longer, ``rate_backoff_cap_sec`` at most),
        and the wait is noted on the gate every thread of this client shares: a request that starts meanwhile waits it out
        first instead of collecting a refusal of its own."""
        timing = _ChatTiming()
        waits, cap = self._rate_backoff()
        ahead = self._gate.pause()
        if ahead > 0:
            before = timing.elapsed()
            self._sleep(ahead)
            timing.gate_wait_ms = timing.elapsed() - before
        rate_tries = other_tries = 0
        while True:
            token = _CHAT_TIMING.set(timing)
            try:
                reply = self._request(system, messages, tools, tool_choice)
                reply.timing = timing.result()
                return reply
            except _EmptyLength as exc:
                # A single fresh response, never a recursive retry or a higher model cap.
                try:
                    reply = self.variant("off")._request(system, messages, tools, tool_choice)
                except _EmptyLength:
                    raise ModelError("bad_answer", "模型降低思考量重试一次后仍被截断，请核对模型的 max_tokens 上限。") from None
                for key, value in exc.usage.items():
                    reply.usage[key] = reply.usage.get(key, 0) + value
                reply.timing = timing.result()
                return reply
            except ModelError as e:
                e.timing = timing.result()
                if e.kind == "rate":
                    if rate_tries >= len(waits):
                        raise
                    pause = min(max(e.retry_after, waits[rate_tries]), cap)
                    rate_tries += 1
                    self._gate.hold(pause)
                elif e.kind in RETRY_KINDS and not other_tries:
                    other_tries, pause = 1, min(max(e.retry_after, RETRY_PAUSE), 10.0)
                else:
                    raise
                before = timing.elapsed()
                self._sleep(pause)
                timing.retry_wait_ms += timing.elapsed() - before
            finally:
                _CHAT_TIMING.reset(token)

    def _rate_backoff(self) -> Tuple[Tuple[float, ...], float]:
        """``(the waits after a rate limit, the longest one a Retry-After may ask for)``: the provider's, else the built-in ones."""
        waits, cap = self.provider.get("rate_backoff_sec"), self.provider.get("rate_backoff_cap_sec")
        if not (isinstance(waits, (list, tuple)) and all(_number(x) and x >= 0 for x in waits)):
            waits = RATE_BACKOFF_SEC
        cap = float(cap) if _number(cap) and cap > 0 else RATE_BACKOFF_CAP_SEC
        return tuple(min(float(x), cap) for x in waits), cap

    def _key(self) -> str:
        path = str(self.provider.get("key_file") or "")
        if not path:
            raise ModelError("auth", "没有写密钥文件：config.json 的 agent.provider.key_file 要指向存密钥的文件。")
        try:
            with open(os.path.expanduser(path), "r", encoding="utf-8-sig") as f:
                key = f.readline().strip()
        except (OSError, UnicodeDecodeError):
            raise ModelError("auth", f"密钥文件读不了：{path}")
        if not key:
            raise ModelError("auth", f"密钥文件是空的：{path}")
        return key

    def _request(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], tool_choice: str) -> Reply:
        p = self.provider
        key = self._key()
        base = str(p["base_url"]).rstrip("/")
        anthropic = p["protocol"] == "anthropic"
        trial: List[str] = []                # optional fields a 400 that named nothing may have been about: ONE request
        refused: Optional[ModelError] = None  # goes without any optional field to learn whether they were
        for _ in range(len(OPTIONAL_FIELDS) + 5):   # again only after an optional field was dropped (or left out to see)
            off = EVERY_OPTIONAL if trial else self._off()
            body = self._anthropic_body(system, messages, tools, tool_choice, off) if anthropic \
                else self._openai_body(system, messages, tools, tool_choice, off)
            self._ask_stream(body, anthropic, self._off())   # (streaming is no "optional field": a trial streams as well)
            headers = {"x-api-key": key, "anthropic-version": "2023-06-01"} if anthropic \
                else {"Authorization": "Bearer " + key}
            try:
                live_status.begin_request()
                data = self._post(base + ("/v1/messages" if anthropic else "/chat/completions"), headers, body, key)
            except ModelError as e:
                live_status.failed_request()
                if e.status != 400:
                    raise
                named = self._stream_named(body, e.detail)
                if named:                    # a server that does not stream (or not with ``stream_options``)
                    self._drop([named])
                    continue
                if refused is not None:      # refused without the extras as well: they were not the reason
                    raise refused
                detail, sent = e.detail.lower(), _optional_in(body)
                bad = [name for name in sent if any(word in detail for word in NAMED_BY[name.split(".")[0]])]
                if bad:
                    self._drop(bad)
                    continue
                with self._lock:             # (a field this server has answered before is not what it refuses now)
                    trial = [name for name in sent if name not in self._taken] if anthropic else []
                if not trial:
                    raise
                refused = e
                continue
            with self._lock:
                self._dropped.update(trial)  # answered without them: this server does not take them
                self._taken.update(_optional_in(body))
            return self._anthropic_reply(data) if anthropic else self._openai_reply(data)
        raise ModelError("refused", "模型不接受这次请求。")

    # ── streaming ──
    def _ask_stream(self, body: Dict[str, Any], anthropic: bool, off: Any) -> None:
        """``"stream": true`` (and on the openai protocol ``stream_options``) unless switched off or refused before."""
        if not self.provider.get("stream", True) or "stream" in off:
            return
        body["stream"] = True
        if not anthropic and "stream_options" not in off:
            body["stream_options"] = {"include_usage": True}

    @staticmethod
    def _stream_named(body: Dict[str, Any], detail: str) -> str:
        """Which streaming field a 400 is about: ``stream_options`` first (the request is made again streaming without
        it), else ``stream`` (made again without streaming); "" when it names neither or none was sent."""
        if "stream_options" in body and NAMES_STREAM_OPTIONS.search(detail or ""):
            return "stream_options"
        if body.get("stream") and NAMES_STREAM.search(detail or ""):
            return "stream"
        return ""

    def _idle(self) -> float:
        idle = self.provider.get("stream_idle_sec")
        return float(idle) if _number(idle) and idle > 0 else STREAM_IDLE_SEC

    def _read_stream(self, answer: Any, anthropic: bool, raw: Optional[bytes] = None,
                     deadline: Optional[float] = None) -> Dict[str, Any]:
        """The events of a streamed answer, read as they come, put back together into the JSON of a plain answer.  Every
        read may wait ``stream_idle_sec`` (the socket's timeout from here on), all of it is at most ``ANSWER_MAX``.
        ``raw``: the bytes of an answer that was read whole already (events under another Content-Type).
        ``deadline``：``time.monotonic()`` 的总时限，过了还没读完就是 ``timeout``（每读到一段核对一次）。"""
        idle = self._idle()
        if raw is None:
            sock = _socket_of(answer)
            if sock is not None:
                sock.settimeout(idle)
            read = lambda: answer.read1(STREAM_READ)   # noqa: E731
        else:
            pieces = iter((raw,))
            read = lambda: next(pieces, b"")           # noqa: E731
        parser, built = SSEParser(), (AnthropicStream() if anthropic else OpenAIStream())
        # 已整包读入的伪流式响应没有分段到达时间。
        timing = _CHAT_TIMING.get() if raw is None else None
        total = 0

        def take(events: List[Tuple[str, str]], last: bool) -> None:
            for name, data in events:
                if built.done:
                    return
                if not anthropic and data.strip() == "[DONE]":
                    built.done = True
                    return
                try:
                    event = json.loads(data)
                except ValueError:
                    if last:                         # (the stream ended in the middle of it)
                        raise ModelError("network", "模型的流式答复中途断了（最后一段不完整）。")
                    raise ModelError("bad_answer", "模型的流式答复读不懂（有一段不是 JSON）。")
                if not isinstance(event, dict):
                    raise ModelError("bad_answer", "模型的流式答复读不懂。")
                if anthropic and name == "error" and "type" not in event:
                    event = {"type": "error", "error": event.get("error", event)}
                live_status.stream_event(event, anthropic)
                built.take(event, timing)

        try:
            # With HTTP/1.1 chunked transfer the final SSE event precedes the framing
            # terminator. Consume it too, under the same idle and response size limits.
            drain = raw is None and isinstance(answer, _DirectResponse) and not answer.will_close
            while not built.done or drain:
                chunk = read()
                if not chunk:
                    break
                if timing:
                    timing.chunk_ms = timing.elapsed()
                    timing.stream.setdefault("first_chunk_ms", timing.chunk_ms)
                total += len(chunk)
                if total > ANSWER_MAX:
                    raise ModelError("bad_answer", "模型的答复太长，没有读完。")
                if deadline is not None and time.monotonic() > deadline:
                    raise ModelError("timeout", "模型的流式答复太慢，超过了总时限，没有读完。")
                take(parser.feed(chunk), False)
            if not built.done:
                take(parser.close(), True)
        except (socket.timeout, TimeoutError):
            raise ModelError("timeout", f"模型的流式答复停了 {idle:g} 秒没有新内容。")
        except (OSError, http.client.HTTPException) as e:   # (a dropped connection, a chunk cut off)
            raise ModelError("network", f"跟模型的连接断了（流式答复中途，{type(e).__name__}）。")
        if isinstance(answer, _DirectResponse) and not built.done:
            answer.will_close = True     # finish_reason alone is readable, but never reusable
        if not built.whole:
            raise ModelError("network", "模型的流式答复中途断了（没有收到结尾）。")
        return built.answer()

    def _post(self, url: str, headers: Dict[str, str], body: Dict[str, Any], key: str) -> Dict[str, Any]:
        timeout = float(self.provider.get("timeout_sec") or 120)
        streaming = bool(body.get("stream"))
        request = urllib.request.Request(url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"), method="POST",
                                         headers={**headers, "Content-Type": "application/json",
                                                  "Accept": "text/event-stream" if streaming else "application/json",
                                                  "User-Agent": "webot-agent/1"})
        sent = time.monotonic()
        timing = _CHAT_TIMING.get()
        if timing:
            timing.attempt(sent)
        try:
            if self.provider.get("proxy") != "env" and self.provider.get("keepalive", True) and request.type in ("http", "https"):
                response = _direct(request, timeout, self.provider)
            else:
                opener = urllib.request.build_opener() if self.provider.get("proxy") == "env" \
                    else urllib.request.build_opener(urllib.request.ProxyHandler({}))
                response = opener.open(request, timeout=timeout)
            with response as answer:
                if not 200 <= answer.status < 300:
                    raise self._http_failure(answer, key)
                data = self._read_answer(answer, streaming, sent + timeout * STREAM_TOTAL_FACTOR)
                if isinstance(answer, _DirectResponse) and answer.length:
                    raise ModelError("network", "模型的答复中途断了。")
                return data
        except ModelError as e:
            # A gateway can echo credentials inside an SSE error, too.
            if key and (key in e.text or key in e.detail):
                raise ModelError(e.kind, e.text.replace(key, "***"), e.detail.replace(key, "***"),
                                 e.status, e.retry_after) from None
            raise
        except urllib.error.HTTPError as e:
            with e:
                raise self._http_failure(e, key)
        except urllib.error.URLError as e:
            if isinstance(e.reason, (socket.timeout, TimeoutError)):
                raise ModelError("timeout", f"等了 {int(timeout)} 秒，模型没有答复。")
            raise ModelError("network", f"连不上模型的服务器（{type(e.reason).__name__}）。")
        except (socket.timeout, TimeoutError):
            raise ModelError("timeout", f"等了 {int(timeout)} 秒，模型没有答复。")
        except (OSError, http.client.HTTPException) as e:   # (a dropped connection, an answer cut off)
            raise ModelError("network", f"跟模型的连接断了（{type(e).__name__}）。")

    def _read_answer(self, answer, streaming: bool, deadline: float) -> Dict[str, Any]:
        content_type = answer.headers.get_content_type() if answer.headers is not None else ""
        if content_type == "text/event-stream":
            return self._read_stream(answer, self.provider.get("protocol") == "anthropic", deadline=deadline)
        raw = answer.read(ANSWER_MAX + 1)
        if len(raw) > ANSWER_MAX:
            raise ModelError("bad_answer", "模型的答复太长，没有读。")
        try:
            data = json.loads(raw.decode("utf-8"))
        except ValueError:
            if streaming and _looks_like_events(raw):   # a gateway that streams under another Content-Type
                return self._read_stream(answer, self.provider.get("protocol") == "anthropic", raw)
            raise ModelError("bad_answer", "模型的答复读不懂（不是完整的 JSON，可能被截断了）。")
        if not isinstance(data, dict):
            raise ModelError("bad_answer", "模型的答复读不懂。")
        return data

    def _http_failure(self, answer, key: str) -> ModelError:
        try:
            detail = answer.read(2000).decode("utf-8", "replace")
        except Exception:
            detail = ""
        try:
            retry_after = float(answer.headers.get("Retry-After") or 0)
        except (ValueError, TypeError, AttributeError):
            retry_after = 0.0
        return self._http_error(answer.code, detail, key, retry_after)

    @staticmethod
    def _http_error(status: int, text: str, key: str, retry_after: float) -> ModelError:
        detail = text
        try:
            error = json.loads(text).get("error")
            detail = str(error.get("message") if isinstance(error, dict) else error or text)
        except (ValueError, AttributeError):
            pass
        detail = " ".join(detail.replace(key, "***").split())[:300]
        kind = STATUS_KIND.get(status) or ("network" if status >= 500 else "refused")
        said = {"auth": "密钥不对，或者没有权限" if status != 402 else "账户余额不足", "rate": "模型那边限流了，请求太频繁",
                "timeout": "模型那边超时了", "network": "模型的服务器出错了"}.get(kind, "模型不接受这次请求")
        shown = f"：{detail}" if detail and kind in ("refused", "network") else ""
        return ModelError(kind, f"{said}（HTTP {status}）{shown}。", detail=detail, status=status, retry_after=retry_after)

    # ── openai ──
    def _openai_body(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], tool_choice: str,
                     off: Any = None) -> Dict[str, Any]:
        """``thinking``: ``off`` sends ``{"type": "disabled"}``; ``default`` and ``low`` name nothing (these endpoints have
        no common word for "a little").  ``temperature`` is 0 unless the provider names another."""
        p = self.provider
        off = self._off() if off is None else off
        body: Dict[str, Any] = {"model": p["model"],
                                "messages": _to_openai(system, messages, bool(p.get("vision", True)), p),
                                "max_tokens": p["max_tokens"]}
        if tools:
            body["tools"] = [{"type": "function", "function": {"name": t.name, "description": t.about, "parameters": t.schema}}
                             for t in tools]
            if tool_choice == "none":
                body["tool_choice"] = "none"
        if p.get("thinking", "off") == "off" and "thinking.disabled" not in off:
            body["thinking"] = {"type": "disabled"}
        if "temperature" not in off:
            body["temperature"] = 0 if p.get("temperature") is None else p["temperature"]
        return body

    @staticmethod
    def _openai_reply(data: Dict[str, Any]) -> Reply:
        try:
            choice = data["choices"][0]
            msg = choice["message"]
            content = msg.get("content")
        except (KeyError, IndexError, TypeError, AttributeError):
            raise ModelError("bad_answer", "模型的答复读不懂（没有 choices）。")
        if isinstance(content, list):
            content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
        text = content if isinstance(content, str) else ""
        calls = []
        for n, c in enumerate(msg.get("tool_calls") or [], 1):
            fn = (c or {}).get("function") or {}
            if not isinstance(fn.get("name"), str) or not fn["name"]:
                raise ModelError("bad_answer", "模型的答复读不懂（工具调用没有名字）。")
            calls.append({"id": str(c.get("id") or f"call_{n}"), "name": fn["name"], "args": _parse_args(fn.get("arguments"))})
        finish = choice.get("finish_reason")
        if finish == "content_filter":
            raise ModelError("refused", "模型没有回答这一条（被它那边的内容审查拦了）。")
        if finish in ("insufficient_system_resource", "aborted") and not calls:
            raise ModelError("network", "模型那边资源不够，没有答完。")
        stop = "tools" if calls else ("length" if finish == "length" else "end")
        extra = {"reasoning_content": msg["reasoning_content"]} if isinstance(msg.get("reasoning_content"), str) \
            and msg["reasoning_content"] else {}
        usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
        used = {"in": int(usage.get("prompt_tokens") or 0), "out": int(usage.get("completion_tokens") or 0)}
        details = usage.get("prompt_tokens_details") if isinstance(usage.get("prompt_tokens_details"), dict) else {}
        cached = _whole(details.get("cached_tokens")) or _whole(usage.get("prompt_cache_hit_tokens"))
        if cached:                                          # (P9.1: part of ``in``, read from the server's prompt cache)
            used["cache_read"] = cached
        return Reply(text, calls, _neutral(text, calls, extra, stop, used), used, stop)

    # ── anthropic ──
    def _anthropic_body(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], tool_choice: str,
                        off: Any = None) -> Dict[str, Any]:
        """``off``: the optional fields to leave out (what the server refused before; None = what this client remembers)."""
        p = self.provider
        off = self._off() if off is None else off
        body: Dict[str, Any] = {"model": p["model"], "max_tokens": p["max_tokens"], "system": system,
                                "messages": _to_anthropic(messages, bool(p.get("vision", True)), p)}
        if tools:
            body["tools"] = [{"name": t.name, "description": t.about, "input_schema": t.schema} for t in tools]
            if tool_choice == "none":
                body["tool_choice"] = {"type": "none"}
        level = p.get("thinking", "default")
        budget = LOW_BUDGET if level == "low" else _whole(p.get("thinking_budget")) if level == "default" else 0
        if level == "off" and "thinking.disabled" not in off:
            body["thinking"] = {"type": "disabled"}
        elif budget and "thinking.enabled" not in off and _whole(p.get("max_tokens")) > budget:
            body["thinking"] = {"type": "enabled", "budget_tokens": budget}
        elif level in ("off", "low") and "output_config" not in off:
            body["output_config"] = {"effort": "low"}       # the server refused the field above: its other word for "little"
        thinks = (body.get("thinking") or {}).get("type") == "enabled"
        if p.get("temperature") is not None and not thinks and "temperature" not in off:
            body["temperature"] = p["temperature"]          # (a request that thinks takes no temperature of ours)
        if p.get("prompt_cache", True) and "cache_control" not in off:
            _mark_cache(body)
        return body

    @staticmethod
    def _anthropic_reply(data: Dict[str, Any]) -> Reply:
        blocks = data.get("content")
        if not isinstance(blocks, list):
            raise ModelError("bad_answer", "模型的答复读不懂（没有 content）。")
        text = "".join(b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text")
        calls = [{"id": str(b.get("id") or f"call_{n}"), "name": str(b.get("name") or ""),
                  "args": b["input"] if isinstance(b.get("input"), dict) else {"_raw": json.dumps(b.get("input"))}}
                 for n, b in enumerate((b for b in blocks if isinstance(b, dict) and b.get("type") == "tool_use"), 1)]
        reason = data.get("stop_reason")
        if reason == "refusal":
            raise ModelError("refused", "模型没有回答这一条（它那边拒绝了）。")
        stop = "tools" if calls else ("length" if reason == "max_tokens" else "end")
        thinking = any(isinstance(b, dict) and b.get("type") in ("thinking", "redacted_thinking") for b in blocks)
        usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
        tokens_in = sum(int(usage.get(k) or 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
        used = {"in": tokens_in, "out": int(usage.get("output_tokens") or 0)}
        for name, key in (("cache_read", "cache_read_input_tokens"), ("cache_write", "cache_creation_input_tokens")):
            if int(usage.get(key) or 0):                    # (in the trajectory: whether the prompt cache is being hit)
                used[name] = int(usage.get(key) or 0)
        return Reply(text, calls, _neutral(text, calls, {"anthropic_content": blocks} if thinking else {}, stop, used), used, stop)
