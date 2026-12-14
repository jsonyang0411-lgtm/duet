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
  this client's life and the request is made again.  ``provider["thinking"] = "default"`` (not in settings.py yet)
  leaves thinking to the server.
* Tried for real on 2026-12-09 (deepseek-flash, openai protocol): tool calls and picture input work with thinking
  disabled; with the server's own default a tool-call reply came back with reasoning_content once and without once,
  and a request that carried it back was accepted.
* ``max_tokens`` is the output cap on both protocols (Kimi calls it deprecated but still takes it).

Streaming (``provider["stream"]``, on in settings.py's defaults; a provider dict without it does not stream): the
request asks for server-sent events and the pieces are put back together into the very answer a plain request gets
(text, tool calls whose arguments came in fragments, reasoning_content / thinking blocks, finish reason, usage), so
nothing after ``_post`` knows the difference.  ``timeout_sec`` is then the longest SILENCE (before the headers, between
two events), and the whole answer may take ``STREAM_TOTAL_FACTOR`` times as long.  A server that ignores ``stream``
and answers plain JSON is read as before; an OpenAI-style server that does not know ``stream_options`` (asked for the
usage) answers 400 naming it and it is dropped like the other optional fields.  An error sent inside the stream is a
ModelError like an HTTP one.

Timing (``Reply.timing``, written to the trajectory by loop.py and to the log by the live-ops advisor): ``build`` is the
seconds spent turning the history into the request body (pictures are re-encoded here every request), ``wait`` from
sending it to the answer's headers, ``read`` reading the answer.  Streamed (``streamed``: true): ``first_token`` is the
time from sending to the first piece of anything the model wrote (reasoning included: the TTFT), ``first_answer`` to
the first piece of its answer (text or a tool call; after the thinking), ``generate`` from the first piece to the last.
Not streamed, ``wait`` holds the server's queue, the prompt's prefill AND the whole generation.  ``bytes`` / ``images``
/ ``messages`` say how big the request was; ``attempts`` and ``retry_wait`` what the retries cost (``failed``: the
kind and seconds of each failed attempt); ``out_per_sec`` is the output tokens over the generation (streamed) or the
wait (not).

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
OPTIONAL_FIELDS = ("thinking", "temperature", "stream_options")
STREAM_TOTAL_FACTOR = 5         # a streamed answer may take this many times timeout_sec in all
STREAM_LINE_MAX = 1 << 20       # one line of the event stream, bytes
STATUS_KIND = {401: "auth", 402: "auth", 403: "auth", 408: "timeout", 429: "rate", 529: "rate"}
EMPTY = "（空）"


class ModelError(Exception):
    """The model could not be asked or did not answer.  ``kind``: auth | rate | timeout | network | refused |
    bad_answer.  ``text`` is a plain Chinese sentence for the operator; it never holds the key."""

    def __init__(self, kind: str, text: str, detail: str = "", status: int = 0, retry_after: float = 0.0) -> None:
        super().__init__(text)
        self.kind, self.text, self.detail, self.status, self.retry_after = kind, text, detail, status, retry_after
        self.timing: Dict[str, Any] = {}       # set by Client.chat (the same keys as Reply.timing)


@dataclass
class Reply:
    text: str
    tool_calls: List[Dict[str, Any]] = field(default_factory=list)   # {"id", "name", "args"}
    message: Dict[str, Any] = field(default_factory=dict)            # the assistant message to append (neutral format)
    usage: Dict[str, int] = field(default_factory=lambda: {"in": 0, "out": 0})
    stop: str = "end"                                                 # "end" | "tools" | "length"
    timing: Dict[str, Any] = field(default_factory=dict)             # see the module's note on timing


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


# ── the client ─────────────────────────────────────────────────────────────────────────────────────────────────

class Client:
    def __init__(self, settings: Any, sleep: Callable[[float], None] = time.sleep) -> None:
        self.provider = dict(settings.provider)   # the key FILE's path is in here, never the key
        self._sleep = sleep
        self._dropped: set = set()                 # optional request fields this server does not know
        self._timing: Dict[str, Any] = {}          # the attempt being made (see the module's note on timing)

    def chat(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], tool_choice: str = "auto") -> Reply:
        """One request.  ``tool_choice="none"`` keeps the tool definitions but forbids calling them."""
        started = time.monotonic()
        failed: List[Dict[str, Any]] = []
        retry_wait = 0.0
        for attempt in (1, 2):
            self._timing = {}
            tried = time.monotonic()
            try:
                reply = self._request(system, messages, tools, tool_choice)
            except ModelError as e:
                failed.append({"kind": e.kind, "status": e.status, "seconds": round(time.monotonic() - tried, 2)})
                e.timing = {**self._timing, "attempts": attempt, "failed": failed,
                            "retry_wait": round(retry_wait, 2), "total": round(time.monotonic() - started, 2)}
                if attempt == 2 or e.kind not in RETRY_KINDS:
                    raise
                pause = min(max(e.retry_after, RETRY_PAUSE), 10.0)
                retry_wait += pause
                self._sleep(pause)
                continue
            reply.timing = {**self._timing, "attempts": attempt, "retry_wait": round(retry_wait, 2),
                            "total": round(time.monotonic() - started, 2), **({"failed": failed} if failed else {})}
            out = reply.usage.get("out") or 0
            span = reply.timing.get("generate") if reply.timing.get("streamed") else reply.timing.get("wait")
            if out and span and span > 0:
                reply.timing["out_per_sec"] = round(out / span, 1)
            return reply
        raise AssertionError("unreachable")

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
        for _ in range(3):   # again only after an optional field was dropped
            built = time.monotonic()
            body = self._anthropic_body(system, messages, tools, tool_choice) if anthropic \
                else self._openai_body(system, messages, tools, tool_choice)
            self._timing["build"] = round(self._timing.get("build", 0.0) + time.monotonic() - built, 3)
            self._timing["messages"] = len(messages)
            self._timing["images"] = sum(1 for m in messages for b in _blocks(m) if b.get("type") == "image") \
                + sum(len(b.get("images") or []) for m in messages for b in _blocks(m) if b.get("type") == "tool_result")
            headers = {"x-api-key": key, "anthropic-version": "2023-06-01"} if anthropic \
                else {"Authorization": "Bearer " + key}
            try:
                data = self._post(base + ("/v1/messages" if anthropic else "/chat/completions"), headers, body, key, anthropic)
            except ModelError as e:
                bad = [f for f in OPTIONAL_FIELDS if f in body and f in e.detail.lower()] if e.status == 400 else []
                if not bad:
                    raise
                self._dropped.update(bad)
                self._timing["field_retries"] = self._timing.get("field_retries", 0) + 1
                continue
            return self._anthropic_reply(data) if anthropic else self._openai_reply(data)
        raise ModelError("refused", "模型不接受这次请求。")

    def _post(self, url: str, headers: Dict[str, str], body: Dict[str, Any], key: str,
              anthropic: bool = False) -> Dict[str, Any]:
        timeout = float(self.provider.get("timeout_sec") or 120)
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self._timing["bytes"] = len(payload)
        streamed = bool(body.get("stream"))
        request = urllib.request.Request(url, data=payload, method="POST",
                                         headers={**headers, "Content-Type": "application/json",
                                                  "Accept": "text/event-stream" if streamed else "application/json",
                                                  "User-Agent": "webot-agent/1"})
        opener = urllib.request.build_opener() if self.provider.get("proxy") == "env" \
            else urllib.request.build_opener(urllib.request.ProxyHandler({}))
        sent = time.monotonic()
        try:
            with opener.open(request, timeout=timeout) as answer:
                headed = time.monotonic()
                self._timing["wait"] = round(headed - sent, 2)
                kind = str(answer.headers.get("Content-Type") or "").lower()
                if streamed and "text/event-stream" in kind:
                    data = self._read_stream(answer, anthropic, sent, sent + timeout * STREAM_TOTAL_FACTOR, key)
                    self._timing["read"] = round(time.monotonic() - headed, 2)
                    return data
                raw = answer.read(ANSWER_MAX + 1)
                self._timing["read"] = round(time.monotonic() - headed, 2)
        except urllib.error.HTTPError as e:
            self._timing["wait"] = round(time.monotonic() - sent, 2)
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

    # ── the event stream ──
    def _events(self, answer: Any, deadline: float, key: str):
        """The JSON of each ``data:`` event of a server-sent event stream (``[DONE]`` ends it)."""
        total, lines = 0, []
        while True:
            if time.monotonic() > deadline:
                raise ModelError("timeout", "模型的答复太慢，流式输出超过了总时限，没有读完。")
            line = answer.readline(STREAM_LINE_MAX + 1)
            total += len(line)
            if total > ANSWER_MAX or len(line) > STREAM_LINE_MAX:
                raise ModelError("bad_answer", "模型的答复太长，没有读。")
            text = line.decode("utf-8", "replace").rstrip("\r\n") if line else ""
            if text.startswith("data:"):
                lines.append(text[5:].lstrip(" "))
                continue
            if text and line:                                 # (event:, id:, retry:, a comment: nothing to read)
                continue
            if lines:                                         # a blank line (or the end) closes an event
                data, lines = "\n".join(lines), []
                if data.strip() == "[DONE]":
                    return
                try:
                    event = json.loads(data)
                except ValueError:
                    raise ModelError("bad_answer", "模型的流式答复读不懂（有一段不是 JSON）。")
                if isinstance(event, dict):
                    self._stream_error(event, key)
                    yield event
            if not line:
                return

    @staticmethod
    def _stream_error(event: Dict[str, Any], key: str) -> None:
        """An error sent inside the stream (the status was already 200): the same ModelError as an HTTP one."""
        error = event.get("error")
        if event.get("type") != "error" and not error:
            return
        error = error if isinstance(error, dict) else {"message": str(error)}
        detail = " ".join(str(error.get("message") or error.get("type") or "").replace(key, "***").split())[:300]
        kind = {"overloaded_error": "rate", "rate_limit_error": "rate", "api_error": "network",
                "authentication_error": "auth", "permission_error": "auth"}.get(str(error.get("type") or ""), "network")
        said = {"rate": "模型那边限流了，请求太频繁", "auth": "密钥不对，或者没有权限"}.get(kind, "模型的服务器在输出途中出错了")
        raise ModelError(kind, f"{said}（流式输出中）" + (f"：{detail}。" if detail and kind == "network" else "。"), detail=detail)

    def _mark(self, sent: float, answer: bool) -> None:
        now = time.monotonic()
        if "first_token" not in self._timing:
            self._timing["first_token"] = round(now - sent, 2)
            self._first = now
        if answer and "first_answer" not in self._timing:
            self._timing["first_answer"] = round(now - sent, 2)
        self._last = now

    def _read_stream(self, answer: Any, anthropic: bool, sent: float, deadline: float, key: str) -> Dict[str, Any]:
        """The events put back together into the answer a plain request gets (then read by ``_openai_reply`` /
        ``_anthropic_reply`` as always)."""
        self._timing["streamed"] = True
        self._first = self._last = 0.0
        data = self._anthropic_stream(answer, sent, deadline, key) if anthropic else self._openai_stream(answer, sent, deadline, key)
        if self._first:
            self._timing["generate"] = round(self._last - self._first, 2)
        return data

    def _openai_stream(self, answer: Any, sent: float, deadline: float, key: str) -> Dict[str, Any]:
        text, reasoning, calls, finish, usage, seen = [], [], {}, None, {}, False
        for event in self._events(answer, deadline, key):
            seen = True
            if isinstance(event.get("usage"), dict):
                usage = event["usage"]
            for choice in event.get("choices") or []:
                if not isinstance(choice, dict) or choice.get("index", 0) != 0:
                    continue
                if isinstance(choice.get("usage"), dict):          # (Kimi puts it here, in the last piece)
                    usage = choice["usage"]
                finish = choice.get("finish_reason") or finish
                delta = choice.get("delta") if isinstance(choice.get("delta"), dict) else {}
                if isinstance(delta.get("reasoning_content"), str) and delta["reasoning_content"]:
                    reasoning.append(delta["reasoning_content"])
                    self._mark(sent, False)
                if isinstance(delta.get("content"), str) and delta["content"]:
                    text.append(delta["content"])
                    self._mark(sent, True)
                for n, piece in enumerate(delta.get("tool_calls") or []):
                    if not isinstance(piece, dict):
                        continue
                    slot = calls.setdefault(piece.get("index", n), {"id": "", "name": "", "args": []})
                    fn = piece.get("function") if isinstance(piece.get("function"), dict) else {}
                    slot["id"] = slot["id"] or str(piece.get("id") or "")
                    if isinstance(fn.get("name"), str) and fn["name"] and not slot["name"]:
                        slot["name"] = fn["name"]
                    if isinstance(fn.get("arguments"), str):
                        slot["args"].append(fn["arguments"])
                    self._mark(sent, True)
        if not seen:
            raise ModelError("bad_answer", "模型的流式答复是空的。")
        message: Dict[str, Any] = {"content": "".join(text)}
        if reasoning:
            message["reasoning_content"] = "".join(reasoning)
        if calls:
            message["tool_calls"] = [{"id": c["id"] or None, "type": "function",
                                      "function": {"name": c["name"], "arguments": "".join(c["args"])}}
                                     for _, c in sorted(calls.items(), key=lambda kv: kv[0] if isinstance(kv[0], int) else 0)]
        return {"choices": [{"message": message, "finish_reason": finish}], "usage": usage}

    def _anthropic_stream(self, answer: Any, sent: float, deadline: float, key: str) -> Dict[str, Any]:
        blocks: Dict[int, Dict[str, Any]] = {}
        partial: Dict[int, List[str]] = {}
        stop, usage, seen = None, {}, False
        for event in self._events(answer, deadline, key):
            seen = True
            kind = event.get("type")
            if kind == "message_start":
                usage.update((event.get("message") or {}).get("usage") or {})
            elif kind == "content_block_start" and isinstance(event.get("content_block"), dict):
                blocks[int(event.get("index", len(blocks)))] = dict(event["content_block"])
            elif kind == "content_block_delta" and isinstance(event.get("delta"), dict):
                i, delta = int(event.get("index", 0)), event["delta"]
                block = blocks.setdefault(i, {"type": "text", "text": ""})
                if delta.get("type") == "text_delta":
                    block["text"] = block.get("text", "") + str(delta.get("text") or "")
                    self._mark(sent, True)
                elif delta.get("type") == "input_json_delta":
                    partial.setdefault(i, []).append(str(delta.get("partial_json") or ""))
                    self._mark(sent, True)
                elif delta.get("type") == "thinking_delta":
                    block["thinking"] = block.get("thinking", "") + str(delta.get("thinking") or "")
                    self._mark(sent, False)
                elif delta.get("type") == "signature_delta":
                    block["signature"] = str(delta.get("signature") or "")
            elif kind == "message_delta":
                stop = (event.get("delta") or {}).get("stop_reason") or stop
                usage.update(event.get("usage") or {})
        if not seen:
            raise ModelError("bad_answer", "模型的流式答复是空的。")
        for i, pieces in partial.items():
            raw = "".join(pieces)
            try:
                blocks[i]["input"] = json.loads(raw) if raw.strip() else {}
            except ValueError:
                blocks[i]["input"] = raw            # (read as {"_raw": …} by _anthropic_reply)
        return {"content": [blocks[i] for i in sorted(blocks)], "stop_reason": stop, "usage": usage}

    # ── openai ──
    def _openai_body(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], tool_choice: str) -> Dict[str, Any]:
        p = self.provider
        body: Dict[str, Any] = {"model": p["model"], "messages": _to_openai(system, messages, bool(p.get("vision", True))),
                                "max_tokens": p["max_tokens"]}
        if tools:
            body["tools"] = [{"type": "function", "function": {"name": t.name, "description": t.about, "parameters": t.schema}}
                             for t in tools]
            if tool_choice == "none":
                body["tool_choice"] = "none"
        if p.get("thinking", "off") == "off" and "thinking" not in self._dropped:
            body["thinking"] = {"type": "disabled"}
        if p.get("temperature", 0) is not None and "temperature" not in self._dropped:
            body["temperature"] = p.get("temperature", 0)
        if p.get("stream") is True:
            body["stream"] = True
            if "stream_options" not in self._dropped:
                body["stream_options"] = {"include_usage": True}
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
    def _anthropic_body(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], tool_choice: str) -> Dict[str, Any]:
        p = self.provider
        body: Dict[str, Any] = {"model": p["model"], "max_tokens": p["max_tokens"], "system": system,
                                "messages": _to_anthropic(messages, bool(p.get("vision", True)))}
        if tools:
            body["tools"] = [{"name": t.name, "description": t.about, "input_schema": t.schema} for t in tools]
            if tool_choice == "none":
                body["tool_choice"] = {"type": "none"}
        if p.get("stream") is True:
            body["stream"] = True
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
        return Reply(text, calls, _neutral(text, calls, {"anthropic_content": blocks} if thinking else {}, stop),
                     {"in": tokens_in, "out": int(usage.get("output_tokens") or 0)}, stop)
