"""The console's server (P14): the standard library's WSGI server, threaded, quiet, on a thread of its own.

It logs nothing of a request (no path, no address, no cookie); a slow client is cut after ``TIMEOUT_SEC``; at most
``MAX_THREADS`` requests are served at once (the rest are dropped, not queued forever).  The door starts it after its own
start and stops it when it stops; a port that is taken only costs the console (the door goes on, cards go to WeChat).
"""

from __future__ import annotations

import socket
import socketserver
import threading
from typing import Any, Optional
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

TIMEOUT_SEC = 20
MAX_THREADS = 16


class _Handler(WSGIRequestHandler):
    timeout = TIMEOUT_SEC
    server_version = "webot-ops"
    sys_version = ""

    def address_string(self) -> str:
        return "-"

    def log_message(self, format: str, *args: Any) -> None:     # (nothing of a request is logged)
        return

    def log_request(self, code: Any = "-", size: Any = "-") -> None:
        return


class _Server(socketserver.ThreadingMixIn, WSGIServer):
    daemon_threads = True
    block_on_close = False
    allow_reuse_address = False                                     # (two consoles on one port: the second one fails loudly)
    request_queue_size = 32

    def server_bind(self) -> None:
        WSGIServer.server_bind(self)
        self._slots = threading.BoundedSemaphore(MAX_THREADS)

    def process_request(self, request: Any, client_address: Any) -> None:
        if not self._slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            socketserver.ThreadingMixIn.process_request(self, request, client_address)
        except Exception:
            self._slots.release()
            raise

    def process_request_thread(self, request: Any, client_address: Any) -> None:
        try:
            socketserver.ThreadingMixIn.process_request_thread(self, request, client_address)
        finally:
            self._slots.release()

    def handle_error(self, request: Any, client_address: Any) -> None:
        return


class _Server6(_Server):
    address_family = socket.AF_INET6


class ConsoleServer:
    def __init__(self, app: Any, host: str, port: int) -> None:
        cls = _Server6 if ":" in host else _Server
        self.httpd = make_server(host, int(port), app, server_class=cls, handler_class=_Handler)
        self._thread: Optional[threading.Thread] = None

    @property
    def port(self) -> int:
        return int(self.httpd.server_address[1])

    def start(self) -> None:
        self._thread = threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.5},
                                        name="agent-ops-console", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        try:
            self.httpd.shutdown()
        finally:
            self.httpd.server_close()
