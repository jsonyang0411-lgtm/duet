"""One-shot offline packaged smoke test. Never enters desktop.main or constructs a bot."""
import json
import os
import secrets
import sys
import tempfile
from contextlib import closing, contextmanager
from pathlib import Path
from types import SimpleNamespace


@contextmanager
def closing_server(server):
    with server:
        try:
            yield server
        finally:
            server.shutdown()


def _probe(folder, name, token):
    from src.relay.agent_events import AgentEvents
    from src.relay.http import serve
    from src.web.agent_supervisor import gateway

    cfg = SimpleNamespace(claude_relay="on", claude_relay_read_chats="*", admin_wxid="fixture-" + name)
    with closing(AgentEvents(cfg, token, db=str(folder / (name + ".db")))) as feed:
        relay = SimpleNamespace(agent_events=feed, features=["chat_peek:1", "agent_send:1", "agent_events:1"])
        with closing_server(serve(relay, "127.0.0.1", 0, token)) as server:
            source = gateway(dict(relay_url=f"http://127.0.0.1:{server.server_port}", token=token), folder)
            if feed.last_poll_at is not None or source != feed.source_id:
                raise ValueError("probe")
            return source


def isolate(folder):
    # These overrides must precede all application imports, including config discovery.
    empty = folder / ".env"
    empty.touch()
    os.environ.update(WEBOT_ENV_FILE=str(empty), WEBOT_LOCAL_ENV_FILE=str(empty),
                      WEBOT_APP_HOME=str(folder), CLAUDE_RELAY_HOME=str(folder))
    for key in ("RELAY_TOKEN", "RELAY_URL"):
        os.environ.pop(key, None)


def _verify(folder, result):
    isolate(folder)
    from src.web.agent_supervisor import UI_VERSION

    if result["frozen"]:
        root = Path(sys._MEIPASS)
        ui = root / "ui/dist"
        if (ui / "desktop.version").read_text("utf-8").strip() != UI_VERSION:
            raise ValueError("version")
        if not (ui / "index.html").is_file() or not any((ui / "assets").glob("*.js")):
            raise ValueError("ui")
        for dll in ("MSVCP140", "VCRUNTIME140", "VCRUNTIME140_1", "WCDB", "wcdb_api", "wx_key"):
            if not (root / "native/windows" / (dll + ".dll")).is_file():
                raise FileNotFoundError(dll)
        result.update(ui=UI_VERSION, native_files=6)
    first, second = secrets.token_hex(32), secrets.token_hex(32)
    a = _probe(folder, "A", first)
    b = _probe(folder, "B", second)
    if a == b or a != _probe(folder, "A", first) or b != _probe(folder, "B", second):
        raise ValueError("restart")
    result.update(dual_probe=True, polled=False, stable=True, independent=True)


def run(report, verify=_verify):
    """Process-only entry point. Refuse existing reports and redact exception details."""
    if report.suffix.lower() != ".json":
        return 2
    try:
        stream = report.open("x", encoding="utf-8")
    except OSError:
        return 2
    with stream:
        result = dict(ok=False, frozen=bool(getattr(sys, "frozen", False)))
        try:
            with tempfile.TemporaryDirectory(prefix="webot-test-") as tmp:
                verify(Path(tmp), result)
            result["ok"] = True
        except Exception as exc:
            result["error"] = type(exc).__name__
        json.dump(result, stream)
    return 0 if result["ok"] else 1
