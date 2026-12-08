"""卡片上的运单号 (PRM_CARD_WAYBILL, 2026-11-27): the waybill on a courier card she shares, read for her draft.

Real case (2026-11-26; the details here are invented): in a creator's group the bot drafts for we told her where to send
her samples back and asked for the waybill.  She shared the card of a courier's mini program (WeChat appmsg 33, from
「顺丰速运+」, title 「您的好友分享了一条快递信息」).  The bot's line of it was 「[小程序] 您的好友分享了一条快递信息
https://mp.weixin.qq.com/mp/waerrpage?appid=…」 (WeChat's fallback page for an old client: nothing of the card), and the
draft asked her to send the waybill again.  The number is printed on the card's picture (待上门, the route, 「运单号
SF…」); its XML may or may not carry it too.  Creators in this flow share exactly this card; the operators: read it off
the card, never ask her again; for a sample return it goes into jst.return_order.

The WCDB backend reads more of such a card's XML into ``special["card"]`` (src/wechat/cards.py ``info``: the mini
program's name, every other text of it).  With the switch on, src/prm/service.py writes the line of a card (appmsg 33 /
36: a mini program, 4 / 5: a link) as ``head`` + ``notes``:

    [小程序·顺丰速运+] 您的好友分享了一条快递信息（卡片上的运单号：SF1234567890123）

- ``in_card``: the waybills in the card's own texts first (its title, address, description, page path …: ``find``);
- none there and a courier's card (``courier``): the card's own picture WeChat stored for this message
  (WcdbBackend.card_picture: only a file proven to be it), read by PRM_PICTURE_TEXT's reader (Windows.Media.Ocr, its
  time limits and its cache: src/prm/picture_text.py; a reader of its own when that switch is off), the waybills in its
  words (``in_words``); the words go with the line, 「（卡片上的字：…）」, masked exactly as 「图里的字」 are;
- a courier's card with no waybill found says so: 「（卡片上的运单号：没读到）」;
- WeChat's fallback address (WAERR) is never in the line; a mini program says its name: 「[小程序·…]」.
Off (the default), the Mac's edge side, any other message: nothing of it, the line as before (src/edge/text.py).

What a waybill is (``waybills``; each one as jst.return_order takes it, platforms ``return_waybill``; WAYBILLS_MAX at
most): a courier's prefix and its digits anywhere (SF + 12–15 digits, JD / JDV… / JDX + 10–15, YT + 10–15); plain
12–15 digits (or 2–4 letters and 9–16 digits) only right after a label (运单号, 快递单号, 物流单号, 面单号, 单号 alone,
waybill …: never 订单号, 寄样单号) or as the value of an address's or a JSON's parameter named like one (waybillNo,
mailno, billno, nu …: ``param_like``; a bare no / num / number only on a courier's card).  Never a mobile number (11
digits; 86 and 11 digits).

The worker (tools/claude_relay/worker.py ``card_waybill_line``) adds one rule to a job whose lines carry MARK: that is the
waybill she sent, never ask her for it again, put it in jst.return_order when she sends samples back.  A shipping_notice
reply that repeats a number of her own lines is not refused for it (``her_waybills``, HER_WAYBILLS on its packet).
"""

from __future__ import annotations

import re
import unicodedata
from urllib.parse import unquote

from ..edge import text as edge_text
from .gates import WAYBILL
from .platforms import RETURN_WAYBILLS_MAX, return_waybill

KEY = "card"                     # special["card"] (src/wechat/cards.py ``info``)
CARD_KINDS = ("33", "36", "4", "5")
MINI_KINDS = ("33", "36")
MARK = "卡片上的运单号："          # the worker's CARD_WAYBILL_MARK (a test keeps them in step)
WORDS_MARK = "卡片上的字："
NOT_READ = "没读到"
NUMBERS_NOTE = "（" + MARK + "{numbers}）"
WORDS_NOTE = "（" + WORDS_MARK + "{text}）"
WAYBILLS_MAX = RETURN_WAYBILLS_MAX      # one 退样单's packages
APP_CHARS = 20                   # a mini program's name in the line, at most
TITLE_CHARS = 120                # (src/edge/text.py ``_title``)
WAERR = "mp.weixin.qq.com/mp/waerrpage"   # WeChat's page for a client too old for a mini program: nothing of the card
HER_WAYBILLS = "her_waybills"    # a packet's meta: the numbers like a waybill in her own lines of its job
HER_WAYBILLS_MAX = 10
# A courier's card (``courier``): one of these in its title, description or mini program's name (or in the words read
# off its picture)
COURIER_WORDS = ("快递", "运单", "物流", "包裹", "寄件", "取件", "揽收", "派送", "派件", "顺丰", "中通", "圆通", "韵达",
                 "申通", "极兔", "京东物流", "京东快递", "德邦", "邮政", "EMS", "菜鸟", "丰巢", "驿站", "速运", "速递",
                 "快运", "裹裹")
COURIER_FIELDS = ("des", "sourcedisplayname", "weappinfo/appname", "weappinfo/nickname", "appname")

# ── what a waybill is ─────────────────────────────────────────────────────────────────────────────────────────────
_PREFIXED = re.compile(r"(?<![0-9A-Za-z])(?:SF\d{12,15}|JD(?:V[A-Za-z]?|X)?\d{10,15}|YT\d{10,15})(?![0-9A-Za-z])",
                       re.IGNORECASE)
_KNOWN = re.compile(r"^(?:SF|JD|YT)")      # a courier's prefix: then only its own shape (_SHAPE) counts
_SHAPE = re.compile(r"^(?:SF\d{12,15}|JD(?:V[A-Z]?|X)?\d{10,15}|YT\d{10,15})$")
_OTHER = re.compile(r"^(?:[A-Z]{2,4}\d{9,16}|\d{12,15})$")     # another one (after a label, as a parameter's value)
_PHONE = re.compile(r"^[A-Z]{0,4}(?:86)?1[3-9]\d{9}$")
# a label, then what may stand between it and the number (a colon, 「是」, a courier's name in brackets, the recognizer's
# line break 「 / 」), then the number: letters and digits, single spaces or dashes inside
_LABEL = re.compile(
    r"(?:(?:运|快递|物流|面)单(?:编号|号码|号)?|(?:快递|物流)(?:编号|号码|号)|(?<![\u4e00-\u9fff])单号"
    r"|(?<![A-Za-z])(?:waybill|tracking)(?:[ _]?(?:no|number|num))?(?![A-Za-z]))"
    r"[\s:：#＃=＝/|｜]*(?:(?:是|为)[\s:：]*)?(?:[（(][^（）()]{1,8}[）)][\s:：]*)?"
    r"(?P<v>[A-Za-z0-9](?:[ \-]?[A-Za-z0-9]){7,40})", re.IGNORECASE)
_URL_PARAM = re.compile(r"(?:^|[?&;#/])([A-Za-z_][\w\-]{0,40})=([^&#;\s\"']{1,80})")
_JSON_PARAM = re.compile(r"[\"']([A-Za-z_][\w\-]{0,40})[\"']\s*:\s*[\"']?([^\"'&,;}\]\s]{1,80})")
PARAM_NAMES = frozenset({
    "waybill", "waybillno", "waybillnum", "waybillnumber", "waybillcode", "waybillid", "waybillnos", "mailno", "mailnum",
    "mailnos", "billno", "billnum", "billcode", "expressno", "expressnum", "expressnumber", "expresscode", "expno",
    "trackingno", "trackingnum", "trackingnumber", "trackingcode", "trackno", "tracknum", "logisticsno", "logisticno",
    "logisticsnum", "logisticscode", "kdno", "kddh", "ydh", "yundanhao", "yundan", "postid", "wbno", "sfno", "shipno",
    "shipmentno", "deliveryno", "deliverynum", "consignmentno", "nu"})
PARAM_ENDS = ("waybill", "waybillno", "waybillnum", "waybillnumber", "waybillcode", "mailno", "billno", "expressno",
              "expressnumber", "trackingno", "trackingnumber", "logisticsno")
GENERIC_PARAMS = frozenset({"no", "num", "number", "lid"})    # a waybill's only on a courier's card


def switch_on(config) -> bool:
    """PRM_CARD_WAYBILL on, and this is no Mac's edge side (WECHAT_BACKEND=edge: Windows writes the lines there)."""
    return (str(getattr(config, "prm_card_waybill", "off") or "off").strip().lower() == "on"
            and getattr(config, "wechat_backend", "") != "edge")


def _special(msg) -> dict:
    special = msg.get("special") if isinstance(msg, dict) else None
    return special if isinstance(special, dict) else {}


def _card(msg) -> dict:
    card = _special(msg).get(KEY)
    return card if isinstance(card, dict) else {}


def _texts(msg) -> dict:
    texts = _card(msg).get("texts")
    return texts if isinstance(texts, dict) else {}


def is_card(msg: dict) -> bool:
    """A link or mini program card: an appmsg of CARD_KINDS that is no file and no reply."""
    try:
        if int(msg.get("msg_type", 1) or 1) != 49:
            return False
    except (TypeError, ValueError):
        return False
    if any(str(msg.get(k) or "").strip() for k in ("file_name", "quoted_content", "quoted_server_id")):
        return False
    return str(_special(msg).get("type") or "") in CARD_KINDS


def card_texts(msg: dict) -> list:
    """``[(field, text)]`` of a card: its title, its address and the texts the backend read of its XML (``card.texts``)."""
    special = _special(msg)
    pairs = [("title", special.get("title")), ("url", special.get("url")), *_texts(msg).items()]
    return [(str(field), text) for field, text in pairs if isinstance(text, str) and text.strip()]


def app_name(msg: dict) -> str:
    """The card's mini program's name as the line says it (one line, no brackets, APP_CHARS at most), or ""."""
    return " ".join(re.sub(r"[\[\]【】]", " ", str(_card(msg).get("app") or "")).split())[:APP_CHARS]


def number(value) -> str:
    """``value`` as jst.return_order takes a waybill (``return_waybill``) when that has a courier's shape (one with SF /
    JD / YT in front: that courier's own, _SHAPE; any other: _OTHER) and is no mobile number (letters before it or not),
    else ""."""
    text = return_waybill(value)
    if not text or _PHONE.match(text):
        return ""
    return text if (_SHAPE if _KNOWN.match(text) else _OTHER).match(text) else ""


def param_like(name: str, courier_card: bool = False) -> bool:
    """Is a parameter so named a waybill's (PARAM_NAMES, PARAM_ENDS; GENERIC_PARAMS only on a courier's card)?"""
    key = re.sub(r"[_\-]", "", str(name or "")).lower()
    if key in GENERIC_PARAMS:
        return bool(courier_card)
    return key in PARAM_NAMES or key.endswith(PARAM_ENDS)


def waybills(text, *, params: bool = True, courier_card: bool = False) -> list:
    """The waybills in one text, in order of their place, each once: a courier's prefix anywhere, a number right after
    a label (the whole run, else its first part), and with ``params`` a parameter's value named like one
    (``param_like``).  The text is read as it is (NFKC) and once more percent-decoded (a page path inside an address)."""
    raw = unicodedata.normalize("NFKC", str(text or ""))
    decoded = unicodedata.normalize("NFKC", unquote(raw)) if "%" in raw else ""
    found: list = []
    for part in (raw, decoded):
        if not part:
            continue
        hits = [(m.start(), number(m.group(0))) for m in _PREFIXED.finditer(part)]
        for m in _LABEL.finditer(part):
            value = m.group("v")
            hits.append((m.start("v"), number(value) or number(re.split(r"[ \-]", value)[0])))
        if params:
            for pattern in (_URL_PARAM, _JSON_PARAM):
                hits += [(m.start(2), number(unquote(m.group(2)))) for m in pattern.finditer(part)
                         if param_like(m.group(1), courier_card)]
        for _, got in sorted(hits, key=lambda h: h[0]):
            if got and got not in found:
                found.append(got)
    return found


def find(pairs, *, courier_card: bool = False) -> list:
    """``[(field, waybill)]`` of a card's texts (``card_texts``' pairs), each waybill once (its first field), in the order
    of the fields, WAYBILLS_MAX at most."""
    out: list = []
    for field, text in pairs:
        for got in waybills(text, courier_card=courier_card):
            if got not in [n for _, n in out]:
                out.append((field, got))
    return out[:WAYBILLS_MAX]


def courier(msg: dict, words: str = "") -> bool:
    """A courier's card: a word of COURIER_WORDS in its title, its description or its mini program's name, or in
    ``words`` (what its picture says)."""
    texts = _texts(msg)
    said = [_special(msg).get("title"), _card(msg).get("app"), words, *(texts.get(f) for f in COURIER_FIELDS)]
    text = " ".join(t for t in said if isinstance(t, str)).upper()
    return any(word.upper() in text for word in COURIER_WORDS)


def in_card(msg: dict) -> list:
    """The waybills of a card's own texts (``find``)."""
    return [got for _, got in find(card_texts(msg), courier_card=courier(msg))]


def in_words(words: str) -> list:
    """The waybills in the words read off a card's picture: a courier's prefix, a number right after a label (no
    parameters: a picture has none), WAYBILLS_MAX at most."""
    return waybills(words, params=False)[:WAYBILLS_MAX]


def _url(msg: dict) -> str:
    url = "".join(str(_special(msg).get("url") or "").split())
    return url[:500] if url.lower().startswith(("http://", "https://")) else ""


def head(msg: dict, plain: str) -> str:
    """The card's line before its notes: a mini program's 「[小程序·<its name>] <title>」 (and its address, unless it is
    WeChat's fallback WAERR), a link's as it always was (``plain``: src/edge/text.py ``message_text``) without the
    fallback address.  A 小红书 mini program card that is a creator's profile (src/edge/text.py ``profile_of``,
    2026-12-02): ``plain`` (「[小程序：小红书主页「<标题>」]」: never its page path nor its address)."""
    url = _url(msg)
    if str(_special(msg).get("type") or "") in MINI_KINDS and edge_text.profile_of(msg) is None:
        app = app_name(msg)
        title = " ".join(str(_special(msg).get("title") or "").split())[:TITLE_CHARS]
        return " ".join(t for t in (f"[小程序·{app}]" if app else "[小程序]", title,
                                    "" if WAERR in url else url) if t)
    if url and WAERR in url and plain.endswith(" " + url):
        return plain[:-len(url) - 1]
    return plain


def notes(numbers: list, words: str = "", courier_card: bool = False) -> str:
    """What follows the card's line: its waybills (「（卡片上的运单号：A、B）」; a courier's card with none:
    「（卡片上的运单号：没读到）」), then the words read off its picture (「（卡片上的字：…）」, masked already by the caller)."""
    said = ""
    if numbers:
        said = NUMBERS_NOTE.format(numbers="、".join(numbers[:WAYBILLS_MAX]))
    elif courier_card:
        said = NUMBERS_NOTE.format(numbers=NOT_READ)
    if words:
        said += WORDS_NOTE.format(text=words)
    return said


def her_waybills(lines) -> list:
    """The numbers like a waybill (src/prm/gates.py WAYBILL: what ``waybill_ok`` looks at) in her own lines of a job,
    each once, HER_WAYBILLS_MAX at most: a shipping_notice reply that repeats one is not refused for it."""
    out: list = []
    for text in lines or ():
        for m in WAYBILL.finditer(str(text or "")):
            if m.group(0) not in out:
                out.append(m.group(0))
    return out[:HER_WAYBILLS_MAX]


def kept_waybills(meta) -> list:
    """A packet's ``meta.her_waybills`` (HER_WAYBILLS) as texts ([] for none or anything else)."""
    value = meta.get(HER_WAYBILLS) if isinstance(meta, dict) else None
    return [v for v in value if isinstance(v, str) and v][:HER_WAYBILLS_MAX] if isinstance(value, list) else []
