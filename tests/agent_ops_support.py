"""Shared setup of tests/test_agent_p14_*.py: a WeChat door (test_agent_watch.Door: the fake relay, the scripted model, the
proposals) with the approval console's WSGI app on top of it, called in-process (no socket) like a browser would.  Not a test
module.  Every name and word is invented."""

import io
import re
import urllib.parse

from test_agent_watch import Door

from src.agent.ops.app import OpsApp
from src.agent.ops.auth import COOKIE, Auth

LOCAL = "127.0.0.1"
HOST = "127.0.0.1:8765"


class Page:
    def __init__(self, status, headers, body):
        self.status, self.headers, self.body = status, headers, body
        self.code = int(status.split()[0])

    def header(self, name):
        found = [v for k, v in self.headers if k.lower() == name.lower()]
        return found[0] if found else ""

    @property
    def location(self):
        return self.header("Location")


class Console:
    """The door and its console; ``login`` keeps the cookie, ``get`` / ``post`` call the app as a browser would."""

    def __init__(self, tmp_path, monkeypatch, **console):
        self.d = Door(tmp_path, monkeypatch)
        self.d.settings.ops_console = {"enabled": True, **console}
        self.w = self.d.w
        self.auth = Auth(self.d.settings.agent_home, clock=self.d.clock)
        self.w._ops_auth = self.auth
        self.logs = []
        self.app = OpsApp(self.d.settings, self.w.ops_store, self.auth, self.w, clock=self.d.clock, log=self.logs.append)
        self.cookie = ""

    def call(self, method, path, form=None, query="", remote=LOCAL, origin=None, cookie=None, raw=None):
        body = raw if raw is not None else urllib.parse.urlencode(form or {}, doseq=True).encode("utf-8")
        env = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": query, "REMOTE_ADDR": remote,
               "CONTENT_LENGTH": str(len(body)), "wsgi.input": io.BytesIO(body), "HTTP_HOST": HOST,
               "HTTP_COOKIE": f"{COOKIE}={self.cookie}" if cookie is None and self.cookie else (cookie or ""),
               "wsgi.url_scheme": "http"}
        if origin is not None:
            env["HTTP_ORIGIN"] = origin
        got = {}

        def start(status, headers):
            got["status"], got["headers"] = status, headers

        data = b"".join(self.app(env, start))
        ctype = dict(got["headers"]).get("Content-Type", "")
        return Page(got["status"], got["headers"], data if not ctype.startswith(("text/", "application/json"))
                    else data.decode("utf-8"))

    def get(self, path="/ops/", query="", **kw):
        return self.call("GET", path, query=query, **kw)

    def post(self, path, form, **kw):
        return self.call("POST", path, form=form, **kw)

    def login(self):
        page = self.post("/ops/login", {"token": self.auth.token()})
        assert page.code == 303, page.body
        self.cookie = page.header("Set-Cookie").split(";")[0].split("=", 1)[1]
        return page

    def board(self, query=""):
        page = self.get("/ops/", query=query)
        assert page.code == 200, page.status
        return page.body

    def csrf(self):
        return re.search(r'name="csrf" value="([0-9a-f]+)"', self.board()).group(1)

    def digest(self, n=1, body=None):
        return re.search(rf'name="d{n}" value="([0-9a-f]+)"', body or self.board()).group(1)

    def act(self, bundle, items, op="approve", **more):
        body = self.board()
        form = {"csrf": self.csrf(), "bundle": str(bundle), "op": op, "n": [str(n) for n in items],
                **{f"d{n}": self.digest(n, body) for n in items}, **more}
        page = self.post("/ops/act", form)
        assert page.code == 303, page.body
        return page

    def job_of(self, page):
        return page.location.split("job=")[1].split("#")[0]

    def run(self, page):
        """The job a button filed, run (the door's next round, as the poller would) and returned."""
        self.d.step()
        return self.w.ops_job(self.job_of(page))

    def stop(self):
        self.d.stop()
