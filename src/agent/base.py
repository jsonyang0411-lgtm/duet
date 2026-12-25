"""The agent's shared types: a tool, what a tool answers, what a tool is given, the registry.

Everything in src/agent/ is standard library only and runs on Python 3.9 (the worker's floor); it is a process of its
own beside the bot (run from the worker's clone: ``python -X utf8 -m src.agent``), never imported by the bot.

The one rule this file carries (README.md, "writes"): a tool is ``READ`` (looks something up), ``LOCAL`` (makes or reads
a file on this computer) or ``WRITE``.  A ``WRITE`` tool NEVER changes anything outside this computer when the model
calls it: its ``run`` only prepares a preview and files a proposal (``ctx.proposals``).  What was proposed is carried
out only by ``Proposals.operator_line``, and only the entry point calls that, on a line of the operator that CODE has
read as an approval (never the model's reading of it); a tool is handed ``ctx.proposals`` as a ``ProposeOnly``: the one
call that files a proposal.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

READ, LOCAL, WRITE = "read", "local", "write"
KINDS = (READ, LOCAL, WRITE)
NAME_MAX = 48


_TERMINAL_BAD = re.compile("[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]")


def clean_terminal(text: Any) -> str:
    """Text for the operator's terminal: C0 and C1 control characters (an escape sequence can rewrite the screen) and
    bidi marks (they can reorder what is read) taken out; newline and tab stay.  Applied to what the model says and to
    tool names (the model chooses them): none of it is typed by a person we trust."""
    return _TERMINAL_BAD.sub("", str(text))


def wrap_untrusted(text: str) -> str:
    """Other people's words, fenced: a closing tag inside the text is defused so it cannot end the fence."""
    safe = re.sub(r"<\s*/\s*untrusted", "＜/untrusted", str(text), flags=re.I)
    return f"<untrusted>\n{safe}\n</untrusted>"


class ToolError(Exception):
    """A tool could not do what was asked; ``str()`` is a plain sentence the model (and the operator) may read.
    ``untrusted``: the sentence carries other people's words (a platform's or a command's text): the loop fences it."""

    def __init__(self, text: str = "", untrusted: bool = False) -> None:
        super().__init__(text)
        self.untrusted = bool(untrusted)


@dataclass
class ToolResult:
    text: str
    images: List[Path] = field(default_factory=list)   # files of this computer the model should SEE (the loop attaches them)
    untrusted: bool = False   # other people's words (chat lines, a sheet, text read off a picture): the loop wraps it
    error: bool = False
    retry_read_sec: int = 0  # local CLI budget, never inferred from chat content
    issue: str = ""  # safe classification only, separate from the model-facing text
    retry_read_platform: str = ""  # only the fixed platform label in a verified CLI refusal


class ReadLimited(Exception):
    def __init__(self, seconds: int, gateway=False, platform: str = ""):
        self.gateway = gateway
        self.seconds = seconds
        if gateway:
            self.text = f"网关聊天读取限频，{seconds} 秒后再读"
        elif platform:
            self.text = f"{platform}读取过于频繁，{(seconds + 59) // 60} 分钟后再查"
        else:
            self.text = f"平台读取过于频繁，{seconds} 秒后再查"
        super().__init__(self.text)


class ProposeOnly:
    """What a tool is handed as ``ctx.proposals``: the one call that files a proposal, and nothing else.

    The store behind it (``proposals.Proposals``: the card, the operator's line, the executors) stays with the session;
    a tool that reached for ``operator_line`` or ``kinds`` through ``ctx`` would be a way round the approval, so there is
    no such way: no attribute of this object leads to the store (its one function closes over it)."""

    __slots__ = ("propose",)

    def __init__(self, store: Any) -> None:
        def propose(ctx, kind, title, lines, payload, run=None, images=()):
            return store.propose(ctx, kind, title, lines, payload, run=run, images=images)

        object.__setattr__(self, "propose", propose)

    def __setattr__(self, name, value):
        raise AttributeError("ctx.proposals is read-only")


@dataclass
class Ctx:
    """What every tool is handed.  One per session; ``turn`` and ``bundle`` change with each turn of the operator."""

    settings: Any                       # settings.Settings
    session: str                        # the session's id (also its folder under runs/)
    workspace: Path                     # the work folder: 图片/, 寄样单/, 对图单/, outbox/ (tools read and write only here)
    proposals: Any = None               # ProposeOnly over proposals.Proposals (None in tests of read tools)
    known: set = field(default_factory=set)   # creators' platform ids seen so far in this session (a read's provenance)
    turn: int = 0
    log: Callable[[dict], None] = lambda event: None   # one line into the session's trajectory
    notify: Any = None                  # (text, files[, "info"]) -> None: a line for the operator (the WeChat door queues it; the terminal prints it)
    focus: str = ""                     # the chat (ref) a WeChat look was started for ("": not a look at one chat)
    scope: Any = None                   # (chat ref, "ours" | "ignore", why) -> the sentence for the model: ``chat_scope`` queues a mark (the WeChat door applies it later; the terminal prints it)
    by: str = ""                        # who runs this session: "look" (a look at one chat), "ships" (a look for a parcel), "operator" (his own session); "" = the terminal (the operator at the keyboard)
    focus_account: str = ""             # a look for a parcel: the creator's platform account the ERP gave (what the chats it proposes into are checked against)
    unlinked: Dict[str, str] = field(default_factory=dict)    # chats this run cut off a dossier (ref -> the creator's name): they cannot be marked ``ignore`` in the same run
    sales: Dict[str, float] = field(default_factory=dict)     # "dy:<account>" -> the sales figure ``site_tier_check`` read in this session (courier.py: ``dy_vip_min_sales``)
    waybills: tuple = ()  # ERP-verified parcels of this look only, never a tool argument
    hat_retry: Any = None  # watch only, queue a read-only photo recheck
    sample_drafts: dict = field(default_factory=dict)  # current turn, no receiver details
    new_friend: bool = False  # verified notice / linked event on this background turn
    friend_hold: str = ""
    friend_buyin: bool = False  # 仅当前私聊已核实的百应好友关联
    sample_selection: Any = None  # numbered map from the owner reply, this turn only
    sheet_revision: Any = None  # scoped to a single owner correction
    hat_scope: str = ""  # watch batch, supplied by the door
    pipeline: dict = field(default_factory=dict)  # trusted watch metadata; never a tool argument
    read_links: set = field(default_factory=set)  # links seen in this turn, never from a page
    read_tables: Dict[str, bytes] = field(default_factory=dict)  # delivered tables and their hashes
    input_versions: dict = field(default_factory=dict)  # trusted input references for this turn
    revises_send: tuple = ()  # original (bundle, n) from the operator's explicit edit, never from model args
    shared_uids: set = field(default_factory=set)  # current, exact dossier reads only
    cooperation_chat: str = ""  # current chat reads (including forwarded material), never an owner command
    exchange_reply: str = ""  # deterministic proposal awaiting normal WRITE checks
    exchange_filed: bool = False
    prior_samples: dict = field(default_factory=dict)  # current her_orders evidence by number, no addresses
    shared_request: str = ""  # this operator turn only, never a tool argument
    focus_request: str = field(default="", repr=False)  # 仅本轮目标聊天的对方原话，不能授权执行
    fresh_price_text: bool = False  # only a fresh, standalone owner text at the WeChat door
    price_questions: dict = field(default_factory=dict)  # buyers in the preceding operator turn
    price_reply: dict = field(default_factory=dict)  # owner statement for this turn only
    stock_scan: dict = field(default_factory=dict)  # latest owner inventory scan only
    critic: Dict[str, int] = field(default_factory=dict)      # "<turn>:<lineage>" -> the rework rounds the visual critic handed back (critic.py, P13)

    focus_name: str = ""  # observed chat label, a fallback for platform cards without a verified nickname
    screenshot_reads: set = field(default_factory=set)  # successfully read this turn
    screenshot_calls: int = 0
    screenshots: list = field(default_factory=list)  # private, outside workspace, discarded at turn end
    delegated: bool = False  # prompt/tool behaviour only, never proof of approval

    def __post_init__(self) -> None:
        store = self.proposals
        if store is not None and not isinstance(store, ProposeOnly):    # a full store is narrowed to its one call
            self.proposals = ProposeOnly(store)


@dataclass
class Tool:
    name: str                           # ^[a-z][a-z0-9_]*$, at most NAME_MAX
    about: str                          # what the model reads (Chinese, a few lines at most)
    schema: Dict[str, Any]              # JSON schema of the arguments: {"type": "object", "properties": {...}, "required": [...]}
    kind: str                           # READ | LOCAL | WRITE
    run: Callable[[Ctx, dict], ToolResult]
    parallel_safe: Optional[bool] = None  # READ: default True; read-only LOCAL tools opt in; WRITE: always False

    def __post_init__(self) -> None:
        if self.kind == WRITE:
            self.parallel_safe = False
        elif self.parallel_safe is None:
            self.parallel_safe = self.kind == READ
        else:
            self.parallel_safe = bool(self.parallel_safe)


class Registry:
    def __init__(self) -> None:
        self._tools: Dict[str, Tool] = {}

    def add(self, tool: Tool) -> Tool:
        name = tool.name
        if not name or len(name) > NAME_MAX or not name[0].isalpha() or not all(c.islower() or c.isdigit() or c == "_" for c in name):
            raise ValueError(f"bad tool name: {name!r}")
        if tool.kind not in KINDS:
            raise ValueError(f"bad tool kind: {tool.kind!r}")
        if name in self._tools:
            raise ValueError(f"tool defined twice: {name}")
        if not isinstance(tool.schema, dict) or tool.schema.get("type") != "object":
            raise ValueError(f"tool {name}: the schema must be an object schema")
        self._tools[name] = tool
        return tool

    def get(self, name: str) -> Optional[Tool]:
        return self._tools.get(name)

    def names(self) -> List[str]:
        return list(self._tools)

    def tools(self) -> List[Tool]:
        return list(self._tools.values())

    def call(self, ctx: Ctx, name: str, args: Any) -> ToolResult:
        """Run one tool for the model.  Never raises: a refusal or a failure is an answer the model reads."""
        tool = self._tools.get(name)
        if tool is None:
            return ToolResult(f"没有「{name}」这个工具。能用的：{'、'.join(self._tools)}", error=True, issue="missing")
        if not isinstance(args, dict):
            return ToolResult(f"「{name}」的参数要是一个对象。", error=True, issue="invalid")
        try:
            result = tool.run(ctx, args)
        except ToolError as e:
            return ToolResult(str(e), error=True, untrusted=e.untrusted)
        except Exception as e:   # a tool's own bug must not end the session
            ctx.log({"event": "tool_crash", "tool": name, "error": f"{type(e).__name__}: {e}"})
            return ToolResult(f"「{name}」出错了（{type(e).__name__}）。换个办法，或者告诉店主。", error=True, issue="crash")
        if not isinstance(result, ToolResult):
            return ToolResult(f"「{name}」没有给出结果。", error=True, issue="crash")
        return result
