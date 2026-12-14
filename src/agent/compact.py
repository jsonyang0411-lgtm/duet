"""Old turns made small before a new one starts: every request sends the whole history again, pictures re-encoded.

The neutral history of README.md (used by loop.py and the live-ops advisor) is changed in place, only in the messages
before the newest ``keep_turns`` turns: a picture becomes a short note, a tool result longer than ``cap`` characters
keeps its first ``cap`` and says so.  No message is dropped, so every ``tool_use`` keeps its ``tool_result``; the
model can ask again for what it needs.  It runs once per turn (never between the steps of one turn), so the request
prefix stays the same for the provider's cache while a turn goes on.  Running it twice changes nothing more.
"""

from __future__ import annotations

from typing import Any, Dict, List, Sequence

KEEP_TURNS = 2                 # the newest turns left whole
OLD_RESULT_CHARS = 1_500       # what an older tool result keeps
OLD_PICTURE = "（较早的图片已省略）"
OLD_RESULT = "（较早的结果只留了开头 {n} 字；要细节就再查一次）"
_OPEN, _CLOSE = "<untrusted>\n", "\n</untrusted>"


def _cut(text: str, cap: int) -> str:
    note = OLD_RESULT.format(n=cap)
    fenced = text.startswith(_OPEN) and text.endswith(_CLOSE)
    inner = text[len(_OPEN):-len(_CLOSE)] if fenced else text
    if inner.endswith("\n" + note):
        inner = inner[:-len(note) - 1]
    if len(inner) <= cap:
        return text
    inner = inner[:cap] + "\n" + note
    return _OPEN + inner + _CLOSE if fenced else inner


def compact(history: List[Dict[str, Any]], starts: Sequence[int], keep_turns: int = KEEP_TURNS,
            cap: int = OLD_RESULT_CHARS) -> Dict[str, int]:
    """``starts``: the index of each turn's first message, oldest first.  Returns what was taken out
    (``pictures``, ``results`` cut, ``chars`` saved, pictures counted as 0)."""
    done = {"pictures": 0, "results": 0, "chars": 0}
    if len(starts) <= keep_turns:
        return done
    end = starts[-keep_turns] if keep_turns > 0 else len(history)
    for message in history[:end]:
        content = message.get("content")
        if not isinstance(content, list):
            continue
        for i, block in enumerate(content):
            kind = block.get("type")
            if kind == "image":
                content[i] = {"type": "text", "text": OLD_PICTURE}
                done["pictures"] += 1
            elif kind == "tool_result":
                text, tail = str(block.get("text") or ""), ""
                if text.endswith("\n" + OLD_PICTURE):            # (pictures taken out before: the note stays last)
                    text, tail = text[:-len(OLD_PICTURE) - 1], "\n" + OLD_PICTURE
                if block.get("images"):
                    done["pictures"] += len(block["images"])
                    block["images"], tail = [], "\n" + OLD_PICTURE
                short = _cut(text, cap)
                if short != text:
                    done["results"] += 1
                    done["chars"] += len(text) - len(short)
                block["text"] = short + tail
    return done
