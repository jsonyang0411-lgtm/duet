"""Shared setup of tests/test_agent_deck*.py: a fake 腾讯文档 SLIDES service and the agent's store, tools and settings around it.

Not a test module.  ``FakeSlides`` is an HTTP server on 127.0.0.1 that speaks the MCP the way ``FakeDocs`` of
tests/test_assistant_doc.py does (JSON-RPC over HTTP, JSON or SSE answers, a session id, a token) and keeps ONE deck in memory
(pages -> shapes with ids, kinds, texts; tables; groups; pictures).  It implements the slide tools with the argument names of the
service's listing, and what each answers is what slides.py ASSUMES (the one thing these tests cannot show is that the real
service answers like that: the report lists the read-only calls that check it).  Every ``tools/call`` is recorded, and every
tool name that was ever called (all instances, every test of a module) goes into ``CALL_LOG``: ``allowlist_guard`` (a
module-scoped autouse fixture the test modules import) fails the module when a tool outside slides.py's two allow-lists was
called.  No request goes to docs.qq.com: ``DeckEnv`` points assistant.json at the fake and moves tdocs.ENDPOINT there too.
Every file id, title, brand, price and token here is made up.
"""

import base64
import copy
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


# ── a deck ──────────────────────────────────────────────────────────────────────────────────────────────────────

def shape(sid, text="", kind="SHAPE", x=10.0, y=10.0, w=200.0, h=40.0, **more):
    out = {"id": sid, "type": kind, "x": x, "y": y, "w": w, "h": h, **more}
    if kind == "SHAPE":
        out["text"] = text + "\r" if text else "\r"
    return out


def table(sid, rows, x=500.0, y=380.0, w=300.0, h=80.0):
    return {"id": sid, "type": "TABLE", "x": x, "y": y, "w": w, "h": h,
            "cells": [[(c + "\r") for c in row] for row in rows]}


def template_page(prefix="t"):
    """The blank template: a static title, prompts, an empty picture box, a table of labels and prompts."""
    p = prefix
    return {"slide_id": f"{p}-slide", "shapes": [
        shape(f"{p}-title", "商品信息", y=5),
        shape(f"{p}-brand", "【品牌名】", y=60),
        shape(f"{p}-name", "【产品名】", y=110),
        shape(f"{p}-price", "【直播价】", y=160),
        shape(f"{p}-mech", "【机制】", y=210),
        shape(f"{p}-sell", "【卖点】", y=260, h=120),
        shape(f"{p}-box", "", x=600.0, y=100.0, w=300.0, h=300.0),
        table(f"{p}-spec", [["规格", "【尺码】"], ["颜色", "【颜色】"]]),
    ]}


def other_page(prefix="o", brand="别家牌子"):
    p = prefix
    return {"slide_id": f"{p}-slide", "shapes": [
        shape(f"{p}-title", "商品信息", y=5),
        shape(f"{p}-brand", brand, y=60),
        shape(f"{p}-name", "某某渔夫帽 夏季新款 防晒透气", y=110),
        shape(f"{p}-price", "到手价 199 元", y=160),
        shape(f"{p}-mech", "买一送一，满 50 加抽", y=210),
        shape(f"{p}-sell", "透气速干，轻便好收纳，适合出游", y=260, h=120),
        shape(f"{p}-pic", "", kind="PICTURE", x=600.0, y=100.0, w=300.0, h=300.0),
    ]}


def ours_page(prefix="u"):
    """A page of ours whose brand box is filled and the rest still holds the template's prompts."""
    page = template_page(prefix)
    page["shapes"][1]["text"] = "ACE7CN\r"
    return page


def base_deck():
    return {"file_id": FILE, "title": "12月5日测试直播手卡", "width": 960, "height": 540,
            "pages": [{"slide_id": "cover", "shapes": [shape("cover-title", "12月5日测试直播手卡", y=200)]},
                      template_page("t"), other_page("o"), ours_page("u")]}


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
    """``mode``: "json" or "sse".  ``title_in_info``: slide_get_info carries the title (else only manage.query_file_info does).
    ``embed_cells``: slide_get_page_info carries a table's cells.  ``renumber``: a duplicate gets new shape ids.
    ``fail_on(tool, nth)``: the nth call of ``tool`` answers a tool error; ``http_on(tool, nth, status)``: an HTTP error;
    ``corrupt[(tool, nth)] = fn(state)``: run after the nth call; ``before[(tool, nth)] = fn()``: run before it (someone else
    edits the deck at that moment)."""

    def __init__(self, deck=None, mode="json", title_in_info=True, embed_cells=False, renumber=False):
        self.deck = copy.deepcopy(deck if deck is not None else base_deck())
        self.mode, self.title_in_info, self.embed_cells, self.renumber = mode, title_in_info, embed_cells, renumber
        self.requests, self.sessions = [], 0
        self.calls = []                     # (tool, arguments) of every tools/call, in order
        self.failures, self.http_failures, self.corrupt, self.before = {}, {}, {}, {}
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

    def fail_on(self, tool, nth=1):
        self.failures[(tool, nth)] = True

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
            data = {"error": "模拟失败", "trace_id": "t"} if (name, nth) in self.failures else self.tool(name, args)
            after = self.corrupt.get((name, nth))
            if after:
                after(self)
        result = {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}]}
        return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "result": result})

    # ── the deck ──
    def _page(self, args):
        i = args.get("page_index")
        if not isinstance(i, int) or not 0 <= i < len(self.deck["pages"]):
            return None
        return self.deck["pages"][i]

    @staticmethod
    def _all(shapes):
        for s in shapes:
            yield s
            for c in s.get("children") or []:
                yield from FakeSlides._all([c])

    def _shape(self, args):
        page = self._page(args)
        if page is None:
            return None
        return next((s for s in self._all(page["shapes"]) if s["id"] == args.get("shape_id")), None)

    def _view(self, s):
        d = {"shape_id": s["id"], "type": s["type"], "bounds": {"x": s["x"], "y": s["y"], "w": s["w"], "h": s["h"]}}
        if s["type"] == "SHAPE":
            d["text"] = s["text"][:200]                         # (a summary: long texts are cut)
        if s["type"] == "TABLE" and self.embed_cells:
            d["cells"] = [{"row": r, "col": c, "text": t} for r, row in enumerate(s["cells"]) for c, t in enumerate(row)]
        if s["type"] == "GROUP":
            d["children_count"] = len(s["children"])
        return d

    def tool(self, name, args):
        d = self.deck
        if args.get("file_id") != d["file_id"]:
            return {"error": "file not found"}
        if name == "slide_get_info":
            out = {"error": "", "slide_count": len(d["pages"]), "slide_ids": [p["slide_id"] for p in d["pages"]],
                   "width_pt": d["width"], "height_pt": d["height"], "width_emu": d["width"] * 12700}
            if self.title_in_info:
                out["title"] = d["title"]
            return out
        if name == "manage.query_file_info":
            return {"error": "", "title": d["title"], "owner": "someone"}
        if name == "slide_find_text":
            hits = [{"page_index": i, "shape_id": s["id"]} for i, p in enumerate(d["pages"]) for s in self._all(p["shapes"])
                    if args.get("search", "\0") in str(s.get("text", ""))]
            return {"error": "", "matches": hits}
        if name == "slide_get_page_info":
            page = self._page(args)
            if page is None:
                return {"error": "page out of range"}
            return {"error": "", "page_index": args["page_index"], "shapes": [self._view(s) for s in page["shapes"]], "animations": []}
        if name == "slide_get_group_info":
            group = self._shape({"page_index": args.get("page_index"), "shape_id": args.get("group_id")})
            if group is None or group["type"] != "GROUP":
                return {"error": "not a group"}
            return {"error": "", "shapes": [self._view(c) for c in group["children"]]}
        if name == "slide_get_table_info":
            s = self._shape(args)
            if s is None or s["type"] != "TABLE":
                return {"error": "not a table"}
            return {"error": "", "row_count": len(s["cells"]), "col_count": len(s["cells"][0])}
        s = self._shape(args)
        if name in ("slide_get_text", "slide_insert_text", "slide_delete_text", "slide_set_cell_text"):
            if s is None:
                return {"error": "shape not found"}
            return self._text_tool(name, args, s)
        if name == "slide_duplicate_slide":
            idx = args.get("page_indexes")
            if not idx or not all(isinstance(i, int) and 0 <= i < len(d["pages"]) for i in idx):
                return {"error": "bad page_indexes"}
            for i in sorted(idx, reverse=True):
                new = copy.deepcopy(d["pages"][i])
                new["slide_id"] = d["pages"][i]["slide_id"] + f"-copy{len(d['pages'])}"
                if self.renumber:
                    for sh in self._all(new["shapes"]):
                        sh["id"] += "-copy"
                d["pages"].insert(i + 1, new)
            return {"error": "", "new_page_indexes": [i + 1 for i in idx]}
        if name == "upload_image":
            data = base64.b64decode(args["image_base64"])
            self.next_id += 1
            self.uploads[f"IMG-{self.next_id}"] = (args["file_name"], data)
            return {"error": "", "image_id": f"IMG-{self.next_id}"}
        if name == "slide_add_image":
            page = self._page(args)
            if page is None or args.get("image_id") not in self.uploads:
                return {"error": "bad image or page"}
            self.next_id += 1
            sid = f"img-{self.next_id}"
            page["shapes"].append({"id": sid, "type": "PICTURE", "x": args["x"], "y": args["y"], "w": args["w"], "h": args["h"],
                                   "image": args["image_id"]})
            return {"error": "", "shape_id": sid}
        return {"error": f"unknown tool {name}"}

    def _text_tool(self, name, args, s):
        if name == "slide_set_cell_text":
            if s["type"] != "TABLE":
                return {"error": "not a table"}
            r, c = args["row"], args["col"]
            if not (0 <= r < len(s["cells"]) and 0 <= c < len(s["cells"][0])):
                return {"error": "cell out of range"}
            s["cells"][r][c] = args["text"] + "\r"
            return {"error": ""}
        if "row" in args:                                        # a table cell
            if s["type"] != "TABLE" or not (0 <= args["row"] < len(s["cells"]) and 0 <= args["col"] < len(s["cells"][0])):
                return {"error": "cell out of range"}
            text = s["cells"][args["row"]][args["col"]]
            return {"error": "", "text": text, "utf16_length": utf16(text)}
        if s["type"] != "SHAPE":
            return {"error": "no text here"}
        text = s["text"]
        if name == "slide_get_text":
            return {"error": "", "text": text, "utf16_length": utf16(text)}
        raw = text.encode("utf-16-le")
        index = args["index"]
        if name == "slide_insert_text":
            if not 0 <= index <= len(raw) // 2:
                return {"error": "index out of range"}
            s["text"] = (raw[:index * 2] + args["text"].encode("utf-16-le") + raw[index * 2:]).decode("utf-16-le")
        else:
            count = args["count"]
            if index < 0 or count < 1 or index + count > len(raw) // 2 - 1:        # (the final paragraph mark cannot go)
                return {"error": "range out of bounds"}
            s["text"] = (raw[:index * 2] + raw[(index + count) * 2:]).decode("utf-16-le")
        return {"error": ""}

    # ── what a person does by hand while the agent works ──
    def edit(self, page, sid, text):
        for sh in self._all(self.deck["pages"][page]["shapes"]):
            if sh["id"] == sid:
                sh["text"] = text + "\r"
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

    def __init__(self, tmp_path, monkeypatch, deck=None, token=True, assistant=True, **fake):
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
        self.clock = Clock()
        self.proposals = P.Proposals(self.settings, clock=self.clock)
        self.registry = Registry()
        deck_tools.register(self.registry, self.settings)
        self.turn = 0
        self.events = []

    def close(self):
        self.fake.close()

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
    """The usual plan for a template page whose shape ids start with ``page``."""
    return [{"shape": f"{page}-brand", "text": "ACE7CN"}, {"shape": f"{page}-name", "text": "测试贝雷帽"},
            {"shape": f"{page}-price", "text": "直播价 283 元"}]
