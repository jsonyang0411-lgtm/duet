"""A fresh owner's no-account statement scopes one XHS request, never a permanent exemption."""
from __future__ import annotations

import json
import re

from . import dossier

LABELS = {"dy": "抖音", "wx": "视频号"}
_PLATFORM = r"(?:抖音|视频号|微信小店)"
_NONE = r"(?:都|均|也)?(?:没有|没开通|没注册|没开|无|没)"
_ACCOUNT = r"(?:(?:带货)?(?:账号|帐号|号))?"
_PAIR = rf"{_PLATFORM}{_ACCOUNT}(?:[、和跟及与,]?{_PLATFORM}{_ACCOUNT})?"
_CLAUSE = rf"(?:{_PLATFORM}{_NONE}{_ACCOUNT}|{_NONE}{_PLATFORM}{_ACCOUNT})"


def _statement(text):
    # Match the entire standalone message, not a quote, a question, "查不到" or "跳过核价".
    if not text or len(text) > 100 or "\n" in text or "\r" in text:
        return "", []
    text = dossier.akey(text).replace(" ", "").rstrip("。!")
    match = re.fullmatch(r"(?:确认)?(?:小红书号:?([a-z0-9_.-]{4,40}),?|他|她|这位买手|这个达人)?"
                         rf"(?:{_PAIR}{_NONE}{_ACCOUNT}|{_NONE}{_PAIR}|"
                         rf"{_CLAUSE}[,、]?{_CLAUSE})", text)
    if not match:
        return "", []
    absent = {"dy" if p == "抖音" else "wx" for p in re.findall(_PLATFORM, text)}
    return match[1] or "", sorted(absent)


def _key(action):
    # Do not let an answer about one plan become permission to reprice other items.
    return json.dumps(action, sort_keys=True, ensure_ascii=False)


def begin(ctx, text):
    """Only an immediately preceding, unambiguous question can resolve a pronoun."""
    prior, ctx.price_questions = ctx.price_questions, {}
    ctx.price_reply = {}
    if ctx.by not in ("", "operator"):
        return
    named, absent = _statement(text)
    if not absent:
        return
    matches = [(key, q) for key, q in prior.items() if not named or q["account"] == named]
    if named and not matches:
        # With no history, only an explicit, full XHS account can bind the first request.
        ctx.price_reply = dict(scope=dict(account=named, absent=absent), turn=ctx.turn)
    elif len(matches) == 1:
        key, question = matches[0]
        scope = question["scope"]
        if question["turn"] != ctx.turn - 1 or not scope or not set(absent) <= set(scope["unrecorded"]):
            return
        confirmed = sorted(set(absent) | set(scope["absent"]))
        bound = dict(account=scope["account"], creator=scope["creator"], absent=confirmed)
        ctx.price_reply = dict(scope=bound, turn=ctx.turn, key=key)


def remember(ctx, action, question):
    if ctx.by in ("", "operator"):
        ctx.price_questions[_key(action)] = dict(
            turn=ctx.turn, scope=question, account=dossier.akey(action.get("creator_platform_id")))


def for_action(ctx, action):
    reply = ctx.price_reply
    if ctx.by not in ("", "operator") or reply.get("turn") != ctx.turn:
        return None
    if reply["scope"]["account"] == dossier.akey(action.get("creator_platform_id")):
        key = _key(action)
        if reply.setdefault("key", key) == key:
            return reply["scope"]
    return None
