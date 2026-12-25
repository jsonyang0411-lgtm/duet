"""The operator's mail: what the WeChat door has to say to the operator's own chat, until it is there.

``Outbox`` keeps the messages in order (a message that is not delivered holds back the ones behind it: the card is read before
the words that go with it) and delivers them through ``Relay.deliver``, one ``send_id`` each.  It never raises a relay error:

* the bot being away, a 429 (its ``retry_after``), a 503: nothing is lost, the whole queue waits (``_pause``, a monotonic time)
  and the door goes on with its events, the operator's lines and its looks;
* an unverified destination is terminal. Other failed or expired messages are tried up to ``MAX_TRIES`` times with a
  growing wait, under a NEW ``send_id`` (the bot never sends one id twice) with its files uploaded again; one that is only
  ``queued`` / ``sending`` after the wait is asked again under the SAME id (the answer shows what became of it);
* a retry of the same id uses the same upload ids (a picture is uploaded once); an upload the bot no longer knows is uploaded
  again under a new id, but only when the bot has never heard of the old id (its status is a 404): then it never went;
* a CARD that cannot be delivered after all its tries is logged and its bundle number remembered (``lost``): the next time a
  message does get through the operator is told 「确认卡 #N 之前没发到你这里，回「看 N」可以再看一遍」;
* at most ``MAX_MESSAGES`` messages are kept (the oldest that are not cards go first, one log line).

The queue and ``lost`` are saved with the door's state (``watch.json``, 0600: the texts may name creators): ``persist`` is
called after every change, so a delivered message is gone from the file at once and an undelivered one goes out after a restart.
Nothing of a text, a name or a file is logged.
"""

from __future__ import annotations

import secrets
import threading
from functools import wraps
from typing import Any, Callable, List, Optional

from .sendkind import target_refusal
from .wechat import LOCAL_FILE, RelayError

MAX_MESSAGES = 50
MAX_TRIES = 5
RETRY_SEC = (20.0, 60.0, 180.0, 300.0)          # the wait after the 1st, 2nd, ... failed try of one message
PAUSE_SEC = (30.0, 60.0, 120.0, 300.0)          # the wait of the whole queue when the bot says "not now" (429, 503 ...), growing
PAUSE_AWAY_SEC = (5.0, 15.0, 30.0, 60.0)        # ... and when it cannot be reached (the door's own back-off is at most a minute)
PAUSE_MAX_SEC = 3600.0
TRANSIENT = (0, 429, 500, 502, 503, 504)       # RelayError statuses that say "not now" (0: not reached)
AWAY = "away"                                   # ``deliver_scheduled``: the bot was not there, nothing was handed over
KEPT = ("id", "text", "files", "uploads", "card", "tries")      # what is saved of a message ("at" is a monotonic time)


def new_id() -> str:
    return "op-" + secrets.token_hex(8)


def _int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _locked(method):
    """One queue lock also covers its persist callback (an RLock, because save asks for a fresh dump)."""
    @wraps(method)
    def run(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)
    return run


class Outbox:
    LOST_CARD = "确认卡 #{n} 之前没发到你这里，回「看 {n}」可以再看一遍"     # (another door words it its own way)

    def __init__(self, relay: Any, mono: Callable[[], float], wait_sec: Callable[[], float], log: Callable[[str], Any],
                 persist: Callable[[], Any], lock: Any = None) -> None:
        self.relay, self.mono, self.wait, self.log, self.persist = relay, mono, wait_sec, log, persist
        self._lock = lock or threading.RLock()
        self.on_sent = None
        self.on_delivery = None
        self.refresh_review = None
        self.hold = lambda msg: False     # a quiet-hours digest must not block unrelated receipts behind it
        self.items: List[dict] = []
        self._in_flight = None
        self.lost: List[int] = []                   # bundle numbers of cards that never got through
        self._pause = 0.0                           # nothing is handed over before this (monotonic)
        self._slow = 0                              # "not now" answers in a row
        self._full = False                          # the queue is over its cap (the one log line of that was written)

    # ── what is saved ──
    @staticmethod
    def valid(items: Any, lost: Any) -> bool:
        return (isinstance(items, list) and all(
            isinstance(m, dict) and isinstance(m.get("id"), str) and isinstance(m.get("text"), str) and _int(m.get("card", 0))
            and _int(m.get("tries", 0)) and all(isinstance(m.get(k, []), list) and all(isinstance(x, str) for x in m.get(k, []))
                                                for k in ("files", "uploads")) for m in items)
                and isinstance(lost, list) and all(_int(n) for n in lost))

    @_locked
    def dump(self) -> tuple:
        return [{k: m[k] for k in (*KEPT, "review", "submitted") if k in m} for m in self.items], list(self.lost)

    @_locked
    def load(self, items: List[dict], lost: List[int]) -> None:
        self.items = [{"id": m["id"], "text": m["text"], "files": list(m.get("files", [])), "uploads": list(m.get("uploads", [])),
                       "card": int(m.get("card", 0)), "tries": int(m.get("tries", 0)), "at": 0.0,
                       **({"review": m["review"], "submitted": m.get("submitted", True)}
                          if "review" in m else {})} for m in items]
        self.lost = [int(n) for n in lost]

    # ── what goes in ──
    @_locked
    def add(self, text: str, files: Any = (), card: int = 0, *, review=None) -> None:
        self.items.append({"id": new_id(), "text": text, "files": [str(f) for f in files], "uploads": [], "card": int(card),
                           "tries": 0, "at": 0.0})
        if review:
            self.items[-1].update(review=review, submitted=False)
        while len(self.items) > MAX_MESSAGES:                       # (the oldest that is not a card goes first)
            # 中继等待期间允许入队。真正的在途项可能位于暂缓消息之后。
            candidates = [m for m in self.items if m is not self._in_flight]
            gone = next((m for m in candidates if not m["card"]), candidates[0])
            self.items.remove(gone)
            if gone["card"] and gone["card"] not in self.lost:
                self.lost.append(gone["card"])
            if not self._full:
                self._full = True
                self.log(f"给店主的话积压了 {MAX_MESSAGES} 条以上：先丢最旧的、不是确认卡的")
        self._full = self._full and len(self.items) >= MAX_MESSAGES
        self.persist()

    def deliver_fixed(self, send_id: str, ref: str, text: str, wait_sec: float):
        """One deterministic, idempotent acknowledgement to a creator chat (the configured automatic-ack path only)."""
        return self.relay.deliver(send_id, ref, text, [], wait_sec)

    def deliver_scheduled(self, key: str, ref: str, messages: Any, files: Any, wait_sec: float) -> tuple:
        """A message to a creator's chat whose time has come (``scheduler.py``'s rows: a reply the quiet hours held back, a send
        the operator approved for later): ``(messages that went, the last status, its error)``.  The files (``[(path, sha256)]``)
        go up first, their bytes compared with the hash they were proposed with, and ride with the last message; every message
        is one send id (``<key>-<n>``): the bot never types one id twice.  The status ``AWAY``: the bot could not be had and
        NOTHING went (the caller may try the row again later); ``failed`` with nothing gone: it did not go."""
        messages = [str(m) for m in messages or ()] or [""]
        went, status, error = 0, "sent", ""
        try:
            uploads = [self.relay.upload(path, sha256) for path, sha256 in files or ()]
            for i, text in enumerate(messages, 1):
                status, error = self.relay.deliver(f"{key}-{i}", ref, text, [], wait_sec, uploads=uploads if i == len(messages) else [])
                if status != "sent":
                    break
                went += 1
        except RelayError as e:                 # (an upload, or a message that was not handed over: that one did not go)
            status, error = (AWAY if went == 0 and e.status in TRANSIENT else "failed"), str(e)
        return went, status, error

    # ── when ──
    def _head(self):
        return next((m for m in self.items if not self.hold(m)), None)

    @_locked
    def ready(self, now: float, ref: str) -> bool:
        """Something can really be handed over right now."""
        head = self._head()
        return bool(ref and head and now >= self._pause and now >= head["at"])

    @_locked
    def next_at(self) -> Optional[float]:
        """The monotonic time the head of the queue can next be tried, or None when nothing waits."""
        head = self._head()
        return max(self._pause, head["at"]) if head else None

    # ── the delivery ──
    @_locked
    def flush(self, ref: str) -> None:
        """Hand over what can go, in order, to the chat ``ref``; stop at the first message that cannot go yet."""
        while self.items and ref:
            now = self.mono()
            head = self._head()
            if not head or now < self._pause or now < head["at"]:
                return
            if "review" in head and not head["card"]:
                # A retry may have sat here through quiet hours or a restart.
                # Never change an already handed-off send ID to another payload.
                if not self.refresh_review or not self.refresh_review(head):
                    self._drop(head)
                    continue
            self._in_flight = head
            try:
                if not self._one(ref, head):
                    return
            finally:
                self._in_flight = None

    def _one(self, ref: str, msg: dict) -> bool:
        """True when the queue moved (the message is over, or it was changed so that it can be tried at once)."""
        try:
            status, error = self._hand_over(ref, msg)
        except RelayError as e:
            return self._refused(msg, e)
        if status in ("failed", "partial") and target_refusal(error):
            if msg["card"] and msg["card"] not in self.lost:
                self.lost.append(msg["card"])
            self._drop(msg)
            self.log("给店主的消息因微信目标未核实已拦截，不重试。请检查店主备注。")
            return True
        if status == "superseded" and "review" in msg:
            self._drop(msg)
            return True
        if status == "sent":
            self._slow = 0
            if self.on_delivery and msg["files"]:
                try:
                    self.on_delivery(msg)
                except Exception as exc:
                    self.log(f"图单回执记录失败（{type(exc).__name__}），消息已发，不重发")
            self._drop(msg)
            if self.on_sent:
                try:
                    self.on_sent(msg["text"])
                except Exception as exc:
                    self.log(f"投递回执记录失败（{type(exc).__name__}），消息已发，不重发")
            missed, self.lost = self.lost, []
            for number in missed:                                 # (a way to the operator is open again: he is told what he missed)
                self.add(self.LOST_CARD.format(n=number))
            self.persist()
            return True
        if status == "unknown":                                    # (the bot did not answer: the same id is asked again later)
            self._later(None)
            return False
        if status in ("failed", "expired") or (msg["card"] and status in ("indeterminate", "partial")):
            return self._count(msg, status, new_send=True)         # (a card twice is harmless; her words twice are not asked for)
        if status in ("queued", "sending"):
            return self._count(msg, status)
        self._drop(msg)
        self.log(f"给店主的一条没有确认发出去（{status}）")
        return True

    def _hand_over(self, ref: str, msg: dict):
        while len(msg["uploads"]) < len(msg["files"]):            # (once made, an upload id stays with the message)
            msg["uploads"].append(self.relay.upload(msg["files"][len(msg["uploads"])]))
            self.persist()
            if "review" in msg and not self.refresh_review(msg):
                return "superseded", ""
        if "review" in msg and not msg["submitted"]:
            msg["submitted"] = True
            self.persist()
        return self.relay.deliver(msg["id"], ref, msg["text"], [], self.wait(), uploads=msg["uploads"])

    def _refused(self, msg: dict, e: RelayError) -> bool:
        if e.status == LOCAL_FILE and msg["files"]:                # a picture gone from this disk: the words still go
            msg.update(files=[], uploads=[], id=new_id(), text=(msg["text"] + "\n（附的图没发出去：这台电脑上读不了它）").strip())
            self.persist()
            return True
        if e.status in TRANSIENT:
            self._later(e)
            return False
        if e.status == 400 and msg["uploads"]:                    # an upload the bot does not know any more
            try:
                self.relay.sent(msg["id"])
            except RelayError as asked:
                if asked.status == 404:                            # it never heard of this send: nothing went, so a new id is safe
                    return self._count(msg, f"HTTP {e.status}", new_send=True)
        return self._count(msg, f"HTTP {e.status}")

    def _count(self, msg: dict, why: str, new_send: bool = False) -> bool:
        """One more failed try: the same message is tried again later (with a new send id when the old one is over)."""
        msg["tries"] += 1
        if new_send:
            msg["id"], msg["uploads"] = new_id(), []
        if msg["tries"] >= MAX_TRIES:
            self._drop(msg)
            self.log(f"给店主的一条发不出去（{why}），试了 {MAX_TRIES} 次，放弃了" + (f"（确认卡 #{msg['card']}）" if msg["card"] else ""))
            if msg["card"] and msg["card"] not in self.lost:
                self.lost.append(msg["card"])
                self.persist()
            return True
        msg["at"] = self.mono() + RETRY_SEC[min(msg["tries"], len(RETRY_SEC)) - 1]
        self.persist()
        return False

    def _later(self, e: Optional[RelayError]) -> None:
        """The bot cannot be had now: the whole queue waits (its own ``retry_after`` when it named one)."""
        self._slow = min(self._slow + 1, len(PAUSE_SEC))
        wait = (PAUSE_AWAY_SEC if e is None or e.status == 0 else PAUSE_SEC)[self._slow - 1]
        said = e.body.get("retry_after") if e is not None else None
        if _num(said) and said > 0:
            wait = min(PAUSE_MAX_SEC, float(said))
        self._pause = self.mono() + wait
        self.log(f"给店主的话暂时发不出去（{(e.status if e is not None else 0) or '连不上'}），{int(wait)} 秒后再试")

    def _drop(self, msg: dict) -> None:
        if msg in self.items:
            self.items.remove(msg)
        self.persist()
