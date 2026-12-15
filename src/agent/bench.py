"""Shadow looks: the same look at one chat by several models, side by side (P9.2).

    python -X utf8 -m src.agent.bench --chat NAME_OR_REF --candidates FILE [--runs 2] [--out DIR] [--config FILE]
    python -X utf8 -m src.agent.bench --recent N --candidates FILE [--days 3] [--per-chat 2] [--plan] [--runs 1]
    python -X utf8 -m src.agent.bench --find WORDS        (the chats whose name has WORDS, with their refs: reads only)

Which model does the shop's own work faster and better is not answered by anybody's table: it is answered by letting each
candidate do one real piece of that work.  A shadow look is ``watch.py``'s look at one chat by hand with three differences:

* NOTHING LEAVES.  The door is given a ``DryRelay``: what it would have typed into WeChat (the card for the operator, a
  question for him) is written down and reported as sent.  Four more things each keep a reply or an order from going out
  on their own (tests/test_agent_bench.py takes them away one by one): the automation mode of the run is ``manual``; the
  door's own doing (``QUIETED``) answers "no" whatever the mode; the proposals' ``operator_line``, the only way to an
  executor, answers nothing; and ``no_sends()`` makes every ``Relay`` of this process refuse a request that is not a GET
  (the executor of an approved send opens a ``Relay`` of its own, ``sendkind.py``: a ``DryRelay`` alone would not stop
  it).  A proposal a model files stays a proposal.
* EVERY RUN HAS A HOME OF ITS OWN (``<out>/<name>-<n>/``): an empty ``agent.db`` (no card of an earlier run, or of the real
  door, is waiting), a copy of what the look reads of the real one (``dossiers.db``, ``watch.json``, the private playbook
  cards) and an empty work folder.  The real door's state is read once and never written.  What lies outside the agent's
  own folder is shared as it is (the shop's assets, the platforms' logins, the sheets ``assist.py`` renders).
* THE MODEL IS THE CANDIDATE'S: ``agent.provider`` of this machine's config.json is replaced by ``common`` + the
  candidate's own ``provider`` (checked as config.json's is; the key stays in its file).

The candidates' file (on this machine only: it names key files) ::

    {"common": {"max_tokens": 16000},
     "candidates": [{"name": "a", "provider": {"protocol": "openai", "base_url": "https://…", "key_file": "…", "model": "…"},
                     "price": {"in": 0, "out": 0, "cache_read": 0, "cache_write": 0}},
                    {"name": "b", "provider": {…}}]}

``price`` (optional) is per million tokens, in whatever currency: the report multiplies, it knows no price list.  The runs
are interleaved (a b, b a, …) so that neither candidate always goes first: the first run of all pays for what later ones
find already fetched (pictures, the sheets' cache).

``--recent N`` is the everyday work instead of one chosen chat: the last N MOMENTS of the last ``--days`` days at which a
chat we look after was waiting for us (a run of lines of the others; ``find_moments``), each looked at by every candidate
AS THE CHAT STOOD THEN.  ``as_of`` makes every read of a chat by the process (``Relay.chat``, and the ``chat_read``
tool's ``assist.py chat``) leave out the lines after the moment's last
one (our answer and what came later), the look begins with the message the real door writes for new lines (not the "by
hand" one), and the run's copies are told nothing of later (``scrub``: that we spoke since, what the dossier noted
since).  ``--plan`` only lists the moments (times and counts, no word of a chat).  What cannot be turned back: the
platforms answer as they are NOW (an order made since is there), and the clock is today's.  The scan reads one chat every
``SCAN_PAUSE_SEC``: the bot allows everybody together 60 reads a minute, and the real door needs its share.

What comes out: ``report.md`` and ``result.json`` in ``--out`` (default ``<agent home>/bench/<time>/``), both 0600, and
the numbers on the terminal.  The numbers are how long (all of it; of that the waits for the model; the rest is tools and
reads), how many round trips, tokens, the cache's share, how it ended.  The report also has what each run produced: the
words the operator would have been sent, the proposals, the files it made.  THOSE ARE THE CHAT'S OWN WORDS: the report is
this machine's, like the work folder; nothing of it is printed.  Whether a sheet was filled in RIGHT is for a person to
read there: code counts, it does not judge.

Standard library only.
"""

from __future__ import annotations

import argparse
import copy
import dataclasses
import json
import os
import re
import shutil
import sqlite3
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from . import assist as assist_mod
from . import metrics as metrics_mod
from . import settings as settings_mod
from . import wechat
from .llm import Client, ModelError
from .settings import Settings, SettingsError
from .wechat import Relay, RelayError

NAME = re.compile(r"^[a-z0-9][a-z0-9_-]{0,19}$")     # a candidate's name: a folder's name and a column's
RUNS_MAX = 5
CANDIDATES_MAX = 6
SEEDED = ("dossiers.db", "watch.json", "playbook")   # what a run's home is given of the real one (never ``agent.db``)
PRICE_KEYS = ("in", "out", "cache_read", "cache_write")
NO_SEND = "影子运行：这个进程不往微信发任何东西。"
QUIETED = ("_try_auto_send", "_try_auto_schedule", "_maybe_auto_ack")   # the door's own doing: answered "no" in a shadow look
TEXT_MAX = 6000                                      # characters of one produced text kept in the report
MOMENTS_MAX = 30
SCAN_CHATS = 30                                      # recently active chats asked for the moments
SCAN_LINES = 80                                      # … and how many of each one's newest lines are read
SCAN_PAUSE_SEC = 1.5                                 # between two chats of the scan (the bot: 60 reads a minute for everybody)
BURST_GAP_SEC = 600.0                                # lines of the others further apart than this are two moments
_AS_OF: Dict[str, Optional[float]] = {"at": None}    # the time the chats of THIS process are read as of (None: as they are)


# ── nothing leaves ────────────────────────────────────────────────────────────────────────────────────────────────

def no_sends() -> None:
    """From here on no ``Relay`` of this process makes a request that is not a GET (the bot's reads are all GETs, its sends
    all POSTs): the one in ``sendkind.py`` and any opened later included.  Once per process; never undone."""
    real = Relay._once
    if getattr(real, "shadow_guard", False):
        return

    def _once(self, method, path, data, ctype, timeout):
        if str(method).upper() != "GET":
            raise RelayError(NO_SEND, 403)
        return real(self, method, path, data, ctype, timeout)

    _once.shadow_guard = True                        # type: ignore[attr-defined]
    Relay._once = _once                              # type: ignore[assignment]


class DryRelay(Relay):
    """The bot for a shadow look: it is read as it is; what would be sent is written down (``records``) and called sent."""

    def __init__(self, settings: Any, **more: Any) -> None:
        super().__init__(settings, **more)
        self.records: List[Dict[str, Any]] = []
        self._uploads: Dict[str, str] = {}

    def upload(self, path: Any, sha256: Optional[str] = None) -> str:
        path = Path(path)
        try:
            size = path.stat().st_size
        except OSError as e:
            raise RelayError(f"读不了要发的文件（{type(e).__name__}）", wechat.LOCAL_FILE) from None
        if not 0 < size <= wechat.UPLOAD_MAX_BYTES:
            raise RelayError("要发的文件是空的，或者超过 20 MB", wechat.LOCAL_FILE)
        name = f"dry-{len(self._uploads) + 1}"
        self._uploads[name] = str(path)
        return name

    def send(self, send_id: str, ref: str, text: Optional[str] = None, uploads: Sequence[str] = (), ttl_sec: int = 600) -> str:
        self.records.append({"ref": str(ref), "text": str(text or ""), "files": [self._uploads.get(u, str(u)) for u in uploads]})
        return "sent"

    def sent(self, send_id: str) -> dict:
        return {"status": "sent", "error": ""}

    def deliver(self, send_id: str, ref: str, text: Optional[str], files: Sequence[Any], wait_sec: float,
                uploads: Optional[Sequence[str]] = None) -> Tuple[str, str]:
        if uploads is None:
            uploads = [self.upload(*(p if isinstance(p, tuple) else (p,))) for p in files]
        self.send(send_id, ref, text, list(uploads))
        return "sent", ""


def _real(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value


def as_of(at: Optional[float]) -> None:
    """From here on every read of a chat by this process shows it as it stood at ``at`` (the lines after it are left
    out: our answer, what came later); None: as it is.  There are two ways to a chat's lines and both are changed, once:
    ``Relay.chat`` (the door's own reads and ``wechat.py``'s helpers make a ``Relay`` each: the class is what is changed)
    and ``assist.py chat`` (the ``chat_read`` tool, a process of its own: it is started with ``--before``)."""
    _AS_OF["at"] = float(at) if _real(at) else None
    _assist_as_of()
    real = Relay.chat
    if getattr(real, "shadow_as_of", False):
        return

    def chat(self, ref, last=30, before=None):
        cut = _AS_OF["at"]
        if cut is None:
            return real(self, ref, last, before)
        cap = cut + 1 if before is None else min(float(before), cut + 1)

        def kept(got):
            lines = got.get("lines") if isinstance(got, dict) else None
            if not isinstance(lines, list):
                return got, 0
            early = [x for x in lines if not (isinstance(x, dict) and _real(x.get("at")) and x["at"] >= cap)]
            return {**got, "lines": early}, len(lines) - len(early)

        got, dropped = kept(real(self, ref, last, cap))
        if dropped and int(last) < wechat_last_max():   # (a bot that does not know ``before``: its newest lines, the later ones cut)
            got, _ = kept(real(self, ref, wechat_last_max(), cap))
            got = {**got, "lines": got["lines"][-int(last):]}
        return got

    chat.shadow_as_of = True                         # type: ignore[attr-defined]
    Relay.chat = chat                                # type: ignore[assignment]


def capped(argv: Sequence[Any], cut: Optional[float]) -> List[str]:
    """``assist.py``'s argv with its ``chat`` command held to the lines up to ``cut`` (``--before`` added, or lowered)."""
    out = [str(a) for a in argv]
    if cut is None or not out or out[0] != "chat":
        return out
    cap = cut + 1
    if "--before" in out[1:-1]:
        i = out.index("--before", 1)
        try:
            out[i + 1] = str(min(float(out[i + 1]), cap))
        except ValueError:
            out[i + 1] = str(cap)
        return out
    return [*out, "--before", str(cap)]


def _assist_as_of() -> None:
    real = assist_mod.run
    if getattr(real, "shadow_as_of", False):
        return

    def run(settings: Any, workspace: Any, argv: Sequence[Any], *args: Any, **kwargs: Any) -> Any:
        return real(settings, workspace, capped(argv, _AS_OF["at"]), *args, **kwargs)

    run.shadow_as_of = True                          # type: ignore[attr-defined]
    assist_mod.run = run                             # type: ignore[assignment]


def wechat_last_max() -> int:
    return 200                                       # (the bot gives 200 lines of a chat at most: src/relay/peek.py LAST_MAX)


class TimedClient:
    """A model client that writes down every request it makes: how long it took, what it used, how it failed.  The
    lighter client of the door's looks (``background``) and a ``variant`` write into the same list."""

    def __init__(self, inner: Any, calls: Optional[List[Dict[str, Any]]] = None, mono: Callable[[], float] = time.monotonic) -> None:
        self._inner, self.calls, self._mono = inner, calls if calls is not None else [], mono

    def chat(self, *args: Any, **kwargs: Any) -> Any:
        began = self._mono()
        try:
            reply = self._inner.chat(*args, **kwargs)
        except Exception as e:
            self.calls.append({"sec": self._mono() - began, "error": str(getattr(e, "kind", "") or type(e).__name__)})
            raise
        usage = reply.usage if isinstance(getattr(reply, "usage", None), dict) else {}
        self.calls.append({"sec": self._mono() - began, "usage": {k: _whole(usage.get(k)) for k in PRICE_KEYS}})
        return reply

    def background(self) -> "TimedClient":
        lighter = getattr(self._inner, "background", None)
        return TimedClient(lighter(), self.calls, self._mono) if callable(lighter) else self

    def variant(self, *args: Any, **kwargs: Any) -> "TimedClient":
        return TimedClient(self._inner.variant(*args, **kwargs), self.calls, self._mono)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


def _whole(value: Any) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


# ── a run's own home ──────────────────────────────────────────────────────────────────────────────────────────────

@dataclass
class ShadowSettings(Settings):
    """This machine's settings with the agent's own folder somewhere else (everything the agent writes is under it)."""
    shadow_home: Optional[Path] = None

    @property
    def agent_home(self) -> Path:                    # type: ignore[override]
        return Path(self.shadow_home) if self.shadow_home is not None else self.home / "agent"


def shadow_settings(base: Any, provider: Dict[str, Any], run_home: Path) -> ShadowSettings:
    """``base`` with the candidate's provider and ``run_home`` as the agent's folder.  ``SettingsError`` when the provider is
    not one config.json could carry."""
    config = copy.deepcopy(base.config) if isinstance(base.config, dict) else {}
    section = dict(config.get("agent") or {}) if isinstance(config.get("agent"), dict) else {}
    section["provider"] = dict(provider)
    section["autonomy"] = {**(section.get("autonomy") if isinstance(section.get("autonomy"), dict) else {}), "mode": "manual"}
    config["agent"] = section
    values = {f.name: getattr(base, f.name) for f in dataclasses.fields(Settings)}
    values.update(config=config, provider=settings_mod.provider_of(config), workspace=Path(run_home) / "workspace")
    return ShadowSettings(**values, shadow_home=Path(run_home))


def _copy_db(source: Path, target: Path) -> None:
    """A database that another process may be writing, copied whole (SQLite's own backup)."""
    a = sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True, timeout=10.0)
    try:
        b = sqlite3.connect(str(target))
        try:
            a.backup(b)
        finally:
            b.close()
    finally:
        a.close()


def seed(real_home: Path, run_home: Path, log: Callable[[str], Any] = lambda line: None) -> List[str]:
    """What a look reads of the real agent's folder, copied into the run's: the names that were there."""
    real_home, run_home, got = Path(real_home), Path(run_home), []
    run_home.mkdir(parents=True, exist_ok=True)
    for name in SEEDED:
        source, target = real_home / name, run_home / name
        try:
            if source.is_dir():
                shutil.copytree(str(source), str(target), dirs_exist_ok=True)
            elif not source.is_file():
                continue
            elif name.endswith(".db"):
                _copy_db(source, target)
            else:
                for attempt in range(3):             # (the real door replaces this file as it goes: a moment later it reads)
                    try:
                        target.write_bytes(source.read_bytes())
                        break
                    except OSError:
                        if attempt == 2:
                            raise
                        time.sleep(0.2)
            got.append(name)
        except (OSError, sqlite3.Error) as e:
            log(f"{name} 没有带过来（{type(e).__name__}）：这一次当它没有")
    for path in [run_home, *run_home.rglob("*")]:
        try:
            os.chmod(str(path), 0o700 if path.is_dir() else 0o600)
        except OSError:
            pass
    return got


SCRUB = ("DELETE FROM history WHERE at > ?", "DELETE FROM facts WHERE noted_at > ?",
         "UPDATE facts SET done_at = NULL WHERE done_at > ?", "UPDATE creators SET note = '' WHERE updated_at > ? AND note != ''")


def scrub(run_home: Path, ref: str, cutoff: float, log: Callable[[str], Any] = lambda line: None) -> None:
    """What the run's own copies know of the time after ``cutoff`` is taken out: that we spoke in this chat since (the look
    would be told "we answered already"), and what the dossiers noted or recorded since: later facts and history rows
    go, a to-do ticked since is open again, and a creator's note rewritten since is emptied (what it said before is
    not kept anywhere: the look knows a little less than the real one did, never more).  What stays: a history row
    written since but dated earlier (the table keeps one time only)."""
    path = Path(run_home) / "watch.json"
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
        mark = (state.get("marks") or {}).get(ref) if isinstance(state, dict) else None
        if isinstance(mark, dict):
            for key in ("spoke_at", "acked_at", "last_run"):
                if _real(mark.get(key)) and mark[key] > cutoff:
                    mark.pop(key)
            path.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    except (OSError, ValueError):
        pass
    db = Path(run_home) / "dossiers.db"
    if not db.is_file():
        return
    con, failed = sqlite3.connect(str(db)), ""
    try:
        for statement in SCRUB:                      # (each by itself: a file of an older shape is cleaned as far as it goes)
            try:
                con.execute(statement, (cutoff,))
            except sqlite3.Error as e:
                failed = failed or type(e).__name__
        con.commit()
    except sqlite3.Error as e:
        failed = failed or type(e).__name__
    finally:
        con.close()
    if failed:
        log(f"档案里那之后记的事没有全拿掉（{failed}）：这一次可能知道一点后来的事")


# ── the moments of the last days ──────────────────────────────────────────────────────────────────────────────────

def bursts_of(lines: Sequence[Any]) -> List[Dict[str, Any]]:
    """The moments in a chat's lines (oldest first): runs of lines of the others, each ``{"since", "at", "n", "answered_sec"}``
    (its first and last line's time, how many, and how long after the last one a line of ours came: None when none did).
    A line of ours ends a run, a silence of ``BURST_GAP_SEC`` too; WeChat's own lines count for nothing."""
    out: List[Dict[str, Any]] = []
    cur: Optional[Dict[str, Any]] = None
    for ln in lines:
        if not isinstance(ln, dict) or not _real(ln.get("at")) or ln.get("kind") == "system" or ln.get("who") in ("", None):
            continue
        at = float(ln["at"])
        if ln.get("who") == "me":
            if cur is not None:
                out.append({**cur, "answered_sec": max(0.0, at - cur["at"])})
                cur = None
            continue
        if cur is not None and at - cur["at"] > BURST_GAP_SEC:
            out.append({**cur, "answered_sec": None})
            cur = None
        cur = {"since": at, "at": at, "n": 1} if cur is None else {**cur, "at": at, "n": cur["n"] + 1}
    if cur is not None:
        out.append({**cur, "answered_sec": None})
    return out


def find_moments(relay: Any, ours: Callable[[str], bool], *, now: float, days: float = 3.0, limit: int = 12, per_chat: int = 2,
                 skip: Sequence[str] = (), sleep: Callable[[float], Any] = time.sleep) -> List[Dict[str, Any]]:
    """The newest ``limit`` moments of the last ``days`` days in the chats ``ours`` says we look after, ``per_chat`` of one
    chat at most, newest first: ``{"ref", "kind", "since", "at", "n", "answered_sec"}``.  Reads only, one chat every
    ``SCAN_PAUSE_SEC``."""
    floor, found = now - days * 86400.0, []
    chats = [c for c in relay.chats("", SCAN_CHATS) if str(c.get("ref") or "") not in skip and ours(str(c.get("ref") or ""))
             and not (_real(c.get("last_at")) and c["last_at"] < floor)]
    for i, c in enumerate(chats):
        if i:
            sleep(SCAN_PAUSE_SEC)
        ref = str(c["ref"])
        try:
            lines = relay.chat(ref, SCAN_LINES).get("lines") or []
        except RelayError:
            continue
        mine = [b for b in bursts_of(lines) if floor <= b["at"] <= now]
        found += [{"ref": ref, "kind": "group" if c.get("kind") == "group" else "private", **b} for b in mine[-max(1, per_chat):]]
    return sorted(found, key=lambda m: -m["at"])[:max(1, limit)]


def moments_table(moments: Sequence[Dict[str, Any]]) -> str:
    """The moments as a table of times and counts (no name, no word of a chat)."""
    rows = ["| # | 最后一句的时间 | 聊天 | 对方几句 | 当时过了多久我们才回 |", "|---|---|---|---|---|"]
    for i, m in enumerate(moments, 1):
        waited = "一直没回" if m["answered_sec"] is None else _span(m["answered_sec"])
        rows.append(f"| {i} | {time.strftime('%m-%d %H:%M', time.localtime(m['at']))} | {'群聊' if m['kind'] == 'group' else '私聊'} "
                    f"{m['ref'][:4]}… | {m['n']} | {waited} |")
    return "\n".join(rows)


def _span(seconds: float) -> str:
    seconds = float(seconds)
    return f"{seconds:.0f} 秒" if seconds < 120 else f"{seconds / 60:.0f} 分钟" if seconds < 7200 else f"{seconds / 3600:.1f} 小时"


# ── the candidates ────────────────────────────────────────────────────────────────────────────────────────────────

def read_candidates(path: Path) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """``(common, candidates)`` of the file; ``SettingsError`` saying what to change."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except OSError as e:
        raise SettingsError(f"候选模型的文件读不了（{type(e).__name__}）")
    except ValueError:
        raise SettingsError("候选模型的文件不是 JSON")
    common = data.get("common", {}) if isinstance(data, dict) else None
    rows = data.get("candidates") if isinstance(data, dict) else None
    if not isinstance(common, dict) or not isinstance(rows, list) or not 1 <= len(rows) <= CANDIDATES_MAX:
        raise SettingsError(f"候选模型的文件要是 {{\"common\": {{…}}, \"candidates\": [1 到 {CANDIDATES_MAX} 个]}}")
    out: List[Dict[str, Any]] = []
    for row in rows:
        name = row.get("name") if isinstance(row, dict) else None
        if not isinstance(name, str) or not NAME.match(name) or name in {c["name"] for c in out}:
            raise SettingsError("每个候选要有自己的 name（小写字母、数字、- 和 _，最多 20 个，不重复）")
        if not isinstance(row.get("provider"), dict):
            raise SettingsError(f"候选 {name} 没有 provider（写法和 config.json 的 agent.provider 一样）")
        price = row.get("price", {})
        if not isinstance(price, dict) or set(price) - set(PRICE_KEYS) or not all(
                isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v < 1e6 for v in price.values()):
            raise SettingsError(f"候选 {name} 的 price 写每百万 token 的价钱：{' / '.join(PRICE_KEYS)}，都是不小于 0 的数字")
        provider = {**common, **row["provider"]}
        try:
            settings_mod.provider_of({"agent": {"provider": provider}})
        except SettingsError as e:
            raise SettingsError(f"候选 {name}：{str(e).replace('config.json 的 agent.provider', 'provider')}")
        out.append({"name": name, "provider": provider, "price": {k: float(price.get(k, 0)) for k in PRICE_KEYS} if price else {}})
    return common, out


def order_of(names: Sequence[str], runs: int) -> List[Tuple[str, int]]:
    """Who runs when: every round has each candidate once, and each round starts one further on (a b, b a, …)."""
    names = list(names)
    return [(names[(r + i) % len(names)], r + 1) for r in range(runs) for i in range(len(names))]


# ── one run ───────────────────────────────────────────────────────────────────────────────────────────────────────

def _default_registry(settings: Any) -> Any:
    from .__main__ import all_tools
    return all_tools(settings)


def _default_proposals(settings: Any) -> Any:
    from .__main__ import _proposals_module
    module = _proposals_module()
    return module.Proposals(settings) if module else None


def _close(proposals: Any, asked: List[str]) -> None:
    """``operator_line`` is the only way to an executor: this store's answers nothing, and writes down that it was asked."""
    if proposals is not None:
        proposals.operator_line = lambda session, line, **more: asked.append(str(line)) or None


def run_one(base: Any, candidate: Dict[str, Any], chat: str, run_home: Path, *, n: int = 1,
            log: Callable[[str], Any] = lambda line: None, make_relay: Callable[[Any], Any] = DryRelay,
            make_client: Callable[[Any], Any] = Client, make_registry: Callable[[Any], Any] = _default_registry,
            make_proposals: Callable[[Any], Any] = _default_proposals, mono: Callable[[], float] = time.monotonic,
            watcher_more: Optional[Dict[str, Any]] = None, moment: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """One shadow look at ``chat`` by ``candidate``: what it took and what it made (``collect``).  Never raises for what the
    look itself did wrong: that is the result.  ``moment`` (``find_moments``): the look is at that chat as it stood at the
    moment's last line, begun as the real door begins a look at new lines."""
    from .watch import Watcher, find_chat             # (the door imports half the package: only when a run is made)

    no_sends()
    run_home = Path(run_home)
    settings = shadow_settings(base, candidate["provider"], run_home)
    seeded = seed(Path(base.agent_home), run_home, log)
    if moment is not None:
        scrub(run_home, str(moment["ref"]), float(moment["at"]), log)
    settings_mod.prepare(settings)
    relay, calls = make_relay(settings), []
    proposals = make_proposals(settings)
    asked: List[str] = []
    _close(proposals, asked)
    watcher = Watcher(settings, relay, make_registry(settings), TimedClient(make_client(settings), calls, mono), proposals,
                      save=False, keep_mail=True, ships=None, sitesubs=None, log=log, **(watcher_more or {}))
    watcher.probe = None                             # (no platform is asked whether it is back: that is the real door's)
    for name in QUIETED:
        setattr(watcher, name, lambda *a, **k: False)   # nothing is carried out by code, whatever the mode
    sessions: List[Tuple[Any, Any]] = []
    real_turn = watcher._turn

    def turn(*args: Any, **kwargs: Any) -> Tuple[Any, Any]:
        got = real_turn(*args, **kwargs)
        sessions.append(got)
        return got

    watcher._turn = turn                             # type: ignore[assignment]
    began, failed = mono(), ""
    try:
        as_of(moment["at"] if moment is not None else None)
        watcher.start()
        if moment is None:
            watcher.run_now(find_chat(relay, chat))
        else:
            watcher.run(str(moment["ref"]), {"since": float(moment["since"]), "n": int(moment["n"])})
            watcher._flush()
    except (RelayError, ModelError, SettingsError) as e:
        failed = f"{type(e).__name__}：{' '.join(str(e).split())[:200]}"
    except Exception as e:                           # (a bug of the look's: this run's result, not the comparison's end)
        failed = type(e).__name__
    finally:
        wall = mono() - began
        as_of(None)
        try:
            watcher.shutdown(wait=True)
        except Exception:
            pass
    return collect(candidate, n, settings, watcher, relay, calls, sessions, wall, failed, asked, seeded)


def _steps(path: Path) -> Tuple[Dict[str, int], int]:
    """``({tool name: calls}, how many of them ended in an error)`` out of a session's steps.jsonl."""
    tools: Dict[str, int] = {}
    errors = 0
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return tools, errors
    for line in lines:
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict) and row.get("event") == "tool":
            tools[str(row.get("name"))] = tools.get(str(row.get("name")), 0) + 1
            errors += 1 if row.get("error") else 0
        elif isinstance(row, dict) and row.get("event") == "tool_crash":
            errors += 1
    return tools, errors


def _proposed(db: Path) -> List[Dict[str, str]]:
    try:
        con = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=5.0)
    except sqlite3.Error:
        return []
    try:
        rows = con.execute("SELECT kind, title, state FROM items ORDER BY bundle, n").fetchall()
    except sqlite3.Error:
        rows = []
    finally:
        con.close()
    return [{"kind": str(k), "title": str(t)[:200], "state": str(s)} for k, t, s in rows]


def _made(workspace: Path) -> List[Dict[str, Any]]:
    out = []
    for path in sorted(Path(workspace).rglob("*")) if Path(workspace).is_dir() else []:
        try:
            if path.is_file():
                out.append({"path": path.relative_to(workspace).as_posix(), "bytes": path.stat().st_size})
        except OSError:
            continue
    return out[:200]


def collect(candidate: Dict[str, Any], n: int, settings: Any, watcher: Any, relay: Any, calls: List[Dict[str, Any]],
            sessions: List[Tuple[Any, Any]], wall: float, failed: str, asked: List[str], seeded: List[str]) -> Dict[str, Any]:
    session, error = sessions[-1] if sessions else (None, None)
    if error is not None and not failed:
        failed = f"{type(error).__name__}：{' '.join(str(getattr(error, 'text', error)).split())[:200]}"
    used = {k: sum(c["usage"][k] for c in calls if "usage" in c) for k in PRICE_KEYS}
    model_sec = sum(float(c["sec"]) for c in calls)
    tools, tool_errors = _steps(session.steps_file) if session is not None else ({}, 0)
    rows = metrics_mod.read(settings)
    records = list(getattr(relay, "records", []))
    admin = str(getattr(watcher, "admin_ref", "") or "")
    price, proposed = candidate.get("price") or {}, _proposed(Path(settings.db_file))
    fresh = max(0, used["in"] - used["cache_read"] - used["cache_write"])
    cost = (fresh * price.get("in", 0) + used["cache_read"] * price.get("cache_read", 0)
            + used["cache_write"] * price.get("cache_write", 0) + used["out"] * price.get("out", 0)) / 1e6 if price else None
    return {
        "name": candidate["name"], "run": n, "model": str(candidate["provider"].get("model") or ""),
        "ok": not failed and session is not None, "failed": failed,
        "wall_sec": round(wall, 2), "model_sec": round(model_sec, 2), "other_sec": round(max(0.0, wall - model_sec), 2),
        "model_calls": len(calls), "model_errors": [c["error"] for c in calls if "error" in c],
        "slowest_call_sec": round(max([float(c["sec"]) for c in calls] or [0.0]), 2),
        "tokens_in": used["in"], "tokens_out": used["out"], "cache_read": used["cache_read"], "cache_write": used["cache_write"],
        "cost": None if cost is None else round(cost, 6),
        "outcome": str(rows[-1]["outcome"]) if rows else "", "capped": bool(getattr(session, "capped", False)),
        "tool_calls": sum(tools.values()), "tool_errors": tool_errors, "tools": tools,
        "said": str(getattr(session, "model_text", "") or "")[:TEXT_MAX],
        "to_operator": [{"text": r["text"][:TEXT_MAX], "files": r["files"]} for r in records if r["ref"] == admin],
        "to_others": len([r for r in records if r["ref"] != admin]),       # (must be 0: nothing is sent by code in a shadow look)
        "executions_refused": len(asked),
        "proposals": proposed, "replies": len([p for p in proposed if p["kind"] == "send"]),
        "files": _made(Path(settings.workspace)),
        "home": str(settings.agent_home), "seeded": seeded,
    }


# ── the comparison ────────────────────────────────────────────────────────────────────────────────────────────────

def _p90(values: Sequence[float]) -> float:
    ordered = sorted(values)
    return float(ordered[max(0, -(-9 * len(ordered) // 10) - 1)]) if ordered else 0.0


def _median(values: Sequence[float]) -> float:
    ordered = sorted(values)
    if not ordered:
        return 0.0
    mid = len(ordered) // 2
    return float(ordered[mid]) if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2.0


def summarize(results: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """One line per candidate, in the order they first ran: medians of the runs that got to their end, sums of all."""
    out = []
    for name in dict.fromkeys(r["name"] for r in results):
        mine = [r for r in results if r["name"] == name]
        done = [r for r in mine if r["ok"]]
        tokens_in, cached = sum(r["tokens_in"] for r in mine), sum(r["cache_read"] for r in mine)
        costs = [r["cost"] for r in mine if r["cost"] is not None]
        out.append({
            "name": name, "model": mine[0]["model"], "runs": len(mine), "ok": len(done),
            "wall_sec": round(_median([r["wall_sec"] for r in done]), 1), "wall_p90": round(_p90([r["wall_sec"] for r in done]), 1),
            "model_sec": round(_median([r["model_sec"] for r in done]), 1),
            "replied": len([r for r in done if r.get("replies")]),
            "replied_sec": round(_median([r["wall_sec"] for r in done if r.get("replies")]), 1),
            "quiet": len([r for r in done if r.get("outcome") == "noop"]),
            "quiet_sec": round(_median([r["wall_sec"] for r in done if r.get("outcome") == "noop"]), 1),
            "other_sec": round(_median([r["other_sec"] for r in done]), 1),
            "model_calls": round(_median([r["model_calls"] for r in done]), 1),
            "sec_per_call": round(sum(r["model_sec"] for r in done) / max(1, sum(r["model_calls"] for r in done)), 1),
            "tool_calls": round(_median([r["tool_calls"] for r in done]), 1), "tool_errors": sum(r["tool_errors"] for r in mine),
            "tokens_in": tokens_in, "tokens_out": sum(r["tokens_out"] for r in mine),
            "cache_hit": round(cached / tokens_in, 3) if tokens_in else None,
            "cost_per_run": round(sum(costs) / len(costs), 6) if costs else None,
            "proposals": round(_median([len(r["proposals"]) for r in done]), 1),
            "files": round(_median([len(r["files"]) for r in done]), 1),
            "asked_operator": sum(1 for r in done if r["to_operator"]),
            "model_errors": sum(len(r["model_errors"]) for r in mine), "capped": sum(1 for r in mine if r["capped"]),
        })
    return out


def _cell(value: Any, unit: str = "") -> str:
    return "—" if value is None else f"{value:g}{unit}" if isinstance(value, float) else f"{value}{unit}"


SUMMARY_COLUMNS = (("候选", "name"), ("模型", "model"), ("做完 / 跑了", None), ("总用时（中位）", "wall_sec"), ("九成在这以内", "wall_p90"),
                   ("其中等模型", "model_sec"),
                   ("其余（工具、读取）", "other_sec"), ("问模型几次", "model_calls"), ("每次等多久", "sec_per_call"),
                   ("用工具几次", "tool_calls"), ("工具报错", "tool_errors"), ("模型出错", "model_errors"), ("步数用尽", "capped"),
                   ("输入 token", "tokens_in"), ("输出 token", "tokens_out"), ("缓存命中", "cache_hit"), ("每次花费", "cost_per_run"))


def summary_table(summary: Sequence[Dict[str, Any]]) -> str:
    rows = ["| " + " | ".join(title for title, _ in SUMMARY_COLUMNS) + " |", "|" + "---|" * len(SUMMARY_COLUMNS)]
    for s in summary:
        cells = []
        for title, key in SUMMARY_COLUMNS:
            if key is None:
                cells.append(f"{s['ok']} / {s['runs']}")
            elif key == "cache_hit":
                cells.append("—" if s[key] is None else f"{s[key] * 100:.0f}%")
            elif key.endswith("_sec") or key in ("sec_per_call", "wall_p90"):
                cells.append(_cell(s[key], " 秒"))
            else:
                cells.append(_cell(s[key]))
        rows.append("| " + " | ".join(cells) + " |")
    return "\n".join(rows)


OUTCOME_WORDS = {"noop": "没动作", "card": "出了卡", "error": "出错", "auto_done": "自动办了", "rate_requeued": "被限流"}


def daily_table(summary: Sequence[Dict[str, Any]]) -> str:
    """The everyday figures of a replay: how long a look takes when a reply comes of it, and when nothing does."""
    rows = ["| 候选 | 看了几条 | 提议了回话的 | 这些的用时（中位） | 没动作的 | 这些的用时（中位） | 出错 |", "|---|---|---|---|---|---|---|"]
    for s in summary:
        rows.append(f"| {s['name']} | {s['ok']} / {s['runs']} | {s['replied']} | {_cell(s['replied_sec'], ' 秒') if s['replied'] else '—'} "
                    f"| {s['quiet']} | {_cell(s['quiet_sec'], ' 秒') if s['quiet'] else '—'} | {s['runs'] - s['ok']} |")
    return "\n".join(rows)


def by_moment_table(moments: Sequence[Dict[str, Any]], results: Sequence[Dict[str, Any]]) -> str:
    """One line per moment: what each candidate took and how its look ended (times and counts only)."""
    names = list(dict.fromkeys(r["name"] for r in results))
    rows = ["| # | 时间 | 聊天 | 对方几句 | 当时多久才回 | " + " | ".join(names) + " |", "|---|---|---|---|---|" + "---|" * len(names)]
    for i, m in enumerate(moments, 1):
        cells = []
        for name in names:
            mine = [r for r in results if r["name"] == name and r.get("moment") == i]
            cells.append("；".join(
                (f"{r['wall_sec']:g} 秒，{OUTCOME_WORDS.get(r['outcome'], r['outcome'] or '？')}" + (f"（回话 {r['replies']} 条）" if r.get("replies") else "")
                 + (f"，做了 {len(r['files'])} 个文件" if r.get("files") else ""))
                if r["ok"] else "没做完" for r in mine) or "—")
        waited = "一直没回" if m["answered_sec"] is None else _span(m["answered_sec"])
        rows.append(f"| {i} | {time.strftime('%m-%d %H:%M', time.localtime(m['at']))} | {'群聊' if m['kind'] == 'group' else '私聊'} {m['ref'][:4]}… "
                    f"| {m['n']} | {waited} | " + " | ".join(cells) + " |")
    return "\n".join(rows)


def report(chat: str, results: Sequence[Dict[str, Any]], summary: Sequence[Dict[str, Any]], when: str,
           moments: Optional[Sequence[Dict[str, Any]]] = None) -> str:
    """The report for the person who decides: the numbers, then what every run produced, to be read side by side."""
    lines = [f"# 影子对比：{when}", "",
             "这份报告只在这台电脑上：下面「每一次的成品」里是聊天里的原话和助手要发的话，不要外传。",
             "所有运行都没有往微信发任何东西，也没有执行任何提议。", "",
             f"看的聊天：{chat}", "", "## 数字", "", summary_table(summary), "",
             *(["## 日常消息", "", daily_table(summary), "", by_moment_table(moments, results), "",
                "回放的是聊天在那一刻的样子（之后的话都不给看），但平台上的单子、库存是现在的，日期也是今天的。"
                "「当时多久才回」是聊天记录里的真实间隔（人回的也算），只作参照。", ""] if moments else []),
             "读法：总用时 = 等模型 + 其余。「其余」主要是读聊天、下载图片、查平台，和模型快慢无关，但会受先后顺序影响"
             "（先跑的那次要现下载，后面的能用上缓存），所以各候选轮流先跑，取中位数。", "",
             "## 每一次的成品", ""]
    for r in results:
        lines += [f"### " + (f"第 {r['moment']} 条 · " if r.get("moment") else "") + f"{r['name']} 第 {r['run']} 次（{r['model']}）", "",
                  f"- 结果：{'做完了' if r['ok'] else '没做完：' + r['failed']}"
                  f"｜总用时 {r['wall_sec']:g} 秒（等模型 {r['model_sec']:g} 秒，问了 {r['model_calls']} 次，最慢一次 {r['slowest_call_sec']:g} 秒）",
                  f"- token：输入 {r['tokens_in']}（其中缓存读 {r['cache_read']}），输出 {r['tokens_out']}"
                  + (f"｜花费 {r['cost']:g}" if r["cost"] is not None else ""),
                  "- 用过的工具：" + ("、".join(f"{k}×{v}" for k, v in sorted(r["tools"].items())) or "没有")
                  + (f"（报错 {r['tool_errors']} 次）" if r["tool_errors"] else ""),
                  "- 提议：" + ("；".join(f"{p['kind']}「{p['title']}」" for p in r["proposals"]) or "没有"),
                  "- 做出的文件：" + ("、".join(f"{f['path']}（{f['bytes']} 字节）" for f in r["files"]) or "没有"),
                  f"- 这次的文件夹：{r['home']}"]
        if r["to_others"] or r["executions_refused"]:
            lines.append(f"- 注意：这次想直接发给别的聊天 {r['to_others']} 条、想直接执行 {r['executions_refused']} 次，都被拦下了。")
        for i, mail in enumerate(r["to_operator"], 1):
            lines += ["", f"本来要发给店主的第 {i} 条" + (f"（附 {len(mail['files'])} 个文件）" if mail["files"] else "") + "：", "",
                      "```text", mail["text"].replace("```", "'''"), "```"]
        if r["said"]:
            lines += ["", "模型最后说的话：", "", "```text", r["said"].replace("```", "'''"), "```"]
        lines.append("")
    return "\n".join(lines)


def _private(path: Path, text: str) -> None:
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    try:
        os.chmod(str(path), 0o600)
    except OSError:
        pass


def _out(out: Path) -> Path:
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(str(out), 0o700)
    except OSError:
        pass
    return out


def compare(base: Any, candidates: Sequence[Dict[str, Any]], chat: str, out: Path, runs: int = 2,
            say: Callable[[str], Any] = lambda line: None, **run_more: Any) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Every candidate looks at ``chat`` ``runs`` times, in turn; ``(results, summary)``, both also written into ``out``."""
    out = _out(out)
    by_name = {c["name"]: c for c in candidates}
    results: List[Dict[str, Any]] = []
    for name, n in order_of(list(by_name), runs):
        say(f"{name} 第 {n} 次：开始")
        got = run_one(base, by_name[name], chat, out / f"{name}-{n}", n=n,
                      log=lambda line, tag=f"[{name}#{n}] ": say(tag + str(line)), **run_more)
        results.append(got)
        say(f"{name} 第 {n} 次：{'做完了' if got['ok'] else '没做完（' + got['failed'] + '）'}，{got['wall_sec']:g} 秒")
    summary = summarize(results)
    when = time.strftime("%Y-%m-%d %H:%M")
    _private(out / "result.json", json.dumps({"when": when, "summary": summary, "results": results}, ensure_ascii=False, indent=1))
    _private(out / "report.md", report(chat, results, summary, when))
    return results, summary


def scan(base: Any, out: Path, *, limit: int, days: float, per_chat: int, now: Optional[float] = None,
         make_relay: Callable[[Any], Any] = DryRelay, sleep: Callable[[float], Any] = time.sleep,
         say: Callable[[str], Any] = lambda line: None) -> List[Dict[str, Any]]:
    """The moments to replay (``find_moments``), found with a copy of the real door's own knowledge of which chats are ours."""
    from .scope import OURS, Scopes
    from .watch import check
    from .watchstate import _fresh_state, checked_state

    no_sends()
    as_of(None)
    home = _out(out) / "_scan"
    seed(Path(base.agent_home), home, say)
    try:
        state = checked_state(json.loads((home / "watch.json").read_text(encoding="utf-8")))
    except (OSError, ValueError):
        state = _fresh_state()
    relay = make_relay(base)
    _, problems, admin = check(relay)
    if problems:
        raise RelayError(problems[0])
    now = time.time() if now is None else now
    scopes = Scopes(state, home / "dossiers.db", say)
    return find_moments(relay, lambda ref: scopes.of(ref, now) == OURS, now=now, days=days, limit=limit, per_chat=per_chat,
                        skip=(admin,), sleep=sleep)


def replay(base: Any, candidates: Sequence[Dict[str, Any]], moments: Sequence[Dict[str, Any]], out: Path, runs: int = 1,
           say: Callable[[str], Any] = lambda line: None, **run_more: Any) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Every candidate looks at every moment ``runs`` times; who goes first changes from moment to moment.  ``(results,
    summary)``, both also written into ``out``."""
    out = _out(out)
    by_name = {c["name"]: c for c in candidates}
    names, results = list(by_name), []
    for i, moment in enumerate(moments, 1):
        turn = names[(i - 1) % len(names):] + names[:(i - 1) % len(names)]
        for name, n in order_of(turn, runs):
            say(f"第 {i} / {len(moments)} 条，{name} 第 {n} 次：开始")
            got = run_one(base, by_name[name], str(moment["ref"]), out / f"m{i:02d}-{name}-{n}", n=n, moment=moment,
                          log=lambda line, tag=f"[m{i:02d} {name}#{n}] ": say(tag + str(line)), **run_more)
            got["moment"] = i
            results.append(got)
            say(f"第 {i} 条，{name} 第 {n} 次：{'做完了' if got['ok'] else '没做完（' + got['failed'] + '）'}，{got['wall_sec']:g} 秒")
    summary = summarize(results)
    when = time.strftime("%Y-%m-%d %H:%M")
    _private(out / "result.json", json.dumps({"when": when, "summary": summary, "moments": list(moments), "results": results},
                                             ensure_ascii=False, indent=1))
    _private(out / "report.md", report(f"最近的 {len(moments)} 条真实消息（回放）", results, summary, when, moments))
    return results, summary


def find(base: Any, words: str) -> int:
    """``--find``: the chats whose name has ``words``, one a line with the ref ``--chat`` takes.  Reads only."""
    no_sends()
    found = Relay(base).chats(words.strip(), 20)
    for c in found:
        print(f"{c.get('ref')}  {'群聊' if c.get('kind') == 'group' else '私聊'}  {c.get('name')}")
    if not found:
        print("没有名字里有这几个字的聊天。", file=sys.stderr)
    return 0 if found else 1


def main(argv: Optional[List[str]] = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")      # type: ignore[union-attr]
        except (AttributeError, ValueError, OSError):
            pass
    ap = argparse.ArgumentParser(prog="python -X utf8 -m src.agent.bench",
                                 description="影子对比：几个模型各看同一个聊天，不发任何消息，比用时和成品")
    ap.add_argument("--chat", metavar="NAME_OR_REF", help="看哪个聊天（名字要一字不差，或者用 ref）")
    ap.add_argument("--candidates", metavar="FILE", help="候选模型的 JSON 文件（只放在这台电脑上）")
    ap.add_argument("--find", metavar="WORDS", help="只列出名字里有这几个字的聊天和它们的 ref，不跑对比")
    ap.add_argument("--recent", type=int, metavar="N", help=f"不看一个聊天，而是回放最近 N 条真实收到的消息（1 到 {MOMENTS_MAX}）")
    ap.add_argument("--days", type=float, default=3.0, help="和 --recent 一起：往回找几天（默认 3）")
    ap.add_argument("--per-chat", type=int, default=2, help="和 --recent 一起：同一个聊天最多取几条（默认 2）")
    ap.add_argument("--plan", action="store_true", help="和 --recent 一起：只列出找到的消息（时间和条数），不跑")
    ap.add_argument("--runs", type=int, help=f"每个候选跑几次（1 到 {RUNS_MAX}；看一个聊天默认 2，回放默认每条 1）")
    ap.add_argument("--out", metavar="DIR", help="报告和每次运行的文件夹放哪里（默认 <agent 目录>/bench/<时间>/）")
    ap.add_argument("--config", help="config.json 的路径（默认 <home>/config.json）")
    args = ap.parse_args(argv)
    runs = args.runs if args.runs is not None else (1 if args.recent else 2)
    if not 1 <= runs <= RUNS_MAX:
        ap.error(f"--runs 要是 1 到 {RUNS_MAX}")
    if args.recent is not None and not (1 <= args.recent <= MOMENTS_MAX and 0 < args.days <= 14 and 1 <= args.per_chat <= 10):
        ap.error(f"--recent 要是 1 到 {MOMENTS_MAX}，--days 最多 14，--per-chat 1 到 10")
    if sum(1 for x in (args.find, args.chat, args.recent) if x) != 1:
        ap.error("--find、--chat、--recent 三个里给一个")
    if not args.find and not args.candidates and not (args.recent and args.plan):
        ap.error("要对比就要给 --candidates")
    say = lambda line: print(time.strftime("%H:%M:%S ") + str(line), file=sys.stderr, flush=True)   # noqa: E731
    try:
        base = settings_mod.load(Path(args.config) if args.config else None)
        if args.find:
            return find(base, args.find)
        candidates = read_candidates(Path(args.candidates))[1] if args.candidates else []
        out = Path(args.out) if args.out else Path(base.agent_home) / "bench" / time.strftime("%Y%m%d-%H%M%S")
        moments = scan(base, out, limit=args.recent, days=args.days, per_chat=args.per_chat, say=say) if args.recent else []
    except (SettingsError, RelayError) as e:
        print(str(e), file=sys.stderr)
        return 1
    if args.recent:
        print(moments_table(moments))
        if not moments:
            print(f"最近 {args.days:g} 天里没有找到我们在看的聊天收到消息的时刻。", file=sys.stderr)
            return 1
        if args.plan:
            return 0
    say(f"影子对比开始：{len(candidates)} 个候选，" + (f"{len(moments)} 条消息各 {runs} 次" if args.recent else f"各 {runs} 次")
        + "。不发任何消息，不执行任何提议。")
    try:
        results, summary = replay(base, candidates, moments, out, runs, say) if args.recent \
            else compare(base, candidates, args.chat, out, runs, say)
    except KeyboardInterrupt:
        print("停了：已经跑完的那几次的文件夹还在 " + str(out), file=sys.stderr)
        return 130
    print(summary_table(summary))
    if args.recent:
        print()
        print(daily_table(summary))
        print()
        print(by_moment_table(moments, results))
    print(f"\n报告：{out / 'report.md'}（里面有聊天原话，只在这台电脑上看）")
    return 0 if any(r["ok"] for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
