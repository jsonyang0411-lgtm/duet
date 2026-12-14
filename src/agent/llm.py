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

The key is read from its file for each request and lives in a local variable only: never in an object, a log or an
exception text.  Standard library only (Pillow is used for pictures when it is installed).
"""

from __future__ import annotations

import base64
import http.client
import io
import json
import os
import socket
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple, Union

ANSWER_MAX = 8 << 20            # bytes of an answer read at most
IMAGE_SIDE = 1568               # longest side sent, px
IMAGE_MAX_BYTES = 5 << 20       # a picture sent as it is must not be bigger
IMAGE_READ_MAX = 40 << 20       # a file bigger than this is not even read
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


class ModelError(Exception):
    """The model could not be asked or did not answer.  ``kind``: auth | rate | timeout | network | refused |
    bad_answer.  ``text`` is a plain Chinese sentence for the operator; it never holds the key."""

    def __init__(self, kind: str, text: str, detail: str = "", status: int = 0, retry_after: float = 0.0) -> None:
        super().__init__(text)
        self.kind, self.text, self.detail, self.status, self.retry_after = kind, text, detail, status, retry_after


@dataclass
class Reply:
    text: str
    tool_calls: List[Dict[str, Any]] = field(default_factory=list)   # {"id", "name", "args"}
    message: Dict[str, Any] = field(default_factory=dict)            # the assistant message to append (neutral format)
    usage: Dict[str, int] = field(default_factory=lambda: {"in": 0, "out": 0})
    stop: str = "end"                                                 # "end" | "tools" | "length"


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


def encode_image(path: Any, vision: bool = True) -> Union[Tuple[str, str], str]:
    """``(media type, base64 text)`` of a picture file, or a Chinese sentence saying why the model gets none."""
    name = Path(str(path)).name

    def sentence(why: str) -> str:
        return f"（图片「{name}」没有发给模型：{why}）"

    if not vision:
        return sentence("这个模型看不了图片")
    try:
        if os.path.getsize(path) > IMAGE_READ_MAX:
            return sentence("文件太大")
        with open(path, "rb") as f:
            raw = f.read()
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
    return mime, base64.b64encode(raw).decode("ascii")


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


def _neutral(text: str, calls: List[Dict[str, Any]], extra: Dict[str, Any], stop: str) -> Dict[str, Any]:
    content: List[Dict[str, Any]] = [{"type": "text", "text": text}] if text else []
    content += [{"type": "tool_use", "id": c["id"], "name": c["name"], "args": c["args"]} for c in calls]
    if not content:
        raise ModelError("bad_answer", "模型的答复被截断，一个字都没出来（max_tokens 可能太小）。" if stop == "length"
                         else "模型的答复是空的。")
    message: Dict[str, Any] = {"role": "assistant", "content": content}
    if extra:
        message["extra"] = extra
    return message


def _to_openai(system: str, messages: List[Dict[str, Any]], vision: bool) -> List[Dict[str, Any]]:
    def image(path: Any) -> Dict[str, Any]:
        got = encode_image(path, vision)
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


def _to_anthropic(messages: List[Dict[str, Any]], vision: bool) -> List[Dict[str, Any]]:
    def image(path: Any) -> Dict[str, Any]:
        got = encode_image(path, vision)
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
        waits, cap = self._rate_backoff()
        ahead = self._gate.pause()
        if ahead > 0:
            self._sleep(ahead)
        rate_tries = other_tries = 0
        while True:
            try:
                return self._request(system, messages, tools, tool_choice)
            except ModelError as e:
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
                self._sleep(pause)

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
        for _ in range(len(OPTIONAL_FIELDS) + 3):   # again only after an optional field was dropped (or left out to see)
            off = EVERY_OPTIONAL if trial else self._off()
            body = self._anthropic_body(system, messages, tools, tool_choice, off) if anthropic \
                else self._openai_body(system, messages, tools, tool_choice, off)
            headers = {"x-api-key": key, "anthropic-version": "2023-06-01"} if anthropic \
                else {"Authorization": "Bearer " + key}
            try:
                data = self._post(base + ("/v1/messages" if anthropic else "/chat/completions"), headers, body, key)
            except ModelError as e:
                if e.status != 400:
                    raise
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

    def _post(self, url: str, headers: Dict[str, str], body: Dict[str, Any], key: str) -> Dict[str, Any]:
        timeout = float(self.provider.get("timeout_sec") or 120)
        request = urllib.request.Request(url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"), method="POST",
                                         headers={**headers, "Content-Type": "application/json",
                                                  "Accept": "application/json", "User-Agent": "webot-agent/1"})
        opener = urllib.request.build_opener() if self.provider.get("proxy") == "env" \
            else urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(request, timeout=timeout) as answer:
                raw = answer.read(ANSWER_MAX + 1)
        except urllib.error.HTTPError as e:
            try:
                detail = e.read(2000).decode("utf-8", "replace")
            except Exception:
                detail = ""
            retry_after = 0.0
            try:
                retry_after = float(e.headers.get("Retry-After") or 0)
            except (ValueError, TypeError, AttributeError):
                pass
            status = e.code
            e.close()
            raise self._http_error(status, detail, key, retry_after)
        except urllib.error.URLError as e:
            if isinstance(e.reason, (socket.timeout, TimeoutError)):
                raise ModelError("timeout", f"等了 {int(timeout)} 秒，模型没有答复。")
            raise ModelError("network", f"连不上模型的服务器（{type(e.reason).__name__}）。")
        except (socket.timeout, TimeoutError):
            raise ModelError("timeout", f"等了 {int(timeout)} 秒，模型没有答复。")
        except (OSError, http.client.HTTPException) as e:   # (a dropped connection, an answer cut off)
            raise ModelError("network", f"跟模型的连接断了（{type(e).__name__}）。")
        if len(raw) > ANSWER_MAX:
            raise ModelError("bad_answer", "模型的答复太长，没有读。")
        try:
            data = json.loads(raw.decode("utf-8"))
        except ValueError:
            raise ModelError("bad_answer", "模型的答复读不懂（不是完整的 JSON，可能被截断了）。")
        if not isinstance(data, dict):
            raise ModelError("bad_answer", "模型的答复读不懂。")
        return data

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
        body: Dict[str, Any] = {"model": p["model"], "messages": _to_openai(system, messages, bool(p.get("vision", True))),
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
        return Reply(text, calls, _neutral(text, calls, extra, stop),
                     {"in": int(usage.get("prompt_tokens") or 0), "out": int(usage.get("completion_tokens") or 0)}, stop)

    # ── anthropic ──
    def _anthropic_body(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], tool_choice: str,
                        off: Any = None) -> Dict[str, Any]:
        """``off``: the optional fields to leave out (what the server refused before; None = what this client remembers)."""
        p = self.provider
        off = self._off() if off is None else off
        body: Dict[str, Any] = {"model": p["model"], "max_tokens": p["max_tokens"], "system": system,
                                "messages": _to_anthropic(messages, bool(p.get("vision", True)))}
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
        return Reply(text, calls, _neutral(text, calls, {"anthropic_content": blocks} if thinking else {}, stop), used, stop)
