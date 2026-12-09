"""达人资料卡 · 平台号 (PRM_ACCOUNT_CARD, default off, 2026-12-02): the users' side.  The owner: 「到那一阶段，他就根本
不记得这种事情，后面还是会去问达人要这些 ID」.  Every place that needs her platform account reads her card first (the
reader ``PrmService.account_card``: ``on``, ``known(party_id)``, ``uid(party_id, platform)``; src/prm/account_card.py),
and nobody asks her for what is on it:

- a draft job of hers (``PrmService._reply_meta``: her message, a 开场白, 补发货盘, 做手卡, 签收后问一句, a 专属佣金 step, a
  boss's ask in his private chat; never a 百应 draft) carries ``meta.card_accounts`` (KEY, ``job_accounts``: the entries
  of ``known()`` as the contract shapes them, at most MAX, full numbers as ``meta.premise_accounts``), only when there is
  one; the worker turns it into ONE line before her words (tools/claude_relay/worker.py ``card_line``) and leaves the
  line that asks her for an account out;
- PRM_DRAFT_CONTEXT's accounts (``draft_accounts``): the ``checked`` / ``confirmed`` 抖音号 / 小红书号, never a ``heard``
  one, never one of a platform in ``conflict``;
- 达人的平台号自己找 (src/prm/account_find.py): no ``wanted`` while the card says anything of her, no new by-name search
  on a platform it has a usable entry for (``covered``);
- 「做事」 (src/prm/tasks.py): a preparation's ``meta.card_accounts`` (the usable entries), checked in 聚水潭 after the
  numbers typed in the task and before any name (tools/claude_relay/task_stage.py ``card_numbers``);
- 「建链接」 (src/prm/link_cmd.py): her 抖音 UID (``card_uid``) / 小红书号 off the card when her deal does not know it;
- the deciding step's request (src/prm/plan.py ``_accounts``): her accounts as the card has them.

``entries`` is None while the switch is off (or the service has no reader): every caller then does what it did
before, byte for byte.  Never raises."""

from __future__ import annotations

import logging
from typing import Optional

logger = logging.getLogger(__name__)

KEY = "card_accounts"               # a job's meta (the worker's CARD_KEY, task_stage's too: a test keeps them in step)
MAX = 6                             # entries a job carries
PLATFORMS = ("dy", "xhs")
STATES = ("confirmed", "checked", "heard")
TRUSTED = ("confirmed", "checked")  # what PRM_DRAFT_CONTEXT finds her orders by
FROM_CHARS = 40


def reader(service):
    """The card's reader of ``service`` while the switch is on, else None."""
    card = getattr(service, "account_card", None)
    try:
        return card if card is not None and bool(card.on) else None
    except Exception:
        logger.exception("PRM: 资料卡: the reader's switch could not be read")
        return None


def entries(service, party_id) -> Optional[list]:
    """None: the switch off (or no reader).  Else her card's entries (``known(party_id)``, best first) each of the
    contract's shape (a platform, a state, a 号 or a UID; ``said_at`` left out): ``[{"platform", "no", "uid", "state",
    "from", "conflict"}]``; [] when nothing is known, the party is none or the reader fails (one log line)."""
    card = reader(service)
    if card is None:
        return None
    try:
        pid = int(party_id)
    except (TypeError, ValueError):
        return []
    try:
        raw = card.known(pid)
    except Exception:
        logger.exception("PRM: 资料卡: party %d's card could not be read", pid)
        return []
    out = []
    for e in raw if isinstance(raw, list) else []:
        if not isinstance(e, dict):
            continue
        platform, state = str(e.get("platform") or ""), str(e.get("state") or "")
        no, uid = str(e.get("no") or "").strip(), str(e.get("uid") or "").strip()
        if platform not in PLATFORMS or state not in STATES or not (no or uid):
            continue
        out.append({"platform": platform, "no": no, "uid": uid, "state": state,
                    "from": " ".join(str(e.get("from") or "").split())[:FROM_CHARS],
                    "conflict": e.get("conflict") is True})
    return out


# 微信小店 (2026-12-09): her 视频号「带货 ID」 (account_card.WX_ID, platform "wx") is no entry of ``entries`` (its users are
# 抖音 / 小红书's and 聚水潭's); a draft job carries it apart (``WX_KEY``: the worker's WX_CARD_KEY, a test keeps them in step),
# only when there is one: the worker says it in ONE line while the job may name a 微信小店 action (worker.wx_card_line)
WX_KEY = "card_wx_ids"
WX_PLATFORM = "wx"


def wx_ids(service, party_id) -> list:
    """Her 带货 IDs on her card (``known``'s entries of platform "wx"), best first: ``[{"no", "state", "from",
    "conflict"}]``; [] when the switch is off, none is known or the card cannot be read (one log line)."""
    card = reader(service)
    if card is None:
        return []
    try:
        raw = card.known(int(party_id))
    except Exception:
        logger.exception("PRM: 资料卡: the 带货 IDs of party %s could not be read", party_id)
        return []
    out = []
    for e in raw if isinstance(raw, list) else []:
        if not isinstance(e, dict) or e.get("platform") != WX_PLATFORM or e.get("state") not in STATES:
            continue
        no = str(e.get("no") or "").strip()
        if no:
            out.append({"no": no, "state": str(e["state"]), "from": " ".join(str(e.get("from") or "").split())[:FROM_CHARS],
                        "conflict": e.get("conflict") is True})
    return out[:MAX]


def usable(items) -> list:
    """The entries that can be used: none of a platform whose sayings disagree (``conflict``)."""
    return [e for e in items or [] if not e.get("conflict")]


def covered(items) -> set:
    """The platforms the card has a usable entry for."""
    return {e["platform"] for e in usable(items)}


def job_accounts(items) -> list:
    """``meta.card_accounts`` of a job: the entries as the contract shapes them, at most MAX."""
    return [{k: e[k] for k in ("platform", "no", "uid", "state", "from", "conflict")} for e in (items or [])[:MAX]]


def draft_accounts(items) -> list:
    """PRM_DRAFT_CONTEXT's ``[(platform, number)]`` off the card: the 抖音号 / 小红书号 of the ``checked`` and
    ``confirmed`` entries, none of a platform in conflict (the Mac finds her orders by them)."""
    return [("DY" if e["platform"] == "dy" else "XHS", e["no"]) for e in usable(items)
            if e["state"] in TRUSTED and e["no"]]


def trusted(service, party_id, platform: str, field: str = "no") -> list:
    """Review 2026-12-04 L-h: her card's distinct 号 (``field`` "no") or UIDs ("uid") on ``platform`` of the entries
    ``checked`` / ``confirmed`` that can be used, best first, each once (any case).  Two or more: nobody takes "the"
    account of her card silently (``card_no`` / ``card_uid`` give none; the worker's ``code_ids`` refuses two the same
    way); the caller says she has two and asks which."""
    out: list = []
    for e in usable(entries(service, party_id)):
        value = str(e.get(field) or "")
        if e["platform"] == platform and e["state"] in TRUSTED and value and value.casefold() not in [
                o.casefold() for o in out]:
            out.append(value)
    return out


def card_uid(service, party_id, platform: str = "dy") -> tuple:
    """``(uid, from)``: the best UID her card knows on ``platform`` (``account_card.uid``) and where the bot has it from
    (its entry's ``from``); ``("", "")`` when the switch is off, there is none, its platform's sayings disagree, or the
    card holds two trusted UIDs of hers there (review 2026-12-04 L-h: never one of them silently, ``trusted``)."""
    card = reader(service)
    if card is None:
        return "", ""
    if len(trusted(service, party_id, platform, "uid")) > 1:
        return "", ""
    try:
        uid = str(card.uid(int(party_id), platform) or "").strip()
    except Exception:
        logger.exception("PRM: 资料卡: a UID of party %s could not be read", party_id)
        return "", ""
    if not uid:
        return "", ""
    mine = [e for e in entries(service, party_id) or [] if e["platform"] == platform
            and e["uid"].casefold() == uid.casefold()]
    if any(e["conflict"] for e in mine):
        return "", ""
    return uid, (mine[0]["from"] if mine else "") or "机器人记着的"


def card_no(service, party_id, platform: str, *, without_uid: bool = False) -> tuple:
    """``(号, from)`` of her card's first usable entry on ``platform`` with a 号 (``without_uid``: one whose UID is not
    known); ``("", "")`` for none, the switch off, or two trusted 号 of hers there (review 2026-12-04 L-h: never the
    first of them silently, ``trusted``)."""
    if len(trusted(service, party_id, platform)) > 1:
        return "", ""
    for e in usable(entries(service, party_id)):
        if e["platform"] == platform and e["no"] and not (without_uid and e["uid"]):
            return e["no"], e["from"] or "机器人记着的"
    return "", ""
