"""Which courier a sample order takes when nobody named one (P8.6): ``agent.sample_logistics`` of config.json.

    creator's platform            tier      default
    抖音, a core / high-sales one   dy_vip    "" (the same as ``dy``): the operator writes 聚水潭's code of 「顺丰配送」 (air) here
    抖音, anyone else              dy        SF   (聚水潭's 「顺丰速运」)
    小红书                         xhs       ZTO  (中通)
    anything else                 default   ZTO

A 抖音 creator is ``dy_vip`` when one of these holds (the first that does is the reason shown on the card):

* her account, or a name / alias of her dossier, is in ``dy_vip_accounts`` (this machine's config.json only: no creator's
  name is ever written in this repository);
* the note of her dossier, or a 备注 / 偏好 fact that she herself did not say, has one of ``dy_vip_tags``;
* ``dy_vip_min_sales`` is above 0 and this session's ``site_tier_check`` read sales of at least that for her account.

``platforms.jst_logistics`` (the couriers this machine may use at all; the order's preview refuses any other) stays the last
word: a tier whose code is not listed there falls back to the next one (``dy_vip`` → ``dy`` → ``default``), and when none
is listed nothing is chosen: the order goes as before, with the first courier of that list.  Nothing here writes, reads a
platform or asks a model: ``choose`` reads the settings and, read only, the dossiers.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, List, Optional, Tuple

from .settings import SAMPLE_TIERS, sample_logistics_of

TIER_WORDS = {"dy_vip": "抖音高销量 / 核心达人", "dy": "抖音普通带货达人", "xhs": "小红书达人", "default": "兜底默认"}
OWN_WHO = ("店主", "老板", "我们", "旧系统")      # whose words in a dossier count for a tag (never what she or her side said of herself)
_CHAIN = {"dy_vip": ("dy_vip", "dy", "default"), "dy": ("dy", "default"), "xhs": ("xhs", "default"), "default": ("default",)}


def _fold(text: Any) -> str:
    return "".join(str(text or "").split()).lower()


def _dossier(settings: Any, creator: str) -> Tuple[List[str], List[str]]:
    """``(her names and accounts, the notes that count)`` from the one dossier ``creator`` (an account) surely points at;
    two empty lists when there is none, several, or the dossiers cannot be read."""
    try:
        from .dossier import ACCOUNTS, Dossiers
        path = Path(settings.agent_home) / "dossiers.db"
        if not path.exists():
            return [], []
        store = Dossiers(path)
        try:
            sure = [h for h in store.find(creator) if h["score"] >= 90]
            if len(sure) != 1:
                return [], []
            cid = sure[0]["id"]
            me = store.get(cid)
            facts = store.facts(cid)
            names = [me["name"]] + [r["alias"] for r in store._all("SELECT alias FROM aliases WHERE creator_id = ?", me["id"])]
            names += [f["value"] for f in facts if f["kind"] in ACCOUNTS]
            notes = [me["note"]] + [f["value"] for f in facts if f["kind"] in ("note", "prefers") and f["who"] in OWN_WHO]
            return [str(n) for n in names if n], [str(n) for n in notes if n]
        finally:
            store.close()
    except Exception:                                           # (a dossier that cannot be read decides nothing)
        return [], []


def vip_reason(settings: Any, creator: str, sales: Optional[float] = None) -> str:
    """Why this 抖音 creator is a core one ("" when she is not): the words for the card."""
    cfg = sample_logistics_of(settings)
    from .pipeline import flagged
    if flagged(settings, creator, "vip"):
        return "店主在达人跟进中确认核心"
    listed = {_fold(x) for x in cfg["dy_vip_accounts"] if _fold(x)}
    tags = [str(t).strip() for t in cfg["dy_vip_tags"] if str(t).strip()]
    names, notes = _dossier(settings, creator) if (listed or tags) else ([], [])
    if listed and any(_fold(n) in listed for n in [creator] + names):
        return "在本机 dy_vip_accounts 名单里"
    for tag in tags:
        if any(_fold(tag) in _fold(note) for note in notes):
            return f"档案备注里有「{tag}」"
    least = cfg["dy_vip_min_sales"]
    if least and sales is not None and sales >= least:
        return f"本轮查到的销售额 {sales:g} 到了门槛 {least:g}"
    return ""


def allowed_codes(settings: Any) -> List[str]:
    """``platforms.jst_logistics`` in upper case ([] when it is not written)."""
    section = (getattr(settings, "config", None) or {}).get("platforms")
    listed = section.get("jst_logistics") if isinstance(section, dict) else None
    listed = [listed] if isinstance(listed, str) else listed if isinstance(listed, list) else []
    return [c.upper() for c in listed if isinstance(c, str) and c.strip()]


def defaults(settings: Any) -> List[str]:
    """Every courier ``agent.sample_logistics`` may choose (upper case, no doubles): what the automation counts as standard."""
    cfg = sample_logistics_of(settings)
    return list(dict.fromkeys(cfg[t] for t in SAMPLE_TIERS if cfg[t]))


def choose(settings: Any, platform: str, creator: str = "", sales: Optional[float] = None) -> Tuple[str, str]:
    """``(the courier's code, the line for the card)`` for a sample order nobody named a courier for; ``("", line)`` when no
    configured courier is one this machine may use (the order then goes with the first of ``platforms.jst_logistics``)."""
    cfg = sample_logistics_of(settings)
    why = ""
    if platform == "dy":
        why = vip_reason(settings, creator, sales)
        tier = "dy_vip" if why else "dy"
    else:
        tier = "xhs" if platform == "xhs" else "default"
    allowed = allowed_codes(settings)
    who = TIER_WORDS[tier] + (f"（{why}）" if why else "")
    passed: List[str] = []
    for step in _CHAIN[tier]:
        code = cfg[step]
        if code and (not allowed or code in allowed):
            via = "" if step == tier else f"；{'、'.join(passed)}，按「{TIER_WORDS[step]}」的"
            return code, f"快递选定：{code}（没写 logistics，程序按 agent.sample_logistics 选的：{who}{via}）"
        passed.append(f"{step} 没配" if not code else f"{step} 的 {code} 不在 platforms.jst_logistics 里")
    first = allowed[0] if allowed else "?"
    return "", (f"快递选定：{first}（没写 logistics；{who}，但 {'、'.join(passed)}：按原来的规矩用 platforms.jst_logistics 的第一个）")
