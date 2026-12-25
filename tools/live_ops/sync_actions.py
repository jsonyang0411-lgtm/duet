"""Mac 独立同步 CLI 凭据到 Windows。只传本机新产生且字段通过校验的投放记录。"""
import argparse
import hashlib
import json
import os
import plistlib
import re
import subprocess
import sys
import time
from pathlib import Path

from src.live_ops import recap_journal as journal
from src.live_ops.recap_archive import _publish

REMOTE = r'cd /d C:\webot && .venv\Scripts\python.exe -B -X utf8 -m tools.live_ops.sync_actions --receive'
BATCH_SIZE = 64
INVALID = (ValueError, TypeError, AttributeError, KeyError, OverflowError, OSError)


def receive(data):
    """只确认成功落盘或内容完全一致的记录，不改写原件和首次可见时间。"""
    lines = data.splitlines()
    accepted = []
    for raw in lines:
        try:
            row = json.loads(raw)
            path = journal.journal_dir() / journal.check_event(row)
            record = dict(row, received=time.time_ns() // 1000000)
            try:
                _publish(path, json.dumps(record, ensure_ascii=False).encode(), exclusive=True)
            except FileExistsError:
                original = json.loads(path.read_text(encoding="utf-8"))
                original.pop("received", None)
                if original != row:
                    raise ValueError("相同编号的记录内容不同")
        except INVALID:
            if len(lines) == 1:
                raise
            continue
        accepted.append(hashlib.sha256(raw).hexdigest())
    digest = hashlib.sha256(data).hexdigest()
    if len(accepted) == len(lines):
        return digest
    return json.dumps({"batch": digest, "accepted": accepted})


def _send_batch(target, batch, ack):
    data = b"\n".join(batch.values()) + b"\n"
    result = subprocess.run(["ssh", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes",
                             "-oForwardAgent=no", "-oClearAllForwardings=yes", "-oConnectTimeout=6",
                             target, REMOTE], input=data, capture_output=True, check=True, timeout=25)
    reply = result.stdout.strip()
    digest = hashlib.sha256(data).hexdigest()
    confirmed = list(batch)
    if reply != digest.encode():
        # 部分回执同时绑定整批与每行原文，不能采信对端传来的文件名。
        receipt = json.loads(reply)
        accepted = receipt.get("accepted") if isinstance(receipt, dict) else None
        by_digest = {hashlib.sha256(raw).hexdigest(): name for name, raw in batch.items()}
        if (not isinstance(accepted, list) or receipt.get("batch") != digest
                or not all(isinstance(item, str) and item in by_digest for item in accepted)
                or len(set(accepted)) != len(accepted)):
            raise ValueError("未收到匹配的同步回执")
        confirmed = [by_digest[item] for item in accepted]
    if confirmed:
        with os.fdopen(os.open(ack, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600), "a", encoding="ascii") as out:
            out.writelines(name + "\n" for name in confirmed)
    return len(confirmed)


def send(target):
    if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", target):
        raise ValueError("无效 SSH 目标")
    root = journal.journal_dir()
    ack = root / ("sent-" + hashlib.sha256(target.encode()).hexdigest()[:16] + ".txt")
    sent = set(ack.read_text(encoding="ascii").splitlines()) if ack.exists() else set()
    pending, invalid, total, confirmed = {}, 0, 0, 0
    for path in sorted(root.glob("20??-??-??/*.json")):
        if path.name in sent:
            continue
        try:
            row = json.loads(path.read_text(encoding="utf-8"))
            if "received" in row:
                continue
            if root / journal.check_event(row) != path:
                raise ValueError("凭据路径异常")
            pending[path.name] = json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode()
        except INVALID:
            invalid += 1
            continue
        total += 1
        if len(pending) >= BATCH_SIZE:
            confirmed += _send_batch(target, pending, ack)
            pending.clear()
    if pending:
        confirmed += _send_batch(target, pending, ack)
    if confirmed != total:
        raise ValueError(f"{total - confirmed} 条同步记录未确认")
    if invalid:
        raise ValueError(f"跳过 {invalid} 条无效记录")
    return confirmed


def agent(target):
    """生成供 launchd 加载的用户任务，调度和网络均与投放进程隔离。"""
    return {"Label": "local.liveops.actions", "RunAtLoad": True, "StartInterval": 30,
            "WorkingDirectory": str(Path(__file__).resolve().parents[2]),
            "ProgramArguments": [sys.executable, "-m", "tools.live_ops.sync_actions", "--target", target],
            "StandardErrorPath": str(Path.home() / "Library/Logs/LiveOps同步.log")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", help="Windows SSH 别名或用户名@主机，默认读取本机 LiveOps 监控配置")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--receive", action="store_true", help="Windows 从标准输入接收记录")
    mode.add_argument("--plist", action="store_true", help="输出 Mac 用户任务配置")
    args = parser.parse_args()
    try:
        if args.receive:
            print(receive(sys.stdin.buffer.read()))
            return
        config = Path.home() / "Applications/LiveOps 监控.app/Contents/Info.plist"
        target = args.target or os.environ.get("LIVEOPS_SSH_TARGET")
        if not target and config.is_file():
            target = plistlib.loads(config.read_bytes()).get("LiveOpsSSHTarget")
        if not target:
            parser.error("需指定 --target 对应的 Windows SSH 目标")
        if args.plist:
            sys.stdout.buffer.write(plistlib.dumps(agent(target)))
        else:
            print(f"已同步 {send(target)} 份记录")
    except (*INVALID, subprocess.SubprocessError) as exc:
        print(f"复盘记录同步未完成，已保留原始记录（{type(exc).__name__}）", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
