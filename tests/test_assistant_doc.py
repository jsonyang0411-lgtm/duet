"""The assistant's 腾讯文档 commands (``assist.py doc …``, tools/assistant/tdocs.py): an agency's online sheet read, a plan
dry-run (every cell, a fingerprint), then written row by row with read-back, only with --write --page-checked and the
fingerprint, in the lock, the rows read again first.

The 腾讯文档 MCP service is a fake HTTP server on 127.0.0.1 (``FakeDocs``: streamable HTTP, JSON or SSE answers, a session
id, the six sheet tools over a state like the Mac's td_sheet test's fake mcporter: cells, a range hidden from other
fillers answering ``*******``).  No call ever goes to docs.qq.com.  Every file id, sheet, brand of another shop, title,
price and token here is made up.  What these tests cannot show: the real service's answers (the coordinator checks
``doc info`` against it read-only), Claude Code's real permission prompt.
"""

import base64
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from test_assistant_tool import (HOOK, KIT, ROOT, SETTINGS, TOOL, TOOL_CMD, _decision, _hook, _matches, _rules, pc,  # noqa: F401
                                 tool)

TDOCS = ROOT / "tools" / "assistant" / "tdocs.py"
TOKEN = "TEST-tdocs-token-0000-made-up"
FILE = "FAKEFILE01"
URL = f"https://docs.qq.com/sheet/{FILE}?tab=SHEET1"
HEADERS = ["寄出情况", "品牌名", "产品图片", "选品标题", "日常价", "直播价", "淘宝链接", "佣金"]
SIX = ("sheet.get_sheet_info", "sheet.get_cell_data", "sheet.set_range_value", "sheet.insert_image", "sheet.set_link",
       "sheet.set_cell_style")


def base_state() -> dict:
    cells = {}
    for c, h in enumerate(HEADERS):
        cells[f"0,{c}"] = {"t": "STRING", "v": h}
    cells["1,1"] = {"t": "STRING", "v": "示例牌"}              # the template's example row (page row 2)
    cells["1,3"] = {"t": "STRING", "v": "示例标题"}
    cells["5,1"] = {"t": "STRING", "v": "别家"}                # another brand's row (page row 6)
    cells["5,4"] = {"t": "NUMBER", "v": 88}
    return {"file_id": FILE,
            "sheets": [{"sheet_id": "SHEET1", "sheet_name": "提报表", "row_count": 12, "col_count": 8, "hidden": False,
                        "sheet_type": "worksheet"}],
            "cells": cells,
            # the brand column B and the picture column C readable; every other column hidden from page row 2 on
            "hidden": {"from_row": 1, "cols": [0, 3, 4, 5, 6, 7]},
            "ours": []}


class FakeDocs:
    """腾讯文档's MCP endpoint, as far as the tool uses it.  ``mode``: "json" or "sse" answers; ``fail``: one of
    "not_json", "rpc_error", "http500", "is_error:<tool>", "tool_error:<tool>", "expire_once"."""

    def __init__(self):
        self.state = base_state()
        self.mode = "json"
        self.fail = ""
        self.requests: list = []
        self.sessions = 0
        self.lock = threading.Lock()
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

    # ── what the tool asked ──
    def calls(self) -> list:
        return [r for r in self.requests if r["method"] == "tools/call"]

    def tools_called(self) -> list:
        return [r["params"]["name"] for r in self.calls()]

    def writes(self) -> list:
        return [r for r in self.calls() if r["params"]["name"] in SIX[2:]]

    # ── the HTTP side ──
    def _send(self, h, status, body: bytes = b"", ctype="application/json", headers=None):
        h.send_response(status)
        h.send_header("Content-Type", ctype)
        h.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            h.send_header(k, v)
        h.end_headers()
        h.wfile.write(body)

    def _answer(self, h, msg: dict, headers=None):
        if self.mode == "sse":
            note = {"jsonrpc": "2.0", "method": "notifications/message", "params": {"level": "info", "data": "x"}}
            pretty = json.dumps(msg, ensure_ascii=False, indent=1).splitlines()      # (one event, many data: lines)
            text = ("event: message\ndata: " + json.dumps(note) + "\n\n" + ": a comment\n"
                    + "".join(f"data: {line}\n" for line in pretty) + "\n")
            self._send(h, 200, text.encode("utf-8"), "text/event-stream", headers)
        else:
            self._send(h, 200, json.dumps(msg, ensure_ascii=False).encode("utf-8"), "application/json", headers)

    def handle(self, h):
        length = int(h.headers.get("Content-Length") or 0)
        raw = h.rfile.read(length)
        try:
            body = json.loads(raw.decode("utf-8"))
        except ValueError:
            return self._send(h, 400, b"{}")
        record = {"method": body.get("method"), "params": body.get("params") or {}, "auth": h.headers.get("Authorization"),
                  "session": h.headers.get("Mcp-Session-Id"), "protocol": h.headers.get("MCP-Protocol-Version"),
                  "accept": h.headers.get("Accept")}
        with self.lock:
            self.requests.append(record)
        if record["auth"] != TOKEN:
            return self._send(h, 401, json.dumps({"error": "unauthorized"}).encode())
        method = body.get("method")
        if method == "initialize":
            self.sessions += 1
            result = {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}},
                      "serverInfo": {"name": "fake-tencent-docs", "version": "0"}}
            return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "result": result},
                                {"Mcp-Session-Id": f"sess-{self.sessions}"})
        if record["session"] != f"sess-{self.sessions}":
            return self._send(h, 400, b'{"error": "no session"}')
        if "id" not in body:                                        # a notification
            return self._send(h, 202, b"")
        if self.fail == "expire_once" and method == "tools/call":
            self.fail = ""
            return self._send(h, 404, b'{"error": "session expired"}')
        if self.fail == "http500":
            return self._send(h, 500, b"internal error")
        if self.fail == "not_json":
            return self._send(h, 200, b"<html>gateway</html>", "text/html")
        if self.fail == "rpc_error":
            return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "error": {"code": -32000, "message": "boom"}})
        if method == "tools/list":
            tools = [{"name": n, "inputSchema": {"type": "object"}} for n in SIX + ("sheet.delete_dimension",
                                                                                   "sheet.operation_sheet")]
            return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "result": {"tools": tools}})
        if method != "tools/call":
            return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "error": {"code": -32601, "message": "?"}})
        name, args = body["params"]["name"], body["params"].get("arguments") or {}
        if self.fail == f"is_error:{name}":
            result = {"content": [{"type": "text", "text": "工具出错了"}], "isError": True}
        else:
            data = self.tool(name, args)
            result = {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}]}
        return self._answer(h, {"jsonrpc": "2.0", "id": body["id"], "result": result})

    # ── the sheet ──
    def tool(self, name: str, args: dict) -> dict:
        st = self.state
        if self.fail == f"tool_error:{name}":
            return {"error": "模拟失败", "trace_id": "t"}
        if args.get("file_id") != st["file_id"]:
            return {"error": "file not found"}
        sheet = st["sheets"][0]
        if name != "sheet.get_sheet_info" and args.get("sheet_id") != sheet["sheet_id"]:
            return {"error": "sheet not found"}
        cells = st["cells"]
        ours = set(st["ours"])
        hidden = st.get("hidden") or {}

        def cell_json(r, c):
            d = {"bool_value": False, "col": c, "formula": "", "number_value": 0, "rich_string": [], "row": r,
                 "string_value": "", "value_type": ""}
            k = f"{r},{c}"
            if r >= hidden.get("from_row", 10 ** 9) and c in hidden.get("cols", []) and k not in ours:
                d.update(string_value="*******", value_type="STRING")
                return d
            v = cells.get(k)
            if v is None:
                return d
            if v["t"] == "NUMBER":
                d.update(value_type="NUMBER", number_value=v["v"])
            elif v["t"] == "LINK":
                d.update(value_type="RICH_STRING", rich_string=[{"text": v["v"], "link_url": v["url"]}])
            else:
                d.update(value_type="STRING", string_value=v["v"])
            return d

        if name == "sheet.get_sheet_info":
            return {"error": "", "sheets": st["sheets"], "trace_id": "t"}
        if name == "sheet.get_cell_data":
            r0, c0, r1, c1 = args["start_row"], args["start_col"], args["end_row"], args["end_col"]
            if r1 > sheet["row_count"] - 1 or c1 > sheet["col_count"] - 1:
                return {"error": "range out of bounds"}
            return {"error": "", "cells": [cell_json(r, c) for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]}
        if name == "sheet.set_range_value":
            for v in args["values"]:
                r, c = v["row"], v["col"]
                val = v.get("number_value") if v["value_type"] == "NUMBER" else v.get("string_value")
                g = st.get("garble")
                if g and g["row"] == r and g["col"] == c:
                    val = g["value"]
                cells[f"{r},{c}"] = {"t": v["value_type"], "v": val}
                ours.add(f"{r},{c}")
            st["ours"] = sorted(ours)
            return {"error": ""}
        if name == "sheet.set_link":
            r, c = args["row"], args["col"]
            cells[f"{r},{c}"] = {"t": "LINK", "v": args.get("display_text") or args["url"], "url": args["url"]}
            ours.add(f"{r},{c}")
            st["ours"] = sorted(ours)
            return {"error": ""}
        if name == "sheet.insert_image":
            st.setdefault("images", []).append([args["row_index"], args["col_index"], args["content"]])
            return {"error": ""}
        if name == "sheet.set_cell_style":
            st.setdefault("styles", []).append(args)
            return {"error": ""}
        return {"error": "unknown tool " + name}


@pytest.fixture
def docs():
    fake = FakeDocs()
    yield fake
    fake.close()


@pytest.fixture
def sheet(tool, pc, docs, monkeypatch, tmp_path):
    """The PC with a token file (made up), assistant.json pointing the tool at the fake service, a 填表 folder; mcporter
    never looked for (a real one on this Mac would reach docs.qq.com)."""
    token = tmp_path / "tencent-docs.token"
    token.write_text(TOKEN + "\n", encoding="utf-8")
    mine = json.loads((pc.home / "assistant.json").read_text(encoding="utf-8"))
    mine.update(tdocs_url=docs.url, tdocs_token_file=str(token), tdocs_timeout_sec=10, doc_lock_wait_sec=1)
    (pc.home / "assistant.json").write_text(json.dumps(mine), encoding="utf-8")
    monkeypatch.setattr(tool.tdocs, "which", lambda name: None)
    (pc.ws / "填表").mkdir()
    pc.token = token
    return pc


def run(tool, capsys, *argv) -> tuple:
    code = tool.main(list(argv))
    out = capsys.readouterr()
    text = out.out + out.err
    assert TOKEN not in text
    return code, text


def base_plan() -> dict:
    return {"brand": "ACE7CN", "brand_col": 1, "header_row": 1,
            "style": {"bold": True, "font_size": 14, "horizontal_align": "center", "vertical_align": "center",
                      "wrap_text": True},
            "number_formats": {"7": "0%"},
            "rows": [{"sheet_row": 8, "name": "款一",
                      "cells": {"1": "ACE7CN", "3": "ACE7CN 测试贝雷帽", "4": 399, "5": 359,
                                "7": {"value": 0.25, "type": "NUMBER"}},
                      "links": {"6": {"url": "https://item.taobao.com/item.htm?id=1", "text": "https://item.taobao.com/item.htm?id=1"}}},
                     {"row": 8, "name": "款二", "cells": {"1": "ACE7CN", "3": "ACE7CN 测试针织帽\n均码", "4": 190, "5": 171,
                                                       "7": 0.25}}]}


def plan_file(pc, plan=None, name="t.json") -> str:
    (pc.ws / "填表" / name).write_text(json.dumps(plan or base_plan(), ensure_ascii=False), encoding="utf-8")
    return f"填表/{name}"


def fingerprint(text: str) -> str:
    m = re.search(r"指纹：([0-9a-f]{12})", text)
    assert m, text
    return m.group(1)


def dry(tool, capsys, pc, plan=None) -> tuple:
    path = plan_file(pc, plan)
    code, out = run(tool, capsys, "doc", "fill", URL, "--plan", path)
    return code, out, path


def write(tool, capsys, path, fp, *more) -> tuple:
    return run(tool, capsys, "doc", "fill", URL, "--plan", path, "--write", "--page-checked", "--fingerprint", fp, *more)


def log_lines(pc) -> list:
    path = pc.home / "assistant" / "docs.jsonl"
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines()] if path.exists() else []


# ── the transport ──────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("mode", ["json", "sse"])
def test_info_over_the_mcp_endpoint_json_and_sse(tool, sheet, docs, capsys, mode):
    """doc info: initialize (the session id the server gives is sent on every later request, with the negotiated
    protocol version), notifications/initialized, one tools/call; JSON and SSE answers (an SSE notification before the
    answer, the answer over several data: lines) read the same; the token is the Authorization header, never printed."""
    docs.mode = mode
    code, out = run(tool, capsys, "doc", "info", URL)
    assert code == 0, out
    assert "SHEET1 「提报表」 12 行 × 8 列" in out and "→" in out
    methods = [r["method"] for r in docs.requests]
    assert methods == ["initialize", "notifications/initialized", "tools/call"]
    assert all(r["auth"] == TOKEN for r in docs.requests)
    assert docs.requests[0]["session"] is None and docs.requests[1]["session"] == "sess-1" == docs.requests[2]["session"]
    assert docs.requests[2]["protocol"] == "2025-03-26"
    assert "text/event-stream" in docs.requests[0]["accept"] and "application/json" in docs.requests[0]["accept"]
    assert docs.calls()[0]["params"] == {"name": "sheet.get_sheet_info", "arguments": {"file_id": FILE}}


def test_connector_errors_are_said_and_never_carry_the_token(tool, sheet, docs, capsys):
    """A wrong token (401), a JSON-RPC error, a tool's isError, a tool's own error field, an HTTP 500, a body that is
    not JSON: exit 4 with a sentence, the token never in it."""
    for fail, words in (("rpc_error", "报错"), ("is_error:sheet.get_sheet_info", "工具出错了"),
                        ("tool_error:sheet.get_sheet_info", "模拟失败"), ("http500", "HTTP 500"),
                        ("not_json", "不是 JSON")):
        docs.fail = fail
        code, out = run(tool, capsys, "doc", "info", URL)
        assert code == 4 and "连接器出错" in out and words in out, (fail, out)
    docs.fail = ""
    sheet.token.write_text("WRONG-made-up-token", encoding="utf-8")
    code, out = run(tool, capsys, "doc", "info", URL)
    assert code == 4 and "不认这个 token" in out and "HTTP 401" in out and "WRONG-made-up-token" not in out


def test_an_expired_session_is_opened_again_once(tool, sheet, docs, capsys):
    """The server forgets the session (404 on a call with it): one new initialize, the call asked again."""
    docs.fail = "expire_once"
    code, out = run(tool, capsys, "doc", "info", URL)
    assert code == 0, out
    assert [r["method"] for r in docs.requests].count("initialize") == 2 and docs.calls()[-1]["session"] == "sess-2"


def test_a_missing_token_is_one_sentence_and_no_request(tool, sheet, docs, capsys):
    """No token file (and no mcporter): every doc command says where the file should be, nothing is asked."""
    sheet.token.unlink()
    for argv in (("doc", "info", URL), ("doc", "read", URL, "--rows", "8"), ("doc", "fill", URL, "--plan", plan_file(sheet))):
        code, out = run(tool, capsys, *argv)
        assert code == 4 and "token 没放好" in out and "安装.md" in out, out
    assert docs.requests == []


def test_mcporter_is_used_only_without_a_token_file(tool, sheet, docs, monkeypatch, tmp_path):
    """Without the token file and with mcporter on PATH the Mac's way is taken (mcporter call tencent-docs …); with
    the file, never."""
    seen = {}
    monkeypatch.setattr(tool.tdocs, "which", lambda name: "/fake/mcporter" if name == "mcporter" else None)
    assert isinstance(tool.tdocs.transport(sheet.token, url=docs.url), tool.tdocs.HttpMcp)
    sheet.token.unlink()
    t = tool.tdocs.transport(sheet.token, url=docs.url)
    assert isinstance(t, tool.tdocs.Mcporter) and t.server == "tencent-docs"

    def fake_run(cmd, **kw):
        seen["cmd"] = cmd
        return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps({"error": "", "sheets": []}), stderr="")
    monkeypatch.setattr(tool.tdocs.subprocess, "run", fake_run)
    assert t.call("sheet.get_sheet_info", {"file_id": FILE}) == {"error": "", "sheets": []}
    assert seen["cmd"][:4] == ["/fake/mcporter", "call", "tencent-docs", "sheet.get_sheet_info"]


def test_doctor_has_one_line_for_the_token(tool, sheet, docs, capsys):
    """doctor: the token file there (offline: not tried; online: tools/list asked, the six tools there), rejected,
    missing; never its content."""
    out = run(tool, capsys, "doctor", "--offline")[1]
    assert "腾讯文档（doc）：token 文件在（没试连" in out and docs.requests == []
    out = run(tool, capsys, "doctor")[1]
    assert "腾讯文档（doc）：token 能用（只读地问了一下工具列表，六个工具都在）" in out
    assert [r["method"] for r in docs.requests] == ["initialize", "notifications/initialized", "tools/list"]
    sheet.token.write_text("WRONG-made-up-token", encoding="utf-8")
    out = run(tool, capsys, "doctor")[1]
    assert "token 被拒了" in out and "WRONG" not in out
    sheet.token.unlink()
    out = run(tool, capsys, "doctor", "--offline")[1]
    assert "腾讯文档（doc）：没有 token 文件" in out


# ── reads ──────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_read_and_check_empty_say_what_is_hidden(tool, sheet, docs, capsys):
    """read: the cells that read, the hidden ones (*******) named as unreadable, whose row it is by the brand column;
    check-empty: a row of another brand is not empty (exit 1), hidden cells prove nothing.  Nothing written."""
    code, out = run(tool, capsys, "doc", "read", URL, "--rows", "6-7")
    assert code == 0, out
    assert "第 6 行（别人的行）" in out and "B「品牌名」：别家" in out and "被遮住（*******，读不出）：A、D–H" in out
    assert "第 7 行（品牌列空着）" in out and "在页面上看" in out
    code, out = run(tool, capsys, "doc", "check-empty", URL, "--rows", "7-9")
    assert code == 0 and "结论：读得出的格子全是空的" in out and "证明不了是空的" in out
    code, out = run(tool, capsys, "doc", "check-empty", URL, "--rows", "5-7")
    assert code == 1 and "品牌列是「别家」" in out and "第 6 行已经有内容" in out
    assert docs.writes() == []


def test_links_other_than_a_tencent_sheet_are_refused_before_any_request(tool, sheet, docs, capsys):
    for link in ("https://docs.qq.com/doc/DABC123", "https://example.com/sheet/x", "docs.qq.com/sheet/X",
                 "https://docs.qq.com.evil.cn/sheet/FAKEFILE01"):
        code, out = run(tool, capsys, "doc", "info", link)
        assert code == 2 and "拒绝" in out, (link, out)
    assert docs.requests == []


# ── fill: the dry run ──────────────────────────────────────────────────────────────────────────────────────────────

def test_the_dry_run_lists_every_cell_with_its_header_and_gives_a_fingerprint(tool, sheet, docs, capsys):
    """fill without --write: each row, each cell (column letter, the header's name, the value, text or number, what is
    there now), the hidden columns of the row, the style; a fingerprint and the one write command to run after the
    owner looked at the page; nothing written."""
    code, out, path = dry(tool, capsys, sheet)
    assert code == 0, out
    assert "演练（什么都没写）" in out and "第 8 行（款一）：品牌列空着" in out and "第 9 行（款二）" in out
    assert "E「日常价」 ← 399（数字）｜现在读不出（*******）" in out
    assert "B「品牌名」 ← ACE7CN（文字）｜现在空着" in out
    assert "G「淘宝链接」 ← 链接 https://item.taobao.com/item.htm?id=1" in out
    assert "样式（" in out and "（0%）" in out
    assert "第 8、9 行有被遮住的格子" in out and "* * * * * * *" in out
    fp = fingerprint(out)
    line = [l for l in out.splitlines() if "--write" in l][0].strip()
    assert line == (f"python -X utf8 {TOOL.resolve().as_posix()} doc fill \"{URL}\" --plan {path} --write --page-checked "
                    f"--fingerprint {fp}")
    assert docs.writes() == [] and (sheet.home / "assistant" / "docs" / f"{fp}.json").exists()
    record = json.loads((sheet.home / "assistant" / "docs" / f"{fp}.json").read_text(encoding="utf-8"))
    assert record["rows"] == [8, 9] and record["file"] == FILE and record["sheet"] == "SHEET1" and "ACE7CN" not in json.dumps(record)


def test_the_printed_link_has_no_ampersand(tool, sheet, docs, capsys):
    """A link copied with more after & (the hook refuses an & in a command): the dry run prints the plain form."""
    path = plan_file(sheet)
    code, out = run(tool, capsys, "doc", "fill", URL + "&u=abc#x", "--plan", path)
    assert code == 0, out
    line = [l for l in out.splitlines() if "--write" in l][0]
    assert "&" not in line and f"\"{URL}\"" in line


def test_another_brands_row_refuses_the_whole_plan(tool, sheet, docs, capsys):
    plan = base_plan()
    plan["rows"].append({"sheet_row": 6, "cells": {"1": "ACE7CN", "3": "x"}})
    code, out, _ = dry(tool, capsys, sheet, plan)
    assert code == 2 and "品牌列 B「品牌名」 里是「别家」" in out and "一格都没写" in out and "指纹" not in out
    assert docs.writes() == []


def test_a_row_with_unknown_content_is_refused(tool, sheet, docs, capsys):
    docs.state["cells"]["7,2"] = {"t": "STRING", "v": "别人的图"}
    code, out, _ = dry(tool, capsys, sheet)
    assert code == 2 and "已经有「别人的图」" in out and docs.writes() == []


@pytest.mark.parametrize("change, words", [
    (lambda p: p["style"].pop("wrap_text"), "五项要一次给全"),
    (lambda p: p.pop("style"), "给了 number_formats 就要给 style"),
    (lambda p: p["rows"].append({"sheet_row": 1, "cells": {"1": "ACE7CN"}}), "表头"),
    (lambda p: p["rows"].append({"row": 7, "cells": {"1": "ACE7CN"}}), "出现了两次"),
    (lambda p: p["rows"][0]["cells"].__setitem__("6", "x"), "一格只放一样"),
    (lambda p: p["rows"][0]["cells"].__setitem__("3", "  "), "不写空值"),
    (lambda p: p.pop("brand_col"), "brand_col"),
])
def test_a_bad_plan_is_refused_before_any_request(tool, sheet, docs, capsys, change, words):
    plan = base_plan()
    change(plan)
    code, out, _ = dry(tool, capsys, sheet, plan)
    assert code == 2 and words in out, out
    assert docs.requests == []


def test_the_plan_and_its_pictures_must_be_in_the_work_folder(tool, sheet, docs, capsys, tmp_path):
    outside = tmp_path / "别处.json"
    outside.write_text(json.dumps(base_plan()), encoding="utf-8")
    code, out = run(tool, capsys, "doc", "fill", URL, "--plan", str(outside))
    assert code == 2 and "plan 要放在工作目录里" in out
    (tmp_path / "x.png").write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 10)
    plan = base_plan()
    plan["rows"][0]["pictures"] = {"2": str(tmp_path / "x.png")}
    code, out, _ = dry(tool, capsys, sheet, plan)
    assert code == 2 and "图片要在工作目录里" in out
    assert docs.requests == []


# ── fill: the write ────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_write_writes_only_the_plan_rows_reads_back_and_records(tool, sheet, docs, capsys):
    """--write --page-checked --fingerprint: the rows read again (the same as at the dry run), each row written
    (values in one set_range_value, the link, the style with all five items and the number format), read back cell by
    cell; the other rows untouched; the record has the file, sheet, rows, cell count and outcome, never a value; the
    fingerprint is used up; verify then says all right."""
    code, out, path = dry(tool, capsys, sheet)
    fp = fingerprint(out)
    before = json.loads(json.dumps(docs.state["cells"]))
    code, out = write(tool, capsys, path, fp)
    assert code == 0, out
    assert "第 8 行（款一）：写好了，读回 6 格全对" in out and "第 9 行（款二）：写好了，读回 5 格全对" in out
    assert "写完：2 行都读回核对过" in out
    rows = set()
    for c in docs.writes():
        a = c["params"]["arguments"]
        rows |= {v["row"] for v in a.get("values", [])} | {a.get("row"), a.get("start_row")}
    rows.discard(None)
    assert rows == {7, 8}
    styles = [c["params"]["arguments"] for c in docs.writes() if c["params"]["name"] == "sheet.set_cell_style"]
    assert styles and all({"bold", "font_size", "horizontal_align", "vertical_align", "wrap_text"} <= set(s) for s in styles)
    assert [s["number_format_pattern"] for s in styles if "number_format_pattern" in s] == ["0%", "0%"]
    for k, v in before.items():
        assert docs.state["cells"][k] == v
    assert docs.state["cells"]["7,4"] == {"t": "NUMBER", "v": 399}
    lines = log_lines(sheet)
    assert [l["outcome"] for l in lines] == ["started", "done"]
    assert lines[-1]["file"] == FILE and lines[-1]["sheet"] == "SHEET1" and lines[-1]["rows"] == [8, 9] \
        and lines[-1]["cells"] == 11 and lines[-1]["done"] == [8, 9]
    assert all(set(l) <= {"at", "file", "sheet", "rows", "cells", "fp", "outcome", "done"} for l in lines)
    assert "ACE7CN" not in json.dumps(lines, ensure_ascii=False) and "贝雷帽" not in json.dumps(lines, ensure_ascii=False)
    n = len(docs.writes())
    code, out = write(tool, capsys, path, fp)
    assert code == 2 and "没有这个指纹的演练" in out and len(docs.writes()) == n
    code, out = run(tool, capsys, "doc", "verify", URL, "--plan", path)
    assert code == 0 and "全对" in out


def test_the_write_needs_page_checked_and_a_fingerprint(tool, sheet, docs, capsys):
    """Hidden cells read as ******* whether empty or someone else's: without --page-checked (someone looked at the
    page) nothing is asked at all; without the fingerprint, with a malformed or unknown one: refused, nothing asked."""
    path = plan_file(sheet)
    for more, words in ((["--write"], "--page-checked"), (["--write", "--page-checked"], "--fingerprint"),
                        (["--write", "--page-checked", "--fingerprint", "abc"], "12 个字母数字"),
                        (["--write", "--page-checked", "--fingerprint", "0123456789ab"], "没有这个指纹的演练"),
                        (["--page-checked"], "只跟 --write 一起用")):
        code, out = run(tool, capsys, "doc", "fill", URL, "--plan", path, *more)
        assert code == 2 and words in out, (more, out)
    assert docs.requests == []


def test_a_stale_fingerprint_or_a_changed_plan_is_refused(tool, sheet, docs, capsys):
    code, out, path = dry(tool, capsys, sheet)
    fp = fingerprint(out)
    record_path = sheet.home / "assistant" / "docs" / f"{fp}.json"
    record = json.loads(record_path.read_text(encoding="utf-8"))
    record["at"] -= 31 * 60
    record_path.write_text(json.dumps(record), encoding="utf-8")
    code, out = write(tool, capsys, path, fp)
    assert code == 2 and "超过 30 分钟了" in out
    code, out, path = dry(tool, capsys, sheet)
    fp = fingerprint(out)
    plan = base_plan()
    plan["rows"][0]["cells"]["5"] = 299
    plan_file(sheet, plan)
    code, out = write(tool, capsys, path, fp)
    assert code == 2 and "plan 在演练以后改过了" in out
    assert docs.writes() == []


def test_rows_that_changed_since_the_dry_run_are_never_written(tool, sheet, docs, capsys):
    """Someone fills a cell of a target row between the dry run and the write (a hidden one: it still reads *******,
    or a readable one): re-read in the lock, refused, nothing written."""
    code, out, path = dry(tool, capsys, sheet)
    fp = fingerprint(out)
    docs.state["cells"]["7,2"] = {"t": "STRING", "v": "刚填的"}            # (column C reads)
    code, out = write(tool, capsys, path, fp)
    assert code == 2 and "已经有「刚填的」" in out and docs.writes() == []
    del docs.state["cells"]["7,2"]
    code, out, path = dry(tool, capsys, sheet)
    fp = fingerprint(out)
    docs.state["hidden"]["cols"].append(2)                                 # (column C now hidden: the row reads otherwise)
    code, out = write(tool, capsys, path, fp)
    assert code == 2 and "和演练时不一样了" in out and docs.writes() == []
    assert log_lines(sheet) == []


def test_a_wrong_read_back_stops_before_the_next_row(tool, sheet, docs, capsys):
    docs.state["garble"] = {"row": 7, "col": 3, "value": "被改掉的标题"}
    code, out, path = dry(tool, capsys, sheet)
    code, out = write(tool, capsys, path, fingerprint(out))
    assert code == 3 and "读回「被改掉的标题」" in out and "后面的行没写" in out
    rows = set()
    for c in docs.writes():
        a = c["params"]["arguments"]
        rows |= {v["row"] for v in a.get("values", [])} | {a.get("row"), a.get("start_row"), a.get("row_index")}
    rows.discard(None)
    assert rows == {7}
    assert [l["outcome"] for l in log_lines(sheet)] == ["started", "stopped"]


def test_an_error_in_the_middle_of_a_row_stops(tool, sheet, docs, capsys):
    code, out, path = dry(tool, capsys, sheet)
    docs.fail = "tool_error:sheet.set_link"
    code, out = write(tool, capsys, path, fingerprint(out))
    assert code == 3 and "写到一半出错" in out and "doc verify" in out
    assert not any(c["params"]["name"] == "sheet.set_range_value" and c["params"]["arguments"]["values"][0]["row"] == 8
                   for c in docs.writes())


def test_a_second_window_holding_the_lock_writes_nothing(tool, sheet, docs, capsys):
    code, out, path = dry(tool, capsys, sheet)
    fp = fingerprint(out)
    with tool.platforms.CliLock(sheet.home / "assistant" / "doc.lock", wait=1):
        code, out = write(tool, capsys, path, fp)
    assert code == 2 and "另一个窗口正在写腾讯文档" in out and docs.writes() == []


def test_pictures_are_shrunk_under_400_kb_and_inserted(tool, sheet, docs, capsys):
    """A big picture in 图片/ goes in as a JPEG of at most 420 px and 400 KB (Pillow); the dry run says its size."""
    from PIL import Image
    big = Image.effect_noise((2400, 2400), 80).convert("RGB")
    big.save(sheet.ws / "图片" / "主图.png")
    assert (sheet.ws / "图片" / "主图.png").stat().st_size > 400 * 1024
    plan = base_plan()
    plan["rows"][0]["pictures"] = {"2": "图片/主图.png"}
    code, out, path = dry(tool, capsys, sheet, plan)
    assert code == 0 and "C「产品图片」 ← 图片 主图.png（缩成" in out
    code, out = write(tool, capsys, path, fingerprint(out))
    assert code == 0, out
    (row, col, content), = docs.state["images"]
    data = base64.b64decode(content)
    assert (row, col) == (7, 2) and len(data) <= 400 * 1024 and data[:3] == b"\xff\xd8\xff"
    with Image.open(io.BytesIO(data)) as shrunk:
        assert max(shrunk.size) <= 420


def test_without_pillow_pictures_are_refused_with_a_sentence(tool, sheet, docs, capsys, monkeypatch):
    (sheet.ws / "图片" / "a.jpg").write_bytes(b"\xff\xd8\xff" + b"0" * 100)
    plan = base_plan()
    plan["rows"][0]["pictures"] = {"2": "图片/a.jpg"}
    monkeypatch.setitem(sys.modules, "PIL", None)
    code, out, _ = dry(tool, capsys, sheet, plan)
    assert code == 2 and "没有 Pillow" in out and docs.requests == []


# ── 金山文档: paste only ───────────────────────────────────────────────────────────────────────────────────────────

def test_a_kdocs_link_gets_paste_blocks_and_nothing_else(tool, sheet, docs, capsys):
    """A 金山文档 (kdocs / wps) link: 「金山文档写不了：我把每一格列出来，你粘贴」 and one tab-separated block per row (empty
    columns between, a cell with a line break quoted); every other doc command refused; no request anywhere."""
    path = plan_file(sheet)
    code, out = run(tool, capsys, "doc", "fill", "https://www.kdocs.cn/l/cMadeUp01", "--plan", path)
    assert code == 0, out
    assert "金山文档写不了：我把每一格列出来，你粘贴" in out
    assert "第 8 行（款一）：点 B8 格再粘贴（B–H 列，7 格" in out
    assert "ACE7CN\t\tACE7CN 测试贝雷帽\t399\t359\thttps://item.taobao.com/item.htm?id=1\t0.25" in out
    assert "ACE7CN\t\t\"ACE7CN 测试针织帽\n均码\"\t190\t171\t\t0.25" in out
    for argv in (("info",), ("read", "--rows", "8"), ("verify", "--plan", path)):
        code, out = run(tool, capsys, "doc", argv[0], "https://kdocs.cn/l/x", *argv[1:])
        assert code == 2 and "金山文档写不了" in out
    assert docs.requests == []


# ── the code's own fences ──────────────────────────────────────────────────────────────────────────────────────────

def test_only_six_tools_and_no_destructive_names(tool, sheet, docs):
    tdocs = tool.tdocs
    assert set(tdocs.ALLOWED_TOOLS) == set(SIX)
    src = TDOCS.read_text(encoding="utf-8")
    for bad in ("delete_", "clear_", "insert_dimension", "operation_sheet", "add_sheet", "set_privilege"):
        assert bad not in src
    conn = tdocs.Connector(FILE, tdocs.transport(sheet.token, url=docs.url))
    conn.sheet_id = "SHEET1"
    with pytest.raises(tdocs.Refused):
        conn.call("sheet.delete_dimension", index=1, count=1)
    with pytest.raises(tdocs.Refused):                    # (not in a write: no write at all)
        conn.call("sheet.set_range_value", values=[{"row": 7, "col": 1, "value_type": "STRING", "string_value": "x"}])
    conn.allow = {7: {1, 3}}
    for tool_name, args in (("sheet.set_range_value", {"values": [{"row": 8, "col": 1, "value_type": "STRING",
                                                                   "string_value": "x"}]}),
                            ("sheet.set_cell_style", {"start_row": 7, "end_row": 7, "start_col": 1, "end_col": 3,
                                                      "bold": True, "font_size": 14, "horizontal_align": "center",
                                                      "vertical_align": "center", "wrap_text": True}),
                            ("sheet.set_cell_style", {"start_row": 7, "end_row": 7, "start_col": 3, "end_col": 3,
                                                      "bold": True}),
                            ("sheet.insert_image", {"row_index": 7, "col_index": 2, "content": "AA=="}),
                            ("sheet.set_link", {"row": 6, "col": 1, "url": "https://a.b"})):
        with pytest.raises(tdocs.Refused):
            conn.call(tool_name, **args)
    assert docs.requests == []
    conn.call("sheet.set_range_value", values=[{"row": 7, "col": 3, "value_type": "STRING", "string_value": "ok"}])
    assert docs.tools_called() == ["sheet.set_range_value"]


def test_cell_state_and_helpers(tool):
    t = tool.tdocs
    assert t.cell_state({"value_type": "STRING", "string_value": "*******"})[0] == "masked"
    assert t.cell_state({"value_type": "", "string_value": "", "number_value": 0})[0] == "empty"
    assert t.cell_state({"value_type": "NUMBER", "number_value": 0})[:2] == ("value", 0)
    assert t.cell_state(None)[0] == "missing"
    assert t.cell_state({"value_type": "RICH_STRING", "rich_string": [{"text": "a"}, {"text": "b", "link_url": "https://x"}]}) \
        == ("value", "ab", "https://x")
    assert (t.col_letter(0), t.col_letter(25), t.col_letter(26), t.parse_col("D")) == ("A", "Z", "AA", 3)
    assert t.parse_rows("6-11") == (5, 10) and t.col_ranges([0, 1, 2, 5, 7, 8]) == "A–C、F、H–I"
    assert t.canonical("F1", "T2") == "https://docs.qq.com/sheet/F1?tab=T2"


# ── the hook and the settings ──────────────────────────────────────────────────────────────────────────────────────

DOC_READS = (f"doc info \"{URL}\"", f"doc read {URL} --rows 6-11", f"doc check-empty {URL} --rows 6-11 --brand-col B",
             f"doc fill {URL} --plan 填表/t.json", f"doc verify {URL} --plan 填表/t.json",
             "doc fill https://www.kdocs.cn/l/x --plan 填表/t.json")
DOC_WRITE = f"doc fill \"{URL}\" --plan 填表/t.json --write --page-checked --fingerprint 0123456789ab"


def test_the_hook_lets_doc_reads_run_and_asks_for_the_write(monkeypatch):
    hook = _hook()
    monkeypatch.setattr(hook, "TOOL", Path("C:/webot-win-worker/tools/assistant/assist.py"))
    for command in DOC_READS:
        assert hook.decide("Bash", f"{TOOL_CMD} {command}") == (None, ""), command
    for shell in ("Bash", "PowerShell"):
        decision, reason = hook.decide(shell, f"{TOOL_CMD} {DOC_WRITE}")
        assert decision == "ask" and "腾讯文档" in reason and "「允许」" in reason
    write = f"{TOOL_CMD} {DOC_WRITE}"
    assert hook.decide("Bash", write, {"run_in_background": True})[0] == "deny"
    assert hook.decide("Bash", write, {"timeout": 60000})[0] == "deny"
    assert hook.decide("Bash", write, {"timeout": 900000})[0] == "ask"
    for bad in (f"{TOOL_CMD} doc", f"{TOOL_CMD} doc delete {URL}", f"{TOOL_CMD} doc read {URL} --rows 6 --write",
                f"{TOOL_CMD} doc info {URL}&u=1", f"{TOOL_CMD} doc info {URL} > 记录/x.md",
                "type C:/Users/x/.claude-relay/tencent-docs.token", "type tencent-docs.token",
                "python -X utf8 C:/temp/tdocs.py info x", "python -X utf8 C:/webot-win-worker/tools/assistant/tdocs.py info x"):
        assert hook.decide("Bash", bad)[0] == "deny", bad


@pytest.mark.parametrize("tool_name", ["Bash", "PowerShell"])
def test_the_settings_allow_doc_reads_and_ask_for_the_write(tool_name):
    for command in DOC_READS:
        assert _decision(f"{TOOL_CMD} {command}", tool_name) == "allow", command
    assert _decision(f"{TOOL_CMD} {DOC_WRITE}", tool_name) == "ask"
    assert any(_matches(r, f"{TOOL_CMD} {DOC_WRITE}") for r in _rules("ask", tool_name))
    for bad in ("python 填表/t.json", "python -X utf8 填表/t.json", "填表/t.json", "type C:/Users/x/.claude-relay/x.token"):
        assert _decision(bad, tool_name) == "deny", bad
    data = json.loads(SETTINGS.read_text(encoding="utf-8"))
    assert "Edit(/填表/*.json)" in data["permissions"]["allow"] and "Read(//**/*token*)" in data["permissions"]["deny"]


def test_the_kit_tells_how_doc_works():
    """CLAUDE.md names the doc commands and the rule (the owner's word and a look at the page); 填表.md has the new
    rules (verified stock by source, 半价 / 加抽 for strong creators, the whole form again, the reserved style held back,
    writing through doc fill only); 安装.md the token step."""
    claude = (KIT / "CLAUDE.md").read_text(encoding="utf-8")
    assert "doc fill" in claude and "--page-checked" in claude and "金山文档写不了" in claude
    rules = (KIT / "rules" / "填表.md").read_text(encoding="utf-8")
    for words in ("仓库可用、渠道可售分列", "0 标风险", "未知列待定", "查当期链接批次", "退差须本单确认",
                  "每款 1 个半价，满 50 加抽", "汇总", "A7261008015", "doc fill"):
        assert words in rules, words
    for words in ("每个颜色 10", "每色 10", "15 以上、各不相同", "不要整十", "15 天，不限量"):
        assert words not in rules
    setup = (KIT / "安装.md").read_text(encoding="utf-8")
    assert "tencent-docs.token" in setup and "doc info" in setup


# ── Python 3.9 (the system one on a Mac; the PC's floor) ───────────────────────────────────────────────────────────

@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python here")
def test_the_transport_and_the_dry_run_on_the_system_python_39(docs, tmp_path):
    """/usr/bin/python3 -I: tdocs.py on its own (info over SSE, check-empty over JSON) against the fake service with a
    token file, and assist.py doc fill's dry run with an empty ~/.claude-relay holding only assistant.json."""
    token = tmp_path / "t.token"
    token.write_text(TOKEN, encoding="utf-8")
    docs.mode = "sse"
    done = subprocess.run(["/usr/bin/python3", "-I", str(TDOCS), "--token-file", str(token), "--url", docs.url, "info", URL],
                          capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert done.returncode == 0 and "SHEET1 「提报表」 12 行 × 8 列" in done.stdout, done.stderr
    docs.mode = "json"
    done = subprocess.run(["/usr/bin/python3", "-I", str(TDOCS), "--token-file", str(token), "--url", docs.url,
                           "check-empty", URL, "--rows", "5-7"], capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert done.returncode == 1 and "第 6 行已经有内容" in done.stdout, done.stderr
    home = tmp_path / "home"
    home.mkdir()
    (home / "assistant.json").write_text(json.dumps({"tdocs_url": docs.url, "tdocs_token_file": str(token)}),
                                         encoding="utf-8")
    work = tmp_path / "work"
    (work / "图片").mkdir(parents=True)
    (work / "填表").mkdir()
    (work / "填表" / "t.json").write_text(json.dumps(base_plan(), ensure_ascii=False), encoding="utf-8")
    env = {**os.environ, "CLAUDE_RELAY_HOME": str(home), "PATH": "/usr/bin:/bin"}
    done = subprocess.run(["/usr/bin/python3", "-I", "-X", "utf8", str(TOOL), "doc", "fill", URL, "--plan", "填表/t.json"],
                          capture_output=True, text=True, encoding="utf-8", env=env, cwd=str(work), timeout=120)
    assert done.returncode == 0 and "指纹：" in done.stdout and "E「日常价」 ← 399（数字）" in done.stdout, \
        done.stdout + done.stderr
    assert TOKEN not in done.stdout + done.stderr and docs.writes() == []


def test_online_sheet_obeys_platform_read_limit(tool, sheet, docs, capsys):
    for _ in range(tool.READS_PER_10MIN):
        tool.note_read(platform="doc")
    code, out = run(tool, capsys, "doc", "info", URL)
    assert code == tool.tdocs.EXIT_REFUSED and "平台读取过于频繁" in out
    assert not docs.requests
