"""The WeChat door's side of the console (P14): a mixin of ``watch.Watcher``.

A button on the console is a JOB.  The page's thread only files it (``ops_submit``); it runs on the operator's own thread
(the single ``agent-operator`` worker, or the poller's round when there is none), one at a time, in the order filed, behind
or before his WeChat lines: never two at once, never beside a 「执行」 he typed.

* approve / reject: the card's items are read again (still waiting? the preview the page showed, ``digest``, unchanged?),
  then ONE whole-line command 「执行 N 的 1、3」 / 「取消 N 的 2」 goes through his session's ``turn`` and so through
  ``Proposals.operator_line``, as if he had typed it.  Nothing here marks an item or calls an executor; an item done or
  cancelled from WeChat meanwhile is refused by the same code that refuses a second 「执行」 there.
* modify a reply: the new words are filed through ``propose_wechat_send`` (its checks, the visual critic, a new card), and only
  then is the old item cancelled by a 「取消」 line: a refused new text leaves the old one waiting.  Anything else: the old item
  is cancelled and his instruction goes to his session's model as a turn of its own, which proposes again.  Either way the new
  card waits for 「执行」.
* a sheet's pairs / a decision: spelled out by ``picks.py`` against the ONE sheet or card the page showed, then a turn of his
  session (the model goes on from there, and anything it would do outside is a card again).

Every result is also told in WeChat (「（工作台）…」), and every settled item is a row of ``feedback_events`` (``store.py``),
the same for what he settles in WeChat (``ops_wechat_before`` / ``ops_wechat_after`` around his session's turn).

The page is never needed: WeChat says all of it (``wechat.py``).  「取消 5012 口径不对」 is the ordinary 「取消」 with its reason
kept (said after a bare 「取消 5012」, added to it; once a day a bare 「取消」 is told how); 「改成 5012：新的话」 is the
console's 「改话术」 and 「改 5012：……」 its 「按你说的改」 (``ops_wechat_change``, the same code with ``source="wechat"``).

``agent.ops_console.mode`` (only while the console is up; otherwise every card goes to WeChat as before):
``wechat_only`` the card as always; ``hybrid`` one line per card; ``console_first`` a 「【待办 N 张】」 line at most every
``remind_minutes``.  「看 N」 always shows the whole card.  「工作台」 in his chat answers with the address and a one-time
login link (``auth.ONCE_SEC``).
"""

from __future__ import annotations

import collections
import hashlib
import json
import re
import secrets
import time
import types
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .. import picks as picks_mod
from .. import settings as settings_mod
from .. import requirements
from ..base import Ctx, wrap_untrusted
from ..kinds import plain, state_name
from ..proposals import parse_line, read_items
from .. import live_status
from ..words import CARD_MARK, CLEAN_HEADER
from .auth import Auth
from .store import OpsStore
from .wechat import Change

JOBS_KEPT = 50
MARK = "（工作台）"
OPS_WORDS = {"工作台", "审批台", "打开工作台", "工作台链接", "登录工作台"}
BRIEF_TITLES = 2
REMIND_LINES = 8
NO_CONSOLE = "工作台没开：要用的话在 config.json 的 agent.ops_console 里把 enabled 设成 true，再重启助手。"
NOT_UP = "工作台这次没开起来（端口可能被占了，助手窗口里有提示）：卡照旧都发微信。"
REASON_HINT = ("（想让助手记住为什么不要，回「取消 {b} 口径不对」这样补一句就行。下次也可以不取消直接改：话术回「改成 {b}：新的话」，"
               "别的回「改 {b}：怎么改」）")


def _where(source: str) -> str:
    return "在工作台" if source == "console" else "在微信里"


def ops_word(text: Any) -> bool:
    """「工作台」 (whole line): his ask for the console's address and a one-time login link."""
    return isinstance(text, str) and "\n" not in text.strip() and text.strip().rstrip("。！!？?") in OPS_WORDS


def item_token(n: int) -> str:
    """An item as a command names it: 「12-12」 for a number that could also read as items written together (「12」 = 1 and 2)."""
    return f"{n}-{n}" if n >= 10 else str(n)


def command(verb: str, bundle: int, items: List[int]) -> str:
    """The whole-line command for these items of a card, always naming them (never the bare 「执行 N」: an item the page did
    not show is never carried out)."""
    return f"{verb} {int(bundle)} 的 " + "、".join(item_token(int(n)) for n in sorted(set(items)))


class ConsoleDoor:
    """Mixed into ``watch.Watcher``: everything it uses of the door is the door's own (its session, its locks, ``tell``)."""

    def _ops_init(self) -> None:
        self._ops_jobs: "collections.OrderedDict[str, Dict[str, Any]]" = collections.OrderedDict()
        self._ops_queue: List[str] = []
        self._ops_server: Any = None
        self._ops_auth: Optional[Auth] = None
        self._ops_due: set = set()                       # console_first: cards not reminded of yet
        self._ops_remind_at = float("-inf")
        self._ops_picked: set = set()                    # sheets answered on the console (not shown again)
        self._ops_hint_day = ""                          # the day 「取消」 without a reason last got ``REASON_HINT``
        self.ops_store: Optional[OpsStore] = None
        if self.proposals is None or getattr(self.settings, "db_file", None) is None:
            return
        try:
            self.ops_store = OpsStore(self.settings, clock=self.clock)
        except Exception as e:                           # (no feedback rows, no console: the door itself goes on)
            self.log(f"工作台的表打不开（{type(e).__name__}）：这次不记审批反馈")

    # ── the server ──
    def ops_cfg(self) -> Dict[str, Any]:
        return settings_mod.ops_console_of(self.settings)

    def ops_start(self) -> bool:
        """Start the console when ``agent.ops_console.enabled`` (after ``start``).  False when it is off or could not start."""
        cfg = self.ops_cfg()
        if not cfg["enabled"] or self.ops_store is None or self._ops_server is not None:
            return False
        from .app import OpsApp
        from .server import ConsoleServer
        try:
            self._ops_auth = Auth(self.settings.agent_home, clock=self.clock)
            app = OpsApp(self.settings, self.ops_store, self._ops_auth, self, clock=self.clock, log=self.log)
            server = ConsoleServer(app, cfg["host"], int(cfg["port"]))
            server.start()
        except OSError as e:
            self.log(f"工作台没开起来（{type(e).__name__}：{cfg['host']}:{cfg['port']} 可能被占了）：卡照旧都发微信")
            return False
        self._ops_server = server
        self.log(f"工作台开好了：{self.ops_url()}（在微信里给助手发「工作台」拿一次性登录链接）")
        return True

    def ops_stop(self) -> None:
        server, self._ops_server = self._ops_server, None
        if server is not None:
            try:
                server.stop()
            except Exception as e:
                self.log(f"工作台关的时候出错（{type(e).__name__}）")

    def ops_url(self) -> str:
        cfg = self.ops_cfg()
        if cfg["public_url"]:
            return cfg["public_url"].rstrip("/") + "/"
        host = cfg["host"]
        port = self._ops_server.port if self._ops_server is not None else int(cfg["port"])
        return f"http://{'[' + host + ']' if ':' in host else host}:{port}/ops/"

    def ops_mode(self) -> str:
        """The mode in effect: the configured one while the console is up, else ``wechat_only`` (a card is never lost)."""
        return self.ops_cfg()["mode"] if self._ops_server is not None else "wechat_only"

    # ── what the page asks (the page's threads) ──
    def ops_submit(self, job: Dict[str, Any]) -> Optional[str]:
        if self.stopping or getattr(self, "_shutdown", False):
            return None
        jid = secrets.token_hex(6)
        record = {"id": jid, "job": dict(job), "state": "queued", "text": "", "what": self._ops_what(job), "at": self.clock()}
        with self._state_lock:
            self._ops_jobs[jid] = record
            while len(self._ops_jobs) > JOBS_KEPT:
                self._ops_jobs.popitem(last=False)
        executor = self._operator_executor
        if executor is not None:
            try:
                executor.submit(self._ops_run, jid)
                return jid
            except RuntimeError:                          # (the door is stopping)
                with self._state_lock:
                    record.update(state="failed", text="助手正在停下：这件事没办，可以在微信里回。")
                return jid
        with self._state_lock:
            self._ops_queue.append(jid)
        return jid

    def ops_job(self, jid: str) -> Optional[Dict[str, Any]]:
        with self._state_lock:
            record = self._ops_jobs.get(jid)
            return {k: record[k] for k in ("id", "state", "text", "what", "at")} if record else None

    def ops_jobs(self) -> List[Dict[str, Any]]:
        with self._state_lock:
            return [{k: r[k] for k in ("id", "state", "text", "what", "at")} for r in reversed(self._ops_jobs.values())]

    def ops_picks(self) -> List[Dict[str, Any]]:
        window = picks_mod.answer_sec(self.settings)
        with self._state_lock:
            return [e for e in picks_mod.live(self.state, window, self.clock()) if e["id"] not in self._ops_picked]

    def ops_decisions(self) -> List[Dict[str, Any]]:
        window = picks_mod.answer_sec(self.settings)
        with self._state_lock:
            return picks_mod.live_decisions(self.state, window, self.clock())

    def ops_hidden_sessions(self) -> List[str]:
        """Sessions whose look is still running: their cards are not shown yet (WeChat gets them at the end of the look)."""
        with self._state_lock:
            return list(self._live_sessions)

    def ops_refresh(self) -> None:
        if self.proposals is not None:
            self.proposals.waiting(1)                     # (old pure-send cards expire first, as for 「待办」)

    def ops_trust(self) -> str:
        try:
            if self.trust:
                return self.trust.status()
        except Exception as exc:
            self.log(f"信任账本不可用（{type(exc).__name__}）")
        return "信任账本不可用，自动执行暂停。"

    def ops_memories(self) -> dict:
        if not self.reflector:
            return {}
        try:
            return {state: self.reflector.memory.rows(state) for state in ("pending_review", "active")}
        except Exception as exc:
            self.log(f"工作台读记忆失败（{type(exc).__name__}）")
            return {}

    def ops_memory_review(self, verb: str, ids: List[int]) -> bool:
        if not self.reflector or self.stopping or verb not in ("记住", "忘掉", "停用") or not ids:
            return False
        return self.reflector.memory.review(verb, ids) == ids

    def ops_version(self) -> str:
        with self._state_lock:
            raw = json.dumps([[e["id"], e["at"]] for e in self.ops_picks()] + [[d["at"]] for d in self.ops_decisions()]
                             + [[r["id"], r["state"]] for r in self._ops_jobs.values()] + sorted(self._live_sessions))
        raw += self.ops_trust()
        raw += json.dumps({k: [r["id"] for r in rows] for k, rows in self.ops_memories().items()})
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:12]

    @staticmethod
    def _ops_what(job: Dict[str, Any]) -> str:
        op = job.get("op")
        if op in ("approve", "reject"):
            items = "、".join(str(n) for n in job.get("items") or [])
            return f"{'批准' if op == 'approve' else '驳回'} #{job.get('bundle')} 的第 {items} 项"
        if op == "edit_send":
            return "改话术并重新预览"
        if op == "redo":
            return f"按你说的改：{job.get('ask', '')[:30]}"
        if op == "picks":
            if job.get("mode") == "all":
                return "确认整单全部款色"
            return "确认配对：" + " ".join(f"{n}{letter}" for n, letter in job.get("pairs") or [])
        if op == "decide":
            answer = job.get("answer")
            return "拍板：" + ("按推荐" if answer == "follow" else " ".join(f"{n}{letter}" for n, letter in answer or []))
        return "工作台的一件事"

    # ── running a job (the operator's thread) ──
    def _ops_drain(self) -> None:
        """No operator worker (one chat worker, the tests): the jobs filed since the last round run now, on the poller."""
        while True:
            with self._state_lock:
                if not self._ops_queue:
                    return
                jid = self._ops_queue.pop(0)
            self._ops_run(jid)

    def _ops_run(self, jid: str) -> None:
        with self._state_lock:
            record = self._ops_jobs.get(jid)
            if record is None or record["state"] != "queued":
                return
            record["state"] = "running"
        job = record["job"]
        handler = {"approve": self._ops_approve, "reject": self._ops_reject, "edit_send": self._ops_edit_send,
                   "redo": self._ops_redo, "picks": self._ops_picks_job, "decide": self._ops_decide}.get(job.get("op"))
        try:
            with self._op_lock:
                if self.state.get("recovery"):
                    text = "收件只读待核对，未办理。"
                else:
                    text = handler(job) if handler is not None else "看不懂的一件事：没有办。"
            state = "done"
        except Exception as e:                            # (one job that fails costs only itself)
            self.log(f"工作台的一件事出错（{type(e).__name__}）")
            text, state = f"出错了（{type(e).__name__}），这件事没办成：刷新看看，或者在微信里回。", "failed"
        with self._state_lock:
            record.update(state=state, text=text)
        try:
            self._flush()
        finally:
            self._save()

    def _ops_check(self, bundle: int, items: List[int], digests: Dict[Any, str],
                   source: str = "console") -> Tuple[str, Dict[int, Dict[str, Any]]]:
        """``("", snapshot)`` when every named item still waits and (``digests``) still shows what the page showed; else
        ``(why not, snapshot)``: nothing is done then."""
        snap = self.ops_store.snapshot(bundle) if self.ops_store is not None else {}
        if not snap:
            return f"没有 #{bundle} 这张确认卡：什么都没动。", snap
        problems = []
        for n in items:
            it = snap.get(int(n))
            if it is None:
                problems.append(f"#{bundle} 上没有第 {n} 项")
            elif it["state"] != "proposed":
                problems.append(f"第 {n} 项现在是「{state_name(it['state'])}」（可能已经在微信里办过了）")
            elif digests and str(it.get("digest") or "")[:16] != str(digests.get(n, digests.get(str(n), ""))):
                problems.append(f"第 {n} 项的预览变了（页面上是旧的）")
        if problems:
            return "；".join(problems) + ("。什么都没动：刷新看最新的再点。" if source == "console" else "。什么都没动。"), snap
        return "", snap

    def _ops_line(self, cmd: str, bundle: int, tag: str = "", reason: str = "", record: bool = True, source: str = "console") -> str:
        """One whole-line command through his session, i.e. through ``Proposals.operator_line``; (``record``) every item it
        settled is a feedback row.  From the console what it did is told in WeChat too (from WeChat the caller tells it)."""
        if parse_line(cmd) is None:                       # (built here: never anything but a command; a model never reads it)
            raise ValueError("not a command")
        session = self._operator()
        with self._op_lock, self._keepalive():           # (the snapshots inside the lock: only what this command settled)
            before = self.ops_store.snapshot(bundle) if self.ops_store is not None else {}
            with live_status.tracking(getattr(self, "live", None), "operator", None):
                out = session.turn(cmd)
            after = self.ops_store.snapshot(bundle) if self.ops_store is not None else {}
        if session.last_handled is None:                  # (cannot happen: parse_line said it is a command)
            raise RuntimeError("the command went to the model")
        if record and self.ops_store is not None:
            self.ops_store.record_changes(before, after, source, tag, reason)
        if source == "console":
            self.tell(MARK + out)
        return out

    def _ops_approve(self, job: Dict[str, Any]) -> str:
        bundle, items = int(job["bundle"]), [int(n) for n in job["items"]]
        why, _ = self._ops_check(bundle, items, job.get("digests") or {})
        if why:
            return why
        return self._ops_line(command("执行", bundle, items), bundle)

    def _ops_reject(self, job: Dict[str, Any]) -> str:
        bundle, items = int(job["bundle"]), [int(n) for n in job["items"]]
        why, snap = self._ops_check(bundle, items, job.get("digests") or {})
        if why:
            return why
        tag, reason = str(job.get("tag") or ""), str(job.get("reason") or "")
        out = self._ops_line(command("取消", bundle, items), bundle, tag, reason)
        if tag or reason:                                 # (his session's model knows why: the next proposal does better)
            self._ops_note_reason("console", bundle, [snap[n] for n in items if n in snap], tag, reason)
        return out

    def _ops_note_reason(self, source: str, bundle: int, items: List[Dict[str, Any]], tag: str, reason: str) -> None:
        titles = "；".join(plain(it["title"])[:40] for it in items)
        nums = "、".join(str(it["n"]) for it in items)
        verb = "驳回" if source == "console" else "取消"
        self._remember(f"店主{_where(source)}{verb}了确认卡 #{bundle} 的第 {nums} 项（{wrap_untrusted(titles)}），"
                       f"原因：{tag or '其他'}{('，' + reason) if reason else ''}。同样的事以后照他的意思办。")

    def _ops_item(self, job: Dict[str, Any]) -> Tuple[str, Optional[Dict[str, Any]]]:
        item = self.ops_store.item(int(job["item"])) if self.ops_store is not None else None
        source = str(job.get("source") or "console")
        if item is None:
            return ("这一项找不到了：刷新看看。" if source == "console" else "这一项找不到了。"), None
        digests = {item["n"]: job.get("digest", "")} if source == "console" else {}   # (WeChat: he answers the card as it is now)
        why, _ = self._ops_check(item["bundle"], [item["n"]], digests, source)
        return why, (None if why else item)

    def _ops_edit_send(self, job: Dict[str, Any]) -> str:
        why, item = self._ops_item(job)
        if item is None:
            return why
        payload = item.get("payload") or {}
        source = str(job.get("source") or "console")
        bundle, n = int(item["bundle"]), int(item["n"])
        if item["kind"] != "send" or payload.get("deliver_at"):
            return ("这一项不是现在就发的一条微信：用「按你说的改」那一栏写要怎么改。" if source == "console" else
                    f"#{bundle} 第 {n} 项不是现在就发的一条微信：回「改 {bundle} 的 {n}：……」说要怎么改，助手重新提议。")
        old = "\n\n".join(str(m) for m in payload.get("messages") or [] if str(m))
        new = str(job.get("text") or "").strip()
        if " ".join(new.split()) == " ".join(old.split()):
            return "话没有改：要发就直接点「批准」。" if source == "console" else f"话没有改：要发就直接回「执行 {bundle}」。"
        tool = self.registry.get("propose_wechat_send") if self.registry is not None else None
        if tool is None:
            return "这台电脑上的助手没有发微信的工具：改不了，请直接跟助手说。"
        sid = f"{source}-{secrets.token_hex(6)}"
        ctx = Ctx(settings=self.settings, session=sid, workspace=Path(self.settings.workspace), proposals=self.proposals,
                  turn=1, by=source, revises_send=(bundle, n))
        args: Dict[str, Any] = {"chat": payload.get("ref"), "text": new}
        files = [f["path"] for f in payload.get("files") or [] if isinstance(f, dict) and isinstance(f.get("path"), str)]
        if files:
            args["files"] = files
        result = self.registry.call(ctx, "propose_wechat_send", args)
        if result.error:
            return f"新的话没能列上卡（{plain(result.text)[:200]}）：原来那一项没动，还在等你批。"
        new_bundle = self.ops_store.bundle_of_session(sid)
        new_items = self.ops_store.bundle(new_bundle) if new_bundle else []
        replaced = f"#{new_bundle} 第 {new_items[0]['n']} 项" if new_items else ""
        self._ops_line(command("取消", bundle, [n]), bundle, record=False, source=source)
        after = self.ops_store.snapshot(bundle).get(n) or item
        self.ops_store.record(source, "modified", after, after.get("state", ""), before=old, after=new, replaced_by=replaced)
        self._remember(f"店主{_where(source)}改了确认卡 #{bundle} 第 {n} 项要发的话，改完的新卡是 {replaced}。原来写的：{wrap_untrusted(old)}"
                       f" 他改成：{wrap_untrusted(new)} 以后同样的话照他的写法。")
        filed = types.SimpleNamespace(id=sid, ctx=types.SimpleNamespace(turn=1), shown=[])
        card = self._card_of(filed)
        if card:
            self._send_card(card, self._card_files(filed, card))
        return f"改好了：原来的 #{bundle} 第 {n} 项作废，新的话在确认卡 {replaced}，看一眼再批。"

    def _ops_redo(self, job: Dict[str, Any]) -> str:
        why, item = self._ops_item(job)
        if item is None:
            return why
        reply, said = self._ops_redo_items(int(item["bundle"]), [int(item["n"])], str(job.get("ask") or ""), "console")
        if said:
            self._operator_turn({"kind": "text", "text": said})
        return reply

    def _ops_redo_items(self, bundle: int, ns: List[int], ask: str, source: str) -> Tuple[str, str]:
        """Cancel these waiting items of card ``bundle`` (each a 「改过」 feedback row with his words): ``(what he is told, what
        his session's model reads next to propose them again)``; ``(why not, "")`` when nothing was cancelled."""
        why, snap = self._ops_check(bundle, ns, {}, source)
        if why:
            return why, ""
        self._ops_line(command("取消", bundle, ns), bundle, record=False, source=source)
        after = self.ops_store.snapshot(bundle)
        done = [n for n in ns if (after.get(n) or {}).get("state") == "cancelled"]
        if not done:
            state = state_name((after.get(ns[0]) or {}).get("state", ""))
            return f"#{bundle} 第 {'、'.join(map(str, ns))} 项没取消掉（现在是「{state}」）：没有重新提议。", ""
        shown = []
        for n in done:
            text = "\n".join([str(snap[n]["title"])] + [str(x) for x in snap[n].get("lines") or []])
            self.ops_store.record(source, "modified", after[n], "cancelled", reason=ask, before=text)
            shown.append(text)
        nums = "、".join(map(str, done))
        one = len(done) == 1
        said = (f"{MARK if source == 'console' else ''}店主{'' if source == 'console' else '在微信里'}把确认卡 #{bundle} 第 {nums} 项取消了，"
                f"要你按他的修改重新提议{'这一项' if one else '这几项'}：\n他要改的：{ask}\n"
                f"原来{'那一项' if one else '这几项'}卡上写的：\n{wrap_untrusted(chr(10).join(shown))}\n"
                "只改他说的地方，其余照原来的；用原来那个工具重新提议，新的确认卡等他批。")
        where = "：新的卡出来会在这里和微信里出现" if source == "console" else "，新的确认卡等你批"
        return f"原来的 #{bundle} 第 {nums} 项作废了，已经交给助手按「{ask[:40]}」重新提议{where}。", said

    def _ops_picks_job(self, job: Dict[str, Any]) -> str:
        pid = str(job.get("pick") or "")
        pairs = [(str(n), str(letter)) for n, letter in job.get("pairs") or []]
        window = picks_mod.answer_sec(self.settings)
        with self._state_lock:
            entry = next((e for e in picks_mod.live(self.state, window, self.clock()) if e["id"] == pid), None)
            if entry is None:
                return "那张单已经过期，或者换成了新的一张：这次没有照办，刷新看最新的。"
            whole = entry["map"].get("mode") == "all"
            if whole != (job.get("mode") == "all") or (whole and pairs):
                return "确认方式与对图单不符，未确认任何图，请刷新后重试。"
            words = f"{picks_mod.VERBS[entry['kind']]} " + ("全对" if whole else " ".join(f"{n}{letter}" for n, letter in pairs))
            parsed = (entry["kind"], "all" if whole else pairs)
            said, reply, entry = picks_mod.expand(self.state, parsed, words, window=window, now=self.clock(), entry_id=pid)
        if reply:
            return reply
        picks_mod.record_confirmation(self.settings, entry, parsed, self.clock())
        with self._state_lock:
            self._ops_picked.add(pid)
            picks_mod.resolve(self.state, pid)
            self._save()
        selection = {"map": entry["map"], "picks": "all"} if whole else None
        self._operator_turn({"kind": "text", "text": f"{MARK}店主在工作台上点了配对：\n{said}"}, sample_selection=selection)
        return f"配对交给助手了（{words}）：它照这些编码往下办，要建单、退样会先出确认卡给你批。"

    def _ops_decide(self, job: Dict[str, Any]) -> str:
        answer = job.get("answer")
        if answer != "follow":
            answer = [(str(n), str(letter)) for n, letter in answer or []]
        words = "按推荐" if answer == "follow" else " ".join(f"{n}{letter}" for n, letter in answer)
        window = picks_mod.answer_sec(self.settings)
        with self._state_lock:
            said, reply = picks_mod.anchor(self.state, answer, words, window=window, now=self.clock(), at=float(job["at"]), settings=self.settings)
        if reply or not said:
            return reply or "那张决策卡找不到了：这次没有照办。"
        self._save()
        self._operator_turn({"kind": "text", "text": f"{MARK}店主在工作台上拍板了：\n{said}"})
        return f"拍板交给助手了（{words}）：它照你选的往下办，要对外做的会先出确认卡。"

    # ── WeChat: his own commands, the cards by mode ──
    def ops_wechat_before(self, said: Any) -> Tuple[int, Dict[int, Dict[str, Any]]]:
        """Before his session's turn: ``(card, snapshot)`` when his line is an approval / cancel (for the feedback row)."""
        cmd = parse_line(said)
        if cmd is None or cmd[0] not in ("执行", "取消") or self.ops_store is None:
            return 0, {}
        try:
            return cmd[1], self.ops_store.snapshot(cmd[1])
        except Exception:                                 # (a feedback row is never worth his approval)
            return 0, {}

    def ops_wechat_after(self, before: Tuple[int, Dict[int, Dict[str, Any]]], handled: bool, said: Any = "",
                         tag: str = "", reason: str = "") -> str:
        """After his session's turn: what his 「执行」/「取消」 settled is a feedback row (with the reason of a 「取消 N 口径不对」:
        ``wechat.parse_reason``).  Returns a line for his answer ("" for none): the reason taken; or, said again after a bare
        「取消 N」, the reason added to that cancel; or, once a day after a bare 「取消」, how to give one."""
        bundle, snap = before
        if not bundle or not snap or not handled or self.ops_store is None:
            return ""
        try:
            after = self.ops_store.snapshot(bundle)
            self.ops_store.record_changes(snap, after, "wechat", tag, reason)
            cancelled = [after[n] for n, old in sorted(snap.items())
                         if old.get("state") == "proposed" and (after.get(n) or {}).get("state") == "cancelled"]
            if not (tag or reason):
                return self._ops_hint(bundle) if cancelled else ""
            why = f"{tag}{('：' + reason) if reason else ''}"
            if cancelled:
                self._ops_note_reason("wechat", bundle, cancelled, tag, reason)
                return f"原因记下了（{why}），以后同样的事照这个办。"
            cmd = parse_line(said)
            items = list(cmd[2]) if cmd is not None and cmd[2] is not None else None
            since = self.clock() - float(self.ops_cfg()["recent_hours"]) * 3600.0
            ids = self.ops_store.add_reason(bundle, items, tag, reason, since)
            if ids:
                late = [it for it in after.values() if items is None or it["n"] in items]
                self._ops_note_reason("wechat", bundle, [it for it in late if it.get("state") == "cancelled"], tag, reason)
                return f"#{bundle} 之前已经取消了，原因补记上了（{why}）。"
        except Exception as e:
            self.log(f"审批反馈没记上（{type(e).__name__}）")
        return ""

    def _ops_hint(self, bundle: int) -> str:
        day = time.strftime("%Y-%m-%d", time.localtime(self.clock()))
        if self._ops_hint_day == day:
            return ""
        self._ops_hint_day = day
        return REASON_HINT.format(b=bundle)

    def ops_wechat_change(self, change: Change) -> Tuple[str, str]:
        """His 「改成 N：新的话」 / 「改 N：……」 (``wechat.parse_change``), on his own thread: ``(what he is told, what his
        session's model reads next)``.  「改成」: the console's 「改话术」 (a new card, the old item cancelled; nothing for the
        model); 「改」: the console's 「按你说的改」 (the items cancelled, his words and what they said for the model)."""
        if self.ops_store is None or self.proposals is None:
            return "这台电脑上的助手读不了确认卡：请直接跟助手说要怎么改。", ""
        bundle = int(change.bundle)
        snap = self.ops_store.snapshot(bundle)
        if not snap:
            return f"没有 #{bundle} 这张确认卡：什么都没动。", ""
        waiting = [n for n, it in sorted(snap.items()) if it["state"] == "proposed"]
        if change.items:
            cmd = parse_line(f"取消 {bundle} 的 {change.items}")
            ns, why = read_items(cmd[2].tokens, set(snap)) if cmd is not None and cmd[2] is not None else ([], "看不懂是哪几项")
            if why:
                return f"{why}：什么都没动。", ""
        else:
            ns = waiting
        if not ns:
            return f"#{bundle} 上没有还在等批的项了：要改请直接跟助手说。", ""
        if not change.text:
            if not change.items and requirements.reword_only(change.words):
                ns = [n for n in ns if snap[n]["kind"] == "send" and not snap[n]["payload"].get("deliver_at")]
                if len(ns) != 1:
                    return f"#{bundle} 找不到唯一的待发回复，未改动，请写明要改的回复项号。", ""
            result = self._ops_redo_items(bundle, ns, change.words, "wechat")
            if result[1] and len(ns) == 1 and snap[ns[0]]["kind"] == "send":
                self._run().revises_send = (bundle, ns[0])
            return result
        if len(ns) > 1:
            sends = [n for n in ns if snap[n]["kind"] == "send" and not (snap[n].get("payload") or {}).get("deliver_at")]
            if change.items or len(sends) != 1:
                return f"#{bundle} 上有 {len(ns)} 项在等批：回「改成 {bundle} 的 {ns[0]}：新的话」说改哪一项。", ""
            ns = sends
        return self._ops_edit_send({"source": "wechat", "item": snap[ns[0]]["id"], "text": change.words}), ""

    def ops_link(self) -> str:
        """The answer to 「工作台」."""
        if not self.ops_cfg()["enabled"]:
            return NO_CONSOLE
        if self._ops_server is None or self._ops_auth is None:
            return NOT_UP
        url = self.ops_url()
        code = self._ops_auth.new_once()
        local = ("\n（工作台现在只在这台电脑上能开：手机上要用，把 agent.ops_console.host 设成这台电脑的 Tailscale 地址，"
                 "或者配 public_url。）") if self.ops_cfg()["host"] in ("127.0.0.1", "localhost", "::1") and not self.ops_cfg()["public_url"] else ""
        return (f"工作台：{url}\n一次性登录链接（10 分钟内、只能用一次）：{url}login?once={code}{local}")

    def ops_card(self, bundle: int, card: str, files: Any) -> bool:
        """A new card is going to him: its pictures are kept for the console; in ``hybrid`` WeChat gets one line, in
        ``console_first`` none (a reminder later).  True when the card was handled here (not sent whole)."""
        files = [str(f) for f in files or ()]
        if self.ops_store is not None and bundle:
            try:
                self.ops_store.set_card_files(bundle, files)
            except Exception as e:
                self.log(f"卡的附图没记上（{type(e).__name__}）")
        mode = self.ops_mode()
        if mode == "wechat_only" or not bundle:
            return False
        marker = self._keep_picks(files)  # hybrid cards also need a quotable version
        if mode == "console_first":
            with self._state_lock:
                self._ops_due.add(int(bundle))
            return True
        if CLEAN_HEADER.match(card):
            # Keep the exact approval scope and risks, including continuation headers.
            if marker:
                first, sep, rest = card.partition("\n")
                card = first + "\n" + marker + sep + rest
            self._send_card(card.replace("\n\n回「执行」", f"\n\n工作台：{self.ops_url()}\n回「执行」"), full=True)
            return True
        titles = re.findall(r"^\d+\. (.+)$", card, re.M)
        brief = "；".join(t[:30] for t in titles[:BRIEF_TITLES]) + (f" 等 {len(titles)} 项" if len(titles) > BRIEF_TITLES else "")
        version = re.search(r"；版本 [0-9a-f]{12}", card.splitlines()[0])
        stamp = version[0] if version else ""
        notices = [s.strip() for s in card.splitlines() if s.startswith(("   寄样仍在 #", "   关联寄样 #", "   原寄样 #"))]
        detail = ("\n" + marker if marker else "") + "".join("\n" + line for line in dict.fromkeys(notices))
        self._post([f"{CARD_MARK}\n确认卡 #{bundle}（{len(titles)} 项）：{brief}{stamp}{detail}\n到工作台看图批：{self.ops_url()}\n"
                    f"也可以直接回「执行 {bundle}」，回「看 {bundle}」看全卡"], [], int(bundle))
        return True

    def ops_remind(self) -> None:
        """``console_first``: one line for the cards that came since the last one, at most every ``remind_minutes``."""
        if self.ops_mode() != "console_first" or not self._ops_due or self.proposals is None:
            return
        now = self.mono()
        if now - self._ops_remind_at < float(self.ops_cfg()["remind_minutes"]) * 60.0:
            return
        summaries = self.proposals._open_bundle_summaries()
        with self._state_lock:
            due, self._ops_due = self._ops_due, set()
        fresh = [s for s in summaries if s[0] in due]
        if not fresh:
            return
        self._ops_remind_at = now
        lines = self._card_summary_lines(summaries[:REMIND_LINES])
        more = [f"（还有 {len(summaries) - REMIND_LINES} 张没列出来）"] if len(summaries) > REMIND_LINES else []
        self.tell("\n".join([f"【待办 {len(summaries)} 张】新到 {len(fresh)} 张，到工作台批：{self.ops_url()}", *lines, *more]))
