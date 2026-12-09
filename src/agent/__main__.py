"""The talk door of the agent: ``python -X utf8 -m src.agent [--config PATH] [--check] [--once TEXT]``.

No argument: a terminal conversation, one operator turn per line.  ``--once TEXT``: one turn, the answer on stdout,
exit code 1 when the model or the settings failed.  ``--check``: what would be used (no network, no key shown).
"""

from __future__ import annotations

import argparse
import importlib
import os
import sys
from pathlib import Path
from typing import Any, List, Optional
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


def _read() -> str:
    """One operator message: a line ending with a backslash goes on with the next line."""
    lines, prompt = [], "你> "
    while True:
        line = input(prompt)
        if not line.endswith("\\"):
            return "\n".join(lines + [line])
        lines.append(line[:-1])
        prompt = "…  "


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
        settings = settings_mod.load(Path(args.config) if args.config else None)
        settings_mod.prepare(settings)
        registry = all_tools(settings)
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
    if args.once is None:
        return repl(session)
    try:
        print(session.turn(args.once))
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


if __name__ == "__main__":
    sys.exit(main())
