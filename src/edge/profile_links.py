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

Standard library only, Python 3.9 (src/edge's rule).
"""

from __future__ import annotations

import re
import unicodedata
from typing import Optional
from urllib.parse import urlsplit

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
    link: 「小红书链接」)."""
    label = LABELS.get(str(profile.get("platform") or ""), "") + ("链接" if profile.get("short") else "主页")
    title = " ".join(str(profile.get("title") or "").split()).replace("「", "『").replace("」", "』")
    return f"[链接：{label}「{title}」]" if title else f"[链接：{label}]"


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
