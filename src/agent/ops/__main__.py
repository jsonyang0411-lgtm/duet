"""``python -X utf8 -m src.agent.ops [--config PATH] (--token | --new-token | --status)``: the approval console's key, on this
machine only.

* ``--token``: print the console's token (made the first time) and its address: type it on the login page.
* ``--new-token``: a new token and a new signing secret: every login and every one-time link ends (restart the door to use it).
* ``--status``: whether the console is switched on, where, and in which mode.

The console itself runs inside the WeChat door (``python -X utf8 -m src.agent.watch``) when ``agent.ops_console.enabled``.
"""

from __future__ import annotations

import argparse
import sys
from typing import List, Optional

from .. import settings as settings_mod
from .auth import Auth


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(prog="python -X utf8 -m src.agent.ops", description="审批工作台的口令（只在这台电脑上用）")
    ap.add_argument("--config", help="config.json 的路径（默认 <home>/config.json）")
    what = ap.add_mutually_exclusive_group(required=True)
    what.add_argument("--token", action="store_true", help="打印工作台口令和地址")
    what.add_argument("--new-token", action="store_true", help="换一个新口令（所有已登录的都要重新登录）")
    what.add_argument("--status", action="store_true", help="看工作台开没开、开在哪、什么模式")
    args = ap.parse_args(argv)
    try:
        settings = settings_mod.load(args.config)
    except settings_mod.SettingsError as e:
        print(str(e), file=sys.stderr)
        return 1
    cfg = settings_mod.ops_console_of(settings)
    host = cfg["host"]
    url = cfg["public_url"] or f"http://{'[' + host + ']' if ':' in host else host}:{cfg['port']}/ops/"
    if args.status:
        state = "开" if cfg["enabled"] else "关（config.json 的 agent.ops_console.enabled）"
        print(f"工作台：{state}\n地址：{url}\n模式：{cfg['mode']}")
        return 0
    settings_mod.prepare(settings)
    auth = Auth(settings.agent_home)
    token = auth.rotate() if args.new_token else auth.token()
    print(f"{'新的' if args.new_token else ''}工作台口令：{token}\n地址：{url}" + ("" if cfg["enabled"] else "\n（工作台现在是关的：agent.ops_console.enabled）")
          + ("\n换了口令以后要重启助手，旧的登录全部失效。" if args.new_token else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
