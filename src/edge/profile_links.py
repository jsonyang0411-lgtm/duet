"""A creator's profile link of 小红书 or 抖音 (达人主页链接, 2026-11-26; a display fix with no switch, part of PRM_ACCOUNT_FIND).

An agency often shares a creator's profile as a link: inside a forwarded 聊天记录 (a ``<dataitem datatype="5">`` with
its address in ``<link>`` / ``<weburlitem>``), or as a plain shared link (an appmsg of type 5).  The bot told the model
only 「[链接]」 of the first and the whole address of the second.  A profile link is recognised by its host and path
(PROFILE_PATTERNS; a short-link host, SHORT_HOSTS, counts as a link of that platform whose id is unknown), and only
this is handed on (``classify``): the platform, the link's title and, for a full 小红书 profile address, the user id in
its path (XHS_USER_ID's shape).  The line the model sees is ``line``'s: 「[链接：小红书主页「<标题>」]」 (a short link:
「[链接：小红书链接「<标题>」]」: it may be a note as well as a profile); the address itself is never in it.  Any other
link is as before, byte for byte (the callers only change what this module recognises).

``title_name``: the name a profile link's title gives her (the affixes the platforms put around a nickname taken off,
TITLE_AFFIXES), for 聚水潭's search by name (src/prm/account_find.py).

主页链接里的编号认号 (2026-12-02, part of PRM_ACCOUNT_FIND; src/prm/account_find.py, src/prm/link_resolve.py):

- ``mini_card``: a 小红书 mini program card (appmsg 33 / 36; a display fix with no switch, as the links are): the card
  belongs to 小红书 (its mini program's names: ``<sourcedisplayname>``, ``<appname>``, ``<weappinfo>``'s, read loosely,
  ``_xhs_named``) and its page path (``<weappinfo><pagepath>``: URL-decoded, a redirect path nested in a query value
  followed) or its address names a user profile with a 24-hex id (``page_profile_id``).  Handed on as a full profile
  link is (platform, title, id; ``mini``), its line 「[小程序：小红书主页「<标题>」]」; the page path never.  The real
  XML has not been seen yet (2026-12-02): ``card_shape`` says the shape of a card that was not recognised (no title, no
  name, no id, every query value as its length) for one diagnostic line.
- ``page_profile_id``: the user id an address or a page path names as a 小红书 profile, itself or nested in one of its
  query values (a captcha page's ``redirectPath``, a web view's ``url`` …): an address only on 小红书's own hosts
  (XHS_HOSTS), a page path by its words (USER_WORDS, never NOT_USER_WORDS, never a ``note…`` parameter) and the id in
  a segment of it or in a parameter named like one (ID_KEYS); two different ids: none.
- ``remember_short`` / ``short_url``: a 小红书 short link inside a forwarded 聊天记录 is handed on with ``ref``, a key of
  this process only (a keyed hash: nothing of the address), its address kept in memory (SHORT_KEPT) for the short-link
  resolver (PRM_LINK_RESOLVE); never written anywhere.
- ``short_links_in`` / ``profile_ids_in``: the 小红书 short links and the full profile addresses pasted in a line of
  words.

Standard library only, Python 3.9 (src/edge's rule).
"""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import threading
import unicodedata
from collections import OrderedDict
from typing import Optional
from urllib.parse import parse_qsl, unquote, urlsplit

XHS, DOUYIN = "xhs", "douyin"
LABELS = {XHS: "小红书", DOUYIN: "抖音"}
# (platform, hosts, the path of a profile: its first group the id when there is one)
PROFILE_PATTERNS = (
    (XHS, ("www.xiaohongshu.com", "xiaohongshu.com", "m.xiaohongshu.com"), re.compile(r"^/user/profile/([^/]+)/?$")),
    (DOUYIN, ("www.douyin.com", "douyin.com", "m.douyin.com"), re.compile(r"^/user/([^/]+)/?$")),
    (DOUYIN, ("www.iesdouyin.com", "iesdouyin.com", "m.douyin.com"), re.compile(r"^/share/user/([^/]+)/?$")),
)
# short-link hosts (any path): a link of that platform, profile or not, its id unknown
SHORT_HOSTS = {XHS: ("xhslink.com", "www.xhslink.com"), DOUYIN: ("v.douyin.com",)}
XHS_USER_ID = re.compile(r"^[0-9a-f]{24}$")          # a 小红书 user id as its profile address has it
TITLE_CHARS = 60
# What the platforms put around a nickname in a shared profile's title (as far as known; anything else: the title is
# searched as it is, and only an exact nickname finds anybody)
TITLE_AFFIXES = ("的个人主页", "的小红书主页", "的抖音主页", "的主页", "的小红书", "的抖音", "小红书主页", "抖音主页")
_TITLE_TAIL = re.compile(r"\s*[-_|｜·•—–]\s*(?:小红书|抖音|xiaohongshu|douyin).*$", re.IGNORECASE)
_SELF = ("我的", "我")
XHS_HOSTS = PROFILE_PATTERNS[0][1]
# A mini program page path naming a user's profile (``page_profile_id``): one of these words in its path, none of the
# others; the id in a segment of the path or in a parameter named like one of ID_KEYS (case and 「_」 aside)
USER_WORDS = frozenset({"user", "users", "profile", "userprofile", "userpage", "userhome", "personal"})
NOT_USER_WORDS = frozenset({"note", "notes", "explore", "discovery", "item", "items", "goods", "video", "search",
                            "topic", "live", "shop", "store", "board", "collect", "collection", "comment", "tag", "poi",
                            "activity", "order", "cart", "noteid"})
ID_KEYS = frozenset({"id", "userid", "uid", "targetuserid", "user", "profileid"})
NEST_MAX = 3                         # redirect values followed this deep at most
# a mini program's names (``_xhs_named``): ``special["card"]``'s ``app`` and its texts of these last tags
NAME_LEAVES = frozenset({"sourcedisplayname", "appname", "nickname", "weappname", "displayname", "sourcename",
                         "brandname"})
SHAPE_CHARS = 300                    # ``card_shape``: one page path's shape at most
SHAPE_ELEMENTS = 30
SHORT_KEPT = 256                     # short links of forwarded records remembered (``remember_short``)
_SALT = os.urandom(16)               # (``ref``: of this process only)
_SHORT: "OrderedDict[str, str]" = OrderedDict()
_SHORT_LOCK = threading.Lock()
_ADDRESS = re.compile(r"https?://[^\s\"'<>「」，。、；！？（）]+", re.IGNORECASE)
_HEX_SEGMENT = re.compile(r"[0-9A-Za-z_-]{12,}")


def _host(url: str) -> tuple:
    """``(host, path)`` of an http(s) address, lower-case host without a port; ("", "") for anything else."""
    text = "".join(str(url or "").split())
    if not text.lower().startswith(("http://", "https://")):
        return "", ""
    try:
        parts = urlsplit(text)
    except ValueError:
        return "", ""
    return (parts.hostname or "").lower(), parts.path or "/"


def classify(url, title="") -> Optional[dict]:
    """A creator's profile link: ``{"platform": "xhs" | "douyin", "title", "short": bool}`` and, for a full 小红书 profile
    address whose path has a user id of its shape, ``"id"``; None for any other address (or none)."""
    host, path = _host(url)
    if not host:
        return None
    clean = " ".join(str(title or "").split())[:TITLE_CHARS]
    for platform, hosts in SHORT_HOSTS.items():
        if host in hosts:
            return {"platform": platform, "title": clean, "short": True}
    for platform, hosts, pattern in PROFILE_PATTERNS:
        if host not in hosts:
            continue
        m = pattern.match(path)
        if m is None:
            continue
        out = {"platform": platform, "title": clean, "short": False}
        if platform == XHS and XHS_USER_ID.match(m.group(1).lower()):
            out["id"] = m.group(1).lower()
        return out
    return None


def line(profile: dict) -> str:
    """The line the model sees of a profile link: 「[链接：小红书主页「<标题>」]」 (no title: 「[链接：小红书主页]」; a short
    link: 「小红书链接」; a mini program card, ``mini_card``: 「[小程序：小红书主页「<标题>」]」)."""
    label = LABELS.get(str(profile.get("platform") or ""), "") + ("链接" if profile.get("short") else "主页")
    title = " ".join(str(profile.get("title") or "").split()).replace("「", "『").replace("」", "』")
    kind = "小程序" if profile.get("mini") else "链接"
    return f"[{kind}：{label}「{title}」]" if title else f"[{kind}：{label}]"


def title_name(title) -> str:
    """The name a profile link's title gives her: the title without TITLE_AFFIXES (and a 「 - 小红书」 tail, a leading
    「@」), "" when nothing of two characters or more is left or the title speaks of the sharer (「我的小红书主页」)."""
    text = " ".join(unicodedata.normalize("NFKC", str(title or "")).split())
    text = _TITLE_TAIL.sub("", text).strip()
    for affix in TITLE_AFFIXES:
        if text.endswith(affix):
            text = text[:-len(affix)].strip()
            break
    text = text.lstrip("@").strip()
    if text in _SELF or text.startswith(_SELF[0]) and not text[len(_SELF[0]):].strip():
        return ""
    return text if len("".join(text.split())) >= 2 else ""


# ── 主页链接里的编号认号 (2026-12-02): the id of a 小红书 profile, wherever it is written ──────────────────────────────

def _one_line(text) -> str:
    return "".join(str(text or "").split())


def _page_id(path: str, query: str) -> str:
    """The id a mini program page path names as a user's profile (``page_profile_id``'s words), or ""."""
    words = {w for w in re.split(r"[^a-z0-9]+", path.lower()) if w}
    pairs = parse_qsl(query, keep_blank_values=True)
    if not words & USER_WORDS or words & NOT_USER_WORDS or any("note" in k.lower() for k, _ in pairs):
        return ""
    found = {seg.lower() for seg in path.split("/") if XHS_USER_ID.match(seg.lower())}
    for key, value in pairs:
        if key.lower().replace("_", "") in ID_KEYS and XHS_USER_ID.match(value.strip().lower()):
            found.add(value.strip().lower())
    return found.pop() if len(found) == 1 else ""


def _collect(text, found: set, depth: int) -> None:
    s = _one_line(text)
    if not s or depth > NEST_MAX:
        return
    if "?" not in s and "%" in s:
        s = unquote(s)                               # (a page path written URL-encoded as a whole)
    host, _ = _host(s)
    if host:                                         # an address: 小红书's own profile, or a redirect value of its hosts
        profile = classify(s)
        if profile is not None and profile["platform"] == XHS and not profile["short"]:
            if profile.get("id"):
                found.add(profile["id"])
            return
        if host not in XHS_HOSTS:
            return                                   # (another site's address: nothing in it is believed)
        try:
            query = urlsplit(s).query
        except ValueError:
            return
    elif re.match(r"^[a-z][a-z0-9+.-]*:", s, re.IGNORECASE):
        return                                       # (another scheme)
    else:                                            # a page path
        path, _, query = s.split("#", 1)[0].partition("?")
        got = _page_id(path, query)
        if got:
            found.add(got)
    for _, value in parse_qsl(query, keep_blank_values=False):
        if "/" in value or "%2f" in value.lower():
            _collect(unquote(value), found, depth + 1)


def page_profile_id(text) -> str:
    """The 小红书 user id an address or a mini program page path names as a user profile (see the module's doc), lower
    case; "" for none, or for two different ones."""
    found: set = set()
    try:
        _collect(text, found, 0)
    except (ValueError, TypeError):
        return ""
    return found.pop() if len(found) == 1 else ""


def _leaf(path) -> str:
    """The last tag of a ``special["card"]["texts"]`` key (its 「#2」 and an attribute's tag aside; an attribute: its
    name), lower case."""
    key = str(path or "").split("#", 1)[0]
    if "@" in key:
        key = key.rsplit("@", 1)[1]
    return key.rsplit("/", 1)[-1].lower()


def _card_texts(card) -> dict:
    texts = card.get("texts") if isinstance(card, dict) else None
    return {str(k): str(v) for k, v in texts.items()} if isinstance(texts, dict) else {}


def _xhs_named(card) -> bool:
    """Is a mini program card 小红书's: its name (``app``) or a text of NAME_LEAVES says 小红书 (or xiaohongshu)."""
    if not isinstance(card, dict):
        return False
    names = [str(card.get("app") or "")] + [v for k, v in _card_texts(card).items() if _leaf(k) in NAME_LEAVES]
    for name in names:
        text = unicodedata.normalize("NFKC", name).lower()
        if "小红书" in text or "xiaohongshu" in text:
            return True
    return False


def _card_paths(card, url) -> list:
    """The texts of a card that may be an address or a page path: its address, its texts whose last tag says path,
    url or link."""
    out = [str(url or "")]
    for key, value in _card_texts(card).items():
        leaf = _leaf(key)
        if "path" in leaf or "url" in leaf or leaf == "link":
            out.append(value)
    return [o for o in out if _one_line(o)]


def mini_card(card, url="", title="") -> Optional[dict]:
    """A 小红书 mini program card that is a creator's profile (see the module's doc): ``{"platform": "xhs", "title",
    "short": False, "id", "mini": True}``; None for any other card (or two different ids)."""
    if not _xhs_named(card):
        return None
    found = {page_profile_id(text) for text in _card_paths(card, url)} - {""}
    if len(found) != 1:
        return None
    return {"platform": XHS, "title": " ".join(str(title or "").split())[:TITLE_CHARS], "short": False,
            "id": found.pop(), "mini": True}


def _path_shape(text) -> str:
    """A page path as a log line may show it: its path part, a segment of 12 or more letters and digits with a digit as
    ``<length>``, each query value as ``<length>`` (never a value), at most SHAPE_CHARS."""
    s = _one_line(text)
    if "?" not in s and "%" in s:
        s = unquote(s)
    path, _, query = s.split("#", 1)[0].partition("?")
    path = _HEX_SEGMENT.sub(lambda m: f"<{len(m.group(0))}>" if any(c.isdigit() for c in m.group(0)) else m.group(0),
                            path)
    pairs = parse_qsl(query, keep_blank_values=True)
    shown = "&".join(f"{k[:30]}=<{len(v)}>" for k, v in pairs)
    return (path + ("?" + shown if shown else ""))[:SHAPE_CHARS]


def card_shape(special) -> str:
    """The shape of a mini program card for one diagnostic log line: whether it is named 小红书, which elements its XML
    has (``special["card"]["texts"]``' keys), its page paths' shapes (``_path_shape``), its address's host.  Never a
    title, a name, an id or a query value."""
    special = special if isinstance(special, dict) else {}
    card = special.get("card") if isinstance(special.get("card"), dict) else {}
    texts = _card_texts(card)
    elements = sorted({k.split("#", 1)[0] for k in texts})[:SHAPE_ELEMENTS]
    paths = [_path_shape(v) for k, v in texts.items() if "pagepath" in _leaf(k)][:2]
    host, _ = _host(special.get("url"))
    return "named 小红书: {}; app name: {}; elements: {}; page path: {}; address host: {}".format(
        "yes" if _xhs_named(card) else "no", "yes" if str(card.get("app") or "").strip() else "no",
        ", ".join(elements) or "-", " | ".join(paths) or "-", host or "-")


def is_xhs_short(url) -> bool:
    """Is this address a 小红书 short link (SHORT_HOSTS)?"""
    host, _ = _host(url)
    return host in SHORT_HOSTS[XHS]


def remember_short(url) -> str:
    """The ``ref`` of a 小红书 short link (a keyed hash of this process: nothing of the address), its address kept in
    memory (SHORT_KEPT, the oldest dropped) for ``short_url``; "" for any other address."""
    url = _one_line(url)
    if not is_xhs_short(url):
        return ""
    ref = hmac.new(_SALT, url.encode("utf-8", "replace"), hashlib.sha256).hexdigest()[:16]
    with _SHORT_LOCK:
        _SHORT.pop(ref, None)
        _SHORT[ref] = url
        while len(_SHORT) > SHORT_KEPT:
            _SHORT.popitem(last=False)
    return ref


def short_url(ref) -> str:
    """The address ``remember_short`` gave ``ref`` (this process, still kept), or ""."""
    with _SHORT_LOCK:
        return _SHORT.get(str(ref or ""), "")


def short_links_in(words, limit: int = 3) -> list:
    """The 小红书 short links pasted in a line of words (http or https), each once, at most ``limit``."""
    out: list = []
    for m in _ADDRESS.finditer(str(words or "")):
        url = m.group(0).rstrip(".,;:!?)]}")
        if is_xhs_short(url) and url not in out:
            out.append(url)
    return out[:limit]


def profile_ids_in(words, limit: int = 3) -> list:
    """The user ids of the full 小红书 profile addresses pasted in a line of words (``classify``), each once, at most
    ``limit``."""
    out: list = []
    for m in _ADDRESS.finditer(str(words or "")):
        profile = classify(m.group(0))
        if profile is not None and profile.get("id") and profile["id"] not in out:
            out.append(profile["id"])
    return out[:limit]
