"""The relay's HTTP side: the Mac worker asks for jobs and sends results.

Every request carries ``Authorization: Bearer <CLAUDE_RELAY_TOKEN>``.

    GET  /relay/health                 {"ok": true, "kinds": ["admin", "prm"], "operator_files": true,
                                       "features": [...]}  (the worker's start-up check; "kinds": jobs go out
                                       by kind. A bot older than job kinds answers without it and hands any
                                       job, a cc task too, to any worker; "operator_files": the channel below
                                       is there, the worker asks before it sends a photo sheet; "features":
                                       what else it knows, ``ClaudeRelay.features``, e.g. "dy.channel_goods:1"
                                       — an older bot answers without either; with PRM on also "prm_db":
                                       {"id", "max_party"}, its database's identity, and "prm_db:1" in
                                       "features": every prm job's meta carries it too, the worker checks it
                                       against the case files' .prm_db)
    GET  /relay/next?wait=25           a job, or 204 after ``wait`` seconds without one
                                       (headers X-Relay-Projects: JSON list of aliases, X-Relay-Default;
                                       X-Relay-Kinds: "admin,prm" = the job kinds this worker does,
                                       without it only admin jobs; the job says its "kind" and "meta";
                                       X-Relay-Ops: "plan" = the prm ops this worker knows beyond the
                                       drafts (2026-12-01, src/prm/plan.py asks only while one announced
                                       "plan"; letters, digits, _ only, 20 names at most; anything else
                                       ignored; a worker that sends none announces nothing))
    POST /relay/jobs/<id>/outfiles?name=<file name>   the bytes of a file a running prm job sends
                                       back (Content-Length, at most 100 MB, 9 per job)
                                       -> {"id", "size", "sha256"}  (404: not a running prm job)
    POST /relay/jobs/<id>/operator-files?name=<file name>   the same for a file the operators only see (a sample
                                       order's photo sheet, PRM_DRAFT_CONTEXT; a draft's or a new preview's job
                                       only, at most 4 per job, not counted with the outfiles, never a draft's
                                       attachment, its name made to start with 对图单-; an older relay: 404, or
                                       the connection dropped for a big body)
    GET  /relay/jobs/<id>/files/<n>    a picture or file sent with the job (bytes; 404: not one of its files)
    POST /relay/jobs/<id>/heartbeat    {"steps", "doing", "plan"} (what Claude is doing, optional)
                                       -> {"cancel": bool}    (404: unknown job)
    POST /relay/jobs/<id>/ask          {"tool", "detail", "timeout_s"} -> {"ask_id"}  (an approval for
                                       WeChat; 404: the job is not running)
    GET  /relay/asks/<n>?wait=25       {"status": pending|allow|deny|expired|cancelled}
    GET  /relay/jobs/<id>/messages?after=<n>&wait=25   {"messages": [{"id", "text"}]}  (what the person
                                       sent while the job runs, past follow-up <n>)
    POST /relay/jobs/<id>/close        {"upto": n} -> {"messages": [...]}  ([] = the job takes no more)
    POST /relay/jobs/<id>/result       {"ok", "text", "session_id", "duration_s", "cost_usd",
                                        "log_path", "error"} -> {"accepted": bool}
    POST /relay/notify                 {"text", "source"} -> 202 {"queued": true}: one short text for ADMIN_WXID's own
                                       private chat (CLAUDE_RELAY_NOTIFY, ``ClaudeRelay.notify``; off: 404 as an unknown
                                       path; "features" has "admin_notify:1" while on)
    GET  /relay/chats?q=&limit=        读聊天 (CLAUDE_RELAY_READ_CHATS, src/relay/peek.py): this account's chats
    GET  /relay/chat?ref=|name=&last=&before=   a chat's latest lines;  GET /relay/chat/image?ref=&id=  a picture
                                       (&item=<pic>: one inside a forwarded 聊天记录; switch off: 404 as an unknown
                                       path; "features" has "chat_peek:1" while on; a picture answered with a file of WeChat's
                                       own says in X-Relay-Picture whether it is the "original" or only its "thumbnail",
                                       when that is known)
    GET /relay/chat/file?ref=&id=      a file message's file (the one WeChat downloaded to this PC for THAT message; 404
                                       "absent" / "unproven", 413 over 20 MB; Content-Type by extension, X-Relay-File-Name:
                                       the file's name, percent-encoded UTF-8; "features" has "chat_file:1" while it is there)
    POST /relay/send                   {"send_id", "ref", "text"?, "uploads"?, "ttl_sec"?} -> 202 {"send_id", "status":
                                       "queued"}: a text / pictures / files into the chat of a 读聊天 ``ref``, by the bot's
                                       own sending, noted for the PRM first (AGENT_SEND, src/relay/agent_send.py; off:
                                       404 as an unknown path; "features" has "agent_send:1" while on)
    POST /relay/send/uploads?name=<file name>   the bytes of a file for ONE send (at most 20 MB)
                                       -> {"upload_id", "size", "sha256"}
    GET  /relay/sends/<send_id>        {"send_id", "status", "error", "queued_at", "sent_at", "sent", "total"} (status:
                                       queued | sending | sent | partial | failed | expired | indeterminate)
    GET  /relay/events?after=<id>&wait=<0..25>&limit=<1..200>   {"events": [{"id", "ref", "kind", "who", "at", "n"}],
                                       "last", "first"} (``"first"``: the oldest id kept; ``"dropped": true`` when ``after <
                                       first - 1``: events were deleted before the agent fetched them; ``"reset": true`` and
                                       no events when ``after`` is past ``last``): the feed of
                                       "chat X has something new" (AGENT_MODE, src/relay/agent_events.py; no text, no name;
                                       long-polls up to ``wait`` seconds; off: 404 as an unknown path; "features" has
                                       "agent_events:1" and /relay/health has "agent": {"admin_ref", "last_poll_at"} while on:
                                       the ref of the admin's own chat, and when this feed was last asked, epoch seconds or null)

A separate server on its own port (not the console's), standard library only.
``/edge/*`` (the WeChat edge for the Mac business service, PRM_EDGE) is answered by
src/edge/http.py with its own token, never with this one.
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import re
import shutil
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlsplit

from ..edge import http as edge_http
from ..wechat import media
from . import agent_events, agent_send, peek
from .service import PRM_DB_KEY
from .store import ADMIN, KINDS

logger = logging.getLogger(__name__)

MAX_BODY_BYTES = 1_000_000
PICTURE_TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
                 ".webp": "image/webp", ".bmp": "image/bmp"}
FILE_TYPES = {".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              ".xls": "application/vnd.ms-excel",
              ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
              ".ppt": "application/vnd.ms-powerpoint",
              ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              ".doc": "application/msword", ".pdf": "application/pdf", ".csv": "text/csv", ".txt": "text/plain",
              ".zip": "application/zip", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}
_JOB_PATH = re.compile(r"^/relay/jobs/(\d+)/(heartbeat|result|ask|close)$")
_MESSAGES_PATH = re.compile(r"^/relay/jobs/(\d+)/messages$")
_ASK_PATH = re.compile(r"^/relay/asks/(\d+)$")
_FILE_PATH = re.compile(r"^/relay/jobs/(\d+)/files/(\d+)$")
_OUTFILE_PATH = re.compile(r"^/relay/jobs/(\d+)/outfiles$")
_OPERATOR_FILE_PATH = re.compile(r"^/relay/jobs/(\d+)/operator-files$")


def worker_kinds(header: str | None) -> tuple[str, ...]:
    """The job kinds a worker asks for (X-Relay-Kinds); an older worker sends none: admin only."""
    if not header:
        return (ADMIN,)
    kinds = tuple(dict.fromkeys(k.strip() for k in header.split(",") if k.strip() in KINDS))
    return kinds or (ADMIN,)


_OP_NAME = re.compile(r"[A-Za-z0-9_]{1,40}")
OPS_MAX = 20                # op names one header may announce (more: the header is ignored)


def worker_ops(header: str | None) -> tuple[str, ...]:
    """The prm ops a worker announces (X-Relay-Ops, 2026-12-01: ``plan``), lower case, each once; none for no header,
    and for a malformed one (a name not of letters, digits and ``_``, more than OPS_MAX names): ignored whole."""
    if not header or not str(header).strip():
        return ()
    names = [n.strip() for n in str(header).split(",")]
    if len(names) > OPS_MAX or not all(_OP_NAME.fullmatch(n) for n in names):
        return ()
    return tuple(dict.fromkeys(n.lower() for n in names))


class _RelayHandler(BaseHTTPRequestHandler):
    server_version = "webot-relay/1"
    relay = None            # set per server by serve()
    token = b""

    def log_message(self, fmt, *args):
        # (never a query string: it can hold a chat's name or a file's name)
        args = tuple(re.sub(r"\?\S*", "?…", a) if isinstance(a, str) else a for a in args)
        logger.debug("relay http %s - " + fmt, self.client_address[0], *args)

    def _authorized(self) -> bool:
        header = self.headers.get("Authorization", "")
        given = header[7:].strip().encode() if header.startswith("Bearer ") else b""
        if given and hmac.compare_digest(given, self.token):
            return True
        logger.warning("CLAUDE_RELAY: refused %s %s from %s (bad token)",
                       self.command, urlsplit(self.path).path, self.client_address[0])
        if self.command == "POST":
            self._discard_short_post()
        self._json(401, {"error": "unauthorized"})
        return False

    def _json(self, status: int, data: dict | None = None) -> None:
        body = b"" if data is None else json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        if data is not None:
            self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        if not 0 <= length <= MAX_BODY_BYTES:
            return None
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError):
            return None
        return data if isinstance(data, dict) else None

    def _edge(self, method: str) -> bool:
        """``/edge/*`` (PRM_EDGE, src/edge): answered there, with its own token; True when it was one."""
        if not urlsplit(self.path).path.startswith("/edge/"):
            return False
        edge_http.handle(self, method, getattr(self.relay, "edge", None), getattr(self.relay, "edge_token", b""))
        return True

    def do_PUT(self):
        if self._edge("PUT"):
            return
        if self._authorized():
            self._json(404, {"error": "not found"})

    def do_GET(self):
        if self._edge("GET"):
            return
        if not self._authorized():
            return
        url = urlsplit(self.path)
        if url.path == "/relay/health":
            answer = {"ok": True, "kinds": list(KINDS), "operator_files": True,
                      "features": [str(f) for f in getattr(self.relay, "features", None) or []]}
            if getattr(self.relay, "keeps_hold", False) is True:     # (the PRM service: a Mac's ``hold`` draft waits)
                answer["hold"] = True
            identity = self.relay.prm_db_identity() if hasattr(self.relay, "prm_db_identity") else None
            if identity is not None:                     # (PRM on: which database its jobs come from)
                answer[PRM_DB_KEY] = identity
            feed = getattr(self.relay, "agent_events", None)
            if isinstance(feed, agent_events.AgentEvents):      # (AGENT_MODE: which chat is the operator's: a ref, never a wxid)
                answer["agent"] = {"admin_ref": feed.admin_ref(), "last_poll_at": feed.last_poll_at}
                if parse_qs(url.query).get("source") == ["1"]:
                    answer["agent"]["source_id"] = feed.source_id
                    answer["agent"]["source_probe"] = True
            self._json(200, answer)
        elif _MESSAGES_PATH.match(url.path):
            query = parse_qs(url.query)
            try:
                after = int(query.get("after", ["0"])[0])
                wait = float(query.get("wait", ["25"])[0])
            except ValueError:
                after, wait = 0, 25.0
            answer = self.relay.followups(int(_MESSAGES_PATH.match(url.path).group(1)), after, wait)
            if answer is None:
                self._json(404, {"error": "unknown job"})
            else:
                self._json(200, answer)
        elif _ASK_PATH.match(url.path):
            try:
                wait = float(parse_qs(url.query).get("wait", ["25"])[0])
            except ValueError:
                wait = 25.0
            answer = self.relay.ask_status(int(_ASK_PATH.match(url.path).group(1)), wait)
            if answer is None:
                self._json(404, {"error": "unknown request"})
            else:
                self._json(200, answer)
        elif _FILE_PATH.match(url.path):
            m = _FILE_PATH.match(url.path)
            path = self.relay.file_path(int(m.group(1)), int(m.group(2)))
            if path is None:
                self._json(404, {"error": "unknown file"})
                return
            with open(path, "rb") as f:               # streamed: a file can be a gigabyte
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(os.fstat(f.fileno()).st_size))
                self.end_headers()
                shutil.copyfileobj(f, self.wfile, 1024 * 1024)
        elif url.path in peek.PATHS:
            self._peek(url)
        elif url.path == agent_events.PATH:
            feed = getattr(self.relay, "agent_events", None)
            if not isinstance(feed, agent_events.AgentEvents):    # (AGENT_MODE off: as an unknown path)
                self._json(404, {"error": "not found"})
            else:
                status, answer = feed.answer(parse_qs(url.query), self.client_address[0])
                self._json(status, answer)
        elif agent_send.SENDS_PATH.fullmatch(url.path) and getattr(self.relay, "agent_send", None) is not None:
            answer = self.relay.agent_send.status(agent_send.SENDS_PATH.fullmatch(url.path).group(1))
            if answer is None:
                self._json(404, {"error": "not found"})
            else:
                self._json(200, answer)
        elif url.path == "/relay/next":
            try:
                wait = float(parse_qs(url.query).get("wait", ["25"])[0])
            except ValueError:
                wait = 25.0
            kinds = worker_kinds(self.headers.get("X-Relay-Kinds"))
            self.relay.note_worker(None, kinds=kinds, address=self.client_address[0],
                                   ops=worker_ops(self.headers.get("X-Relay-Ops")))
            projects = self.headers.get("X-Relay-Projects")
            if projects is not None:
                try:
                    listed = json.loads(projects)
                    default = json.loads(self.headers.get("X-Relay-Default") or '""')
                    if isinstance(listed, list):
                        self.relay.note_worker(listed, default if isinstance(default, str) else "")
                except ValueError:
                    pass
            job = self.relay.next_job(wait, kinds)
            if job is None:
                self._json(204)
            else:
                self._json(200, job)
        else:
            self._json(404, {"error": "not found"})

    def _peek(self, url) -> None:
        """GET /relay/chats, /relay/chat, /relay/chat/image, /relay/chat/file (读聊天, src/relay/peek.py ``ChatPeek.serve``): a
        JSON answer, or a picture (a file) streamed as a job's file is; the switch off: 404 as an unknown path."""
        reader = getattr(self.relay, "peek", None)
        if reader is None:
            self._json(404, {"error": "not found"})
            return
        status, body, path, name = reader.serve(url.path, parse_qs(url.query), self.client_address[0])
        if path is None:
            self._json(status, body)
            return
        is_file = url.path == peek.FILE_PATH
        try:
            f = open(path, "rb")
        except OSError:
            if is_file:
                self._json(404, dict(peek.FILE_ABSENT))
            else:
                self._json(404, {"error": "not found", "why": "这条消息的图片在 Windows 上没找到"})
            return
        with f:
            size = os.fstat(f.fileno()).st_size
            if is_file and size > peek.FILE_MAX_BYTES:         # (it grew since it was looked at)
                self._json(413, {"error": "too big", "max_bytes": peek.FILE_MAX_BYTES})
                return
            self.send_response(200)
            if is_file:
                ext = os.path.splitext(name or path)[1].lower()
                self.send_header("Content-Type", FILE_TYPES.get(ext, "application/octet-stream"))
                self.send_header("Content-Length", str(size))
                self.send_header("X-Relay-File-Name", quote(name or os.path.basename(path), safe=""))
            else:
                self.send_header("Content-Type", PICTURE_TYPES.get(os.path.splitext(path)[1].lower(),
                                                                   "application/octet-stream"))
                self.send_header("Content-Length", str(size))
                version = media.picture_version(path)   # (a picture of WeChat's own: the thumbnail or the original)
                if version:
                    self.send_header("X-Relay-Picture", version)
            self.end_headers()
            if not is_file:
                shutil.copyfileobj(f, self.wfile, 1024 * 1024)
                return
            left = size                                          # (exactly the length told, a file still written to is cut off there)
            while left > 0:
                piece = f.read(min(1024 * 1024, left))
                if not piece:
                    self.close_connection = True                 # (it shrank: the body is short, the reader must not wait for more)
                    break
                self.wfile.write(piece)
                left -= len(piece)

    def _agent_upload(self, query: str) -> None:
        """POST /relay/send/uploads?name=…: the raw bytes of one file for one send (AGENT_SEND).  A body that sends no data for
        ``agent_send.UPLOAD_IDLE_SEC`` is dropped: 408, the part that came deleted (a stalled upload never holds a thread
        or a place among the pending ones for good)."""
        name = parse_qs(query).get("name", [""])[0]
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        try:
            self.connection.settimeout(agent_send.UPLOAD_IDLE_SEC)
        except OSError:
            pass
        started = False

        def read(size):
            nonlocal started
            started = True
            return self.rfile.read(size)

        try:
            status, answer = self.relay.agent_send.upload(name, read, length, self.client_address[0])
        except socket.timeout:
            logger.warning("AGENT_SEND: an upload sent no data for %d s; dropped", agent_send.UPLOAD_IDLE_SEC)
            status, answer = 408, {"error": "timeout", "why": f"{agent_send.UPLOAD_IDLE_SEC} 秒没有收到数据，这次上传作废了"}
        except OSError as e:
            logger.warning("AGENT_SEND: an upload did not arrive whole (%s)", type(e).__name__)
            status, answer = 400, {"error": "incomplete upload"}
        try:
            self.connection.settimeout(None)
        except OSError:
            pass
        if status != 200:
            self.close_connection = True
            if not started:  # preflight refusal only; never retry a timed-out or incomplete stream
                self._discard_short_post()
        self._json(status, answer)

    def _outfile(self, job_id: int, query: str, operator: bool = False) -> None:
        """POST /relay/jobs/<id>/outfiles?name=…: the raw bytes of one file (not JSON); ``operator``: POST
        /relay/jobs/<id>/operator-files?name=…, a file for the operators only (``relay.operator_file``)."""
        name = parse_qs(query).get("name", [""])[0]
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if not name or length <= 0:
            self._discard_short_post()
            self._json(400, {"error": "name and Content-Length are needed"})
            return
        started = False

        def read(size):
            nonlocal started
            started = True
            return self.rfile.read(size)

        try:
            answer = (self.relay.operator_file if operator else self.relay.outfile)(job_id, name, read, length)
        except OSError as e:
            logger.warning("CLAUDE_RELAY: a file for #%d did not arrive whole: %s", job_id, e)
            self.close_connection = True
            if not started:
                self._discard_short_post()
            self._json(400, {"error": "incomplete upload"})
            return
        if answer is None:
            self.close_connection = True
            if not started:  # the file limit can also be reached after the whole stream was read
                self._discard_short_post()
            self._json(404, {"error": "not a running prm job, too big, or too many files"})
        else:
            self._json(200, answer)

    def _discard_short_post(self):
        """Unread bytes at close can reset a Windows socket before the error reaches the client."""
        self.close_connection = True
        if "Transfer-Encoding" in self.headers:
            return
        if hasattr(self.headers, "get_all") and len(self.headers.get_all("Content-Length", [])) != 1:
            return
        try:
            raw = self.headers.get("Content-Length", "").strip()
            if not raw.isascii() or not raw.isdecimal():
                return
            left = int(raw)
            if not 0 < left <= MAX_BODY_BYTES:
                return
            # read1 makes at most one raw read. A trickle cannot restart the one-second budget.
            end = time.monotonic() + 1
            while left:
                remaining = end - time.monotonic()
                if remaining <= 0:
                    break
                self.connection.settimeout(remaining)
                chunk = self.rfile.read1(min(left, 65536))
                if not chunk:
                    break
                left -= len(chunk)
        except (ValueError, OSError):
            pass

    def _post_not_found(self):
        self._discard_short_post()
        self._json(404, {"error": "not found"})

    def do_POST(self):
        if self._edge("POST"):
            return
        if not self._authorized():
            return
        url = urlsplit(self.path)
        if url.path in ("/relay/name-group", "/relay/group-info"):
            reader = getattr(self.relay, "peek", None)
            if reader is None or getattr(self.relay, "agent_send", None) is None or self.client_address[0] not in ("127.0.0.1", "::1"):
                self._post_not_found()
                return
            self._json(*reader.group_request(self._body(), write=url.path == "/relay/name-group"))
            return
        if url.path == "/relay/chat-screenshot":
            reader = getattr(self.relay, "peek", None)
            if reader is None or self.client_address[0] not in ("127.0.0.1", "::1"):
                self._post_not_found()
                return
            status, answer = reader.screenshot(self._body(), self.client_address[0])
            if status != 200:
                self._json(status, answer)
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(answer)))
            self.end_headers()
            self.wfile.write(answer)
            return
        if url.path == "/relay/notify":
            notify = getattr(self.relay, "notify", None)
            if notify is None:
                self._post_not_found()
                return
            status, answer = notify(self._body(), self.client_address[0])
            self._json(status, answer)
            return
        if url.path in (agent_send.SEND_PATH, agent_send.UPLOAD_PATH):
            if getattr(self.relay, "agent_send", None) is None:      # (AGENT_SEND off: as an unknown path)
                self._post_not_found()
            elif url.path == agent_send.UPLOAD_PATH:
                self._agent_upload(url.query)
            else:
                status, answer = self.relay.agent_send.post_send(self._body(), self.client_address[0])
                self._json(status, answer)
            return
        m = _OUTFILE_PATH.match(url.path)
        if m:
            self._outfile(int(m.group(1)), url.query)
            return
        m = _OPERATOR_FILE_PATH.match(url.path)
        if m:
            self._outfile(int(m.group(1)), url.query, operator=True)
            return
        m = _JOB_PATH.match(url.path)
        if not m:
            self._post_not_found()
            return
        job_id, action = int(m.group(1)), m.group(2)
        body = self._body()
        if body is None:
            self._json(400, {"error": "bad json"})
            return
        if action == "heartbeat":
            answer = self.relay.heartbeat(job_id, body)
        elif action == "ask":
            answer = self.relay.ask(job_id, body)
        elif action == "close":
            try:
                upto = int(body.get("upto") or 0)
            except (TypeError, ValueError):
                upto = 0
            answer = self.relay.close_input(job_id, upto)
        else:
            taken = self.relay.finish(job_id, body)
            answer = None if taken is None else {"accepted": taken}
        if answer is None:
            self._json(404, {"error": "unknown job"})
        else:
            self._json(200, answer)


def serve(relay, host: str, port: int, token: str) -> ThreadingHTTPServer:
    """Start the server in a daemon thread; ``port=0`` picks a free port (tests)."""
    handler = type("RelayHandler", (_RelayHandler,), {"relay": relay, "token": token.encode()})
    server = ThreadingHTTPServer((host, port), handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, name="claude-relay-http", daemon=True).start()
    return server
