"""Limited owner grant. Never a model flag, trust promotion or general approval."""
from __future__ import annotations

import re
import unicodedata

from . import watch_instance

OPEN = "开启日常自动"
CLOSE = "关闭日常自动"
STATUS = "日常自动状态"
COMMANDS = (OPEN, CLOSE, STATUS)
SUMMARY = "只办已核实发货、官方货盘和简单回复。其余仍需确认。重启回人工，回「关闭日常自动」停止。"

# Only the shop's own standard catalogue names and neutral introductions.
_SEASON = r"(?:当季|本季|秋冬|春夏|早春|春款|夏款|秋款|冬款)"
_FILE = re.compile(r"assets/(?:货盘/)?(?:ACE7CN[-_ ]?)?(?:官方)?" + _SEASON +
                   r"?(?:货盘|上新货盘|货盘上新)\.(?:jpg|jpeg|png|xlsx|pdf)", re.I)
_INTRO = re.compile(r"(?:老师|您好|你好|欢迎关注|我是|我们|这份|这是|的|运营|ACE7CN|官方|最新|"
                    + _SEASON + r"|货盘|先发|发给|给您|发您|您|先|看一下|看下|看看|请查收|参考|整表|"
                    r"有合适的随时跟我说|哈|啦|哦|呀|呢|[,.。!~、:])+", re.I)
_ACK = re.compile(r"(?:老师|您好|你好|好的|收到[了啦]?|谢谢|辛苦了|不客气|明白|稍等|一下|我|您|这边|"
                  r"马上|帮|核对|处理|确认|查|看|回复|稍后|尽快|哈|哦|啦|嗯|ok|[,.。!~、])+", re.I)
_CARRIER = re.compile(r"顺丰|中通|圆通|韵达|申通|京东|极兔|邮政|EMS|德邦")


def parcel(event, target, text):
    """Evidence for the deterministic ERP formatter only. No free-form postscript."""
    from .ships import sent_parcels, format_sent_message
    from .words import public_courier
    parcels = sent_parcels(event)
    if not parcels or format_sent_message(event, target["kind"] == "private") != text:
        return None
    if not all(_CARRIER.fullmatch(public_courier({"ZTO": "中通", "SF": "顺丰"}.get(c, c))) for c, _ in parcels):
        return None
    counts = [event.get(k) for k in ("total_hats", "sent_hats", "remaining_hats")]
    if any(v is not None for v in counts):
        if (not all((type(v) is int or (type(v) is float and v.is_integer())) and v >= 0 for v in counts)
                or not counts[1] or counts[0] != counts[1] + counts[2]):
            return None
    if len(set(w for _, w in parcels)) != len(parcels):
        return None
    return target["ref"], target["kind"], text


def unit(settings, item, by, ref, evidence):
    """Only classify the complete preview. Repeated during the execution claim."""
    from . import autonomy as a
    p = item.get("payload") or {}
    lines = "".join(item.get("lines") or [])
    messages, files = p.get("messages") or [], p.get("files") or []
    if (item.get("kind") != "send" or p.get("auto_ok") is not True or p.get("deliver_at")
            or p.get("pipeline") or not ref or p.get("ref") != ref or p.get("chat_kind") not in ("group", "private")
            or "⚠" in lines or a._RED.search("".join(lines.split())) or not messages):
        return ""
    if by == "ships":
        if (not files and evidence and p.get("verified_waybill") is True
                and (ref, p["chat_kind"], "\n".join(messages)) == evidence):
            return "send.waybill"
        return ""
    if by != "look" or len(messages) != 1:
        return ""
    words = "".join(unicodedata.normalize("NFKC", messages[0]).split())
    if files:
        seasons = set(re.findall(_SEASON, words + "".join(f["path"] for f in files))) - {"当季", "本季"}
        if (len(seasons) <= 1 and "货盘" in words and _INTRO.fullmatch(words)
                and all(_FILE.fullmatch(f["path"].replace("\\", "/")) and f.get("sha256") for f in files)):
            return "send.standard_qa"
        return ""
    if _ACK.fullmatch(words) and a.unit_of(settings, item) == "send.routine_ack":
        return "send.routine_ack"
    if ("货盘" not in words and a.unit_of(settings, item) == "send.standard_qa"
            and not re.search("地址|寄回|退样|顺丰|到付|运费|我们这边出", words)):
        return "send.standard_qa"
    return ""


class DailyApproval:
    """Bound to one turn, one exact digest and one still-live authorization."""
    def __init__(self, watcher, context, item, by, first, decisions):
        self.watcher = watcher
        self.token = context.daily
        self.by, self.first, self.decisions = by, first, decisions
        self.ref = (context.look or {}).get("ref") if by == "look" else (context.parcel or ("",))[0]
        self.evidence = context.parcel
        self.identity = item["id"], item["bundle"], item["digest"]

    def eligible(self, item):
        from . import autonomy as a
        w = self.watcher
        if (not self.token or self.token != w._daily or w.stopping or watch_instance.grant()
                or w._save_misses or w.state["recovery"] or not w.admin_ref or not w._own_mail
                or not w.trust or self.decisions or self.by not in ("ships", "look")
                or self.identity != (item["id"], item["bundle"], item["digest"])):
            return ""
        eff = a.effective(w.settings, w.state)
        if eff["mode"] != "daily" or "send" not in eff["auto_kinds"]:
            return ""
        pol = a.policy_of(w.settings)
        if ("send" not in pol["allowed_kinds"] or pol["max_items"] < 1
                or a._send_why(w.settings, eff, pol, item, self.first, self.by)
                or a._held_word(item, eff["hold_words"])):
            return ""
        return unit(w.settings, item, self.by, self.ref, self.evidence)

    def authorize(self, db, item, schedule=None):
        w = self.watcher
        action = self.eligible(item)
        if not action or (schedule is None and w._daily_quiet(self.by)):
            return False
        w.trust._sync(db)
        if not w._daily_clean(db):
            return False
        db.execute("INSERT INTO trust_attempts(item,unit,schedule) VALUES(?,?,?)", (item["id"], action, schedule))
        return True

    __call__ = authorize
