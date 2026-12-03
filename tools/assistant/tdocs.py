#!/usr/bin/env python3
"""腾讯文档在线表格（机构发来的提报表）：小心地读、写「我们自己的行」。店里电脑上的助手（``assist.py doc …``）用它；
也能单独跑只读的三条，给装电脑的人核对 token（``python3 tdocs.py --token-file <文件> info <链接>``）。

照 Mac 上的 ``td_sheet.py``（同样的规矩、同样的退出码）：

- 只用六个工具：``sheet.get_sheet_info``、``sheet.get_cell_data``（读），``sheet.set_range_value``、``sheet.insert_image``、
  ``sheet.set_link``、``sheet.set_cell_style``（写；``set_cell_style`` 会把没给的项重置掉：五项一次给全）。别的工具在代码里一律拒绝
  （没有删、清空、插行列、跑脚本）；写只能写 plan 里的格子（``Connector.allow``）。
- 被遮住的格子：别的填表人填的内容，接口一律读成 ``*******``，空格子也一样：「读不出」不等于「空着」。写之前要有人在页面上看过要写的行
  （``--page-checked``）；我们写进去的格子读回是原样，所以每一格都能读回核对。
- 一行一行写、每行读回核对，第一行不对就停；品牌列是别家的行整份不写。

连接：直接用标准库连腾讯文档的 MCP 服务（``https://docs.qq.com/openapi/mcp``，streamable HTTP：POST JSON-RPC，答复是 JSON 或者
SSE 的 ``data:`` 行；``initialize`` 以后带着 ``Mcp-Session-Id``），``Authorization`` 是 token 文件里的那一行（从不打印、不进日志和
报错）。没有 token 文件而 ``mcporter`` 在 PATH 上时，照 td_sheet 走 ``mcporter call tencent-docs …``。

金山文档（kdocs / wps）和 Excel 从不写（画布表格会把按键打进别人的格子）：只把每一格列出来、给一段 Tab 隔开的文字让人粘贴。

退出码：0 正常 / 全对；1 核对有不一致，或 check-empty 看到有内容；2 拒绝（参数、plan、行检查不过，一格没写）；3 写到一半停下；
4 连不上 / 连接器出错（没有 token、token 不对、答复不是 JSON）。只用标准库（图片要缩小时用 Pillow），Python 3.9 也能跑。
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import re
import shutil
import socket
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Callable, Optional

ENDPOINT = "https://docs.qq.com/openapi/mcp"
PROTOCOL = "2025-03-26"
TIMEOUT_SEC = 60
TOKEN_FILE = "tencent-docs.token"         # in ~/.claude-relay (assistant.json ``tdocs_token_file`` overrides)
MAX_BODY = 8 * 1024 * 1024

READ_TOOLS = ("sheet.get_sheet_info", "sheet.get_cell_data")
WRITE_TOOLS = ("sheet.set_range_value", "sheet.insert_image", "sheet.set_link", "sheet.set_cell_style")
ALLOWED_TOOLS = READ_TOOLS + WRITE_TOOLS

MASK_RE = re.compile(r"^\*{5,}$")
STYLE_KEYS = ("bold", "font_size", "horizontal_align", "vertical_align", "wrap_text")
STYLE_EXTRA_KEYS = ("font_color", "bg_color", "font_family", "italic", "strike_through", "underline")
H_ALIGN = ("general", "left", "center", "right", "fill", "justify")
V_ALIGN = ("top", "center", "bottom", "justify")
MAX_PICTURE_BYTES = 400 * 1024
PICTURE_SIDE = 420                        # (the Mac's `sips -Z 420`)
PICTURE_MAGIC = ((b"\xff\xd8\xff", "jpg"), (b"\x89PNG\r\n\x1a\n", "png"), (b"GIF8", "gif"), (b"BM", "bmp"))
MAX_ROWS = 500

EXIT_OK, EXIT_DIFF, EXIT_REFUSED, EXIT_STOPPED, EXIT_CONNECTOR = 0, 1, 2, 3, 4

KDOCS_HOSTS = ("kdocs.cn", "wps.cn", "wps.com")
KDOCS_WORDS = "金山文档写不了：我把每一格列出来，你粘贴"
NO_PILLOW = ("plan 里有图片，可跑助手的 Python 没有 Pillow（图像库）：图片缩不到 400 KB 以下，不插图。把 pictures 去掉再演练"
             "（图片请店主自己在页面上插），或者找装电脑的人在这个 Python 里装上 pillow")
REJECTED = "腾讯文档不认这个 token（{status}）：请装电脑的人重新取一个 token 放进 token 文件（安装.md）"


class Refused(Exception):
    """参数、plan 或行检查不过：什么都没写。"""


class ConnectorError(Exception):
    """连不上腾讯文档，或者它的答复不对。``kind`` 是 "rejected"（token 不对）、"missing"（没有 token）或 ""。"""

    def __init__(self, message: str, kind: str = ""):
        super().__init__(message)
        self.kind = kind


class Stopped(Exception):
    """写到一半停下。"""


class _SessionGone(Exception):
    """服务器忘了这个会话（HTTP 404）：重新 initialize 一次。"""


# ── 链接 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

_FILE_ID = re.compile(r"^[A-Za-z0-9_-]{4,80}$")
_TAB_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


def parse_link(text: str) -> tuple:
    """``("tencent", 文件ID, 子表ID 或 None)``，或者金山文档的 ``("kdocs", None, None)``；别的链接 ``Refused``。"""
    raw = str(text or "").strip().strip("'\"")
    u = urllib.parse.urlparse(raw)
    host = (u.hostname or "").lower()
    if u.scheme not in ("http", "https") or not host:
        raise Refused("链接要是腾讯文档的在线表格：https://docs.qq.com/sheet/<文件ID>?tab=<子表ID>")
    if any(host == h or host.endswith("." + h) for h in KDOCS_HOSTS):
        return "kdocs", None, None
    if host != "docs.qq.com":
        raise Refused(f"只认腾讯文档的在线表格（docs.qq.com/sheet/…），这个链接是 {host} 的")
    parts = [p for p in u.path.split("/") if p]
    if len(parts) < 2 or parts[0] != "sheet":
        raise Refused("这不是腾讯文档在线表格（sheet）的链接：只认 https://docs.qq.com/sheet/<文件ID>?tab=<子表ID>")
    file_id = parts[1]
    if not _FILE_ID.match(file_id):
        raise Refused("链接里的文件 ID 看不懂")
    tab = (urllib.parse.parse_qs(u.query).get("tab") or [None])[0]
    if tab is not None and not _TAB_ID.match(tab):
        raise Refused("链接里的子表（tab=…）看不懂")
    return "tencent", file_id, tab


def canonical(file_id: str, tab: Optional[str]) -> str:
    """链接的标准写法（没有 & 和 # 后面的东西：钩子不许命令里有 &）。"""
    return f"https://docs.qq.com/sheet/{file_id}" + (f"?tab={tab}" if tab else "")


# ── 小工具（照 td_sheet） ───────────────────────────────────────────────────────────────────────────────────────

def col_letter(c: int) -> str:
    s, n = "", c + 1
    while n:
        n, rem = divmod(n - 1, 26)
        s = chr(65 + rem) + s
    return s


def parse_col(key) -> int:
    """列：接口列号（从 0 数）或列字母。"""
    if isinstance(key, bool):
        raise Refused(f"列号「{key!r}」不对")
    if isinstance(key, int):
        n = key
    else:
        k = str(key).strip()
        if k.isdigit():
            n = int(k)
        elif re.match(r"^[A-Za-z]{1,3}$", k):
            n = 0
            for ch in k.upper():
                n = n * 26 + (ord(ch) - 64)
            n -= 1
        else:
            raise Refused(f"列号「{k}」看不懂：写接口列号（从 0 数，D=3）或列字母")
    if n < 0:
        raise Refused(f"列号不能是负数：{key!r}")
    return n


def col_ranges(cols) -> str:
    """[0,1,2,5,7,8] -> 'A–C、F、H–I'"""
    cols = sorted(cols)
    out, i = [], 0
    while i < len(cols):
        j = i
        while j + 1 < len(cols) and cols[j + 1] == cols[j] + 1:
            j += 1
        out.append(col_letter(cols[i]) if i == j else f"{col_letter(cols[i])}–{col_letter(cols[j])}")
        i = j + 1
    return "、".join(out)


def parse_rows(spec: str) -> tuple:
    """'6-11' 或 '6'（页面行号，从 1 数）-> (接口起始行, 接口结束行)，含两端。"""
    m = re.match(r"^\s*(\d+)\s*(?:[-–~～]\s*(\d+))?\s*$", spec or "")
    if not m:
        raise Refused("--rows 要写成 6-11 或 6（页面上的行号，从 1 数）")
    a = int(m.group(1))
    b = int(m.group(2)) if m.group(2) else a
    if a < 1 or b < a:
        raise Refused(f"--rows {spec} 不对：从 1 数，前面的数不能比后面的大")
    if b - a >= MAX_ROWS:
        raise Refused(f"--rows 一次最多 {MAX_ROWS} 行")
    return a - 1, b - 1


def short(v, n: int = 40) -> str:
    s = str(v).replace("\r\n", "\n").replace("\n", "⏎")
    return s if len(s) <= n else s[: n - 1] + "…"


def fmt_value(v) -> str:
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def to_number(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(str(v).strip())
    except (TypeError, ValueError):
        return None


def norm_text(s) -> str:
    return str(s).replace("\r\n", "\n").replace("\r", "\n").strip()


def cell_state(cell) -> tuple:
    """-> (kind, value, link)。kind: missing（接口没返回这一格）/ masked（*******）/ empty / value。"""
    if not isinstance(cell, dict):
        return ("missing", None, None)
    rich = cell.get("rich_string") or []
    vt = str(cell.get("value_type") or "").upper()
    link = None
    if rich and isinstance(rich, list):
        v = "".join(str(x.get("text") or "") for x in rich if isinstance(x, dict))
        urls = sorted({x.get("link_url") for x in rich if isinstance(x, dict) and x.get("link_url")})
        if urls:
            link = urls[0] if len(urls) == 1 else urls
    elif vt == "NUMBER":
        v = cell.get("number_value")
    elif vt in ("BOOL", "BOOLEAN"):
        v = bool(cell.get("bool_value"))
    else:
        v = cell.get("string_value")
        if v is None:
            v = ""
    if isinstance(v, str) and MASK_RE.match(v.strip()):
        return ("masked", None, None)
    if (v == "" or v is None) and not cell.get("formula"):
        return ("empty", "", None)
    return ("value", v, link)


def _parse_json(text):
    text = (text or "").strip()
    if not text:
        return None
    try:
        d = json.loads(text)
        return d if isinstance(d, dict) else None
    except ValueError:
        pass
    a, b = text.find("{"), text.rfind("}")
    if a >= 0 and b > a:
        try:
            d = json.loads(text[a: b + 1])
            return d if isinstance(d, dict) else None
        except ValueError:
            return None
    return None


def digest(value) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, default=str).encode("utf-8")).hexdigest()


# ── 连接：腾讯文档的 MCP 服务（streamable HTTP），或者 mcporter ─────────────────────────────────────────────────

def load_token(path) -> str:
    """token 文件里的那一行（``Authorization`` 头的值，原样）；没有、空的、不止一行：``ConnectorError``（从不带内容）。"""
    p = Path(path)
    try:
        text = p.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        raise ConnectorError(f"腾讯文档的 token 没放好（没有 {p}）：doc 命令用不了。请装电脑的人照 安装.md 放好 token 文件",
                             kind="missing") from None
    except OSError as e:
        raise ConnectorError(f"腾讯文档的 token 文件读不了（{type(e).__name__}）", kind="missing") from None
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if len(lines) != 1 or any(ord(ch) < 32 for ch in lines[0]):
        raise ConnectorError("腾讯文档的 token 文件里要只有一行（Authorization 后面的那个值）", kind="missing")
    return lines[0]


class HttpMcp:
    """腾讯文档的 MCP 服务，直接用 urllib：initialize → notifications/initialized → tools/call。"""

    def __init__(self, token: str, url: str = ENDPOINT, timeout: float = TIMEOUT_SEC):
        self._token = token
        self.url, self.timeout = url, timeout
        self.session = None
        self.protocol = None
        self.ready = False
        self._next = 0

    def _hide(self, text) -> str:
        text = str(text)
        return text.replace(self._token, "<token>") if self._token else text

    def _headers(self) -> dict:
        headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                   "Authorization": self._token, "User-Agent": "webot-assistant/1"}
        if self.session:
            headers["Mcp-Session-Id"] = self.session
        if self.protocol:
            headers["MCP-Protocol-Version"] = self.protocol
        return headers

    def _post(self, body: dict, reply: bool = True):
        request = urllib.request.Request(self.url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                         headers=self._headers(), method="POST")
        host = (urllib.parse.urlparse(self.url).hostname or "").lower()
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({})) if host in ("127.0.0.1", "localhost", "::1") \
            else urllib.request.build_opener()                # (a local endpoint never through the computer's proxy)
        try:
            resp = opener.open(request, timeout=self.timeout)
        except urllib.error.HTTPError as e:
            try:
                raw = e.read(2000).decode("utf-8", "replace")
            except Exception:
                raw = ""
            finally:
                e.close()
            if e.code in (401, 403):
                raise ConnectorError(REJECTED.format(status=f"HTTP {e.code}"), kind="rejected") from None
            if e.code == 404 and self.session and body.get("method") != "initialize":
                raise _SessionGone() from None
            raise ConnectorError(f"腾讯文档回了 HTTP {e.code}：{self._hide(short(raw.strip(), 200))}") from None
        except urllib.error.URLError as e:
            reason = e.reason
            if isinstance(reason, (socket.timeout, TimeoutError)):
                raise ConnectorError(f"腾讯文档超过 {int(self.timeout)} 秒没回") from None
            raise ConnectorError(f"连不上腾讯文档（{type(reason).__name__}: {self._hide(short(reason, 120))}）") from None
        except (socket.timeout, TimeoutError):
            raise ConnectorError(f"腾讯文档超过 {int(self.timeout)} 秒没回") from None
        except OSError as e:
            raise ConnectorError(f"连不上腾讯文档（{type(e).__name__}）") from None
        with resp:
            sid = resp.headers.get("Mcp-Session-Id")
            if sid:
                self.session = sid.strip()
            if not reply:
                resp.read(MAX_BODY)
                return None
            ctype = (resp.headers.get("Content-Type") or "").lower()
            try:
                if "text/event-stream" in ctype:
                    return self._from_sse(resp, body.get("id"))
                text = resp.read(MAX_BODY).decode("utf-8", "replace")
            except (socket.timeout, TimeoutError):
                raise ConnectorError(f"腾讯文档超过 {int(self.timeout)} 秒没回完") from None
        if not text.strip():
            raise ConnectorError("腾讯文档回了空的答复")
        try:
            msg = json.loads(text)
        except ValueError:
            raise ConnectorError(f"腾讯文档回的不是 JSON：{self._hide(short(text.strip(), 200))}") from None
        return self._pick(msg if isinstance(msg, list) else [msg], body.get("id"))

    def _pick(self, messages: list, want):
        for msg in messages:
            if isinstance(msg, dict) and msg.get("id") == want and ("result" in msg or "error" in msg):
                return msg
        raise ConnectorError("腾讯文档的答复里没有这一问的回答")

    def _from_sse(self, resp, want):
        """SSE：一个事件的 ``data:`` 行连起来是一条 JSON-RPC 消息；找到这一问的回答就停（通知、别的消息跳过）。"""
        data: list = []
        seen = 0
        for raw in resp:
            seen += len(raw)
            if seen > MAX_BODY:
                break
            line = raw.decode("utf-8", "replace").rstrip("\r\n")
            if line.startswith("data:"):
                data.append(line[5:][1:] if line[5:].startswith(" ") else line[5:])
                continue
            if line == "" and data:
                text, data = "\n".join(data), []
                try:
                    msg = json.loads(text)
                except ValueError:
                    raise ConnectorError(f"腾讯文档的 SSE 里有一条不是 JSON：{self._hide(short(text, 200))}") from None
                for one in (msg if isinstance(msg, list) else [msg]):
                    if isinstance(one, dict) and one.get("id") == want and ("result" in one or "error" in one):
                        return one
        if data:
            try:
                msg = json.loads("\n".join(data))
            except ValueError:
                msg = None
            for one in (msg if isinstance(msg, list) else [msg]):
                if isinstance(one, dict) and one.get("id") == want and ("result" in one or "error" in one):
                    return one
        raise ConnectorError("腾讯文档的 SSE 答复里没有这一问的回答")

    def _rpc(self, method: str, params: dict) -> dict:
        self._next += 1
        msg = self._post({"jsonrpc": "2.0", "id": self._next, "method": method, "params": params})
        err = msg.get("error")
        if err:
            raise ConnectorError(f"{method} 报错：{self._hide(short(json.dumps(err, ensure_ascii=False), 300))}")
        result = msg.get("result")
        if not isinstance(result, dict):
            raise ConnectorError(f"{method} 的答复不是一个对象")
        return result

    def open(self) -> None:
        if self.ready:
            return
        result = self._rpc("initialize", {"protocolVersion": PROTOCOL, "capabilities": {},
                                          "clientInfo": {"name": "webot-assistant", "version": "1"}})
        version = result.get("protocolVersion")
        self.protocol = version if isinstance(version, str) and re.match(r"^[0-9A-Za-z.-]{1,20}$", version) else PROTOCOL
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"}, reply=False)
        self.ready = True

    def _again(self, method: str, params: dict) -> dict:
        self.open()
        try:
            return self._rpc(method, params)
        except _SessionGone:
            self.ready, self.session, self.protocol = False, None, None
            self.open()
            return self._rpc(method, params)

    def tools(self) -> list:
        result = self._again("tools/list", {})
        return [t.get("name") for t in result.get("tools") or [] if isinstance(t, dict)]

    def call(self, tool: str, args: dict) -> dict:
        result = self._again("tools/call", {"name": tool, "arguments": args})
        texts = [c.get("text") for c in result.get("content") or [] if isinstance(c, dict) and c.get("type") == "text"]
        joined = "\n".join(t for t in texts if isinstance(t, str))
        if result.get("isError"):
            raise ConnectorError(f"{tool} 报错：{self._hide(short(joined.strip() or '（没说原因）', 300))}")
        data = _parse_json(joined)
        if data is None and isinstance(result.get("structuredContent"), dict):
            data = result["structuredContent"]
        if data is None:
            raise ConnectorError(f"{tool}：答复不是 JSON：{self._hide(short(joined.strip(), 300))}")
        return data


class Mcporter:
    """没有 token 文件、mcporter 在 PATH 上时：照 td_sheet 走 ``mcporter call tencent-docs <工具> --args <json>``。"""

    def __init__(self, program: str, server: str = "tencent-docs", timeout: float = 180):
        self.program, self.server, self.timeout = program, server, timeout

    def call(self, tool: str, args: dict) -> dict:
        cmd = [self.program, "call", self.server, tool, "--args", json.dumps(args, ensure_ascii=False)]
        try:
            r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True,
                               encoding="utf-8", errors="replace", timeout=self.timeout)
        except FileNotFoundError:
            raise ConnectorError(f"找不到 mcporter（{self.program}）") from None
        except subprocess.TimeoutExpired:
            raise ConnectorError(f"{tool} 超过 {int(self.timeout)} 秒没回") from None
        data = _parse_json(r.stdout)
        if data is None:
            raw = (r.stdout or r.stderr or "").strip().replace("\n", " ")
            raise ConnectorError(f"{tool}：mcporter 返回的不是 JSON（退出码 {r.returncode}）：{raw[:300]}")
        if r.returncode != 0 and not data.get("error"):
            raise ConnectorError(f"{tool}：mcporter 退出码 {r.returncode}：{(r.stderr or '').strip()[:300]}")
        return data


def which(name: str):
    return shutil.which(name)


def transport(token_file, url: str = ENDPOINT, timeout: float = TIMEOUT_SEC, mcporter: bool = True):
    """token 文件在：直接连；不在而 mcporter 在 PATH 上（``mcporter`` 真）：mcporter；都没有：``ConnectorError``（missing）。"""
    path = Path(token_file)
    if path.exists() or not mcporter:
        return HttpMcp(load_token(path), url=url, timeout=timeout)
    program = which("mcporter")
    if program:
        return Mcporter(program)
    load_token(path)                      # (raises: the sentence about the missing file)
    raise ConnectorError("没有腾讯文档的 token", kind="missing")


def token_line(token_file, url: str = ENDPOINT, online: bool = True, timeout: float = 20) -> str:
    """doctor 的一行：token 在不在、（online）认不认、六个工具在不在。从不打印 token。"""
    path = Path(token_file)
    if not path.exists():
        if which("mcporter"):
            return f"腾讯文档（doc）：没有 token 文件（{path}），用 mcporter 连（Mac 的那种连法）"
        return f"腾讯文档（doc）：没有 token 文件（{path}）：读、写在线表都用不了（安装.md 有放法）"
    try:
        token = load_token(path)
    except ConnectorError as e:
        return f"腾讯文档（doc）：{e}"
    if not online:
        return "腾讯文档（doc）：token 文件在（没试连；不带 --offline 再跑一次看认不认）"
    try:
        names = HttpMcp(token, url=url, timeout=timeout).tools()
    except ConnectorError as e:
        if e.kind == "rejected":
            return f"腾讯文档（doc）：token 被拒了：{e}"
        return f"腾讯文档（doc）：token 文件在，这次没连上（{e}）"
    missing = [t for t in ALLOWED_TOOLS if t not in names]
    if missing:
        return "腾讯文档（doc）：token 能用，可服务里没有 " + "、".join(missing) + "：读写在线表可能不行"
    return "腾讯文档（doc）：token 能用（只读地问了一下工具列表，六个工具都在）"


# ── 一张在线表 ─────────────────────────────────────────────────────────────────────────────────────────────────

class Connector:
    def __init__(self, file_id: str, transport_):
        self.file_id = file_id
        self.transport = transport_
        self.sheet_id = None
        self.row_count = 0
        self.col_count = 0
        self.allow = None          # {接口行: set(列)}：只有 fill --write 会设；None = 不许写
        self.counts: dict = {}

    def _guard(self, tool: str, args: dict) -> None:
        """写之前的最后一道关：行、列都必须在 plan 里。"""
        if self.allow is None:
            raise Refused(f"{tool} 是写操作：只有 doc fill --write 能写")

        def ok(r, c):
            return r in self.allow and c in self.allow[r]

        bad = []
        if tool == "sheet.set_range_value":
            vals = args.get("values") or []
            if not vals:
                raise Refused("set_range_value 没有要写的值")
            bad = [(v.get("row"), v.get("col")) for v in vals if not ok(v.get("row"), v.get("col"))]
        elif tool == "sheet.insert_image":
            if not ok(args.get("row_index"), args.get("col_index")):
                bad = [(args.get("row_index"), args.get("col_index"))]
        elif tool == "sheet.set_link":
            if not ok(args.get("row"), args.get("col")):
                bad = [(args.get("row"), args.get("col"))]
        elif tool == "sheet.set_cell_style":
            r0, r1 = args.get("start_row"), args.get("end_row")
            c0, c1 = args.get("start_col"), args.get("end_col")
            if r0 is None or r0 != r1 or c0 is None or c1 is None or c1 < c0:
                raise Refused("set_cell_style 一次只能是一行里的一段列")
            if "is_clear" in args:
                raise Refused("不清除格式")
            missing = [k for k in STYLE_KEYS if k not in args]
            if missing:
                raise Refused("set_cell_style 要五项一次给全（没给的项会被重置）：少了 " + "、".join(missing))
            bad = [(r0, c) for c in range(c0, c1 + 1) if not ok(r0, c)]
        if bad:
            raise Refused(f"拦下了：{tool} 要碰 plan 以外的格子 " + "、".join(
                f"第 {(r + 1) if isinstance(r, int) else r} 行 {col_letter(c) if isinstance(c, int) else c} 列"
                for r, c in bad))

    def call(self, tool: str, **args) -> dict:
        if tool not in ALLOWED_TOOLS:
            raise Refused(f"不允许调用 {tool}：只用 " + "、".join(ALLOWED_TOOLS))
        if tool in WRITE_TOOLS:
            self._guard(tool, args)
        payload = {"file_id": self.file_id}
        if tool != "sheet.get_sheet_info":
            if not self.sheet_id:
                raise Refused("还没定子表（sheet_id）")
            payload["sheet_id"] = self.sheet_id
        payload.update(args)
        data = self.transport.call(tool, payload)
        self.counts[tool] = self.counts.get(tool, 0) + 1
        if not isinstance(data, dict):
            raise ConnectorError(f"{tool} 的答复不是一个对象")
        err = data.get("error")
        if err:
            raise ConnectorError(f"{tool} 报错：{short(json.dumps(err, ensure_ascii=False), 300)}")
        return data

    def sheets(self) -> list:
        return [s for s in self.call("sheet.get_sheet_info").get("sheets") or [] if isinstance(s, dict)]

    def use_sheet(self, tab: Optional[str]) -> dict:
        sheets = self.sheets()
        if not sheets:
            raise Refused("这个文件里没读到子表（不是在线表格，或者这个 token 没有权限）")
        if tab:
            hit = [s for s in sheets if s.get("sheet_id") == tab]
            if not hit:
                raise Refused(f"链接里的子表 {tab} 不在这个文件里：用 doc info 看有哪些")
            s = hit[0]
        else:
            vis = [s for s in sheets if not s.get("hidden")]
            if len(vis) != 1:
                raise Refused(f"这个文件有 {len(vis)} 个子表，链接里没带 ?tab=…：加 --tab <子表ID>（用 doc info 看）")
            s = vis[0]
        self.sheet_id = s.get("sheet_id")
        try:
            self.row_count = int(s.get("row_count") or 0)
            self.col_count = int(s.get("col_count") or 0)
        except (TypeError, ValueError):
            raise ConnectorError("子表的行数、列数读不懂") from None
        return s

    def read_rect(self, r0: int, r1: int, c0: int = 0, c1: Optional[int] = None) -> dict:
        """读接口行 r0..r1、列 c0..c1（含两端）-> {(行, 列): cell}。接口的 end 若是「不含末尾」，第一次会缺最后一行 / 一列：
        这时多读一格再筛。"""
        if c1 is None:
            c1 = self.col_count - 1
        r1 = min(r1, self.row_count - 1)
        c1 = min(c1, self.col_count - 1)
        if r1 < r0 or c1 < c0:
            return {}
        args = {"start_row": r0, "end_row": r1, "start_col": c0, "end_col": c1, "return_csv": False}
        got = self._index(self.call("sheet.get_cell_data", **args))
        more_r = r1 not in {k[0] for k in got} and r1 + 1 <= self.row_count
        more_c = c1 not in {k[1] for k in got} and c1 + 1 <= self.col_count
        if more_r or more_c:
            args["end_row"] = r1 + (1 if more_r else 0)
            args["end_col"] = c1 + (1 if more_c else 0)
            got = self._index(self.call("sheet.get_cell_data", **args))
        return {k: v for k, v in got.items() if r0 <= k[0] <= r1 and c0 <= k[1] <= c1}

    @staticmethod
    def _index(data: dict) -> dict:
        out = {}
        for c in data.get("cells") or []:
            try:
                out[(int(c["row"]), int(c["col"]))] = c
            except (KeyError, TypeError, ValueError):
                continue
        return out

    def headers(self, header_api_row: int) -> dict:
        if header_api_row < 0 or header_api_row >= self.row_count:
            return {}
        out = {}
        for (r, c), cell in self.read_rect(header_api_row, header_api_row).items():
            kind, v, _ = cell_state(cell)
            if kind == "value":
                out[c] = re.sub(r"\s+", "", str(v))
        return out


def colname(c: int, heads: dict) -> str:
    h = heads.get(c)
    return f"{col_letter(c)}「{short(h, 14)}」" if h else col_letter(c)


# ── plan ─────────────────────────────────────────────────────────────────────────────────────────────────────────

class PlanRow:
    def __init__(self, api_row, name, cells, pictures, links):
        self.api_row = api_row
        self.name = name
        self.cells = cells          # {列: (类型, 值)}
        self.pictures = pictures    # {列: 图片的路径}
        self.links = links          # {列: (url, 显示文字)}

    @property
    def page_row(self) -> int:
        return self.api_row + 1

    def cols(self) -> set:
        return set(self.cells) | set(self.pictures) | set(self.links)

    def label(self) -> str:
        return f"第 {self.page_row} 行" + (f"（{self.name}）" if self.name else "")


class Plan:
    pass


def _value(v, where: str) -> tuple:
    if isinstance(v, dict):
        if "value" not in v:
            raise Refused(f"{where}：写成 {{\"value\": .., \"type\": \"STRING\"|\"NUMBER\"}}")
        val = v["value"]
        typ = str(v.get("type") or ("NUMBER" if isinstance(val, (int, float)) and not isinstance(val, bool)
                                     else "STRING")).upper()
    else:
        val = v
        typ = "NUMBER" if isinstance(v, (int, float)) and not isinstance(v, bool) else "STRING"
    if val is None or isinstance(val, bool) or isinstance(val, (list, dict)):
        raise Refused(f"{where}：值只能是文字或数字")
    if typ == "NUMBER":
        num = to_number(val)
        if num is None or num != num or num in (float("inf"), float("-inf")):
            raise Refused(f"{where}：类型写了 NUMBER，值「{val}」不是数字")
        return ("NUMBER", int(num) if num.is_integer() and not isinstance(val, float) else num)
    if typ != "STRING":
        raise Refused(f"{where}：类型只能是 STRING 或 NUMBER")
    s = val if isinstance(val, str) else fmt_value(val)
    if s.strip() == "":
        raise Refused(f"{where}：不写空值（不清空格子）")
    return ("STRING", s)


def picture_kind(path: Path) -> str:
    try:
        with open(path, "rb") as f:
            head = f.read(12)
    except OSError:
        return ""
    for magic, ext in PICTURE_MAGIC:
        if head.startswith(magic):
            return ext
    return "webp" if head[:4] == b"RIFF" and head[8:12] == b"WEBP" else ""


def inside(path: Path, folder: Path) -> bool:
    try:
        path.relative_to(folder)
        return True
    except ValueError:
        return False


def load_plan(path, work) -> Plan:
    """plan.json（td_sheet 的样子）。plan 文件和图片都要在工作目录 ``work`` 里（图片的路径相对工作目录）。"""
    work = Path(work).resolve()
    given = Path(path)
    try:
        real = (given if given.is_absolute() else work / given).resolve(strict=True)
    except (OSError, RuntimeError):
        raise Refused(f"找不到 plan {path}") from None
    if not inside(real, work):
        raise Refused(f"plan 要放在工作目录里（{path} 不在）")
    try:
        raw = json.loads(real.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as e:
        raise Refused(f"读不了 plan {path}（{type(e).__name__}）") from None
    if not isinstance(raw, dict) or not isinstance(raw.get("rows"), list) or not raw["rows"]:
        raise Refused("plan 要是一个对象，里面有 brand、brand_col 和不空的 rows 列表")
    p = Plan()
    p.path = str(path)
    p.brand = str(raw.get("brand") or "").strip()
    if not p.brand:
        raise Refused("plan 里要写 brand（我们的品牌名，比如 ACE7CN）")
    if "brand_col" not in raw:
        raise Refused("plan 里要写 brand_col（品牌那一列，从 0 数，或者列字母）：用它认出别人的行")
    p.brand_col = parse_col(raw["brand_col"])
    hr = raw.get("header_row", 1)
    if not isinstance(hr, int) or isinstance(hr, bool) or hr < 1:
        raise Refused("header_row 是表头在页面上的行号（从 1 数）")
    p.header_api_row = hr - 1
    p.style = raw.get("style")
    if p.style is not None:
        if not isinstance(p.style, dict):
            raise Refused("style 要是一个对象")
        missing = [k for k in STYLE_KEYS if k not in p.style]
        if missing:
            raise Refused(f"style 少了 {'、'.join(missing)}：set_cell_style 会把没给的项重置掉，五项要一次给全（{'、'.join(STYLE_KEYS)}）")
        unknown = [k for k in p.style if k not in STYLE_KEYS + STYLE_EXTRA_KEYS]
        if unknown:
            raise Refused("style 里有不认识的项：" + "、".join(unknown))
        if not isinstance(p.style["bold"], bool) or not isinstance(p.style["wrap_text"], bool):
            raise Refused("style 的 bold、wrap_text 要写 true / false")
        fs = p.style["font_size"]
        if isinstance(fs, bool) or not isinstance(fs, (int, float)) or not 6 <= fs <= 72:
            raise Refused("style 的 font_size 要是 6–72 的数字")
        if p.style["horizontal_align"] not in H_ALIGN:
            raise Refused("horizontal_align 只能是 " + "/".join(H_ALIGN))
        if p.style["vertical_align"] not in V_ALIGN:
            raise Refused("vertical_align 只能是 " + "/".join(V_ALIGN))
    p.number_formats = {}
    formats = raw.get("number_formats") or {}
    if not isinstance(formats, dict):
        raise Refused("number_formats 要是一个对象（列 → 格式）")
    for k, v in formats.items():
        if not isinstance(v, str) or not v.strip():
            raise Refused(f"number_formats 里 {k} 列的格式要是文字，比如 \"0%\"")
        p.number_formats[parse_col(k)] = v
    if p.number_formats and p.style is None:
        raise Refused("给了 number_formats 就要给 style：数字格式和样式要在同一次调用里给，不然样式会被重置")

    p.rows, seen = [], set()
    for i, r in enumerate(raw["rows"]):
        where = f"rows 第 {i + 1} 条"
        if not isinstance(r, dict):
            raise Refused(f"{where} 要是一个对象")
        if ("sheet_row" in r) == ("row" in r):
            raise Refused(f"{where}：写 sheet_row（页面上的行号，从 1 数）或 row（接口行号，从 0 数），只写一个")
        n = r.get("sheet_row", r.get("row"))
        if not isinstance(n, int) or isinstance(n, bool):
            raise Refused(f"{where}：行号要是整数")
        api_row = n - 1 if "sheet_row" in r else n
        if api_row <= p.header_api_row:
            raise Refused(f"{where}：页面第 {api_row + 1} 行在表头或表头上面，不写")
        if api_row in seen:
            raise Refused(f"{where}：页面第 {api_row + 1} 行在 plan 里出现了两次")
        seen.add(api_row)
        for part in ("cells", "pictures", "links"):
            if not isinstance(r.get(part) or {}, dict):
                raise Refused(f"{where}：{part} 要是一个对象（列 → …）")
        cells = {}
        for k, v in (r.get("cells") or {}).items():
            c = parse_col(k)
            cells[c] = _value(v, f"{where} {col_letter(c)} 列")
        pictures = {}
        for k, v in (r.get("pictures") or {}).items():
            c = parse_col(k)
            text = str(v or "")
            try:
                fp = (Path(text) if Path(text).is_absolute() else work / text).resolve(strict=True)
            except (OSError, RuntimeError):
                raise Refused(f"{where} {col_letter(c)} 列：找不到图片 {text}") from None
            if not inside(fp, work):
                raise Refused(f"{where} {col_letter(c)} 列：图片要在工作目录里（{text} 不在）")
            if not fp.is_file() or not picture_kind(fp):
                raise Refused(f"{where} {col_letter(c)} 列：{text} 不是图片（认得的是 jpg、png、gif、bmp、webp）")
            pictures[c] = fp
        links = {}
        for k, v in (r.get("links") or {}).items():
            c = parse_col(k)
            if isinstance(v, str):
                url, text = v, v
            elif isinstance(v, dict):
                url, text = v.get("url"), v.get("text") or v.get("url")
            else:
                url = text = None
            if not url or not re.match(r"^https?://\S+$", str(url)):
                raise Refused(f"{where} {col_letter(c)} 列：链接要以 http:// 或 https:// 开头")
            links[c] = (str(url), str(text))
        both = (set(cells) & set(links)) | (set(cells) & set(pictures)) | (set(links) & set(pictures))
        if both:
            raise Refused(f"{where}：{col_ranges(both)} 列既是值又是链接 / 图片：一格只放一样")
        if not (cells or pictures or links):
            raise Refused(f"{where}：这一行什么都没写")
        p.rows.append(PlanRow(api_row, str(r.get("name") or ""), cells, pictures, links))
    p.rows.sort(key=lambda x: x.api_row)
    p.images = {}                 # {图片路径: JPEG 的字节}：prepare_pictures 做
    return p


def shrink(path: Path) -> bytes:
    """一张图缩成最长边 420 像素的 JPEG、400 KB 以下（Pillow）；没有 Pillow：``Refused``。"""
    try:
        from PIL import Image, ImageOps
    except ImportError:
        raise Refused(NO_PILLOW) from None
    try:
        with Image.open(path) as opened:
            image = ImageOps.exif_transpose(opened)
            if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
                rgba = image.convert("RGBA")
                flat = Image.new("RGB", rgba.size, "white")
                flat.paste(rgba, mask=rgba.split()[-1])
                image = flat
            else:
                image = image.convert("RGB")
            image.thumbnail((PICTURE_SIDE, PICTURE_SIDE))
            for quality in (88, 80, 70, 60, 50, 40):
                buf = io.BytesIO()
                image.save(buf, "JPEG", quality=quality)
                if buf.tell() <= MAX_PICTURE_BYTES:
                    return buf.getvalue()
    except Refused:
        raise
    except Exception as e:                                 # (Pillow cannot read it: whatever it raises)
        raise Refused(f"图片 {path.name} 打不开（{type(e).__name__}）") from None
    raise Refused(f"图片 {path.name} 缩不到 400 KB 以下")


def prepare_pictures(plan: Plan) -> None:
    for row in plan.rows:
        for fp in row.pictures.values():
            if fp not in plan.images:
                plan.images[fp] = shrink(fp)


def plan_digest(plan: Plan) -> str:
    rows = []
    for row in plan.rows:
        rows.append({"row": row.api_row, "cells": {str(c): list(v) for c, v in sorted(row.cells.items())},
                     "links": {str(c): list(v) for c, v in sorted(row.links.items())},
                     "pictures": {str(c): hashlib.sha256(fp.read_bytes()).hexdigest()
                                  for c, fp in sorted(row.pictures.items())}})
    return digest({"brand": plan.brand, "brand_col": plan.brand_col, "header": plan.header_api_row,
                   "style": plan.style, "formats": {str(k): v for k, v in sorted(plan.number_formats.items())},
                   "rows": rows})


def cell_count(plan: Plan) -> int:
    return sum(len(r.cols()) for r in plan.rows)


def check_bounds(plan: Plan, conn: Connector) -> None:
    for row in plan.rows:
        if row.api_row >= conn.row_count:
            raise Refused(f"{row.label()} 超出了表格（只有 {conn.row_count} 行）")
        bad = [c for c in row.cols() if c >= conn.col_count]
        if bad:
            raise Refused(f"{row.label()}：{col_ranges(bad)} 列超出了表格（只有 {conn.col_count} 列）")
    if plan.brand_col >= conn.col_count:
        raise Refused(f"brand_col {col_letter(plan.brand_col)} 超出了表格")


# ── 行检查（照 td_sheet） ─────────────────────────────────────────────────────────────────────────────────────

def brand_of(cell, brand: str) -> tuple:
    """-> ('empty' | 'ours' | 'other' | 'unknown', 读到的值)"""
    kind, v, _ = cell_state(cell)
    if kind == "empty":
        return "empty", ""
    if kind in ("masked", "missing"):
        return "unknown", None
    text = norm_text(fmt_value(v))
    first = text.splitlines()[0].strip() if text else ""
    first_word = first.split()[0] if first.split() else ""
    if brand.upper() in (first.upper(), first_word.upper()):
        return "ours", text
    return "other", text


def planned_matches(planned, cell) -> bool:
    kind, v, _ = cell_state(cell)
    if kind != "value":
        return False
    typ, want = planned
    if typ == "NUMBER":
        got = to_number(v)
        return got is not None and abs(got - float(want)) <= 1e-9 * max(1.0, abs(float(want)))
    return norm_text(fmt_value(v)) == norm_text(want)


def precheck(plan: Plan, row: PlanRow, pre: dict, heads: dict) -> tuple:
    """-> (问题列表, 提醒列表, 品牌状态)"""
    problems, warnings = [], []
    state, text = brand_of(pre.get((row.api_row, plan.brand_col)), plan.brand)
    if state == "other":
        problems.append(f"{row.label()}：品牌列 {colname(plan.brand_col, heads)} 里是「{short(text)}」，不是 {plan.brand}："
                        "这是别人的行，不写")
    elif state == "unknown":
        warnings.append(f"{row.label()}：品牌列 {colname(plan.brand_col, heads)} 被遮住（*******），看不出是谁的行："
                        "写之前在页面上看这一行")
    if state in ("empty", "unknown"):
        for (r, c), cell in sorted(pre.items()):
            if r != row.api_row or c == plan.brand_col:
                continue
            kind, v, _ = cell_state(cell)
            if kind != "value":
                continue
            if c in row.cells and planned_matches(row.cells[c], cell):
                continue
            if c in row.links and norm_text(fmt_value(v)) == norm_text(row.links[c][1]):
                continue
            problems.append(f"{row.label()}：品牌列空着 / 读不出，但 {colname(c, heads)} 已经有「{short(v)}」：可能是别人的行，不写")
    if row.cells.get(plan.brand_col) is None:
        warnings.append(f"{row.label()}：plan 没写品牌列 {colname(plan.brand_col, heads)}")
    return problems, warnings, state


def masked_cols(row_api: int, pre: dict, col_count: int) -> list:
    return [c for c in range(col_count) if cell_state(pre.get((row_api, c)))[0] in ("masked", "missing")]


def rows_state(plan: Plan, pre: dict, col_count: int) -> str:
    """要写的这几行现在读到的样子（每一格的种类、值、链接）的摘要：演练的指纹带着它，真写之前再读一次比。"""
    out = []
    for row in plan.rows:
        out.append([row.api_row, [list(cell_state(pre.get((row.api_row, c)))) for c in range(col_count)]])
    return digest(out)


def style_runs(plan: Plan, row: PlanRow) -> list:
    """-> [(起始列, 结束列, 数字格式或 None)]：只覆盖这一行 plan 里的列，数字格式不同就分开。"""
    runs: list = []
    for c in sorted(row.cols()):
        fmt = plan.number_formats.get(c)
        if runs and runs[-1][1] == c - 1 and runs[-1][2] == fmt:
            runs[-1] = (runs[-1][0], c, fmt)
        else:
            runs.append((c, c, fmt))
    return runs


def describe_row(plan: Plan, row: PlanRow, pre: dict, heads: dict, state: str, col_count: int) -> list:
    """演练的表：这一行的每一格写什么（列字母、表头的名字、值、类型、现在是什么）。"""
    tag = {"empty": "品牌列空着", "ours": "已经是我们的行", "unknown": "品牌列读不出", "other": "别人的行"}[state]
    lines = [f"{row.label()}：{tag}"]
    for c in sorted(row.cols()):
        k, v, _ = cell_state(pre.get((row.api_row, c)))
        now = {"value": f"现在是「{short(v)}」", "masked": "现在读不出（*******）", "missing": "现在读不出",
               "empty": "现在空着"}[k]
        if c in row.cells:
            typ, val = row.cells[c]
            lines.append(f"  {colname(c, heads)} ← {short(val, 60)}（{'数字' if typ == 'NUMBER' else '文字'}）｜{now}")
        elif c in row.links:
            url, text = row.links[c]
            shown = "" if text == url else f"（显示「{short(text)}」）"
            lines.append(f"  {colname(c, heads)} ← 链接 {short(url, 60)}{shown}｜{now}")
        else:
            fp = row.pictures[c]
            size = len(plan.images.get(fp) or b"")
            lines.append(f"  {colname(c, heads)} ← 图片 {fp.name}（缩成 {max(1, size // 1024)} KB）｜{now}")
    hidden = [c for c in masked_cols(row.api_row, pre, col_count) if c not in row.cols()]
    if hidden:
        lines.append(f"  这一行另外被遮住（读不出）的列：{col_ranges(hidden)}")
    if plan.style:
        runs = style_runs(plan, row)
        lines.append("  样式（{} 次）：{}；粗体 {}，{} 号，{} / {}，换行 {}".format(
            len(runs), "、".join(col_ranges(range(a, b + 1)) + (f"（{f}）" if f else "") for a, b, f in runs),
            "是" if plan.style["bold"] else "否", fmt_value(plan.style["font_size"]), plan.style["horizontal_align"],
            plan.style["vertical_align"], "是" if plan.style["wrap_text"] else "否"))
    else:
        lines.append("  样式：plan 没给，不动样式")
    return lines


# ── 核对 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

def compare_row(plan: Plan, row: PlanRow, post: dict, pre: Optional[dict] = None) -> tuple:
    """-> (不一致列表, 提醒列表, 核对过的格子数)"""
    bad, notes, n = [], [], 0
    for c, (typ, want) in sorted(row.cells.items()):
        kind, v, _ = cell_state(post.get((row.api_row, c)))
        n += 1
        where = f"{row.label()} {col_letter(c)} 列"
        if kind == "masked":
            bad.append(f"{where}：读回是 *******，核对不了")
        elif kind in ("missing", "empty"):
            bad.append(f"{where}：读回是空的，应为「{short(want)}」")
        elif typ == "NUMBER":
            got = to_number(v)
            if got is None or abs(got - float(want)) > 1e-9 * max(1.0, abs(float(want))):
                bad.append(f"{where}：读回「{short(v)}」，应为 {fmt_value(want)}")
            elif not isinstance(v, (int, float)):
                notes.append(f"{where}：数对，但读回是文字「{short(v)}」")
        else:
            if norm_text(fmt_value(v)) != norm_text(want):
                bad.append(f"{where}：读回「{short(v, 60)}」，应为「{short(want, 60)}」")
            elif isinstance(v, (int, float)):
                notes.append(f"{where}：字对，但读回是数字")
    for c, (url, text) in sorted(row.links.items()):
        kind, v, link = cell_state(post.get((row.api_row, c)))
        n += 1
        where = f"{row.label()} {col_letter(c)} 列（链接）"
        if kind != "value":
            bad.append(f"{where}：读回不是链接文字（" + {"masked": "*******", "empty": "空", "missing": "没返回"}.get(kind, kind)
                       + "）")
        elif norm_text(fmt_value(v)) != norm_text(text):
            bad.append(f"{where}：显示的是「{short(v, 60)}」，应为「{short(text, 60)}」")
        elif link is None:
            notes.append(f"{where}：文字对，读回看不到链接地址：在页面上点一下")
        elif link != url:
            bad.append(f"{where}：链接地址是 {short(link, 60)}，应为 {short(url, 60)}")
    for c in sorted(row.pictures):
        notes.append(f"{row.label()} {col_letter(c)} 列：图片读回看不出来，在页面上看")
    if pre is not None:
        for (r, c), cell in sorted(pre.items()):
            if r != row.api_row or c in row.cols():
                continue
            if cell_state(cell)[:2] != cell_state(post.get((r, c)))[:2]:
                bad.append(f"{row.label()} {col_letter(c)} 列：不在 plan 里，却变了")
    return bad, notes, n


# ── 写 ───────────────────────────────────────────────────────────────────────────────────────────────────────────

def write_row(conn: Connector, plan: Plan, row: PlanRow) -> None:
    if row.cells:
        values = []
        for c, (typ, val) in sorted(row.cells.items()):
            v = {"row": row.api_row, "col": c, "value_type": typ}
            if typ == "NUMBER":
                v["number_value"] = val
            else:
                v["string_value"] = val
            values.append(v)
        conn.call("sheet.set_range_value", values=values)
    for c, (url, text) in sorted(row.links.items()):
        conn.call("sheet.set_link", row=row.api_row, col=c, url=url, display_text=text)
    for c, fp in sorted(row.pictures.items()):
        content = base64.b64encode(plan.images[fp]).decode("ascii")
        conn.call("sheet.insert_image", row_index=row.api_row, col_index=c, content=content)
    if plan.style:
        for a, b, fmt in style_runs(plan, row):
            args = dict(plan.style)
            args.update(start_row=row.api_row, end_row=row.api_row, start_col=a, end_col=b)
            if fmt:
                args["number_format_pattern"] = fmt
            conn.call("sheet.set_cell_style", **args)


def rect_for(plan: Plan, conn: Connector) -> tuple:
    lo = max(plan.header_api_row + 1, plan.rows[0].api_row - 1)
    hi = min(conn.row_count - 1, plan.rows[-1].api_row + 1)
    return lo, hi


# ── 金山文档 / Excel：只给粘贴的字 ───────────────────────────────────────────────────────────────────────────────

def _tsv_cell(text: str) -> str:
    if any(ch in text for ch in "\t\n\r\""):
        return '"' + text.replace('"', '""') + '"'
    return text


def paste_lines(plan: Plan) -> list:
    """每一行：从哪一列开始粘、一段 Tab 隔开的字（空的格子留空），图片另起一行说插哪张。"""
    lines = [KDOCS_WORDS + "（从不在金山文档、Excel 的页面里打字：画布表格会把字打进别人的格子）。"]
    for row in plan.rows:
        cols = sorted(set(row.cells) | set(row.links) | set(row.pictures))
        a, b = cols[0], cols[-1]
        cells = []
        for c in range(a, b + 1):
            if c in row.cells:
                cells.append(_tsv_cell(fmt_value(row.cells[c][1])))
            elif c in row.links:
                cells.append(_tsv_cell(row.links[c][0]))
            else:
                cells.append("")
        lines.append("")
        lines.append(f"{row.label()}：点 {col_letter(a)}{row.page_row} 格再粘贴（{col_letter(a)}–{col_letter(b)} 列，"
                     f"{b - a + 1} 格；空着的格子是不填的）")
        lines.append("\t".join(cells))
        for c, fp in sorted(row.pictures.items()):
            lines.append(f"  {col_letter(c)}{row.page_row} 是图片：{fp.name}（粘贴以后在页面上手动插）")
    return lines


# ── 只读的三条（assist.py 和下面的 main 都用） ───────────────────────────────────────────────────────────────────

def info_lines(conn: Connector, tab: Optional[str]) -> list:
    sheets = conn.sheets()
    lines = [f"文件 {conn.file_id}：{len(sheets)} 个子表"]
    for s in sheets:
        mark = "→" if tab and s.get("sheet_id") == tab else " "
        kind = s.get("sheet_type")
        lines.append(f" {mark} {s.get('sheet_id')} 「{s.get('sheet_name') or ''}」 {s.get('row_count')} 行 × {s.get('col_count')} 列"
                     + ("（隐藏）" if s.get("hidden") else "") + ("" if kind in (None, "", "worksheet") else f"（{kind}）"))
    if tab and not any(s.get("sheet_id") == tab for s in sheets):
        lines.append(f"注意：链接里的子表 {tab} 不在这个文件里")
    return lines


def find_brand_col(given, heads: dict):
    if given is not None and str(given).strip() != "":
        return parse_col(given)
    hits = [c for c, h in heads.items() if "品牌" in h]
    return hits[0] if len(hits) == 1 else None


def read_lines(conn: Connector, rows: str, header_row: int, brand_col, brand: str) -> list:
    r0, r1 = parse_rows(rows)
    if r0 >= conn.row_count:
        raise Refused(f"表格只有 {conn.row_count} 行")
    heads = conn.headers(header_row - 1)
    bcol = find_brand_col(brand_col, heads)
    grid = conn.read_rect(r0, r1)
    last = min(r1, conn.row_count - 1)
    lines = [f"子表 {conn.sheet_id}，页面第 {r0 + 1}–{last + 1} 行，共 {conn.col_count} 列"]
    any_masked = False
    for r in range(r0, last + 1):
        vals, masked = [], []
        for c in range(conn.col_count):
            kind, v, link = cell_state(grid.get((r, c)))
            if kind == "value":
                vals.append((c, v, link))
            elif kind in ("masked", "missing"):
                masked.append(c)
        ours = ""
        if bcol is not None:
            st, _ = brand_of(grid.get((r, bcol)), brand)
            ours = {"ours": "（我们的行）", "other": "（别人的行）", "empty": "（品牌列空着）", "unknown": "（品牌列读不出）"}[st]
        lines.append(f"第 {r + 1} 行{ours}")
        for c, v, link in vals:
            lines.append(f"  {colname(c, heads)}：{short(v, 80)}" + (f"  [链接 {short(link, 60)}]" if link else ""))
        if not vals:
            lines.append("  （读得出的格子都是空的）")
        if masked:
            any_masked = True
            lines.append(f"  被遮住（*******，读不出）：{col_ranges(masked)}")
    if any_masked:
        lines.append("提醒：被遮住的格子可能是空的，也可能是别人填的：要知道是哪种，在页面上看。")
    return lines


def check_empty_lines(conn: Connector, rows: str, header_row: int, brand_col, brand: str) -> tuple:
    """-> (几行, 退出码)：有内容的行是 1。"""
    r0, r1 = parse_rows(rows)
    if r0 >= conn.row_count:
        raise Refused(f"表格只有 {conn.row_count} 行")
    heads = conn.headers(header_row - 1)
    bcol = find_brand_col(brand_col, heads)
    grid = conn.read_rect(r0, r1)
    lines = []
    if bcol is None:
        lines.append("没认出品牌列（表头里没有唯一一列带「品牌」）：只看读得出的格子。可以加 --brand-col D")
    else:
        lines.append(f"品牌列：{colname(bcol, heads)}")
    busy, masked_rows = [], []
    for r in range(r0, min(r1, conn.row_count - 1) + 1):
        filled, masked = [], []
        for c in range(conn.col_count):
            kind, v, _ = cell_state(grid.get((r, c)))
            if kind == "value":
                filled.append((c, v))
            elif kind in ("masked", "missing"):
                masked.append(c)
        bnote = ""
        if bcol is not None:
            st, text = brand_of(grid.get((r, bcol)), brand)
            bnote = {"empty": "品牌列空", "ours": f"品牌列是我们（{brand}）", "other": f"品牌列是「{short(text)}」",
                     "unknown": "品牌列读不出"}[st]
        if filled:
            busy.append(r)
            lines.append(f"第 {r + 1} 行：有内容（{bnote or '—'}）：" + "；".join(f"{colname(c, heads)}「{short(v)}」"
                                                                       for c, v in filled))
        else:
            lines.append(f"第 {r + 1} 行：读得出的 {conn.col_count - len(masked)} 列都是空的" + (f"，{bnote}" if bnote else "")
                         + (f"；{len(masked)} 列被遮住（{col_ranges(masked)}）" if masked else ""))
        if masked:
            masked_rows.append(r)
    lines.append(f"结论：第 {'、'.join(str(r + 1) for r in busy)} 行已经有内容，不要写。" if busy else "结论：读得出的格子全是空的。")
    if masked_rows:
        lines.append("注意：被遮住的格子（*******）证明不了是空的。写之前一定要有人在页面上看这几行（空格子是空白，别人填过的是 "
                     "* * * * * * *）。")
    return lines, (EXIT_DIFF if busy else EXIT_OK)


def verify_lines(conn: Connector, plan: Plan) -> tuple:
    check_bounds(plan, conn)
    post = conn.read_rect(plan.rows[0].api_row, plan.rows[-1].api_row)
    lines, all_bad, total = [], [], 0
    for row in plan.rows:
        st, text = brand_of(post.get((row.api_row, plan.brand_col)), plan.brand)
        bad, notes, n = compare_row(plan, row, post)
        total += n
        if st == "other":
            bad.insert(0, f"{row.label()}：品牌列现在是「{short(text)}」")
        lines.append(f"{row.label()}：" + (f"全对（{n} 格）" if not bad else f"{len(bad)} 处不对"))
        lines += [f"  不对：{b}" for b in bad] + [f"  提醒：{x}" for x in notes]
        all_bad += bad
    lines.append(f"核对完：{len(plan.rows)} 行 {total} 格，" + ("全对。" if not all_bad else f"{len(all_bad)} 处不对。"))
    return lines, (EXIT_DIFF if all_bad else EXIT_OK)


# ── 演练和真写 ────────────────────────────────────────────────────────────────────────────────────────────────────

def dry_run(conn: Connector, plan: Plan, tab: Optional[str]) -> dict:
    """读要写的行（和上下各一行），逐行检查，列出每一格写什么。-> {"lines", "problems", "warnings", "state",
    "masked": [页面行号], "ok"}。什么都不写。"""
    conn.use_sheet(tab)
    check_bounds(plan, conn)
    heads = conn.headers(plan.header_api_row)
    lo, hi = rect_for(plan, conn)
    pre = conn.read_rect(lo, hi)
    problems, warnings, lines, masked = [], [], [], []
    lines.append(f"子表 {conn.sheet_id}；plan {plan.path}：{len(plan.rows)} 行（页面第 "
                 + "、".join(str(r.page_row) for r in plan.rows) + f" 行），{cell_count(plan)} 格；品牌 {plan.brand}，"
                 f"品牌列 {colname(plan.brand_col, heads)}")
    for row in plan.rows:
        p, w, st = precheck(plan, row, pre, heads)
        problems += p
        warnings += w
        lines += describe_row(plan, row, pre, heads, st, conn.col_count)
        if masked_cols(row.api_row, pre, conn.col_count):
            masked.append(row.page_row)
    return {"lines": lines, "problems": problems, "warnings": warnings, "masked": masked,
            "state": rows_state(plan, pre, conn.col_count), "ok": not problems}


def write(conn: Connector, plan: Plan, tab: Optional[str], state: str, say: Callable[..., None],
          started: Callable[[], None]) -> list:
    """真写：再读一次要写的行，和演练时（``state``）一样、检查照样过，才一行一行写、每行读回核对；第一行不对就停
    （``Stopped``）。``started()`` 在第一次写之前叫。-> 写好的页面行号。"""
    conn.use_sheet(tab)
    check_bounds(plan, conn)
    heads = conn.headers(plan.header_api_row)
    lo, hi = rect_for(plan, conn)
    pre = conn.read_rect(lo, hi)
    problems = []
    for row in plan.rows:
        problems += precheck(plan, row, pre, heads)[0]
    if problems:
        say(*[f"不写：{p}" for p in problems])
        raise Refused(f"写之前又读了一次：有 {len(problems)} 处检查不过，整份 plan 一格都没写")
    if rows_state(plan, pre, conn.col_count) != state:
        raise Refused("写之前又读了一次：要写的这几行和演练时不一样了（有人刚填过？）：一格都没写。重新演练，再请店主看一眼页面")
    conn.allow = {row.api_row: row.cols() for row in plan.rows}
    done: list = []
    started()
    try:
        for row in plan.rows:
            try:
                write_row(conn, plan, row)
                post = conn.read_rect(row.api_row, row.api_row)
            except (ConnectorError, Refused) as e:
                raise Stopped(f"{row.label()} 写到一半出错：{e}。" + (f"已写好并核对过：第 {'、'.join(map(str, done))} 行；"
                                                                    if done else "") + "后面的行没写。先 doc verify 看这一行现在什么样")
            bad, notes, n = compare_row(plan, row, post, pre)
            if bad:
                say(*[f"不对：{b}" for b in bad])
                raise Stopped(f"{row.label()} 读回不对，后面的行没写。" + (f"已写好并核对过：第 {'、'.join(map(str, done))} 行。"
                                                                     if done else ""))
            say(f"{row.label()}：写好了，读回 {n} 格全对" + (f"；图片 {len(row.pictures)} 张" if row.pictures else "")
                + (f"；样式 {len(style_runs(plan, row))} 次" if plan.style else ""))
            say(*[f"  提醒：{x}" for x in notes])
            done.append(row.page_row)
    finally:
        conn.allow = None
    after = conn.read_rect(lo, hi)
    planned = {row.api_row for row in plan.rows}
    changed = sorted({r for (r, c) in set(pre) | set(after) if r not in planned
                      and cell_state(pre.get((r, c)))[:2] != cell_state(after.get((r, c)))[:2]})
    if changed:
        say(f"注意：plan 以外的第 {'、'.join(str(r + 1) for r in changed)} 行读回和写之前不一样（没写过它们：可能有别人在同时填表），"
            "在页面上看。")
    return done


# ── 单独跑（只读）：给装电脑的人核对 token 和连接 ─────────────────────────────────────────────────────────────────

def main(argv=None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except (ValueError, OSError):
                pass
    ap = argparse.ArgumentParser(prog="tdocs.py", allow_abbrev=False,
                                 description="腾讯文档在线表格：只读地看（info / read / check-empty）。写只在 assist.py doc fill 里。")
    ap.add_argument("--token-file", required=True, help="token 文件（一行：Authorization 后面的那个值）")
    ap.add_argument("--url", default=ENDPOINT, help="MCP 服务的地址（默认腾讯文档的）")
    ap.add_argument("--timeout", type=float, default=TIMEOUT_SEC)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("info", "read", "check-empty", "tools"):
        p = sub.add_parser(name, allow_abbrev=False)
        if name != "tools":
            p.add_argument("link")
            p.add_argument("--tab", default=None)
        if name in ("read", "check-empty"):
            p.add_argument("--rows", required=True)
            p.add_argument("--header-row", type=int, default=1)
            p.add_argument("--brand-col", default=None)
            p.add_argument("--brand", default="ACE7CN")
    args = ap.parse_args(argv)
    try:
        mcp = transport(args.token_file, url=args.url, timeout=args.timeout, mcporter=False)
        if args.cmd == "tools":
            print("\n".join(mcp.tools()))
            return EXIT_OK
        kind, file_id, tab = parse_link(args.link)
        if kind != "tencent":
            print(KDOCS_WORDS)
            return EXIT_REFUSED
        tab = args.tab or tab
        conn = Connector(file_id, mcp)
        if args.cmd == "info":
            print("\n".join(info_lines(conn, tab)))
            return EXIT_OK
        conn.use_sheet(tab)
        if args.cmd == "read":
            print("\n".join(read_lines(conn, args.rows, args.header_row, args.brand_col, args.brand)))
            return EXIT_OK
        lines, code = check_empty_lines(conn, args.rows, args.header_row, args.brand_col, args.brand)
        print("\n".join(lines))
        return code
    except Refused as e:
        print(f"拒绝：{e}", file=sys.stderr)
        return EXIT_REFUSED
    except ConnectorError as e:
        print(f"连接器出错：{e}", file=sys.stderr)
        return EXIT_CONNECTOR


if __name__ == "__main__":
    sys.exit(main())
