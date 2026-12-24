"""Rebuild a comparison sheet from its original numbered photographs."""
from __future__ import annotations

import re
from pathlib import Path

from . import picks, sheetseen
from .base import ToolError

_NUM = r"(?:[0-9]{1,2}|[零一二三四五六七八九十两]{1,3})"
_NUMBER = re.compile(rf"第\s*({_NUM}(?:\s*[、，,和及]\s*第?{_NUM})*)\s*(?:顶|张|个|款|点|号|行)")
_CHANGE = re.compile(r"换款|重新对图|换一款|换个款|改款|备选|错了|不对|认错|换成|改成|重选|换一下|换掉|换一个|对不上")


def _number(word):
    if word.isdecimal():
        return str(int(word))
    digits = "零一二三四五六七八九"
    word = word.replace("两", "二")
    for n in range(1, picks.PICTURES_MAX + 1):
        tens, ones = divmod(n, 10)
        prefix = (digits[tens] if tens > 1 else "") + "十" if tens else ""
        if word == prefix + (digits[ones] if ones else ""):
            return str(n)
    return "0"


def select(state, text, window, now):
    if not _CHANGE.search(text):
        return None
    nums = {_number(s) for group in _NUMBER.findall(text) for s in re.findall(_NUM, group)}
    if not nums and not re.search("换款|重新对图|换一款|换个款|改款", text):
        return None
    entries = [e for e in picks.live(state, window, now, include_done=True) if e["kind"] == "sample"]
    if not entries:
        return None
    specific = re.search(r"对图单\s*#?([0-9a-f]{4,12})(?![0-9a-f])", text)
    if specific:
        entries = [e for e in entries if e["id"].startswith(specific[1])]
    if len(entries) != 1:
        options = "、".join("对图单 " + e["id"] for e in entries)
        raise ToolError("请指定要改的对图单，再说第几顶换款。" + options)
    entry = entries[0]
    m = entry["map"]
    if not nums <= set(m["pictures"]):
        raise ToolError("原单里没有这个编号，请核对后再换款。")
    return dict(entry=entry, nums=nums or set(m["pictures"]), explicit=bool(nums))


def photos(revision, workspace):
    root = Path(workspace).resolve()
    m = revision["entry"]["map"]
    result = {}
    for i in range(1, len(m["pictures"]) + 1):
        n = str(i)
        try:
            path = (root / m["pictures"][n]).resolve(strict=True)
            path.relative_to(root / "图片")
            rel = path.relative_to(root).as_posix()
            if rel in result or sheetseen.file_sha(path) != m["shas"][n]:
                raise ValueError()
        except (ValueError, OSError, KeyError, RuntimeError):
            raise ToolError(f"第 {n} 顶的高清原图缺失或已变化，请找回原图再换款。") from None
        result[rel] = n
    return result


def hint(revision, workspace):
    m = revision["entry"]["map"]
    rows = []
    for path, n in photos(revision, workspace).items():
        if n in revision["nums"]:
            candidates = " ".join(f"{k}={v['code']}" for k, v in picks.letters_of(m, n).items())
            rows.append(f"第{n}顶 {path} {candidates}")
    if m.get("mode") == "all":
        return ("\n【整单多色换款】compare_sheet 用 mode=all。只传下面要改的原图，每张列齐改后所需全部款色，"
                "不混备选，不重裁。程序按原编号补齐其余图片。\n" + "\n".join(rows))
    return ("\n【换款】只用下面原图核对，禁止重新裁切或用小图。compare_sheet 只传要改的原图和新候选，"
            "程序会按原编号补齐未改项。说备选时按原单字母核对。不确定就保留待核对。\n" + "\n".join(rows))


def rebuild(revision, workspace, pairs):
    m = revision["entry"]["map"]
    sources = photos(revision, workspace)
    updates = {}
    for pair in pairs:
        path, _, code = pair.rpartition("=")
        if sources.get(path) not in revision["nums"]:
            raise ToolError("换款只接受原单指定编号的高清原图，请按换款提示里的路径重试。")
        updates.setdefault(path, []).append(code)
    if revision["explicit"] and {sources[path] for path in updates} != revision["nums"]:
        raise ToolError("请一次提供所有指定编号的高清原图和新候选，不漏改。")
    result, hashes, sent = [], [], set()
    for path, n in sources.items():
        choices = picks.letters_of(m, n).values()
        sent.update(v["code"] for v in choices if v.get("sent"))
        codes = updates.get(path) or [v["code"] for v in choices]
        if not codes:
            raise ToolError("原单候选不完整，暂停换款。")
        result.extend(f"{path}={c}" for c in codes)
        hashes.append(m["shas"][n])
    if len(result) > picks.PICTURES_MAX:
        raise ToolError("合并后超过单张对图单容量，请减少备选。")
    priority = [arg for code in sorted(sent) for arg in ("--priority", code)]
    return ["sheet", *result, "--originals", ",".join(hashes), *priority]
