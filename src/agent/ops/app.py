"""The console's WSGI app (P14): routes, the strict CSP, logging in, and turning each button into a job for the door.

Routes (everything under ``/ops/``):

    GET  /ops/                      the board: cards waiting, sheets to pick on, decisions, what was settled lately
    GET  /ops/login[?once=CODE]     log in with the token, or with a one-time link from WeChat (a button: a link preview
    POST /ops/login                 never spends it)
    POST /ops/memory                review explicit memory IDs only (no proposal or platform action)
    POST /ops/logout
    POST /ops/act                   approve / reject the ticked items of a card       → job
    POST /ops/modify                change one waiting item and preview it again      → job
    POST /ops/picks                 the pairs ticked on a comparison sheet / return 图鉴 → job
    POST /ops/decide                a decision card: the recommendation, or what was picked → job
    GET  /ops/api/version           a fingerprint of the board (the page reloads when it changes)
    GET  /ops/api/job?id=           how a job is going
    GET  /ops/img/i/<item>/<k>      the k-th picture of a card's item     (looked up by number, never by a path from the
    GET  /ops/img/b/<card>/<k>      the k-th picture that went with a card  request: ``store.picture`` decides what may
    GET  /ops/img/p/<sheet id>      a sheet's picture                        be shown)
    GET  /ops/static/ops.css|ops.js

The ``bridge`` is the WeChat door (``door.ConsoleDoor``): this module only validates what a form says and hands it over;
what an item's state allows is the door's to check, and only ``Proposals.operator_line`` carries anything out.  A request
from outside this machine / the home network / Tailscale gets a 403 first.  Nothing of a request is logged.

Standard library only.
"""

from __future__ import annotations

import hashlib
import http
import json
import re
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from .. import settings as settings_mod
from . import pages
from .auth import COOKIE, Auth, peer_ok
from .store import PICTURE_TYPES, TAGS, OpsStore, picture

CSP = ("default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; "
       "form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
STATIC_DIR = Path(__file__).resolve().with_name("static")
STATIC_TYPES = {".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8"}
BODY_MAX = 64 * 1024
TEXT_MAX = 3000
ASK_MAX = 300
REASON_MAX = 200
_JOB = re.compile(r"^[0-9a-f]{12}$")
_PICK = re.compile(r"^[0-9a-f]{1,16}$")
_DIGEST = re.compile(r"^[0-9a-f]{16}$")
_LETTER = re.compile(r"^[A-Z]{1,2}$")
_IMG = re.compile(r"^img/(i|b)/([0-9]{1,12})/([0-9]{1,3})$")
_IMG_SHEET = re.compile(r"^img/p/([0-9a-f]{1,16})$")
_AT = re.compile(r"^[0-9]{9,11}(?:\.[0-9]{1,9})?$")


class Answer:
    def __init__(self, status: int = 200, body: Any = b"", ctype: str = "text/html; charset=utf-8",
                 headers: Optional[List[Tuple[str, str]]] = None, cache: str = "no-store") -> None:
        self.status = status
        self.body = body if isinstance(body, bytes) else str(body).encode("utf-8")
        self.ctype = ctype
        self.headers = list(headers or [])
        self.cache = cache


def _load_static() -> Dict[str, Tuple[bytes, str, str]]:
    files = {}
    for name in ("ops.css", "ops.js"):
        data = (STATIC_DIR / name).read_bytes()
        files[name] = (data, STATIC_TYPES[Path(name).suffix], hashlib.sha256(data).hexdigest()[:10])
    return files


class OpsApp:
    def __init__(self, settings: Any, store: OpsStore, auth: Auth, bridge: Any, clock: Callable[[], float] = time.time,
                 log: Callable[[str], Any] = lambda line: None) -> None:
        self.settings, self.store, self.auth, self.bridge = settings, store, auth, bridge
        self.clock, self.log = clock, log
        self.static = _load_static()
        self.urls = {"css": f"/ops/static/ops.css?v={self.static['ops.css'][2]}",
                     "js": f"/ops/static/ops.js?v={self.static['ops.js'][2]}"}

    def cfg(self) -> Dict[str, Any]:
        return settings_mod.ops_console_of(self.settings)

    # ── WSGI ──
    def __call__(self, environ: Dict[str, Any], start_response: Callable) -> List[bytes]:
        try:
            answer = self.dispatch(environ)
        except Exception as e:                                       # (never a message or a trace: they could hold typed words)
            self.log(f"工作台这一下出错了（{type(e).__name__}）")
            answer = Answer(500, pages.page(self.urls, '<p class="flash bad">出错了：刷新再试，或者在微信里回。</p>'))
        headers = [("Content-Type", answer.ctype), ("Content-Length", str(len(answer.body))), ("Cache-Control", answer.cache),
                   ("Content-Security-Policy", CSP), ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "same-origin"),
                   ("X-Frame-Options", "DENY"), ("Cross-Origin-Opener-Policy", "same-origin"),
                   ("Cross-Origin-Resource-Policy", "same-origin"), ("X-Robots-Tag", "noindex, nofollow"),
                   ("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")]
        if answer.cache == "no-store":
            headers.append(("Pragma", "no-cache"))
        headers.extend(answer.headers)
        start_response(f"{answer.status} {http.HTTPStatus(answer.status).phrase}", headers)
        return [b"" if (environ.get("REQUEST_METHOD") or "GET").upper() == "HEAD" else answer.body]

    def dispatch(self, environ: Dict[str, Any]) -> Answer:
        if not peer_ok(environ.get("REMOTE_ADDR")):
            return Answer(403, "只在这台电脑、家里的网络或 Tailscale 里能打开。", "text/plain; charset=utf-8")
        method = (environ.get("REQUEST_METHOD") or "GET").upper()
        try:
            path = (environ.get("PATH_INFO") or "/").encode("latin-1").decode("utf-8")
        except (UnicodeError, AttributeError):
            return self._not_found()
        if path == "/ops":
            return self._redirect("/ops/")
        if not path.startswith("/ops/"):
            return self._not_found()
        sub = path[len("/ops/"):]
        query = parse_qs(environ.get("QUERY_STRING") or "", max_num_fields=10)
        if sub.startswith("static/"):
            return self._static(method, sub[len("static/"):])
        if sub == "login":
            return self._login(environ, method, query)
        sid = self.auth.session(self._cookie(environ))
        if sid is None:
            if sub.startswith("api/"):
                return self._json({"error": "login"}, 401)
            return self._redirect("/ops/login")
        if method == "POST":
            if not self._same_origin(environ):
                return Answer(403, "这个请求不是从工作台页面发来的。", "text/plain; charset=utf-8")
            form = self._form(environ)
            if form is None:
                return self._redirect("/ops/?msg=bad")
            if not self.auth.csrf_ok(sid, self._one(form, "csrf")):
                return self._redirect("/ops/?msg=csrf")
            route = {"logout": self._logout, "act": self._act, "modify": self._modify, "picks": self._picks,
                     "decide": self._decide, "memory": self._memory}.get(sub)
            return route(environ, form) if route is not None else self._not_found()
        if method not in ("GET", "HEAD"):
            return Answer(405, "不支持", "text/plain; charset=utf-8", [("Allow", "GET, HEAD, POST")])
        if sub == "":
            return self._board(sid, query)
        if sub == "api/version":
            return self._json({"v": self._version()})
        if sub == "api/job":
            jid = (query.get("id") or [""])[0]
            job = self.bridge.ops_job(jid) if _JOB.match(jid) else None
            return self._json({"state": job["state"], "text": job.get("text", "")} if job else {"state": "gone"})
        found = _IMG.match(sub)
        if found:
            return self._picture_of(found.group(1), int(found.group(2)), int(found.group(3)))
        found = _IMG_SHEET.match(sub)
        if found:
            entry = next((p for p in self.bridge.ops_picks() if p["id"] == found.group(1)), None)
            return self._file(picture(self.settings, entry.get("sheet")) if entry else None)
        return self._not_found()

    # ── small helpers ──
    def _redirect(self, where: str, headers: Optional[List[Tuple[str, str]]] = None) -> Answer:
        return Answer(303, b"", "text/plain; charset=utf-8", [("Location", where)] + list(headers or []))

    def _json(self, value: Any, status: int = 200) -> Answer:
        return Answer(status, json.dumps(value, ensure_ascii=False), "application/json; charset=utf-8")

    def _not_found(self) -> Answer:
        return Answer(404, "没有这一页。", "text/plain; charset=utf-8")

    @staticmethod
    def _cookie(environ: Dict[str, Any]) -> str:
        for part in str(environ.get("HTTP_COOKIE") or "").split(";"):
            name, _, value = part.strip().partition("=")
            if name == COOKIE:
                return value.strip()
        return ""

    @staticmethod
    def _https(environ: Dict[str, Any]) -> bool:
        return environ.get("wsgi.url_scheme") == "https" or str(environ.get("HTTP_X_FORWARDED_PROTO") or "").lower() == "https"

    @staticmethod
    def _same_origin(environ: Dict[str, Any]) -> bool:
        """A POST that names its origin must name this host (``null``, from a privacy setting, leaves it to the CSRF token)."""
        origin = str(environ.get("HTTP_ORIGIN") or "").strip()
        if not origin or origin == "null":
            return True
        return urlparse(origin).netloc.lower() == str(environ.get("HTTP_HOST") or "").strip().lower()

    @staticmethod
    def _form(environ: Dict[str, Any]) -> Optional[Dict[str, List[str]]]:
        try:
            length = int(environ.get("CONTENT_LENGTH") or 0)
        except ValueError:
            return None
        if length < 0 or length > BODY_MAX:
            return None
        raw = environ["wsgi.input"].read(length) if length else b""
        try:
            return parse_qs(raw.decode("utf-8"), keep_blank_values=True, max_num_fields=300)
        except (UnicodeError, ValueError):
            return None

    @staticmethod
    def _one(form: Dict[str, List[str]], name: str) -> str:
        values = form.get(name) or [""]
        return values[0]

    def _static(self, method: str, name: str) -> Answer:
        found = self.static.get(name)
        if found is None or method not in ("GET", "HEAD"):
            return self._not_found()
        return Answer(200, found[0], found[1], cache="private, max-age=86400")

    def _file(self, path: Optional[Path]) -> Answer:
        if path is None:
            return self._not_found()
        try:
            data = path.read_bytes()
        except OSError:
            return self._not_found()
        return Answer(200, data, PICTURE_TYPES[path.suffix.lower()], cache="private, max-age=300")

    def _picture_of(self, where: str, number: int, k: int) -> Answer:
        if where == "i":
            item = self.store.item(number)
            raws = list(item["images"]) if item else []
        else:
            raws = self.store.card_files(number)
        return self._file(picture(self.settings, raws[k]) if 0 <= k < len(raws) else None)

    def _version(self) -> str:
        raw = self.store.version() + ":" + str(self.bridge.ops_version())
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]

    def _submitted(self, job: Dict[str, Any], anchor: str = "") -> Answer:
        jid = self.bridge.ops_submit(job)
        if not jid:
            return self._redirect("/ops/?msg=busy")
        return self._redirect(f"/ops/?job={jid}{anchor}")

    # ── logging in and out ──
    def _login(self, environ: Dict[str, Any], method: str, query: Dict[str, List[str]]) -> Answer:
        if method in ("GET", "HEAD"):
            once = (query.get("once") or [""])[0]
            return Answer(200, pages.login(self.urls, once=once if re.match(r"^[A-Za-z0-9_-]{16,64}$", once) else ""))
        if method != "POST":
            return Answer(405, "不支持", "text/plain; charset=utf-8", [("Allow", "GET, HEAD, POST")])
        if not self._same_origin(environ):
            return Answer(403, "这个请求不是从工作台页面发来的。", "text/plain; charset=utf-8")
        key = str(environ.get("REMOTE_ADDR") or "-")
        if self.auth.blocked(key):
            return Answer(429, pages.login(self.urls, blocked=True))
        form = self._form(environ) or {}
        once, token = self._one(form, "once"), self._one(form, "token")
        ok = self.auth.use_once(once) if once else self.auth.token_ok(token)
        if not ok:
            self.auth.failed(key)
            self.log("工作台：有一次没登录上")
            return Answer(401, pages.login(self.urls, failed=True))
        hours = int(self.cfg()["session_hours"])
        value, _ = self.auth.new_session(hours)
        cookie = f"{COOKIE}={value}; Path=/ops/; Max-Age={hours * 3600}; HttpOnly; SameSite=Strict"
        if self._https(environ):
            cookie += "; Secure"
        return self._redirect("/ops/", [("Set-Cookie", cookie)])

    def _logout(self, environ: Dict[str, Any], form: Dict[str, List[str]]) -> Answer:
        self.auth.revoke(self._cookie(environ))
        return self._redirect("/ops/login", [("Set-Cookie", f"{COOKIE}=; Path=/ops/; Max-Age=0; HttpOnly; SameSite=Strict")])

    # ── the board ──
    def _board(self, sid: str, query: Dict[str, List[str]]) -> Answer:
        self.bridge.ops_refresh()
        now = self.clock()
        cfg = self.cfg()
        csrf = self.auth.csrf(sid)
        hidden = set(self.bridge.ops_hidden_sessions())
        cards = []
        for c in self.store.open_cards():
            if c.get("session") in hidden:
                continue
            item_pictures, seen = {}, set()
            for it in c["items"]:
                urls = []
                for k, raw in enumerate(it.get("images") or []):
                    real = picture(self.settings, raw)
                    if real is not None and real not in seen:
                        seen.add(real)
                        urls.append(f"/ops/img/i/{int(it['id'])}/{k}")
                item_pictures[int(it["id"])] = urls
            extra = []
            for k, raw in enumerate(self.store.card_files(c["bundle"])):
                real = picture(self.settings, raw)
                if real is not None and real not in seen:
                    seen.add(real)
                    extra.append(f"/ops/img/b/{int(c['bundle'])}/{k}")
            cards.append(pages.card(c, now, csrf, item_pictures, extra))
        picks_html = [pages.picks(p, now, csrf, f"/ops/img/p/{p['id']}" if picture(self.settings, p.get("sheet")) else "")
                      for p in self.bridge.ops_picks()]
        decisions_html = [pages.decision(d, now, csrf) for d in self.bridge.ops_decisions()]
        hours = int(cfg["recent_hours"])
        recent_html = pages.recent(self.store.recent(hours), now)
        jid = (query.get("job") or [""])[0]
        job = self.bridge.ops_job(jid) if _JOB.match(jid) else None
        msg = (query.get("msg") or [""])[0]
        body = pages.board(self.urls, now=now, csrf=csrf, refresh=int(cfg["refresh_sec"]), version=self._version(), cards=cards,
                           picks_html=picks_html, decisions_html=decisions_html, recent_html=recent_html, recent_hours=hours,
                           job=job, msg=msg, jobs=self.bridge.ops_jobs(),
                           memories=self.bridge.ops_memories(), trust=self.bridge.ops_trust())
        return Answer(200, body)

    # ── the buttons ──
    def _memory(self, environ: dict, form: dict) -> Answer:
        verb = self._one(form, "verb")
        ids = form.get("mid", [])
        if not ids or len(ids) > 50 or not all(re.fullmatch("[1-9][0-9]{0,8}", n) for n in ids):
            return self._redirect("/ops/?msg=none#memory")
        if not self.bridge.ops_memory_review(verb, sorted(set(map(int, ids)))):
            return self._redirect("/ops/?msg=bad#memory")
        return self._redirect("/ops/#memory")

    def _act(self, environ: Dict[str, Any], form: Dict[str, List[str]]) -> Answer:
        op = self._one(form, "op")
        bundle = self._one(form, "bundle")
        if op not in ("approve", "reject") or not bundle.isdigit() or len(bundle) > 9:
            return self._redirect("/ops/?msg=bad")
        items = sorted({int(x) for x in form.get("n") or [] if x.isdigit() and 1 <= int(x) <= 99})
        if not items:
            return self._redirect(f"/ops/?msg=none#b{int(bundle)}")
        digests = {}
        for n in items:
            d = self._one(form, f"d{n}")
            if not _DIGEST.match(d):
                return self._redirect("/ops/?msg=bad")
            digests[n] = d
        tag = self._one(form, "tag")
        job = {"op": op, "bundle": int(bundle), "items": items, "digests": digests,
               "tag": tag if tag in TAGS else "", "reason": " ".join(self._one(form, "reason").split())[:REASON_MAX]}
        return self._submitted(job)

    def _modify(self, environ: Dict[str, Any], form: Dict[str, List[str]]) -> Answer:
        item, digest = self._one(form, "item"), self._one(form, "digest")
        if not item.isdigit() or len(item) > 12 or not _DIGEST.match(digest):
            return self._redirect("/ops/?msg=bad")
        if "text" in form:
            text = self._one(form, "text").replace("\r\n", "\n").replace("\r", "\n").strip()
            if not text:
                return self._redirect("/ops/?msg=empty")
            return self._submitted({"op": "edit_send", "item": int(item), "digest": digest, "text": text[:TEXT_MAX]})
        ask = " ".join(x for x in (" ".join(self._one(form, "ask").split()), " ".join(self._one(form, "chip").split())) if x)
        if not ask:
            return self._redirect("/ops/?msg=empty")
        return self._submitted({"op": "redo", "item": int(item), "digest": digest, "ask": ask[:ASK_MAX]})

    def _picks(self, environ: Dict[str, Any], form: Dict[str, List[str]]) -> Answer:
        pick = self._one(form, "pick")
        if not _PICK.match(pick):
            return self._redirect("/ops/?msg=bad")
        pairs = []
        for name in sorted(form, key=lambda k: (len(k), k)):
            found = re.match(r"^r([1-9][0-9]?)$", name)
            if not found:
                continue
            letter = self._one(form, name)
            if letter == "":
                continue
            if not _LETTER.match(letter):
                return self._redirect("/ops/?msg=bad")
            pairs.append([found.group(1), letter])
        if "mode" in form:
            if pairs or form["mode"] != ["all"]:
                return self._redirect("/ops/?msg=bad")
            return self._submitted({"op": "picks", "pick": pick, "mode": "all"})
        if not pairs:
            return self._redirect("/ops/?msg=nopick")
        return self._submitted({"op": "picks", "pick": pick, "pairs": pairs})

    def _decide(self, environ: Dict[str, Any], form: Dict[str, List[str]]) -> Answer:
        at, how = self._one(form, "at"), self._one(form, "how")
        if not _AT.match(at) or how not in ("follow", "chosen"):
            return self._redirect("/ops/?msg=bad")
        if how == "follow":
            return self._submitted({"op": "decide", "at": float(at), "answer": "follow"})
        pairs = []
        for name in sorted(form, key=lambda k: (len(k), k)):
            found = re.match(r"^q([1-9][0-9]?)$", name)
            if found and re.match(r"^[A-Z]$", self._one(form, name)):
                pairs.append([found.group(1), self._one(form, name)])
        if not pairs:
            return self._redirect("/ops/?msg=nopick")
        return self._submitted({"op": "decide", "at": float(at), "answer": pairs})
