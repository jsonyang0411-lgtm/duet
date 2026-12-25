"""Same-origin desktop endpoints, separated from the legacy gateway API."""
from __future__ import annotations

import json
import re
import sqlite3
from urllib.parse import parse_qs, urlsplit

from . import agent_creators, agent_views as views
from .agent_supervisor import Problem


def handle(h, s):
    addr = h.server.server_address
    host = f"127.0.0.1:{addr[1]}"
    origin = h.headers.get("Origin")
    if (addr[0] != "127.0.0.1" or h.client_address[0] != "127.0.0.1" or h.headers.get("Host") != host
            or origin not in (None, "http://" + host) or h.headers.get("Sec-Fetch-Site", "none") not in ("none", "same-origin")):
        return h._forbid_cross_origin()

    def send(code, obj, mime="application/json; charset=utf-8"):
        content = obj if isinstance(obj, bytes) else json.dumps(obj, ensure_ascii=False, allow_nan=False).encode()
        h.send_response(code)
        h.send_header("Content-Type", mime)
        h.send_header("Content-Length", str(len(content)))
        h.send_header("Cache-Control", "no-store")
        h.send_header("Cross-Origin-Resource-Policy", "same-origin")
        h.send_header("X-Content-Type-Options", "nosniff")
        h.end_headers()
        h.wfile.write(content)

    url = urlsplit(h.path)
    key = url.path[len("/api/agent/"):]
    try:
        args = parse_qs(url.query, keep_blank_values=True, max_num_fields=8)
        if any(len(vals) != 1 for vals in args.values()):
            raise LookupError()
        query = {k: v[0] for k, v in args.items()}
        if h.command == "POST":
            length = int(h.headers.get("Content-Length", "0"))
            if length < 0 or length > 16384 or h.headers.get_content_type() != "application/json":
                raise Problem("请使用本机页面提交设置")
            values = json.loads(h.rfile.read(length) or b"{}")
            if key not in ("start", "stop", "restart", "settings", "upgrade/check", "opening") or query:
                return h._method_not_allowed()
            if not isinstance(values, dict) or (key != "settings" and values):
                raise Problem("操作参数不正确")
            if key == "settings":
                result = s.save(values)
            elif key == "opening":
                if not views.live(s)["fresh"]:
                    raise Problem("请先启动助手")
                flag = s.agent_home / "opening.request"
                flag.touch(exist_ok=True)
                result = {"pending": True}
            elif key == "upgrade/check":
                result = views.upgrade(s)
            else:
                if not s.controls.acquire(blocking=False):
                    raise Problem("助手正在切换状态，请稍后再试")
                try:
                    if key in ("stop", "restart") and not s.stop():
                        raise Problem("助手仍在收尾，请稍后再试")
                    if key != "stop":
                        s.start()
                    result = s.status()
                finally:
                    s.controls.release()
        elif key == "live":
            result = views.live(s)
        elif key == "traces":
            result = dict(records=views.traces(views.heartbeat(s), query))
        elif key == "creators" and not query:
            result = agent_creators.directory(s.agent_home)
        elif re.fullmatch("creators/[1-9][0-9]{0,17}", key) and not query:
            result = agent_creators.detail(s.agent_home, int(key.split("/")[1]))
        elif key == "cards":
            result = views.cards(s)
        elif re.fullmatch("cards/[1-9][0-9]{0,17}", key):
            result = views.detail(s, int(key.split("/")[1]))[0]
        elif key == "asset" and set(query) == {"card", "idx"}:
            return send(200, *views.asset(s, **query))
        elif key == "settings":
            result = s.settings()
        elif key == "logs":
            views.remember(s, views.heartbeat(s))
            result = dict(events=list(s.logs)[-200:],
                          console=list(s.console)[-200:] if query.get("console") == "1" else [])
        elif key in ("start", "stop", "restart", "upgrade/check"):
            return h._method_not_allowed()
        else:
            raise LookupError()
        send(200, {"ok": True, **result})
    except Problem as e:
        send(409, {"ok": False, "error": str(e)})
    except (LookupError, FileNotFoundError):
        send(404, {"ok": False, "error": "未找到该记录或图片"})
    except (TypeError, ValueError, AttributeError, OverflowError, RecursionError, sqlite3.Error, OSError):
        send(400, {"ok": False, "error": "暂时无法读取本机数据，请检查设置或稍后重试"})
