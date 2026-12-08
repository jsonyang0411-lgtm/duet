#!/usr/bin/env python3
"""店里电脑上的 Claude Code 跑每一条 Bash / PowerShell 命令之前先问这个钩子（workfolder/.claude/settings.json 的
PreToolUse 钩子；说明：同目录 README.md「权限」）。

它只做两件事，从不放行（不输出 allow：放不放行照权限设置的 allow / ask / deny）：
- 助手的写命令（create、create-again、settle、``doc fill … --write``），和带着 ``--yes-i-read-this`` 的任何一条：一律要人点
  「允许」（ask），哪怕有人在别的设置里把它写进了 allow；
- 不像「照抄的那一种」的助手命令（和别的命令连在一起、换了解释器的写法、换了脚本、不认识的子命令），
  碰机器人的配置、数据库、worker、平台命令行的命令，起解释器（python -c、node、powershell -c …）的命令：拒绝（deny）。

读 stdin 上的 JSON（``tool_name``、``tool_input.command``），在 stdout 上写一个 JSON 的决定（或者什么都不写）；
自己出了错也是拒绝（settings.json 还写了 ``onFailure: block``：起不来也挡住）。只用标准库，Python 3.9 也能跑。
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

TOOL = Path(__file__).resolve().with_name("assist.py")
SHELLS = ("Bash", "PowerShell")
READS = ("doctor", "orders", "order", "returns", "her-orders", "return-match", "find-creator", "chats", "chat", "plans",
         "card", "products", "sheet", "match", "cut", "preview", "preview-again", "template",
         "doc")  # (cut writes only pictures in 图片/)
WRITES = ("create", "create-again", "settle")
DOC = ("info", "read", "check-empty", "fill", "verify")                 # doc <these>; only `doc fill … --write` writes
INTERPRETERS = ("python", "python3", "py", "python.exe", "python3.exe", "py.exe")
# whatever touches the bot's own files, its worker, the platform CLIs, or stops a program (any case, anywhere)
NEVER = (".claude-relay", "claude_relay_home", "--config", "config.json", ".env", "prm.db", "assistant.json",
         "worker.py", ".mjs", "taskkill", "stop-process", "webot.exe", "schtasks", "assist_hook", ".token")
# a program that runs code given to it (at the start of a word: `python -c`, `node x.js`, `powershell -c` …)
RUNNERS = re.compile(r"(?:^|[\s;&|(`'\"/\\])(?:python[0-9.]*w?|py|pythonw|node|deno|bun|pwsh|powershell|bash|sh|zsh|"
                     r"cmd|wscript|cscript|mshta|rundll32|regsvr32|perl|ruby|php|java|javaw)(?:\.exe)?(?=$|[\s;&|)`'\"])",
                     re.IGNORECASE)
JOINS = re.compile(r"[;&|<>`$()\r\n%^]")


WAIT_MS = 600000                                       # a create given less than this may be stopped in the middle


def decide(name: str, command: str, tool_input: dict = None) -> tuple:
    """``(decision | None, reason)`` for one command: "deny", "ask", or None (the settings decide).  ``tool_input``
    (the Bash / PowerShell call: ``timeout``, ``run_in_background``): a write sent to the background, or given less
    than WAIT_MS, is refused (Claude Code would stop it, or not wait for it: review 2026-12-01 #1, #10)."""
    if name not in SHELLS:
        return None, ""
    text = str(command or "")
    tool_input = tool_input if isinstance(tool_input, dict) else {}
    low = text.casefold()
    for word in NEVER:
        if word in low:
            return "deny", f"店里助手的设置：不碰「{word}」（机器人的配置、数据库、worker、平台命令行）"
    if "assist.py" in low:
        decision, reason = tool_command(text)
        if decision == "ask" and tool_input.get("run_in_background"):
            return "deny", "店里助手的设置：建单、写表的命令不放到后台跑：去掉后台，原样再跑一次，等它出结果"
        limit = tool_input.get("timeout")
        if decision == "ask" and isinstance(limit, (int, float)) and not isinstance(limit, bool) and limit < WAIT_MS:
            return "deny", "店里助手的设置：建单、写表的命令不设时限（做到一半被停掉最糟）：不带 timeout，原样再跑一次"
        return decision, reason
    if RUNNERS.search(text):
        return "deny", "店里助手的设置：不起解释器（python、node、powershell、cmd、bash …）；助手命令照 CLAUDE.md 第 4 节原样抄"
    return None, ""


def same_file(given: str) -> bool:
    """``given`` (as typed: C:/…, C:\\…, /c/…) is this tool's assist.py."""
    def norm(path: str) -> str:
        path = path.strip().strip("'\"").replace("\\", "/")
        m = re.match(r"^/([a-zA-Z])/(.*)$", path)
        if m:
            path = f"{m.group(1)}:/{m.group(2)}"
        return path.casefold()
    return norm(given) == norm(str(TOOL))


def tool_command(text: str) -> tuple:
    """The assistant's own command: only the one form CLAUDE.md gives, ``python -X utf8 <this assist.py> <sub> …``,
    nothing joined to it; a write (or a confirmation flag) always asks a person."""
    if JOINS.search(text):
        return "deny", "店里助手的设置：助手命令一次只跑一条，不和别的命令连在一起（没有 ; & | > $ ( ) ` % ^）"
    words = [w.strip("'\"") for w in text.split()]
    if len(words) < 5 or words[0].replace("\\", "/").rsplit("/", 1)[-1].casefold() not in INTERPRETERS \
            or words[1] != "-X" or words[2].casefold() != "utf8" or not same_file(words[3]):
        return "deny", "店里助手的设置：助手命令照 CLAUDE.md 第 4 节原样抄（python -X utf8 C:/webot-win-worker/tools/assistant/assist.py <命令> …）"
    sub = words[4]
    if sub == "doc":
        if len(words) < 6 or words[5] not in DOC:
            return "deny", "店里助手的 doc 只有 " + "、".join(DOC)
        if any(w.casefold().startswith("--write") for w in words[6:]):
            if words[5] != "fill":
                return "deny", "店里助手的设置：只有 doc fill 能写"
            return "ask", ("这一条（doc fill --write）会写进机构的腾讯文档：店主看过演练的每一格、在页面上看过那几行、"
                           "亲口说了「写」才点「允许」")
    if sub in WRITES:
        return "ask", (f"这一条（{sub}）会在聚水潭里建单、或者记下建单的结果：店主看过预览、亲口说了「建」才点「允许」")
    if sub not in READS:
        return "deny", f"店里助手没有「{sub}」这个命令"
    if any(w.casefold().startswith("--yes") for w in words[5:]):
        return "ask", "这一条带着建单的确认（--yes-i-read-this）：店主看过、说了「建」才点「允许」"
    return None, ""


def main() -> int:
    try:
        data = json.loads(sys.stdin.read() or "{}")
        tool_input = data.get("tool_input") if isinstance(data.get("tool_input"), dict) else {}
        decision, reason = decide(str(data.get("tool_name") or ""), str(tool_input.get("command") or ""), tool_input)
    except Exception as e:                               # (fail closed)
        decision, reason = "deny", f"店里助手的检查出错了（{type(e).__name__}）：这条命令不跑"
    if decision:
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": decision,
                                                 "permissionDecisionReason": reason}}, ensure_ascii=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
