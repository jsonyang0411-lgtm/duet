#!/usr/bin/env python3
"""``live_ai`` 参谋的 PreToolUse 沙箱钩子（设计：docs/live-ops-design.md 2.3）。

白名单制：每次工具调用都给出明确的 allow / deny，不认识的工具、判断不了的情况、钩子自己出错，一律 deny
（settings 里同时写 ``onFailure: block``）。

- Read / Grep / Glob：只能在投放工作区（``LIVE_OPS_WORKSPACE``）和本任务附件目录（``LIVE_OPS_JOB_DIR``，
  形如 ``…/inbox/job-<id>``）里；
- Edit / Write：只能改工作区的 ``handbook.md`` 和 ``sessions/`` 下的 ``.md`` 笔记；
- Bash / PowerShell：只放行 ``python -X utf8 <同目录的 qc_engine.py> doctor|snapshot|prepare|ledger …`` 这一种，
  参数也是白名单；``commit``、``--execute``、``--limits``、``--workspace`` 永远过不去；
- 其余工具（WebFetch、WebSearch、Agent …）全部 deny。

读 stdin 的 JSON（``tool_name``、``tool_input``、``cwd``），在 stdout 写一个 JSON 决定。只用标准库。
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().with_name("qc_engine.py")
READ_TOOLS = ("Read", "Grep", "Glob")
WRITE_TOOLS = ("Edit", "Write")
SHELL_TOOLS = ("Bash", "PowerShell")
SUBCOMMANDS = {                                    # 子命令 → 允许出现的参数名；没有 commit
    "doctor": (),
    "ledger": (),
    "snapshot": ("--fresh", "--png", "--plan-id"),
    "prepare": ("--action", "--params", "--requester", "--source"),
}
INTERPRETERS = ("python", "python3", "py", "python.exe", "python3.exe", "py.exe")
NEVER = (".claude-relay", ".env", "prm.db", "webot", "deepseek.key", "token", "dy.mjs", "--execute", "commit",
         "taskkill", "schtasks", "qc_hook", "limits.json")
JOINS = re.compile(r"[;&|<>$()`%^\r\n\\]")           # 连接符、替换、转义（路径一律用正斜杠）
JOB_DIR = re.compile(r"[/\\]inbox[/\\]job-\d+[/\\]?$")


class Deny(Exception):
    pass


def _oscompat():
    path = Path(__file__).resolve().parents[2] / "src" / "prm" / "oscompat.py"
    spec = importlib.util.spec_from_file_location("webot_oscompat_hook", str(path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _key(path: str) -> str:
    return os.path.normcase(path).replace("\\", "/").rstrip("/").casefold()


def _under(path: str, root: str) -> bool:
    return _key(path) == _key(root) or _key(path).startswith(_key(root) + "/")


def locate(given, roots: list, cwd: str, is_link=None) -> tuple:
    """``given`` 落在哪个根目录里：``(根, 相对路径)``（正斜杠、小写）；哪个都不在、或路径写法可疑，抛 ``Deny``。"""
    if not isinstance(given, str) or not given.strip() or "\0" in given:
        raise Deny("路径为空或不合法")
    text = given.strip().replace("\\", "/")
    if text.startswith("//") or text.startswith("~"):
        raise Deny("不接受网络路径、设备路径和 ~ 开头的路径")
    rest = text[2:] if re.match(r"^[a-zA-Z]:", text) else text
    if ":" in rest:
        raise Deny("路径里不能有冒号（备用数据流）")
    for part in rest.split("/"):
        if re.search(r"~\d", part):
            raise Deny("不接受 8.3 短文件名")
        if part not in (".", "..") and part != part.rstrip(". "):
            raise Deny("路径段不能以点或空格结尾")
    if not os.path.isabs(text):
        if not cwd:
            raise Deny("相对路径没有可依据的当前目录")
        text = os.path.join(cwd, text)
    path = os.path.normpath(text)                                  # 先把 .. 折叠掉再比
    is_link = is_link or _oscompat().is_link
    for root in roots:
        root = os.path.normpath(root)
        if not _under(path, root):
            continue
        step = root                                                # 根以下每一级都不能是链接 / 目录联接
        for part in Path(os.path.relpath(path, root)).parts:
            if part == ".":
                continue
            step = os.path.join(step, part)
            if is_link(step):
                raise Deny("路径经过链接或目录联接")
        real, real_root = os.path.realpath(path), os.path.realpath(root)
        if not _under(real, real_root):
            raise Deny("路径实际指向工作区外")
        relative = "" if _key(real) == _key(real_root) else _key(real)[len(_key(real_root)) + 1:]
        return root, relative
    raise Deny("路径不在投放工作区内")


def roots_from(environ) -> tuple:
    """``(工作区, [可读的根目录])``；没配工作区就什么都不放行。"""
    workspace = (environ.get("LIVE_OPS_WORKSPACE") or "").strip()
    if not workspace or not os.path.isabs(workspace):
        raise Deny("没有配置投放工作区（LIVE_OPS_WORKSPACE）")
    roots = [workspace]
    job = (environ.get("LIVE_OPS_JOB_DIR") or "").strip()
    if job and os.path.isabs(job) and JOB_DIR.search(job):
        roots.append(job)
    return workspace, roots


def check_read(name: str, tool_input: dict, roots: list, cwd: str) -> None:
    if name == "Read":
        locate(tool_input.get("file_path"), roots, cwd)
        return
    locate(tool_input.get("path") or cwd, roots, cwd)
    pattern = str(tool_input.get("pattern" if name == "Glob" else "glob") or "").replace("\\", "/")
    if ".." in pattern or pattern.startswith(("/", "~")) or re.match(r"^[a-zA-Z]:", pattern):
        raise Deny("匹配模式不能带 ..、~ 或绝对路径")


def check_write(tool_input: dict, workspace: str, cwd: str) -> None:
    _, relative = locate(tool_input.get("file_path"), [workspace], cwd)
    if relative == "handbook.md" or re.fullmatch(r"sessions/[^/]+\.md", relative):
        return
    raise Deny("只能改 handbook.md 和 sessions/ 下的 .md 笔记")


def _same_file(given: str, target: Path) -> bool:
    return _key(os.path.normpath(given)) == _key(str(target))


def check_shell(command, roots: list, cwd: str, engine: Path = ENGINE) -> None:
    text = str(command or "")
    if JOINS.search(text):
        raise Deny("命令里不能有连接符、重定向、变量、括号或反斜杠（; & | < > $ ( ) ` % ^ \\），一次只跑一条")
    raw = text.split()
    words = [w.replace('"', "").replace("'", "") for w in raw]     # 去掉全部引号再看：拼接出来的参数名也躲不掉
    # 引擎自己的路径（逐字比对过的那一个词）不参加关键词检查：它就装在 webot 的目录里
    checked = words[:3] + words[4:] if len(words) > 3 and _same_file(words[3], engine) else words
    low = " ".join(checked).casefold()
    for word in NEVER:
        if word in low:
            raise Deny(f"不碰「{word}」")
    if len(words) < 5 or words[0].casefold() not in INTERPRETERS or words[1] != "-X" or words[2].casefold() != "utf8" \
            or not _same_file(words[3], engine):
        raise Deny(f"只放行这一种写法：python -X utf8 {str(engine).replace(chr(92), '/')} <子命令> …")
    sub = words[4]
    if sub not in SUBCOMMANDS:
        raise Deny(f"参谋不能用「{sub}」这个子命令")
    workspace = roots[0]
    source = None
    index = 5
    while index < len(words):
        word = words[index]
        index += 1
        if not word.startswith("-"):
            continue
        flag, _, value = word.partition("=")
        if flag not in SUBCOMMANDS[sub]:
            raise Deny(f"「{sub}」不能带参数 {flag}")
        if "=" not in word and flag != "--fresh":
            if index >= len(words):
                raise Deny(f"{flag} 缺值")
            value, quoted = words[index], raw[index] != words[index]
            index += 1
        else:
            quoted = raw[index - 1] != word
        if flag == "--png":
            if quoted:
                raise Deny("--png 的路径不加引号")
            _, relative = locate(value, [workspace], cwd)
            if not re.fullmatch(r"reports/[^/]+\.png", relative):
                raise Deny("--png 只能写到工作区 reports/ 下的 .png")
        if flag == "--params" and value.startswith("@"):
            if quoted:
                raise Deny("--params @文件 的路径不加引号")
            locate(value[1:], roots, cwd)
        if flag == "--source":
            source = value
    if sub == "prepare" and source != "ai":
        raise Deny("参谋出单必须带 --source ai")


def decide(name: str, tool_input: dict, cwd: str = "", environ=None) -> tuple:
    """``("allow" | "deny", 原因)``。"""
    try:
        workspace, roots = roots_from(os.environ if environ is None else environ)
        tool_input = tool_input if isinstance(tool_input, dict) else {}
        if name in READ_TOOLS:
            check_read(name, tool_input, roots, cwd)
        elif name in WRITE_TOOLS:
            check_write(tool_input, workspace, cwd)
        elif name in SHELL_TOOLS:
            check_shell(tool_input.get("command"), roots, cwd)
        else:
            raise Deny(f"投放参谋不能用 {name or '这个'} 工具")
        return "allow", ""
    except Deny as e:
        return "deny", f"投放沙箱：{e}"
    except Exception as e:                                         # 判断不了就不放行
        return "deny", f"投放沙箱检查出错（{type(e).__name__}）：不放行"


def main() -> int:
    try:
        data = json.loads(sys.stdin.read() or "{}")
        decision, reason = decide(str(data.get("tool_name") or ""), data.get("tool_input"), str(data.get("cwd") or ""))
    except Exception as e:
        decision, reason = "deny", f"投放沙箱检查出错（{type(e).__name__}）：不放行"
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": decision,
                                             "permissionDecisionReason": reason}}, ensure_ascii=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
