"""The talk door of the agent: ``python -X utf8 -m src.agent [--config PATH] [--check] [--once TEXT]``.

No argument: a terminal conversation, one operator turn per message (a paste of several lines is one message); input that
is not a terminal (a pipe, a file) is read whole as ONE message.  ``--once TEXT``: one turn, the answer on stdout,
exit code 1 when the model or the settings failed, 2 when an approval (「执行 N」) left an item ``unknown`` or ``failed``.  ``--check``: what would be used (no network, no key shown).
"""

from __future__ import annotations

import argparse
import importlib
import os
import sys
import time
from pathlib import Path
from typing import Any, List, Optional, Tuple
from urllib.parse import urlparse

from . import settings as settings_mod
from .base import KINDS, clean_terminal
from .llm import Client, ModelError
from .loop import CORE_FILE, Session
from .tools import all_tools

KIND_NAMES = {"read": "只读", "local": "本地", "write": "提议（要运营执行才算数）"}


def _utf8() -> None:
    """A Windows console is not UTF-8 by itself."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError, OSError):
            pass


def _proposals_module() -> Any:
    """src/agent/proposals.py, or None while it is not built: only a missing module of that very name is swallowed."""
    name = f"{__package__}.proposals"
    try:
        return importlib.import_module(name)
    except ModuleNotFoundError as e:
        if e.name == name:
            return None
        raise


def _cards(folder: Path) -> List[str]:
    try:
        return sorted(p.name for p in Path(folder).glob("*.md"))
    except OSError:
        return []


def check(settings: Any, registry: Any) -> int:
    p = settings.provider
    parsed = urlparse(p["base_url"])
    host = (parsed.hostname or "?") + (f":{parsed.port}" if parsed.port else "")
    problems: List[str] = []
    path = str(p.get("key_file") or "")
    ok = False
    if not path:
        key = "没有写（config.json 的 agent.provider.key_file）"
    else:
        try:
            with open(os.path.expanduser(path), "r", encoding="utf-8-sig") as f:
                ok = bool(f.readline().strip())   # (only whether there is a first line; never shown)
            key = ("有，读得了" if ok else "是空的") + f"（{path}）"
        except FileNotFoundError:
            key = f"找不到（{path}）"
        except (OSError, UnicodeDecodeError):
            key = f"读不了（{path}）"
    if not ok:
        problems.append("密钥文件：" + key)
    print(f"协议：{p['protocol']}\n地址：{host}\n模型：{p['model']}\n密钥文件：{key}")
    print(f"模型输出上限 max_tokens={p.get('max_tokens', 16000)}（含思考）。请按服务端输出上限设置，"
          "支持 32k 以上可用 32000，8k / 16k 模型请勿超限。空白截断仅降档重试一次。")
    tools = registry.tools()
    print(f"工具（{len(tools)} 个）：" + ("" if tools else "还没有（工具模块没做出来）"))
    for kind in KINDS:
        names = [t.name for t in tools if t.kind == kind]
        if names:
            print(f"  {KIND_NAMES[kind]}：{'、'.join(names)}")
    print(f"工作文件夹：{settings.workspace}")
    local, repo = _cards(settings.local_playbook), _cards(settings_mod.PLAYBOOK_DIR)
    print(f"手册卡片：本机 {'、'.join(local) or '没有'}；仓库 {'、'.join(repo) or '没有'}")
    if CORE_FILE not in local + repo:
        print(f"（没有 {CORE_FILE}，会用内置的短版）")
    print(f"确认卡：{'有' if _proposals_module() else '还没做出来，提议类的事现在办不了'}")
    for line in problems:
        print("问题：" + line)
    return 1 if problems else 0


def setup(config: Optional[str] = None) -> Tuple[Any, Any]:
    """``(settings, registry)`` of this machine: the settings loaded, the folders made, every tool registered.  The talk
    door and the WeChat door (``watch.py``) start from the same."""
    settings = settings_mod.load(Path(config) if config else None)
    settings_mod.prepare(settings)
    return settings, all_tools(settings)


PASTE_WAIT_SEC = 0.05          # how long after a line the terminal is asked whether more of a paste is already there


def more_waiting(timeout: float = PASTE_WAIT_SEC) -> bool:
    """Is more input ALREADY waiting on the terminal (the rest of a paste)?  POSIX: ``select`` on stdin; Windows:
    ``msvcrt.kbhit()``.  False when it cannot be asked (stdin is no terminal, a closed stream: the tests')."""
    try:
        if os.name == "nt":
            import msvcrt
            end = time.monotonic() + timeout
            while True:
                if msvcrt.kbhit():
                    return True
                if time.monotonic() >= end:
                    return False
                time.sleep(0.005)
        import select
        return bool(select.select([sys.stdin], [], [], timeout)[0])
    except (OSError, ValueError, ImportError, TypeError, AttributeError):
        return False


def _read() -> str:
    """One operator message.  A line ending with a backslash goes on with the next line.  And lines that are ALREADY
    waiting when a line has been read (a paste of several lines, say a chat message copied from WeChat) belong to the same
    message: they are joined with newlines and go to the model as ONE message, never as separate lines of which one could
    be 「执行 1」 (a message of several lines is never an approval)."""
    lines, prompt = [], "你> "
    while True:
        try:
            line = input(prompt)
        except EOFError:
            if lines:                      # (a paste that ends without its newline, then the end of input)
                return "\n".join(lines)
            raise
        if line.endswith("\\"):
            lines.append(line[:-1])
            prompt = "…  "
            continue
        lines.append(line)
        if more_waiting():
            prompt = ""
            continue
        if len(lines) > 1:
            print(f"（收到 {len(lines)} 行，当成一条消息；里面写的「执行 N」不算批准）")
        return "\n".join(lines)


def _left_uncertain(session: Session) -> bool:
    return any(state in ("unknown", "failed") for state in getattr(getattr(session, "last_handled", None), "states", ()) or ())


def repl(session: Session) -> int:
    print("开始吧。一行末尾加 \\ 可以接着写下一行；输入 /exit 结束；一轮没跑完时按 Ctrl+C 取消这一轮。")
    while True:
        try:
            text = _read()
        except EOFError:
            return 0
        except KeyboardInterrupt:
            print()
            continue
        if text.strip() == "/exit":
            return 0
        if not text.strip():
            continue
        try:
            print(session.turn(text))
        except KeyboardInterrupt:
            print("\n（这一轮取消了）")
        except ModelError as e:
            print(clean_terminal(f"没有答上来：{e.text}"))
        except Exception as e:   # the trajectory has the detail
            print(f"出错了（{type(e).__name__}），这一轮没有做完。记录在 {session.steps_file}")


def main(argv: Optional[List[str]] = None) -> int:
    _utf8()
    ap = argparse.ArgumentParser(prog="python -X utf8 -m src.agent", description="店里的助手（对话）")
    ap.add_argument("--config", help="config.json 的路径（默认 <home>/config.json）")
    ap.add_argument("--check", action="store_true", help="只看会用什么设置，不联网")
    ap.add_argument("--once", metavar="TEXT", help="只问一句，打印答案就退出")
    args = ap.parse_args(argv)
    try:
        settings, registry = setup(args.config)
    except settings_mod.SettingsError as e:
        print(str(e), file=sys.stderr)
        return 1
    except Exception as e:
        print(f"装不起来：{type(e).__name__}: {e}", file=sys.stderr)
        return 1
    if args.check:
        return check(settings, registry)
    try:
        module = _proposals_module()
        session = Session(settings, registry, Client(settings), module.Proposals(settings) if module else None,
                          say=(lambda s: print(s, file=sys.stderr)) if args.once is not None else print)
    except Exception as e:
        print(f"装不起来：{type(e).__name__}: {e}", file=sys.stderr)
        return 1
    if args.once is not None:
        return _one_turn(session, args.once)
    if not sys.stdin.isatty():
        return _piped(session)
    return repl(session)


def _one_turn(session: Session, text: str) -> int:
    """One turn, the answer on stdout; 1 when the model or the run failed, 2 when an approval left an item unknown or failed."""
    try:
        print(session.turn(text))
        if _left_uncertain(session):                 # an approval that left an item unknown or failed: a script must see it
            return 2
    except ModelError as e:
        print(clean_terminal(f"没有答上来：{e.text}"), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("取消了", file=sys.stderr)
        return 1
    except Exception as e:
        print(f"出错了（{type(e).__name__}），记录在 {session.steps_file}", file=sys.stderr)
        return 1
    return 0


def _piped(session: Session) -> int:
    """Input that is not a terminal (a pipe, a file): ALL of it is ONE message, one turn, then the end.  (Read line by line it
    would be as many operator turns as lines: a pasted chat message with a line 「执行 1」 would be an approval.  ``--once``
    is for a single line given as an argument.)"""
    text = sys.stdin.read().strip("\n")
    if not text.strip() or text.strip() == "/exit":
        return 0
    return _one_turn(session, text)


if __name__ == "__main__":
    sys.exit(main())
