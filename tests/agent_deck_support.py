"""Shared setup of tests/test_agent_deck*.py: a fake 腾讯文档 SLIDES service and the agent's store, tools and settings around it.

Not a test module.  ``FakeSlides`` is an HTTP server on 127.0.0.1 that speaks the MCP the way ``FakeDocs`` of
tests/test_assistant_doc.py does (JSON-RPC over HTTP, JSON or SSE answers, a session id, a token) and keeps ONE deck in memory
(pages -> shapes with ids, kinds, texts; tables; groups; pictures).

The READ tools answer in the shapes the REAL service was seen to answer (2026-12-10, through mcporter on a real deck): every
slide_* answer is ``{"data": {…}, "trace_id": …}``; ``manage.query_file_info`` is flat (``title``); slide_get_info has
``slide_count``, ``slide_ids``, ``w_pt``, ``h_pt``; slide_get_page_info has ``shapes`` whose items have ``id`` (not ``shape_id``),
a LOWER-CASE ``type``, ``text`` (ending with ``\\r``), ``bounds`` in points (all 0 for a box inherited from the layout); a table
shape has NO cells in it: ``slide_get_text`` of the table shape without row / col answers ``cells`` (all of them, with
``is_merge_continue``); ``slide_get_text`` has ``text`` and ``length`` (UTF-16, the final ``\\r`` counted);
``slide_find_text`` has ``matches``; ``slide_get_table_info`` does not exist (calling it is an error).  The WRITE tools as the real
service did them on a practice deck (2026-12-16): ``slide_duplicate_slide`` without ``target_page_index`` puts the copy at the very
front; a shape given ``styles`` (one dict per UTF-16 unit) answers them as ``runs``, and an insert / delete / cell write in it
drops them all (the real service mis-places them), ``slide_set_text_property`` sets them again.

Every ``tools/call`` is recorded, and every tool name that was ever called (all instances, every test of a module) goes into
``CALL_LOG``: ``allowlist_guard`` (a module-scoped autouse fixture the test modules import) fails the module when a tool outside
slides.py's two allow-lists was called.  No request goes to docs.qq.com: ``DeckEnv`` points assistant.json at the fake and moves
tdocs.ENDPOINT there too.  Every file id, title, brand, price and token here is made up.
"""

import base64
import copy
import dataclasses
import json
import struct
import threading
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from src.agent import proposals as P
from src.agent import settings as agent_settings
from src.agent import slides
from src.agent.base import Ctx, Registry
from src.agent.tools import deck_tools

TOKEN = "TEST-deck-token-0000-made-up"
FILE = "FAKEDECK01"
LINK = f"https://docs.qq.com/slide/{FILE}"
CALL_LOG: list = []                      # every service tool name any FakeSlides was asked for, in every test of the process
ALLOWED = set(slides.READ_TOOLS) | set(slides.WRITE_TOOLS)


@pytest.fixture(scope="module", autouse=True)
def allowlist_guard():
    """After the last test of a module: nothing but the two allow-lists of slides.py was ever called, and nothing reached an
    unimplemented tool of the fake."""
    start = len(CALL_LOG)
    yield
    names = CALL_LOG[start:]
    stray = sorted({n for n in names if n not in ALLOWED})
    assert not stray, f"tools outside the allow-lists were called: {stray}"


class Failure(Exception):
    """A tool call the fake answers with an error."""


# ── a deck ──────────────────────────────────────────────────────────────────────────────────────────────────────

def shape(sid, text="", kind="shape", x=10.0, y=10.0, w=200.0, h=40.0, **more):
    """A box.  ``text`` "" is an empty box (just the paragraph mark); " " is the empty-looking box the real service has (" \\r").  A
    newline in ``text`` is a paragraph mark (``\\r``) as the service keeps it."""
    out = {"id": sid, "type": kind, "x": x, "y": y, "w": w, "h": h, **more}
    if kind == "shape":
        out["text"] = text.replace("\n", "\r") + "\r"
    return out


def table(sid, rows, x=500.0, y=380.0, w=300.0, h=80.0, merged=()):
    """``merged``: ``(row, col, anchor_row, anchor_col)`` of the continuation cells of a merge."""
    return {"id": sid, "type": "table", "x": x, "y": y, "w": w, "h": h, "cells": [[(c + "\r") for c in row] for row in rows],
            "merged": [list(m) for m in merged]}


MAIN = "【品牌名】：\n【产品名】：\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】："
PRICE = "日常价：\n直播间价：\n优惠券：\n能否叠加平台券："
SIZE = "尺码表：\n鞋子是否正码正拍 ：   跟高："
SEND = "寄样尺码颜色：\n是否七天无理由：是\n有无运费险：\n能否提供赠品："
WHITE = "请上传官方白底图！"
HOWTO = "辛苦复制后填写，不要删掉别人的手卡，尺码表一定要填写。"
SIZE_TABLE = [["尺码", "xs", "s", "m", "l", "xl"], ["建议身高", "", "", "", "", ""], ["建议体重", "", "", "", "", ""]]


def template_page(prefix="t"):
    """The agency's blank template as the real deck has it: a price box of label lines, a picture, ONE big box of label lines (品牌名 /
    产品名 / …, nothing after the colons), instruction boxes, a size box, a 3x6 table whose first row and column are the agency's, and a
    box of label lines of which one carries a default value (「是」)."""
    p = prefix
    return {"slide_id": f"{p}-slide", "shapes": [
        shape(f"{p}-price", PRICE, y=20, h=100),
        shape(f"{p}-pic", "", kind="picture", x=600.0, y=100.0, w=300.0, h=300.0),
        shape(f"{p}-main", MAIN, y=140, h=200),
        shape(f"{p}-white", WHITE, y=350),
        shape(f"{p}-size", SIZE, y=390, h=60),
        table(f"{p}-table", SIZE_TABLE, y=460),
        shape(f"{p}-howto", HOWTO, y=500),
        shape(f"{p}-send", SEND, x=300.0, y=140, h=100),
    ]}


def filled_page(prefix, brand, name="测试家居服"):
    """Another brand's (or our own) page, filled: the same label lines, each followed by its value."""
    page = template_page(prefix)
    page["shapes"][0]["text"] = "日常价：199 元\r直播间价：159 元\r优惠券：满 100 减 10\r能否叠加平台券：否\r".replace("\n", "\r")
    page["shapes"][2]["text"] = (f"【品牌名】：{brand}\r【产品名】：{name}\r【产品信息尺码/颜色】：S/M/L 灰色\r"
                                 "【产品卖点】：透气柔软\r【直播机制】：买一送一\r")
    return page


def other_page(prefix="o", brand="MOON TEST HOME"):
    return filled_page(prefix, brand)


def ours_page(prefix="u"):
    """A page of ours: the brand line filled, every other label still empty."""
    page = template_page(prefix)
    page["shapes"][2]["text"] = MAIN.replace("【品牌名】：", "【品牌名】：ACE7CN").replace("\n", "\r") + "\r"
    return page


def notes_page(prefix="n"):
    """An instruction page of the real deck: words, no 品牌 line that is one (「品牌须知：」 is not)."""
    return {"slide_id": f"{prefix}-slide", "shapes": [
        shape(f"{prefix}-title", "手卡填写指南，请各位仔细阅读", y=5),
        shape(f"{prefix}-body", "品牌须知：\n请勿直接使用模版\n复制后填写，不要删掉别人的手卡", y=60, h=200)]}


def divider_page(prefix="d"):
    """Our brand's divider page: a full-page picture, a box with our brand's name, two empty placeholders that inherit their box (0)."""
    return {"slide_id": f"{prefix}-slide", "shapes": [
        shape(f"{prefix}-pic", "", kind="picture", x=0.0, y=0.0, w=960.0, h=540.0),
        shape(f"{prefix}-brand", "ACE7CN", y=200),
        shape(f"{prefix}-ph1", "", x=0.0, y=0.0, w=0.0, h=0.0),
        shape(f"{prefix}-ph2", " ", x=0.0, y=0.0, w=0.0, h=0.0)]}


def base_deck():
    """1 instructions, 2 the blank template, 3 another brand's filled page, 4 a page of ours, 5 our divider, 6 instructions."""
    return {"file_id": FILE, "title": "12月5日测试直播手卡", "width": 960, "height": 540,
            "pages": [notes_page("n1"), template_page("t"), other_page("o"), ours_page("u"), divider_page("d"), notes_page("n2")]}


def utf16(text):
    return len(text.encode("utf-16-le")) // 2


def png(path, w=40, h=20, color=(200, 30, 30)):
    """A real, tiny PNG (no Pillow)."""
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + bytes(color) * w for _ in range(h))
    data = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_bytes(data)
    return Path(path)


# ── the service ─────────────────────────────────────────────────────────────────────────────────────────────────

class FakeSlides:
    """``mode``: "json" or "sse".  ``wrap``: the slide answers are ``{"data": …, "trace_id": …}`` (the real service) or flat.
    ``renumber``: a duplicate gets new shape ids.  ``length_off``: slide_get_text's ``length`` is that much too big.
    ``fail_on(tool, nth, how)``: the nth call of ``tool`` fails (``how``: "iserror" = an ``isError`` result, "rpc" = a JSON-RPC
    error, "body" = an ``error`` in the answer); ``http_on(tool, nth, status)``: an HTTP error; ``corrupt[(tool, nth)] = fn(fake)``:
    run after the nth call; ``before[(tool, nth)] = fn()``: run before it (someone else edits the deck at that moment);
    ``replace[(tool, nth)] = body``: the nth call answers this body (wrapped like any other)."""

    def __init__(self, deck=None, mode="json", wrap=True, renumber=False, length_off=0):
        self.deck = copy.deepcopy(deck if deck is not None else base_deck())
        self.mode, self.wrap, self.renumber, self.length_off = mode, wrap, renumber, length_off
        self.requests, self.sessions = [], 0
        self.calls = []                     # (tool, arguments) of every tools/call, in order
        self.failures, self.http_failures, self.corrupt, self.before, self.replace = {}, {}, {}, {}, {}
        self.uploads, self.counts, self.next_id = {}, {}, 0
        self.lock = threading.RLock()
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                self.send_response(405)
                self.end_headers()

            def do_POST(self):
                fake.handle(self)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/openapi/mcp"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    # ── what was asked ──
    def names(self):
        return [n for n, _ in self.calls]

    def writes(self):
        return [(n, a) for n, a in self.calls if n in slides.WRITE_TOOLS]

    def fail_on(self, tool, nth=1, how="iserror"):
        self.failures[(tool, nth)] = how

    def http_on(self, tool, nth=1, status=500):
        self.http_failures[(tool, nth)] = status

    # ── HTTP ──
    def _send(self, h, status, body=b"", ctype="application/json", headers=None):
        h.send_response(status)
        h.send_header("Content-Type", ctype)
        h.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            h.send_header(k, v)
        h.end_headers()
        h.wfile.write(body)

    def _answer(self, h, msg, headers=None):
        if self.mode == "sse":
            note = {"jsonrpc": "2.0", "method": "notifications/message", "params": {"level": "info", "data": "x"}}
            pretty = json.dumps(msg, ensure_ascii=False, indent=1).splitlines()
            text = "event: message\ndata: " + json.dumps(note) + "\n\n" + "".join(f"data: {line}\n" for line in pretty) + "\n"
            self._send(h, 200, text.encode("utf-8"), "text/event-stream", headers)
        else:
            self._send(h, 200, json.dumps(msg, ensure_ascii=False).encode("utf-8"), "application/json", headers)

    def _wrapped(self, name, body):
        if name == "manage.query_file_info":
            return {**body, "trace_id": "t"}                       # (flat, as the real one)
        return {"data": body, "trace_id": "t"} if self.wrap else {**body, "trace_id": "t"}

    def handle(self, h):
        raw = h.rfile.read(int(h.headers.get("Content-Length") or 0))
        try:
            body = json.loads(raw.decode("utf-8"))
        except ValueError:
            return self._send(h, 400, b"{}")
        auth, session = h.headers.get("Authorization"), h.headers.get("Mcp-Session-Id")
        with self.lock:
            self.requests.append({"method": body.get("method"), "auth": auth})
        if auth != TOKEN:
            return self._send(h, 401, json.dumps({"error": "unauthorized"}).encode())
        method = body.get("method")
        if method == "initialize":
            self.sessions += 1
            result = {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}}, "serverInfo": {"name": "fake-slides", "version": "0"}}
            return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "result": result}, {"Mcp-Session-Id": f"sess-{self.sessions}"})
        if "id" not in body:
            return self._send(h, 202, b"")
        if session != f"sess-{self.sessions}":
            return self._send(h, 400, b'{"error": "no session"}')
        if method != "tools/call":
            return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "error": {"code": -32601, "message": "?"}})
        name, args = body["params"]["name"], body["params"].get("arguments") or {}
        with self.lock:
            CALL_LOG.append(name)
            self.calls.append((name, copy.deepcopy(args)))
            self.counts[name] = nth = self.counts.get(name, 0) + 1
            hook = self.before.get((name, nth))
            if hook:
                hook()
            if (name, nth) in self.http_failures:
                return self._send(h, self.http_failures[(name, nth)], b"internal error", "text/plain")
            how = self.failures.get((name, nth))
            try:
                if how == "rpc":
                    return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "error": {"code": -32000, "message": "boom"}})
                if how == "iserror":
                    raise Failure("模拟失败")
                if (name, nth) in self.replace:
                    data = self._wrapped(name, self.replace[(name, nth)])
                elif how == "body":
                    data = {"error": "模拟失败", "trace_id": "t"}
                else:
                    data = self._wrapped(name, self.tool(name, args))
            except Failure as e:
                result = {"content": [{"type": "text", "text": str(e)}], "isError": True}
                return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "result": result})
            after = self.corrupt.get((name, nth))
            if after:
                after(self)
        result = {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}]}
        return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "result": result})

    # ── the deck ──
    def _page(self, args):
        i = args.get("page_index")
        if not isinstance(i, int) or not 0 <= i < len(self.deck["pages"]):
            raise Failure("page_index out of range")
        return self.deck["pages"][i]

    @staticmethod
    def _all(shapes):
        for s in shapes:
            yield s
            for c in s.get("children") or []:
                yield from FakeSlides._all([c])

    def _shape(self, args):
        page = self._page(args)
        found = next((s for s in self._all(page["shapes"]) if s["id"] == args.get("shape_id")), None)
        if found is None:
            raise Failure("shape not found")
        return found

    def _view(self, s, parent=""):
        """One shape as slide_get_page_info lists it: ``id``, lower-case ``type``, ``bounds`` in points (all 0: from the layout)."""
        d = {"id": s["id"], "type": s["type"].lower(), "name": s["id"], "parent_id": parent or "p0",
             "bounds": {"x": s["x"], "y": s["y"], "w": s["w"], "h": s["h"], "rotation": 0, "flip_h": False, "flip_v": False}}
        if s["type"].lower() == "shape":
            text = s["text"]
            d.update(is_placeholder=False, font_size=18, text=text if len(text) <= 200 else text[:200])      # (a very long text comes cut)
        return d

    def tool(self, name, args):
        d = self.deck
        if args.get("file_id") != d["file_id"]:
            raise Failure("file not found")
        if name == "slide_get_info":
            return {"slide_count": len(d["pages"]), "slide_ids": [p["slide_id"][:8] for p in d["pages"]],
                    "w_pt": d["width"], "h_pt": d["height"], "w_emu": str(d["width"] * 12700), "h_emu": str(d["height"] * 12700),
                    "read_result": None}
        if name == "manage.query_file_info":
            return {"create_name": "a", "create_time": "1", "file_id": d["file_id"], "is_folder": False, "last_modify_name": "b",
                    "last_modify_time": "2", "owner_name": "c", "space_id": "", "status": "normal", "title": d["title"], "type": "slide",
                    "url": f"https://docs.qq.com/slide/{d['file_id']}"}
        if name == "slide_find_text":
            hits = [{"page_index": i, "shape_id": s["id"], "context": s["text"][:20], "index": "0", "length": str(len(args["search"])),
                     "has_next": False} for i, p in enumerate(d["pages"]) for s in self._all(p["shapes"])
                    if args.get("search", "\0") in str(s.get("text", ""))]
            return {"matches": hits, "search": args.get("search")}
        if name == "slide_get_page_info":
            page = self._page(args)
            return {"page_id": page["slide_id"][:8], "page_index": args["page_index"], "shape_count": len(page["shapes"]),
                    "shapes": [self._view(s) for s in page["shapes"]], "animations": [], "anim_count": 0, "pages": []}
        if name == "slide_get_group_info":
            group = self._shape({"page_index": args.get("page_index"), "shape_id": args.get("group_id")})
            if group["type"].lower() != "group":
                raise Failure("not a group")
            return {"shapes": [self._view(c, group["id"]) for c in group["children"]]}
        if name == "upload_image":
            data = base64.b64decode(args["image_base64"])
            self.next_id += 1
            self.uploads[f"IMG-{self.next_id}"] = (args["file_name"], data)
            return {"image_id": f"IMG-{self.next_id}"}
        if name == "slide_add_image":
            page = self._page(args)
            if args.get("image_id") not in self.uploads:
                raise Failure("bad image")
            self.next_id += 1
            sid = f"img-{self.next_id}"
            page["shapes"].append({"id": sid, "type": "picture", "x": args["x"], "y": args["y"], "w": args["w"], "h": args["h"],
                                   "image": args["image_id"]})
            return {"shape_id": sid}
        if name == "slide_duplicate_slide":
            idx = args.get("page_indexes")
            if not idx or not all(isinstance(i, int) and 0 <= i < len(d["pages"]) for i in idx):
                raise Failure("bad page_indexes")
            target = args.get("target_page_index", -1)
            if not isinstance(target, int) or not -1 <= target <= len(d["pages"]):
                raise Failure("bad target_page_index")
            copies = []
            for i in idx:
                new = copy.deepcopy(d["pages"][i])
                new["slide_id"] = d["pages"][i]["slide_id"] + f"-copy{len(d['pages'])}"
                if self.renumber:
                    for sh in self._all(new["shapes"]):
                        sh["id"] += "-copy"
                copies.append(new)
            at = 0 if target == -1 else target                  # (the real service: no target = the very front of the deck)
            d["pages"][at:at] = copies
            return {}
        if name == "slide_set_text_property":
            return self._style_tool(args, self._shape(args))
        if name in ("slide_get_text", "slide_insert_text", "slide_delete_text", "slide_set_cell_text"):
            return self._text_tool(name, args, self._shape(args))
        raise Failure(f"工具 {name} 没有注册")

    def _style_tool(self, args, s):
        key = (args["row"], args["col"]) if "row" in args else None
        styles = s.get("cell_styles", {}).get(key) if key else s.get("styles")
        if styles is None:
            raise Failure("no styled text here")
        start, count = args["index"], args["count"]
        if start < 0 or count < 1 or start + count > len(styles):
            raise Failure("range out of bounds")
        props = {k: v for k, v in args.items() if k in slides.STYLE_KEYS}
        for i in range(start, start + count):
            styles[i] = {**styles[i], **props}
        return {}

    @staticmethod
    def _runs(styles):
        return [{"start": i, "end": i + 1, **st} for i, st in enumerate(styles)] if styles is not None else []

    def _text_tool(self, name, args, s):
        kind = s["type"].lower()
        if name == "slide_set_cell_text":
            if kind != "table":
                raise Failure("not a table")
            r, c = args["row"], args["col"]
            if not (0 <= r < len(s["cells"]) and 0 <= c < len(s["cells"][0])):
                raise Failure("cell out of range")
            s["cells"][r][c] = args["text"] + "\r"
            if (r, c) in s.get("cell_styles", {}):
                s["cell_styles"][(r, c)] = [{} for _ in range(utf16(s["cells"][r][c]))]
            return {"ok": True}
        if name == "slide_get_text" and kind == "table" and "row" not in args:        # the whole table, one call
            cells = []
            for r, row in enumerate(s["cells"]):
                for c, text in enumerate(row):
                    anchor = next((m for m in s.get("merged", []) if m[0] == r and m[1] == c), None)
                    cells.append({"row": r, "col": c, "text": text, "length": utf16(text), "anchor_row": anchor[2] if anchor else r,
                                  "anchor_col": anchor[3] if anchor else c, "is_merge_continue": bool(anchor), "merge_note": "",
                                  "paragraphs": [], "runs": [], "hyperlinks": []})
            return {"text": "", "cells": cells, "shape_id": s["id"], "page_index": args["page_index"], "version": 1}
        if "row" in args:                                        # a table cell
            if kind != "table" or not (0 <= args["row"] < len(s["cells"]) and 0 <= args["col"] < len(s["cells"][0])):
                raise Failure("cell out of range")
            text = s["cells"][args["row"]][args["col"]]
            return {"text": text, "length": utf16(text) + self.length_off, "paragraphs": [],
                    "runs": self._runs(s.get("cell_styles", {}).get((args["row"], args["col"]))), "shape_id": s["id"],
                    "page_index": args["page_index"], "version": 1, "cells": [], "hyperlinks": [], "anchor_row": args["row"],
                    "anchor_col": args["col"]}
        if kind != "shape":
            raise Failure("no text here")
        text = s["text"]
        if name == "slide_get_text":
            return {"text": text, "length": utf16(text) + self.length_off, "paragraphs": [{"start": 0, "end": utf16(text), "json": "{}"}],
                    "runs": self._runs(s["styles"]) if "styles" in s else
                    [{"start": 0, "end": utf16(text), "font_size": 18, "bold": False, "color": "#000000"}], "shape_id": s["id"],
                    "page_index": args["page_index"], "version": 1, "cells": [], "hyperlinks": [], "anchor_row": None, "anchor_col": None}
        raw = text.encode("utf-16-le")
        index = args["index"]
        if name == "slide_insert_text":
            if not 0 <= index <= len(raw) // 2:
                raise Failure("index out of range")
            s["text"] = (raw[:index * 2] + args["text"].encode("utf-16-le") + raw[index * 2:]).decode("utf-16-le")
        else:
            count = args["count"]
            if index < 0 or count < 1 or index + count > len(raw) // 2 - 1:        # (the final paragraph mark cannot go)
                raise Failure("range out of bounds")
            s["text"] = (raw[:index * 2] + raw[(index + count) * 2:]).decode("utf-16-le")
        if "styles" in s:
            s["styles"] = [{} for _ in range(utf16(s["text"]))]
        return {"ok": True}

    # ── what a person does by hand while the agent works ──
    def edit(self, page, sid, text):
        for sh in self._all(self.deck["pages"][page]["shapes"]):
            if sh["id"] == sid:
                sh["text"] = text.replace("\n", "\r") + "\r"
                return
        raise KeyError(sid)

    def insert_page(self, at, page):
        self.deck["pages"].insert(at, copy.deepcopy(page))

    def text_of(self, page, sid):
        for sh in self._all(self.deck["pages"][page]["shapes"]):
            if sh["id"] == sid:
                return sh["text"]
        raise KeyError(sid)


# ── the agent around it ─────────────────────────────────────────────────────────────────────────────────────────

class Clock:
    def __init__(self, start=1_800_000_000.0):
        self.t = start

    def __call__(self):
        return self.t

    def later(self, minutes):
        self.t += minutes * 60.0


class DeckEnv:
    """A worker home pointed at the fake, the settings, the store, the deck tools and a ctx."""

    def __init__(self, tmp_path, monkeypatch, deck=None, token=True, assistant=True, writes=True, **fake):
        self.home = Path(tmp_path) / "home"
        self.home.mkdir()
        (self.home / "config.json").write_text(json.dumps({"agent": {}}), encoding="utf-8")
        self.fake = FakeSlides(deck, **fake)
        self.token = self.home / "tencent-docs.token"
        if token:
            self.token.write_text(TOKEN + "\n", encoding="utf-8")
        if assistant:
            (self.home / "assistant.json").write_text(json.dumps({"tdocs_token_file": str(self.token), "tdocs_url": self.fake.url}),
                                                      encoding="utf-8")
        monkeypatch.setenv("CLAUDE_RELAY_HOME", str(self.home))
        monkeypatch.setattr(P, "FIRST_BUNDLE", 1)
        monkeypatch.setattr(slides._tdocs(), "ENDPOINT", self.fake.url)          # (never the real endpoint, whatever the config says)
        self.settings = agent_settings.load()
        agent_settings.prepare(self.settings)
        # (settings.py does not know the key ``agent.deck_writes`` yet: the tests put it into the settings object, as the lead's
        #  settings.DEFAULTS will let config.json do)
        self.settings = self.with_writes("on" if writes else None)
        self.clock = Clock()
        self.proposals = P.Proposals(self.settings, clock=self.clock)
        self.registry = Registry()
        deck_tools.register(self.registry, self.settings)
        self.turn = 0
        self.events = []

    def close(self):
        self.fake.close()

    def with_writes(self, value):
        agent = {k: v for k, v in (self.settings.config.get("agent") or {}).items() if k != "deck_writes"}
        if value is not None:
            agent["deck_writes"] = value
        return dataclasses.replace(self.settings, config={**self.settings.config, "agent": agent})

    def ctx(self, new_turn=True, session="s1", proposals="default"):
        if new_turn:
            self.turn += 1
        return Ctx(settings=self.settings, session=session, workspace=self.settings.workspace,
                   proposals=self.proposals if proposals == "default" else proposals, turn=self.turn, log=self.events.append)

    def call(self, name, args, ctx=None):
        return self.registry.call(ctx or self.ctx(), name, args)

    def fill(self, page, fills, **more):
        return self.call("propose_deck_fill", {"link": LINK, "page": page, "fills": fills, **more})

    def approve(self, text="执行 1", session="s1"):
        return self.proposals.operator_line(session, text, say=lambda line: None)

    def card(self, session="s1"):
        return self.proposals.card(session, self.turn)

    def rows(self, sql="SELECT * FROM items ORDER BY id"):
        return [dict(r) for r in self.proposals._db.execute(sql).fetchall()]

    def state(self, n=1, bundle=1):
        return self.rows(f"SELECT state FROM items WHERE bundle = {bundle} AND n = {n}")[0]["state"]

    def picture(self, name="商品.png", **kw):
        return png(self.settings.workspace / "图片" / name, **kw)


@pytest.fixture
def env(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch)
    yield e
    e.close()


def our_fills(page="t"):
    """The usual plan for a template page whose shape ids start with ``page``: the big box (brand and product named) and two lines of the
    price box."""
    return [{"shape": f"{page}-main", "text": "【品牌名】：ACE7CN\n【产品名】：测试贝雷帽\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】："},
            {"shape": f"{page}-price", "text": "日常价：399 元\n直播间价：359 元\n优惠券：\n能否叠加平台券："}]
