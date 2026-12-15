"""选款网站（仓库里的 ``sample_site/``，老板部署在公网）在 Mac 这一侧的全部代码（2026-11-13）。

网站够不到这台 Mac（Mac 在 NAT 后面，只有 Tailscale 能到），所以只有 Mac 去找网站：

- ``SiteClient``：网站的管理接口（``/admin/api/*``，Bearer 密钥；只走 https，本机地址除外）。
- 目录（``build_catalog`` / ``upload_catalog``，命令 ``catalog``）：按规则挑款（``RANKERS``：淘宝店自己近 30 / 15 / 7 天的
  销量按款合并（默认，``rank_tb_shop``；读不到时退回聚水潭近 30 天热卖并说明）、聚水潭近 30 天热卖、手写的款号单；
  或者照货盘（``source: huopan``，``build_huopan``：货盘的单子文件里的款、照货盘的序号排、每款带它的货盘序号，上新图的
  另成一组；上不了网站的在试生成里按货盘序号列出来）），
  顺着排行往下走，取前 ``top_n`` 个「达人真的能选」的款（跳过的在试生成里列出来），每款用聚水潭 ``goods-detail`` 读颜色、尺码、库存，
  真实库存 = 库存 − 虚拟库存，不够 ``min_stock`` 的颜色 / 尺码不上架；每个编码要在抖店商品目录（kb/products.json）里
  有对应的商品和 SKU（寄样单按店铺商品建），对不上的不上架。图片下载后缩小再传到网站，网站不外链。
  传成功以后把「编码 → 抖店商品 / SKU」写进 ``catalog-map.json``（仓库外，0600）：建单时按它换。
- 链接（``make_link`` / ``link_draft``）：给一位达人建专属链接，写成一句现成的话（``LINK_TEXT``，不经过模型）。
- 取单（``pull``）：先确认（ack）机器人已经存好的，再把新提交锁住取回来；没确认的每次都再给，所以不丢也不重。
- 寄样单（``order_action`` / ``pick_sheet``）：把她选的编码换成 ``jst.sample_order`` 的参数（抖店商品 ID + SKU ID、
  她自己填的收货信息）。**这些单不用对图**：帽子是她自己在我们的目录里点的，编码就是我们的编码，没有「从截图猜是哪顶」
  这一步；给运营看的是一张「选款单」（她选的每一顶的图和名字）。

设置在 ``~/.claude-relay/config.json`` 的 ``sample_site``（见 ``config.example.json``）；密钥放在单独的文件里
（``token_file``，权限 600），不进仓库、不进日志。这里从不打印收货人、电话、地址、抖音号。

用法（Mac 自带的 python3 就行）::

    python3 tools/claude_relay/sample_site.py status
    python3 tools/claude_relay/sample_site.py catalog --dry-run     # 只读聚水潭、只在本机出结果，不传
    python3 tools/claude_relay/sample_site.py catalog               # 生成并传到网站
    python3 tools/claude_relay/sample_site.py link --general        # 老板发群里用的通用链接
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import importlib.util
import io
import json
import logging
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Callable, Optional

log = logging.getLogger("claude_relay.sample_site")


def _this() -> str:
    """How the messages name the computer this runs on: 「这台电脑」 on Windows (the worker runs on the Windows PC since
    2026-11-19; the oscompat the worker loaded says so, ``sys.modules["webot_oscompat"]``, the seam the tests fake, else
    this Python's ``os.name``), 「这台 Mac 」 on macOS, where every text is what it was."""
    oscompat = sys.modules.get("webot_oscompat")
    windows = bool(oscompat.IS_WINDOWS) if oscompat is not None else os.name == "nt"
    return "这台电脑" if windows else "这台 Mac "


KEY = "sample_site"                     # the block of config.json
HOME_DIR = Path(os.environ.get("CLAUDE_RELAY_HOME", Path.home() / ".claude-relay"))
STATE_DIR = "platform/sample-site"      # under HOME_DIR: catalog-map.json, the pictures' cache
MAP_FILE = "catalog-map.json"
PLATFORMS_FILE = Path(__file__).resolve().parents[2] / "src" / "prm" / "platforms.py"
HANDCARDS_FILE = Path(__file__).resolve().parents[2] / "src" / "prm" / "handcards.py"     # (its 2×2 collage test)
DRAFT_CONTEXT_FILE = Path(__file__).resolve().parent / "draft_context.py"
TASK_STAGE_FILE = Path(__file__).resolve().parent / "task_stage.py"
VISUAL_FILE = Path(__file__).resolve().parents[2] / "sample_site" / "visual.py"

_OWNER = re.compile(r"^[0-9A-Za-z_-]{1,32}$")
_CODE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z_-]{2,63}$")          # a style code / an item code of 聚水潭 (the site's too)
_REF = re.compile(r"^[0-9A-Za-z:_-]{1,64}$")
_ACCOUNT = re.compile(r"^[0-9A-Za-z_.][0-9A-Za-z_.-]{1,39}$")    # an 抖音号 as the site takes it
_KEY = re.compile(r"^[0-9a-f]{32}$")
_LOOPBACK = ("127.0.0.1", "localhost", "::1")
PHONE_TOKEN = re.compile(r"^〈手机\d+〉$")

# What a creator reads (kb's wording rules: 老师 / 您, no 送 / 免费 / 包邮, no count promised, no dates).
LINK_TEXT = "老师，我们把在售的款式放在这个页面了，您看看喜欢哪几款，直接在上面选就可以：\n{url}"
ORDER_REPLY = "老师，您选的款我们收到啦，已经在安排了～"
SHEET_PREFIX = "选款单-"
SHEET_WHY = "她在选款网站上自己选的款（每一顶的图和名字）；只给运营看，不发给达人"
NO_PHOTO_CHECK = "她在选款网站上自己点的款，编码是我们目录里的：不用对图"

IMAGE_URL = ("https://newmagic.oss-accelerate.aliyuncs.com/magic/ACE7CN/{style}/sku_squares/"
             "square_{style}_{colour}.jpg")
IMAGE_MAX_BYTES = 400 * 1024            # the site's own cap
IMAGE_SOURCE_MAX = 12 * 1024 * 1024     # what is downloaded at most
IMAGE_EDGE = 640                        # the longer edge after shrinking
JST_GAP_SEC = 3.0                       # between two read-only 聚水潭 calls
MAX_STYLES = 60
FULL_SOURCE = "full"                   # every on-sale style the shop catalogue and the hat index both know
FULL_MAX_STYLES = 3000                  # the site's guard for the page's weight (the old sources keep MAX_STYLES = 60)
FULL_HEAVY_STYLES = 1500                # ... from here on the catalogue says the page is getting heavy
AKA_MAX, AKA_TEXT = 16, 80              # a style's other names on the site (sample_site/catalog.py MAX_AKA, MAX_AKA_TEXT)
SALES_SHOPS = (("DY", "抖店"), ("XHS", "小红书店"), ("TB", "淘宝店"))   # whose sales a full catalogue is ordered by
SITE_MAX_COLOURS, SITE_MAX_SIZES, SITE_MAX_STYLE_IMAGES = 40, 12, 8   # the site's limits for one style (sample_site/catalog.py)
FULL_GROUP = "主推货盘"
FULL_REST_GROUP = "全店图库"
DEFAULT_HAT_INDEX = "~/.claude-relay/platform/hat-index"
TB_SOURCE, HOT_SOURCE = "tb_shop", "jst_hot30"
HUOPAN_SOURCE = "huopan"                # the 货盘's own list (``build_huopan``)
HUOPAN_GROUP = "上新"                    # the group the 上新 picture's styles make on the site, after the 货盘's
HUOPAN_MAX_NO = 999                     # the site's cap on a 货盘 number
TB_PERIODS = {30: "sale30d", 15: "sale15d", 7: "sale7d"}     # catalog.days -> the column of `jst shop-goods --all`
STYLE_BATCH = 25                        # item codes one `jst sku-styles` call asks about (the CLI's own cap)
WALK_MAX = 60                           # how far down the ranking the builder walks for its top_n showable styles
STYLE_IMAGES_MAX = 8                    # the site's cap on a style's extra pictures (sample_site/catalog.py)

DEFAULTS = {
    "url": "", "token_file": "", "token": "", "owner": "main", "timeout_sec": 20,
    "max_items": 3, "expires_days": 14, "link_text": LINK_TEXT, "order_reply": ORDER_REPLY,
    "audit": True, "shop": "dy", "logistics": "",
    "catalog": {"source": "tb_shop", "days": 30, "top_n": 20, "walk_max": 60, "tb_listings": 300,
                "pinned": [], "excluded": [], "styles": [], "names": {},
                "descs": {}, "min_stock": 1, "image_url": IMAGE_URL, "image_hosts": [], "prefer_items": [],
                "extra_images": 4, "huopan_file": "", "huopan_new_file": "", "huopan_stock": False,
                "hat_index": "", "order": "sales"},
}


class SiteError(Exception):
    """Something the site (or this Mac's settings for it) refused; ``verdict`` says which kind: ``unconfigured``,
    ``unauthorized``, ``unreachable``, ``refused`` (a 4xx with the site's own message), ``error``."""

    def __init__(self, verdict: str, message: str):
        super().__init__(message)
        self.verdict = verdict


# ── settings ────────────────────────────────────────────────────────────────

def settings_of(config: dict) -> dict:
    """The ``sample_site`` block of config.json with its defaults, checked (``SiteError("unconfigured")`` says what is
    wrong, in words an operator can act on).  The token is read later (``read_token``): it is never kept here."""
    block = (config or {}).get(KEY)
    if not isinstance(block, dict) or not str(block.get("url") or "").strip():
        raise SiteError("unconfigured", f"{_this()}还没配选款网站：在 ~/.claude-relay/config.json 里加 sample_site"
                                        "（url、token_file），见 tools/claude_relay/config.example.json")
    out = {**DEFAULTS, **{k: v for k, v in block.items() if k in DEFAULTS and k != "catalog"}}
    catalog = block.get("catalog") if isinstance(block.get("catalog"), dict) else {}
    out["catalog"] = {**DEFAULTS["catalog"], **{k: v for k, v in catalog.items() if k in DEFAULTS["catalog"]}}
    out["url"] = str(out["url"]).strip().rstrip("/")
    parts = urllib.parse.urlsplit(out["url"])
    if parts.scheme not in ("https", "http") or not parts.hostname:
        raise SiteError("unconfigured", "sample_site.url 要是网站的地址，比如 https://xuan.example.com")
    if parts.scheme == "http" and parts.hostname not in _LOOPBACK:
        raise SiteError("unconfigured", "sample_site.url 要用 https：管理密钥和收货信息不走明文（只有本机地址可以用 http）")
    if not _OWNER.match(str(out["owner"])):
        raise SiteError("unconfigured", "sample_site.owner 只能是字母、数字、_、-，最多 32 个")
    for key, low, high in (("max_items", 1, 10), ("expires_days", 1, 90), ("timeout_sec", 3, 120)):
        value = out[key]
        if isinstance(value, bool) or not isinstance(value, int) or not (low <= value <= high):
            raise SiteError("unconfigured", f"sample_site.{key} 要是 {low}–{high} 的整数")
    for key in ("link_text", "order_reply"):
        if not isinstance(out[key], str) or not out[key].strip() or len(out[key]) > 400:
            raise SiteError("unconfigured", f"sample_site.{key} 要是一句话（最多 400 个字）")
    if "{url}" not in out["link_text"]:
        raise SiteError("unconfigured", "sample_site.link_text 里要有 {url}（链接放在那儿）")
    if "{" in out["order_reply"] or "}" in out["order_reply"]:
        raise SiteError("unconfigured", "sample_site.order_reply 里不能有花括号（寄样单的回复没有占位符）")
    out["audit"] = out["audit"] is not False
    if out["shop"] != "dy":
        raise SiteError("unconfigured", "sample_site.shop 现在只支持 dy（抖店的商品）")
    return out


def read_token(conf: dict) -> str:
    """The site's admin token: the first line of ``token_file`` (kept 0600 outside the repository), else ``token``."""
    path = str(conf.get("token_file") or "").strip()
    token = ""
    if path:
        try:                                             # (utf-8-sig: a file Notepad saved with a BOM reads the same)
            token = Path(path).expanduser().read_text(encoding="utf-8-sig").strip().splitlines()[0].strip()
        except (OSError, IndexError):
            raise SiteError("unconfigured", f"读不到选款网站的管理密钥文件：{path}") from None
        except ValueError:                               # not UTF-8: PowerShell 5's ">" writes UTF-16
            raise SiteError("unconfigured", f"选款网站的管理密钥文件不是 UTF-8 的文字（{path}）：用记事本另存为 UTF-8，"
                                            "文件里只有密钥那一行") from None
    token = token or str(conf.get("token") or "").strip()
    if len(token) < 32:
        raise SiteError("unconfigured", "选款网站的管理密钥没配（sample_site.token_file，文件里一行、至少 32 个字符）")
    if not token.isascii() or any(c.isspace() for c in token):       # (it goes into an HTTP header as it is)
        raise SiteError("unconfigured", "选款网站的管理密钥里有空格或不是英文、数字、符号的字（sample_site.token_file）："
                                        "照老板给的原样再存一次，文件里只有那一行")
    return token


def state_dir(home: Optional[Path] = None) -> Path:
    folder = Path(home or HOME_DIR) / STATE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(folder, 0o700)
    except OSError:
        pass
    return folder


# ── the site's admin API ────────────────────────────────────────────────────

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect (security review 2026-11-13 #9): urllib would send the request again, its
    ``Authorization`` header with it, to wherever a 3xx points, another host over plain http too."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None                                      # (urllib then raises the 3xx as an HTTPError)


_OPENER = urllib.request.build_opener(_NoRedirect)


def open_no_redirect(request, timeout):
    """``urlopen`` that answers a redirect with its HTTPError instead of following it."""
    return _OPENER.open(request, timeout=timeout)


class SiteClient:
    """The admin API of the site.  ``opener(request, timeout)`` is ``open_no_redirect`` by default (tests hand in
    their own): a redirect is an error (``refused``), never followed."""

    def __init__(self, url: str, token: str, timeout: float = 20, opener: Optional[Callable] = None):
        self.url, self._token, self.timeout = url.rstrip("/"), token, timeout
        self._open = opener or open_no_redirect

    def _call(self, method: str, path: str, body=None, raw: Optional[bytes] = None, content_type: str = "",
              content_encoding: str = ""):
        data, headers = None, {"Authorization": f"Bearer {self._token}", "Accept": "application/json"}
        if raw is not None:
            data, headers["Content-Type"] = raw, content_type or "application/octet-stream"
            if content_encoding:
                headers["Content-Encoding"] = content_encoding
        elif body is not None:
            data, headers["Content-Type"] = json.dumps(body, ensure_ascii=False).encode("utf-8"), "application/json"
        request = urllib.request.Request(f"{self.url}/admin/api/{path}", data=data, method=method, headers=headers)
        try:
            with self._open(request, self.timeout) as answer:
                text = answer.read(4 * 1024 * 1024)
        except urllib.error.HTTPError as e:
            code, said = e.code, ""
            try:
                value = json.loads(e.read(65536).decode("utf-8", "replace"))
                said = str(value.get("message") or value.get("error") or "")[:200] if isinstance(value, dict) else ""
            except Exception:
                pass
            if 300 <= code < 400:                         # (never followed: the key would go along)
                raise SiteError("refused", f"选款网站答了一个跳转（{code}）：sample_site.url 要写最终的 https 地址，"
                                           "机器人不跟着跳（管理密钥不能带去别处）") from None
            if code in (401, 403):
                raise SiteError("unauthorized", f"选款网站不认{_this()}的管理密钥（换过密钥？问老板要新的）") from None
            verdict = "refused" if 400 <= code < 500 and code != 429 else "error"
            raise SiteError(verdict, f"选款网站答 {code}" + (f"：{said}" if said else "")) from None
        except (urllib.error.URLError, OSError, TimeoutError) as e:
            reason = getattr(e, "reason", e)
            raise SiteError("unreachable", f"连不上选款网站（{type(reason).__name__}）") from None
        try:
            value = json.loads(text.decode("utf-8"))
        except ValueError:
            raise SiteError("error", "选款网站的回答读不出来（不是 JSON：地址对吗？）") from None
        if not isinstance(value, dict) or value.get("ok") is not True:
            raise SiteError("error", "选款网站的回答不对（没有 ok）")
        return value

    def status(self) -> dict:
        return self._call("GET", "status")

    def image_keys(self) -> set:
        return {k for k in self._call("GET", "images").get("keys") or [] if isinstance(k, str)}

    def put_image(self, key: str, data: bytes, content_type: str = "image/jpeg") -> dict:
        return self._call("PUT", f"images/{key}", raw=data, content_type=content_type)

    def put_catalog(self, doc: dict) -> dict:
        return self._call("PUT", "catalog", body=doc)

    def put_visual_index(self, entries: list) -> dict:
        # A thousand colours × 96 float values does not fit the site's 16 MiB JSON cap uncompressed.
        raw = json.dumps({"entries": entries}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        return self._call("POST", "visual-index", raw=gzip.compress(raw), content_type="application/json",
                          content_encoding="gzip")

    def create_link(self, *, ref: str, owner: str, max_items: int, expires_days: int, ask_account: bool = False,
                    general: bool = False, max_uses: Optional[int] = None, platform: Optional[str] = None,
                    tier_level: Optional[int] = None, tier_label: Optional[str] = None,
                    visible_groups: Optional[list] = None) -> dict:
        body = {"ref": ref, "owner": owner, "kind": "general" if general else "personal", "max_items": max_items,
                "expires_days": expires_days, "ask_account": bool(ask_account)}
        if general and max_uses:
            body["max_uses"] = max_uses
        for key, value in (("platform", platform), ("tier_level", tier_level), ("tier_label", tier_label),
                           ("visible_groups", visible_groups)):
            if value is not None:
                body[key] = value
        value = self._call("POST", "links", body=body)
        if not str(value.get("url") or "").startswith(("https://", "http://")):
            raise SiteError("error", "选款网站建了链接，可回答里没有地址")
        return value

    def pull(self, owner: str) -> list:
        value = self._call("POST", "submissions/pull", body={"owner": owner}).get("submissions")
        return [s for s in value if isinstance(s, dict)] if isinstance(value, list) else []

    def ack(self, owner: str, ids: list) -> dict:
        return self._call("POST", "submissions/ack", body={"owner": owner, "ids": list(ids)})

    def picture(self, key: str) -> bytes:
        """A catalogue picture as the site serves it to everybody (``/img/<key>``; for the 选款单)."""
        if not _KEY.match(str(key or "")):
            raise SiteError("error", "图片的编号不对")
        request = urllib.request.Request(f"{self.url}/img/{key}", method="GET")
        try:
            with self._open(request, self.timeout) as answer:
                return answer.read(IMAGE_MAX_BYTES + 1)[:IMAGE_MAX_BYTES]
        except (urllib.error.URLError, OSError, TimeoutError):   # (a redirect too: an HTTPError)
            raise SiteError("unreachable", "选款网站的图片没取到") from None


def client_of(config: dict, opener: Optional[Callable] = None) -> tuple:
    """``(SiteClient, settings)`` of this Mac's config.json, or ``SiteError``."""
    conf = settings_of(config)
    return SiteClient(conf["url"], read_token(conf), timeout=conf["timeout_sec"], opener=opener), conf


# ── which styles (the ranking is pluggable) ─────────────────────────────────

def _codes(value) -> list:
    out = []
    for code in value if isinstance(value, list) else []:
        code = str(code).strip()
        if _CODE.match(code) and code not in out:
            out.append(code)
    return out


def rank_manual(conf: dict, jst: Callable, sleep: Callable = time.sleep) -> list:
    """The hand-kept list (``catalog.styles``: style codes in the order to show)."""
    return [{"code": code, "name": "", "sales": None} for code in _codes(conf.get("styles"))]


def _sold(row: dict, field: str = "sale30d") -> float:
    value = row.get(field)
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else -1


def rank_jst_hot30(conf: dict, jst: Callable, sleep: Callable = time.sleep) -> list:
    """聚水潭「近 30 天热卖」（`jst goods --sort hot30`，平台给前 50 款）：ERP 里所有店铺合起来的销量，不是只算淘宝店。"""
    data = jst(["goods", "--sort=hot30", "--page-size=50"])
    rows = [r for r in (data.get("rows") or []) if isinstance(r, dict) and _CODE.match(str(r.get("styleCode") or ""))]
    for index, row in enumerate(rows):
        row["_at"] = index
    rows.sort(key=lambda r: (-_sold(r), r["_at"]))
    return [{"code": str(r["styleCode"]), "name": str(r.get("name") or "").strip(),
             "sales": _sold(r) if _sold(r) >= 0 else None} for r in rows]


def rank_tb_shop(conf: dict, jst: Callable, sleep: Callable = time.sleep) -> list:
    """淘宝店自己的销量（默认的来源，2026-11-13 子账号开了淘宝店的权限）：`jst shop-goods --platform=TB --all` 列出这家店在售
    的全部商品，每行有近 30 / 15 / 7 天的销量（``catalog.days``，默认 30）和**一个** ERP 商品编码。同一款常常挂着几个淘宝
    商品（卖得最好的那款 2 个，有的 5 个），所以先用 `jst sku-styles` 查每个编码是哪一款（老的单色款也是查出来的：款号 =
    编码去掉尺码，不靠猜），把销量按款加起来再排；销量一样的，最好卖的那个商品排在前面的款在前。只查卖得最好的
    ``catalog.tb_listings``（默认 300）个商品的款号：后面的长尾销量很小，查它们要多发十几次请求。
    列表是空的、一件都没卖、平台不给看（别的子账号没有这个权限）：``SiteError``，``build_catalog`` 退回 jst_hot30。"""
    days = conf.get("days") if conf.get("days") in TB_PERIODS else 30
    field = TB_PERIODS[days]
    data = jst(["shop-goods", "--platform=TB", "--all"])
    rows = [r for r in (data.get("rows") or []) if isinstance(r, dict) and _CODE.match(str(r.get("itemCode") or ""))
            and _sold(r, field) > 0]
    if not rows:
        raise SiteError("empty", f"淘宝店的商品列表里没有近 {days} 天卖出去的商品（列表是空的，或者这个子账号看不到淘宝店）")
    for index, row in enumerate(rows):
        row["_at"] = index
    rows.sort(key=lambda r: (-_sold(r, field), r["_at"]))
    most = conf.get("tb_listings")
    rows = rows[:most if isinstance(most, int) and not isinstance(most, bool) and 20 <= most <= 2000 else 300]
    codes = []
    for row in rows:
        if row["itemCode"] not in codes:
            codes.append(str(row["itemCode"]))
    style_of, stock_of = {}, {}
    for start in range(0, len(codes), STYLE_BATCH):
        sleep(JST_GAP_SEC)
        answer = jst(["sku-styles", "--codes=" + ",".join(codes[start:start + STYLE_BATCH])])
        for found in answer.get("rows") or []:
            if isinstance(found, dict) and _CODE.match(str(found.get("styleCode") or "")):
                style_of[str(found.get("itemCode"))] = str(found["styleCode"])
                have = found.get("styleStock")           # the style's 可用库存 over all its SKUs (None: not told)
                if isinstance(have, (int, float)) and not isinstance(have, bool):
                    stock_of[str(found["styleCode"])] = have
    merged: dict = {}
    for index, row in enumerate(rows):                   # (best seller first: a style's place among ties)
        style = style_of.get(str(row["itemCode"]))
        if style is None:
            continue                                     # (a code the ERP does not know: no style to show)
        entry = merged.setdefault(style, {"code": style, "name": "", "sales": 0, "listings": 0, "_at": index,
                                          "title": str(row.get("title") or "").strip()[:30]})
        entry["sales"] += _sold(row, field)
        entry["listings"] += 1
    if not merged:
        raise SiteError("empty", "淘宝店卖得最好的商品，编码在聚水潭里都查不到款号")
    ranked = sorted(merged.values(), key=lambda e: (-e["sales"], e["_at"]))
    return [{"code": e["code"], "name": "", "sales": e["sales"], "listings": e["listings"], "title": e["title"],
             "stock": stock_of.get(e["code"])} for e in ranked]


RANKERS = {TB_SOURCE: rank_tb_shop, HOT_SOURCE: rank_jst_hot30, "manual": rank_manual}
SOURCE_NAMES = {TB_SOURCE: "淘宝店近 {days} 天的销量（按款合并）", HOT_SOURCE: "聚水潭近 30 天热卖（所有店铺合起来）",
                "manual": "手写的款号单"}


def walk_order(ranked: list, conf: dict) -> tuple:
    """``(pinned, rest, walk)``: the styles to try, in order.  ``pinned`` (``catalog.pinned``, not excluded) always go in
    when they can be shown; ``rest`` is the ranking without the pinned and the excluded ones (``catalog.excluded``):
    the builder walks down it and takes the first ``top_n`` it can show, reading at most ``walk`` styles' details
    (``catalog.walk_max``, default WALK_MAX; a style 聚水潭 says has no stock at all is passed over unread)."""
    pinned, excluded = _codes(conf.get("pinned")), set(_codes(conf.get("excluded")))
    known = {r["code"]: r for r in ranked}
    first = [known.get(code) or {"code": code, "name": "", "sales": None} for code in pinned if code not in excluded]
    rest = [r for r in ranked if r["code"] not in excluded and r["code"] not in pinned]
    walk = conf.get("walk_max")
    walk = walk if isinstance(walk, int) and not isinstance(walk, bool) and 1 <= walk <= 200 else WALK_MAX
    return first[:MAX_STYLES], rest, walk


def top_n_of(conf: dict) -> int:
    top_n = conf.get("top_n")
    return top_n if isinstance(top_n, int) and not isinstance(top_n, bool) and 0 <= top_n <= MAX_STYLES else 20


# ── one style: colours, sizes, real stock, the shop's product ───────────────

def real_stock(sku: dict) -> Optional[int]:
    """What is really on the shelf: 库存 − 虚拟库存 (the platforms' ~1000 a colour is virtual); without both
    numbers, 可用库存; None when 聚水潭 gave nothing to go by."""
    stock, virtual, available = sku.get("stock"), sku.get("virtualQty"), sku.get("availableStock")

    def number(value):
        return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None

    if number(stock) is not None:
        return int(number(stock) - (number(virtual) or 0))
    return int(number(available)) if number(available) is not None else None


_SPEC_HEAD = re.compile(r"^\s*(?:尺码|尺寸|规格)\s*[:：]\s*")


def size_label(spec) -> str:
    """A size as the page shows it, from 聚水潭's ``spec`` (「尺码:F(52-60cm)」, 「尺码:M(56-58cm)」): the label's head off,
    a lone F written 均码; nothing there: 均码."""
    text = _SPEC_HEAD.sub("", str(spec or "").strip())
    text = re.sub(r"^F(?=$|[\s(（])", "均码", text)
    return text[:60] or "均码"


_COLOUR_HEAD = re.compile(r"^\s*颜色(?:分类)?\s*[:：]\s*")


def colour_label(colour) -> str:
    """A colour as the page shows it (and as its picture is named): 聚水潭 writes some as 「颜色:水蓝」 (seen in the real
    dry run, 2026-11-13); nothing there: 默认."""
    return _COLOUR_HEAD.sub("", str(colour or "").strip())[:60] or "默认"


def shop_index(products: Optional[dict], shop: str = "dy", *, on_sale_only: bool = False) -> dict:
    """聚水潭 item code -> the shop's products that sell it, from kb/products.json (the SKUs' ``code``):
    ``{code: [{"item_id", "sku_id", "title", "image_file"}]}``.  ``on_sale_only`` is for ``full``: the old sources keep
    their historical treatment of a SKU whose catalogue row says nothing about its sale state."""
    index: dict = {}
    part = ((products or {}).get("platforms") or {}).get(shop) or {}
    for item in part.get("items") or []:
        if not isinstance(item, dict):
            continue
        for sku in item.get("skus") or []:
            if on_sale_only and isinstance(sku, dict) and sku.get("on_sale") is False:
                continue
            code = str((sku or {}).get("code") or "")
            if _CODE.match(code) and sku.get("id"):
                index.setdefault(code, []).append({"item_id": str(item.get("id") or ""), "sku_id": str(sku["id"]),
                                                   "title": str(item.get("title") or ""),
                                                   "image_file": str(item.get("image_file") or "")})
    return index


def pick_products(codes: list, index: dict, prefer=()) -> dict:
    """Which shop product each code of ONE style is ordered from (``{code: entry}``; a code no product sells is left
    out).  A code sold by several products goes to: one named in ``prefer`` (``catalog`` has none by default), else
    the product that sells the most codes of this style (so a style's hats come from one product where they can), not
    a 专属 one when there is another, the smaller product id last (always the same choice)."""
    cover: dict = {}
    for code in codes:
        for entry in index.get(code) or []:
            cover[entry["item_id"]] = cover.get(entry["item_id"], 0) + 1
    prefer = [str(p) for p in prefer or ()]
    out = {}
    for code in codes:
        entries = index.get(code) or []
        if not entries:
            continue
        out[code] = min(entries, key=lambda e: (e["item_id"] not in prefer, "专属" in e["title"],
                                                -cover.get(e["item_id"], 0), e["item_id"]))
    return out


def style_entry(style: dict, detail: dict, index: dict, conf: dict, stock: bool = True) -> tuple:
    """One style for the site and for the map: ``(entry | None, mapping, notes)``.  ``entry``: ``{"code", "name",
    "desc"?, "colours": [{"name", "sizes": [{"label", "sku"}]}]}`` (pictures are added by ``build_catalog``); only
    SKUs really in stock (``real_stock`` ≥ ``min_stock``) that a shop product sells; ``stock`` False (the 货盘 source:
    stock decides nothing there) keeps every SKU a shop product sells, whatever 聚水潭 says of its stock.  ``mapping``: ``{sku: {"shop",
    "item_id", "sku_id", "style", "name", "colour", "size"}}``.  ``notes``: what was left out and why (for the
    operator; nothing of it reaches the site)."""
    code, notes = style["code"], []
    least = conf.get("min_stock")
    least = least if isinstance(least, int) and not isinstance(least, bool) and least >= 1 else 1
    skus = [s for s in (detail.get("skus") or []) if isinstance(s, dict) and _CODE.match(str(s.get("itemCode") or ""))]
    if not skus:
        return None, {}, [f"{code}：聚水潭里没读到这一款的 SKU"]
    stocked = []
    for sku in skus:
        have = real_stock(sku)
        if stock and (have is None or have < least):
            continue
        stocked.append(sku)
    chosen = pick_products([s["itemCode"] for s in stocked], index, prefer=conf.get("prefer_items") or ())
    unsold = [s["itemCode"] for s in stocked if s["itemCode"] not in chosen]
    if unsold:
        notes.append(f"{code}：{len(unsold)} 个编码抖店商品目录里没有（没上架，或者目录该同步了），没放上网站")
    names = conf.get("names") if isinstance(conf.get("names"), dict) else {}
    descs = conf.get("descs") if isinstance(conf.get("descs"), dict) else {}
    name = str(names.get(code) or style.get("name") or skus[0].get("name") or "").strip()[:60]
    if not name:
        return None, {}, [f"{code}：没有款名（在 catalog.names 里给它起一个）"]
    colours, mapping = [], {}
    for sku in stocked:
        item_code = sku["itemCode"]
        if item_code not in chosen:
            continue
        colour = colour_label(sku.get("colour"))
        size = size_label(sku.get("spec"))
        entry = next((c for c in colours if c["name"] == colour), None)
        if entry is None:
            entry = {"name": colour, "sizes": []}
            colours.append(entry)
        if any(s["label"] == size for s in entry["sizes"]):
            notes.append(f"{code}：{colour} {size} 有两个编码，只放了第一个")
            continue
        entry["sizes"].append({"label": size, "sku": item_code})
        mapping[item_code] = {"shop": conf.get("shop") or "dy", "item_id": chosen[item_code]["item_id"],
                              "sku_id": chosen[item_code]["sku_id"], "style": code, "name": name, "colour": colour,
                              "size": size}
    if not colours:
        return None, {}, notes + [f"{code}（{name}）：现在没有能放上网站的颜色，这一款没放"]
    entry = {"code": code, "name": name, "colours": colours}
    desc = str(descs.get(code) or "").strip()[:120]
    if desc:
        entry["desc"] = desc
    return entry, mapping, notes


# ── pictures ────────────────────────────────────────────────────────────────

def image_hosts(conf: dict) -> tuple:
    """The hosts a picture may be downloaded from: the pattern's own and ``catalog.image_hosts``."""
    hosts = {str(h).lower() for h in conf.get("image_hosts") or [] if isinstance(h, str)}
    host = urllib.parse.urlsplit(str(conf.get("image_url") or IMAGE_URL)).hostname
    if host:
        hosts.add(host.lower())
    return tuple(sorted(hosts))


def picture_url(conf: dict, style: str, colour: str) -> str:
    pattern = str(conf.get("image_url") or IMAGE_URL)
    return pattern.format(style=urllib.parse.quote(style, safe=""), colour=urllib.parse.quote(colour, safe=""))


def fetch_picture(url: str, hosts: tuple, timeout: float = 20) -> bytes:
    """Download one picture (https, one of ``hosts``, at most IMAGE_SOURCE_MAX); b"" when it is not there."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or (parts.hostname or "").lower() not in hosts:
        return b""
    try:
        # (no redirect followed here either: the picture comes from one of ``hosts`` or not at all)
        with open_no_redirect(urllib.request.Request(url, headers={"User-Agent": "sample-catalog"}), timeout) as answer:
            data = answer.read(IMAGE_SOURCE_MAX + 1)
    except (urllib.error.URLError, OSError, TimeoutError, ValueError):
        return b""
    return data if 0 < len(data) <= IMAGE_SOURCE_MAX else b""


def _kind(data: bytes) -> str:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return ""


def shrink(data: bytes) -> tuple:
    """``(bytes, content type)`` small enough for the site (a JPEG of at most IMAGE_EDGE on its longer edge, made
    with Pillow when this Python has it), or ``(b"", "")``: not a picture, or too big and no Pillow to shrink it."""
    kind = _kind(data)
    if not kind:
        return b"", ""
    try:
        from PIL import Image
    except Exception:                                    # no Pillow: only a picture that is small already goes
        return (data, kind) if len(data) <= IMAGE_MAX_BYTES else (b"", "")
    try:
        with Image.open(io.BytesIO(data)) as image:
            image = image.convert("RGB")
            image.thumbnail((IMAGE_EDGE, IMAGE_EDGE))
            for quality in (82, 70, 55):
                out = io.BytesIO()
                image.save(out, "JPEG", quality=quality, optimize=True)
                if out.tell() <= IMAGE_MAX_BYTES:
                    return out.getvalue(), "image/jpeg"
    except Exception:
        return b"", ""
    return b"", ""


def image_key(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:32]


def extra_images_of(conf: dict) -> int:
    """``catalog.extra_images``: how many more pictures a style may get besides its colours' own (0: none); anything
    else than an integer 0–STYLE_IMAGES_MAX is the default, 4."""
    most = conf.get("extra_images")
    return most if isinstance(most, int) and not isinstance(most, bool) and 0 <= most <= STYLE_IMAGES_MAX else 4


_HANDCARDS: list = []


def _handcards():
    """src/prm/handcards.py of this checkout, loaded by its path once (None without it: no collage is split)."""
    if not _HANDCARDS:
        try:
            spec = importlib.util.spec_from_file_location("webot_prm_handcards", str(HANDCARDS_FILE))
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        except Exception:
            module = None
        _HANDCARDS.append(module)
    return _HANDCARDS[0]


def collage_cells(data: bytes) -> list:
    """A shop main picture that is clearly a 2×2 collage (four model photos, as many of the shop's are), as its four
    cells, JPEG bytes in reading order: the seams are found by the hand cards' own test (``handcards.collage_cells``,
    the same seam search its 四宫格 crop uses).  [] for anything else, and without Pillow or src/prm/handcards.py."""
    module = _handcards()
    if module is None or not _kind(data):
        return []
    try:
        from PIL import Image
        with Image.open(io.BytesIO(data)) as source:
            image = source.convert("RGB")
        boxes = module.collage_cells(image)
        out = []
        for box in boxes or []:
            cell = io.BytesIO()
            image.crop(box).save(cell, "JPEG", quality=90)
            out.append(cell.getvalue())
        return out
    except Exception:
        return []


def style_pictures(colours: list, style_map: dict, index: dict, local_image: Optional[Callable], most: int) -> list:
    """A style's extra pictures for the site's gallery: ``[(key, bytes, type)]``, the main picture (kb/products.json's
    ``image_file``, read by ``local_image``) of each shop product its codes are ordered from, in the colours' order;
    one that is clearly a 2×2 collage gives its four cells instead (``collage_cells``, reading order); shrunk like the
    colours' own, never one of the colours' own pictures (``image_key``: a colour that fell back to the collage keeps
    it whole) nor twice, at most ``most``."""
    if local_image is None or most <= 0:
        return []
    products, seen = [], set()
    for colour in colours:
        for size in colour["sizes"]:
            item = (style_map.get(size["sku"]) or {}).get("item_id")
            if item and item not in seen:
                seen.add(item)
                products.append(next((e for e in index.get(size["sku"]) or [] if e["item_id"] == item), {}))
    keys = {c["image"] for c in colours}
    out = []
    for product in products:
        raw = local_image(product) or b""
        for picture in collage_cells(raw) or [raw]:
            data, kind = shrink(picture)
            if data and image_key(data) not in keys:
                keys.add(image_key(data))
                out.append((image_key(data), data, kind))
                if len(out) >= most:
                    return out
    return out


# ── the catalogue ───────────────────────────────────────────────────────────

def build_catalog(conf: dict, *, jst: Optional[Callable], products: Optional[dict], fetch: Optional[Callable] = None,
                  local_image: Optional[Callable] = None, sleep: Callable = time.sleep, say: Callable = None,
                  reserved: Optional[Callable] = None, hat_index=None) -> dict:
    """The catalogue by this Mac's rule: ``{"doc", "images": {key: (bytes, type)}, "map", "notes", "source", "styles":
    [{"rank", "code", "name", "sales", "colours"}], "skipped": [{"rank", "code", "name", "sales", "why"}]}``.

    The ranking comes from ``catalog.source`` (``RANKERS``; the Taobao shop's own sales by default, and when that
    cannot be read — an empty list, a sub-account without the shop — 聚水潭's hot30 instead, said in ``notes``).
    「前 N」 means N styles a creator can really pick: the pinned styles first, then down the ranking (at most
    ``catalog.walk_max`` styles read; one whose style-level stock 聚水潭 gave as 0 is passed over without a read)
    taking the first ``top_n`` that have at least one colour really in stock, sold by a 抖店 product and with a picture; the higher-ranked ones passed over are in ``skipped`` with why (what the boss
    would expect to find and does not).  ``jst(words) -> dict`` runs one read-only 聚水潭 command (``JST_GAP_SEC``
    apart); ``products``: kb/products.json; ``fetch(url) -> bytes`` downloads a picture; ``local_image(entry) ->
    bytes`` gives the shop product's main picture when a colour has none of its own, and a style's extra pictures
    (``style_pictures``, at most ``catalog.extra_images``: the site shows them after the colours').  Nothing is
    written and nothing is sent to the site here."""
    say = say or (lambda text: None)
    catalog_conf = conf["catalog"]
    source = str(catalog_conf.get("source") or "")
    if source == HUOPAN_SOURCE:
        return build_huopan(conf, jst=jst, products=products, fetch=fetch, local_image=local_image, sleep=sleep,
                            say=say)
    if source == FULL_SOURCE:
        return build_full(conf, products=products, fetch=fetch, local_image=local_image, say=say,
                          reserved=reserved, hat_index=hat_index, jst=jst, sleep=sleep)
    if source not in RANKERS:
        raise SiteError("unconfigured", f"catalog.source 只能是 {'、'.join([*RANKERS, HUOPAN_SOURCE, FULL_SOURCE])}")
    notes = []
    try:
        ranked = RANKERS[source](catalog_conf, jst, sleep)
    except SiteError as e:
        if source != TB_SOURCE:
            raise
        # (another sub-account without the Taobao shop, or a shop that sold nothing: the catalogue still comes out)
        notes.append(f"淘宝店的销量没读到（{e}）：这次改按聚水潭近 30 天热卖排（所有店铺合起来的销量）")
        say(notes[-1])
        source = HOT_SOURCE
        sleep(JST_GAP_SEC)
        ranked = RANKERS[source](catalog_conf, jst, sleep)
    pinned, rest, walk = walk_order(ranked, catalog_conf)
    if not pinned and not rest:
        raise SiteError("unconfigured", "一款都没挑出来：catalog.source 是 manual 时在 catalog.styles 里写款号，"
                                        "别的来源看排行有没有读到")
    days = catalog_conf.get("days") if catalog_conf.get("days") in TB_PERIODS else 30
    say(f"来源：{SOURCE_NAMES[source].format(days=days)}；排行里 {len(ranked)} 款，最多读 {walk} 款的明细")
    index = shop_index(products, conf.get("shop") or "dy")
    hosts = image_hosts(catalog_conf)
    fetch = fetch or (lambda url: fetch_picture(url, hosts))
    rank_of = {r["code"]: n for n, r in enumerate(ranked, 1)}
    doc, images, mapping, shown, skipped = {"styles": []}, {}, {}, [], []
    asked = [0]

    def one(style: dict) -> bool:
        """Read one style and add it when it can be shown; else note why it was passed over."""
        have = style.get("stock")
        if isinstance(have, (int, float)) and not isinstance(have, bool) and have <= 0:
            # (聚水潭's 可用库存 of the whole style is 0: no colour can pass, its details are not read)
            skipped.append({"rank": rank_of.get(style["code"]), "code": style["code"],
                            "name": str(style.get("title") or style.get("name") or "")[:60], "sales": style.get("sales"),
                            "why": "聚水潭里这一款现在没有现货（整款可用库存是 0），没读明细"})
            return False
        if asked[0] or source != "manual":
            sleep(JST_GAP_SEC)
        asked[0] += 1
        detail = jst(["goods-detail", f"--style-code={style['code']}"])
        entry, style_map, style_notes = style_entry(style, detail, index, {**catalog_conf, "shop": conf.get("shop")})
        colours = []
        for colour in (entry or {}).get("colours") or []:
            data, kind = shrink(fetch(picture_url(catalog_conf, style["code"], colour["name"])))
            if not data and local_image is not None:
                first = style_map[colour["sizes"][0]["sku"]]
                data, kind = shrink(local_image(next((e for e in index.get(colour["sizes"][0]["sku"]) or []
                                                      if e["item_id"] == first["item_id"]), {})) or b"")
            if not data:
                style_notes.append(f"{style['code']}（{entry['name']}）{colour['name']}：没有图，这个颜色没放")
                for size in colour["sizes"]:
                    style_map.pop(size["sku"], None)
                continue
            key = image_key(data)
            images[key] = (data, kind)
            colours.append({**colour, "image": key})
        extra = style_pictures(colours, style_map, index, local_image, extra_images_of(catalog_conf))
        for key, data, kind in extra:
            images[key] = (data, kind)
        if entry is not None and not colours:
            style_notes.append(f"{style['code']}（{entry['name']}）：一个有图的颜色都没有，这一款没放")
        notes.extend(style_notes)
        if not colours:
            skus = [k for k in (detail.get("skus") or []) if isinstance(k, dict)]
            name = (entry or {}).get("name") or str((skus[0].get("name") if skus else "") or style.get("name") or "")
            skipped.append({"rank": rank_of.get(style["code"]), "code": style["code"], "name": name[:60],
                            "sales": style.get("sales"), "why": (style_notes[-1] if style_notes else "没有能放上网站的颜色")})
            return False
        doc["styles"].append({**entry, "colours": colours, **({"images": [k for k, _d, _t in extra]} if extra else {})})
        mapping.update(style_map)
        shown.append({"rank": rank_of.get(style["code"]), "code": style["code"], "name": entry["name"],
                      "sales": style.get("sales"), "pictures": len({c["image"] for c in colours}) + len(extra),
                      "colours": [f"{c['name']}（{'/'.join(z['label'] for z in c['sizes'])}）" for c in colours]})
        say(f"{len(doc['styles'])}. {entry['name']}：{len(colours)} 个颜色、{shown[-1]['pictures']} 张图")
        return True

    for style in pinned:
        one(style)
    want, taken = top_n_of(catalog_conf), 0
    read_before = asked[0]
    for style in rest:
        if taken >= want or len(doc["styles"]) >= MAX_STYLES or asked[0] - read_before >= walk:
            break
        taken += 1 if one(style) else 0
    if taken < want and len(rest) and source != "manual":
        notes.append(f"顺着排行读了 {asked[0] - read_before} 款的明细（没现货的 {sum(1 for k in skipped if '没读明细' in k['why'])} 款没读），"
                     f"只有 {taken} 款能放上网站（想要 {want} 款）：排行不够长，或者 catalog.walk_max 调大一点")
    if not doc["styles"]:
        raise SiteError("error", "挑出来的款都放不上网站（没有现货、抖店目录里没有、或者没有图）：" + "；".join(notes[:5]))
    return {"doc": doc, "images": images, "map": mapping, "notes": notes, "styles": shown, "skipped": skipped,
            "source": source}


# ── the catalogue from the 货盘 ───────────────────────────────────────────────

def huopan_label(no: int, group: str = "") -> str:
    """「货盘 05」 / 「上新 25」: a number as the 货盘 picture and the site write it."""
    return f"{group or '货盘'} {no:02d}"


def read_huopan(path: str, group: str = "") -> list:
    """One 货盘 list file: make_huopan.py's ``items.json`` (the 货盘) or ``items-new.json`` (the 上新 picture), a JSON
    list with one object a style, in any order: ``n`` (its number on the picture, 1–999), ``dy`` (the 抖店 product
    id), ``short`` (its name on the picture; ``name`` when there is none) and, optional, ``colours`` (the colour names
    on the picture: only counted).  Everything else (price, link, internal names) is never read.  ``[{"no", "dy",
    "name", "colours", "group"}]`` by number; a file that cannot be read or does not look like one: ``SiteError``."""
    where = str(Path(path).expanduser())
    try:
        rows = json.loads(Path(where).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as e:
        raise SiteError("unconfigured", f"货盘的单子读不了：{where}（{type(e).__name__}）") from None
    if not isinstance(rows, list) or not rows:
        raise SiteError("unconfigured", f"货盘的单子不对：{where} 要是一个列表（make_huopan.py 写的 items.json）")
    out, seen = [], set()
    for at, row in enumerate(rows, 1):
        no = row.get("n") if isinstance(row, dict) else None
        if isinstance(no, bool) or not isinstance(no, int) or not 1 <= no <= HUOPAN_MAX_NO:
            raise SiteError("unconfigured", f"货盘的单子 {where} 第 {at} 项：n（货盘序号）要是 1–{HUOPAN_MAX_NO} 的整数")
        if no in seen:
            raise SiteError("unconfigured", f"货盘的单子 {where}：序号 {no} 写了两次")
        seen.add(no)
        item = str(row.get("dy") or "").strip()
        if not re.fullmatch(r"\d{6,24}", item):
            raise SiteError("unconfigured", f"货盘的单子 {where} 第 {at} 项（{no:02d}）：dy 要是抖店商品 ID")
        name = re.sub(r"[\x00-\x1f\x7f]", " ", str(row.get("short") or row.get("name") or "")).strip()[:60]
        if not name:
            raise SiteError("unconfigured", f"货盘的单子 {where} 第 {at} 项（{no:02d}）：没有款名（short）")
        colours = row.get("colours")
        out.append({"no": no, "dy": item, "name": name, "group": group,
                    "colours": len(colours) if isinstance(colours, list) else None})
    return sorted(out, key=lambda e: e["no"])


def _shop_items(products: Optional[dict], shop: str = "dy") -> dict:
    """抖店 product id -> ``{聚水潭 item code: the SKU's own name}`` of its SKUs (kb/products.json), in the listing's
    order."""
    out: dict = {}
    part = ((products or {}).get("platforms") or {}).get(shop) or {}
    for item in part.get("items") or []:
        if isinstance(item, dict) and item.get("id"):
            codes = out.setdefault(str(item["id"]), {})
            for sku in item.get("skus") or []:
                code = str((sku or {}).get("code") or "")
                if _CODE.match(code) and sku.get("id") and code not in codes:
                    codes[code] = str(sku.get("name") or "")
    return out


def split_sizes(skus: list, names: dict) -> list:
    """Two SKUs of one colour that 聚水潭 gives the same size (a style whose ``spec`` is 「尺码:M(56-58cm) L(58-60cm)」 on
    each of its SKUs: seen on two 上新 styles, 2026-11-19) get their own size back, only when it is certain: each code
    ends in its size (``-M`` / ``-L``), the spec names that size (「M(56-58cm)」) and the 抖店 SKU's own name
    (``names``) has it too, and the sizes come out all different.  Anything less: the SKUs are left as they are
    (``style_entry`` then keeps the first and says so).  The SKUs are copied, never changed in place."""
    groups: dict = {}
    for sku in skus:
        groups.setdefault((colour_label(sku.get("colour")), size_label(sku.get("spec"))), []).append(sku)
    apart = {}
    for twins in groups.values():
        if len(twins) < 2:
            continue
        spec = _SPEC_HEAD.sub("", str(twins[0].get("spec") or "").strip())
        found = {}
        for sku in twins:
            code = str(sku.get("itemCode") or "")
            size = code.rsplit("-", 1)[-1].upper() if "-" in code else ""
            if not re.fullmatch(r"[A-Z]{1,3}", size) or size not in names.get(code, "").upper():
                break
            hit = re.search(r"(?<![0-9A-Za-z])" + re.escape(size) + r"\s*[(（][^)）]*[)）]", spec)
            if not hit:
                break
            found[code] = hit.group(0)
        else:
            if len(set(found.values())) == len(twins):
                apart.update(found)
    return [dict(sku, spec=apart[sku["itemCode"]]) if sku.get("itemCode") in apart else sku for sku in skus]


def build_huopan(conf: dict, *, jst: Callable, products: Optional[dict], fetch: Optional[Callable] = None,
                 local_image: Optional[Callable] = None, sleep: Callable = time.sleep, say: Callable = None) -> dict:
    """The catalogue of ``catalog.source: huopan``: the 货盘's own list, so the site and the picture never drift apart
    (re-run ``catalog`` when the 货盘 changes; nothing is kept by hand).  ``catalog.huopan_file`` (the 货盘) and
    ``catalog.huopan_new_file`` (the 上新 picture, optional) are ``read_huopan`` files; their styles come in that order,
    each by its number, the 上新 ones in their own group (HUOPAN_GROUP).  A style is the 抖店 product on the 货盘: its
    SKUs' 聚水潭 codes (kb/products.json) → their styles (`jst sku-styles`) → `jst goods-detail` of each (a style
    聚水潭 says has no stock at all is not read), and then the same checks as every other source (``style_entry``: real
    stock ≥ ``min_stock``, sold by that product (ordered from it), a picture), so no stock, sales, price or product
    id reaches the site.  Stock decides nothing here (2026-11-19: 聚水潭's stock is not the real stock, the boss restocks
    fast, and a number on the 货盘 must be found on the site): every colour the 货盘's product sells goes up, and only a
    product that is not in the 抖店 catalogue, a code 聚水潭 does not know and a colour without a picture are left out;
    ``catalog.huopan_stock: true`` brings the stock rules back (a style 聚水潭 says has no stock is not read, a colour
    needs ``min_stock``).  ``goods-detail`` is read either way: it is where 聚水潭's colour and size names (and so the
    pictures' names) come from.  Two sizes 聚水潭 labels the same are told apart when that is certain
    (``split_sizes``).  ``pinned`` / ``excluded`` / ``top_n`` / ``names`` / ``descs`` do not apply: the 货盘 is the
    list.  The same answer as ``build_catalog`` (``source`` "huopan"); ``styles`` / ``skipped`` carry ``no`` and
    ``group``: ``skipped`` is every 货盘 number a creator will not find on the site, with why."""
    say = say or (lambda text: None)
    catalog_conf = conf["catalog"]
    shop = conf.get("shop") or "dy"
    first, more = (str(catalog_conf.get(k) or "").strip() for k in ("huopan_file", "huopan_new_file"))
    if not first:
        raise SiteError("unconfigured", "catalog.source 是 huopan 时要写 catalog.huopan_file（货盘的单子：make_huopan.py "
                                        "写的 items.json），上新图的单子写 catalog.huopan_new_file")
    entries = read_huopan(first) + (read_huopan(more, HUOPAN_GROUP) if more else [])
    numbers = [e["no"] for e in entries]
    if len(set(numbers)) != len(numbers):
        twice = sorted({n for n in numbers if numbers.count(n) > 1})
        raise SiteError("unconfigured", f"货盘和上新图的单子里有同一个序号：{'、'.join(f'{n:02d}' for n in twice)}")
    if len(entries) > MAX_STYLES:
        raise SiteError("unconfigured", f"货盘的单子一共 {len(entries)} 款，网站这边最多放 {MAX_STYLES} 款")
    stock = catalog_conf.get("huopan_stock") is True
    say(f"来源：货盘（{sum(1 for e in entries if not e['group'])} 款"
        + (f"，上新 {sum(1 for e in entries if e['group'])} 款" if more else "")
        + ("；按库存筛（catalog.huopan_stock）" if stock else "；不按库存筛") + "）")
    index = shop_index(products, shop)
    codes_of = _shop_items(products, shop)
    hosts = image_hosts(catalog_conf)
    fetch = fetch or (lambda url: fetch_picture(url, hosts))
    asked = [0]

    def call(words: list) -> dict:
        if asked[0]:
            sleep(JST_GAP_SEC)
        asked[0] += 1
        return jst(words)

    wanted = []
    for entry in entries:
        for code in codes_of.get(entry["dy"]) or []:
            if code not in wanted:
                wanted.append(code)
    style_of, stock_of = {}, {}
    for start in range(0, len(wanted), STYLE_BATCH):
        answer = call(["sku-styles", "--codes=" + ",".join(wanted[start:start + STYLE_BATCH])])
        for found in answer.get("rows") or []:
            if isinstance(found, dict) and _CODE.match(str(found.get("styleCode") or "")):
                style_of[str(found.get("itemCode"))] = str(found["styleCode"])
                have = found.get("styleStock")
                if isinstance(have, (int, float)) and not isinstance(have, bool):
                    stock_of[str(found["styleCode"])] = have
    doc, images, mapping, shown, skipped, notes = {"styles": []}, {}, {}, [], [], []
    details, owner, used = {}, {}, set()

    def skip(entry: dict, why: str, code: str = "") -> None:
        skipped.append({"no": entry["no"], "group": entry["group"], "code": code, "name": entry["name"],
                        "dy": entry["dy"], "why": why})

    for entry in entries:
        label = huopan_label(entry["no"], entry["group"])
        codes = codes_of.get(entry["dy"])
        if codes is None:
            skip(entry, "抖店商品目录（kb/products.json）里没有这个商品：下架了，或者目录该同步了（worker.py --sync-products）")
            continue
        styles = []
        for code in codes:
            if code in style_of and style_of[code] not in styles:
                styles.append(style_of[code])
        if not styles:
            skip(entry, "这个抖店商品的编码在聚水潭里都查不到款号" if codes else "这个抖店商品在商品目录里没有聚水潭编码")
            continue
        readable = [st for st in styles
                    if not (stock and isinstance(stock_of.get(st), (int, float)) and stock_of[st] <= 0)]
        if not readable:
            skip(entry, "聚水潭里这一款现在没有现货（整款可用库存是 0），没读明细", styles[0])
            continue
        for st in readable:
            if st not in details:
                details[st] = call(["goods-detail", f"--style-code={st}"])
        mine = set(codes)
        skus = split_sizes([k for st in readable for k in (details[st].get("skus") or [])
                            if isinstance(k, dict) and str(k.get("itemCode") or "") in mine], codes)
        lost = [c for c in codes if c not in style_of and c not in {str(k["itemCode"]) for k in skus}]
        if lost:
            notes.append(f"{label}：{len(lost)} 个编码聚水潭里查不到款号，没放上网站")
        twice = sorted({owner[str(k["itemCode"])] for k in skus if str(k["itemCode"]) in owner})
        if twice:
            skus = [k for k in skus if str(k["itemCode"]) not in owner]
            notes.append(f"{label}：有编码和{'、'.join(twice)}是同一批，网站上只放在{twice[0]}")
        code = styles[0] if styles[0] not in used else f"{styles[0]}-{entry['no']}"
        least = catalog_conf.get("min_stock")
        least = least if isinstance(least, int) and not isinstance(least, bool) and least >= 1 else 1
        if stock and skus and not any((real_stock(k) if real_stock(k) is not None else -1) >= least for k in skus):
            skip(entry, f"聚水潭里每个颜色的真实库存（库存 − 虚拟库存）都不到 {least} 件（min_stock），没放", code)
            continue
        sold = {c: [e for e in index.get(c) or [] if e["item_id"] == entry["dy"]] for c in mine}
        found, style_map, style_notes = style_entry(
            {"code": code, "name": entry["name"]}, {"skus": skus}, sold,
            {**catalog_conf, "names": {}, "descs": {}, "prefer_items": [entry["dy"]], "shop": shop}, stock=stock)
        colours = []
        for colour in (found or {}).get("colours") or []:
            sku_code = colour["sizes"][0]["sku"]
            data, kind = shrink(fetch(picture_url(catalog_conf, style_of.get(sku_code, code), colour["name"])))
            if not data and local_image is not None:
                data, kind = shrink(local_image((sold.get(sku_code) or [{}])[0]) or b"")
            if not data:
                style_notes.append(f"{code}（{found['name']}）{colour['name']}：没有图，这个颜色没放")
                for size in colour["sizes"]:
                    style_map.pop(size["sku"], None)
                continue
            key = image_key(data)
            images[key] = (data, kind)
            colours.append({**colour, "image": key})
        extra = style_pictures(colours, style_map, sold, local_image, extra_images_of(catalog_conf))
        for key, data, kind in extra:
            images[key] = (data, kind)
        if found is not None and not colours:
            style_notes.append(f"{code}（{found['name']}）：一个有图的颜色都没有，这一款没放")
        if not colours:
            notes.extend(f"{label}：{n}" for n in style_notes[:-1])      # (the last one is why: in ``skipped``)
            skip(entry, style_notes[-1] if style_notes else "没有能放上网站的颜色", code)
            continue
        notes.extend(f"{label}：{n}" for n in style_notes if "有两个编码" not in n)   # (those: on its own line)
        used.add(code)
        for size in (z for c in colours for z in c["sizes"]):
            owner[size["sku"]] = label
        doc["styles"].append({**found, "colours": colours, **({"images": [k for k, _d, _t in extra]} if extra else {}),
                              "no": entry["no"], **({"group": entry["group"]} if entry["group"] else {})})
        mapping.update(style_map)
        shown.append({"no": entry["no"], "group": entry["group"], "code": code, "name": found["name"],
                      "pictures": len({c["image"] for c in colours}) + len(extra), "listed": entry["colours"],
                      "warn": [n.split("：", 1)[-1] for n in style_notes if "有两个编码" in n],
                      "colours": [f"{c['name']}（{'/'.join(z['label'] for z in c['sizes'])}）" for c in colours]})
        say(f"{label} {found['name']}：{len(colours)} 个颜色、{shown[-1]['pictures']} 张图")
    if not doc["styles"]:
        raise SiteError("error", "货盘上的款都放不上网站（没有现货、抖店目录里没有、或者没有图）："
                                 + "；".join(f"{huopan_label(k['no'], k['group'])} {k['why']}" for k in skipped[:5]))
    return {"doc": doc, "images": images, "map": mapping, "notes": notes, "styles": shown, "skipped": skipped,
            "source": HUOPAN_SOURCE}


# ── the whole on-sale catalogue (source: full) ───────────────────────────────

_FULL_MODULES: dict = {}


def _full_module(kind: str):
    """Load one of full's repo-local helpers only when this source needs it (never for the old sources)."""
    if kind not in _FULL_MODULES:
        path, name = {"task_stage": (TASK_STAGE_FILE, "webot_task_stage"),
                      "draft_context": (DRAFT_CONTEXT_FILE, "webot_draft_context"),
                      "visual": (VISUAL_FILE, "webot_sample_site_visual")}[kind]
        try:
            spec = importlib.util.spec_from_file_location(name, str(path))
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        except Exception as e:
            raise SiteError("unconfigured", f"full 目录需要 {path}：{type(e).__name__}") from None
        _FULL_MODULES[kind] = module
    return _FULL_MODULES[kind]


def _full_category(name: str, platforms) -> str:
    """The first hat-type word of a listing title (platforms.HAT_WORDS), longest at the same position; 「其他」."""
    text = str(name or "")
    hits = [(text.find(word), -len(word), word) for word in getattr(platforms, "HAT_WORDS", ()) if word in text]
    return min(hits)[2] if hits else "其他"


def _read_local_picture(path: Optional[Path]) -> bytes:
    if path is None:
        return b""
    try:
        return path.read_bytes() if path.is_file() and path.stat().st_size <= IMAGE_SOURCE_MAX else b""
    except OSError:
        return b""


def _square_file(hat_index: Optional[Path], style: str, colour: str) -> bytes:
    """The conventional local colour square; path components are data, never allowed to escape the index."""
    if hat_index is None or not _CODE.match(style) or not colour or any(
            c in colour for c in ("/", "\\", "\x00", "\n", "\r")) or colour in (".", ".."):
        return b""
    return _read_local_picture(hat_index / style / "sku_squares" / f"square_{style}_{colour}.jpg")


def _coverage(candidates: dict) -> tuple:
    """Pick one platform coverage shared by as many codes as possible: (shops in dy/xhs order, their codes).

    A dual-platform style exposes every shown code on both links, so codes only one shop can order must not be mixed
    into it.  Two-platform coverage wins a tie; dy wins the remaining tie for compatibility with the old catalogue.
    """
    groups: dict = {}
    codes = set().union(*(set(rows) for rows in candidates.values())) if candidates else set()
    for code in codes:
        available = frozenset(shop for shop in ("dy", "xhs") if code in candidates.get(shop, {}))
        if not available:
            continue
        for wanted in (frozenset(("dy",)), frozenset(("xhs",)), frozenset(("dy", "xhs"))):
            if wanted <= available:
                groups.setdefault(wanted, set()).add(code)
    if not groups:
        return (), set()
    wanted = max(groups, key=lambda w: (len(groups[w]), len(w), w == frozenset(("dy",))))
    return tuple(shop for shop in ("dy", "xhs") if shop in wanted), groups[wanted]


def build_full(conf: dict, *, products: Optional[dict], skus: Optional[dict] = None,
               titles: Optional[list] = None, entries: Optional[list] = None, hat_index=None,
               reserved: Optional[Callable] = None, local_image: Optional[Callable] = None,
               fetch: Optional[Callable] = None, say: Optional[Callable] = None,
               task_stage=None, draft_context=None, visual=None, platforms=None,
               jst: Optional[Callable] = None, sleep: Callable = time.sleep) -> dict:
    """Build every style shared by the live dy/xhs catalogue and the hat index.

    The order a creator sees (she was sent the 货盘 picture first and opens the page to pick from it): the 货盘 by its
    numbers, the 上新 picture's, then the rest of the shop by what sold most (``catalog.order`` "sales", the default:
    ``jst`` reads each shop's listing sales, read only; without it, or with "code", by code, the newest first).

    ``skus`` is the index's ``{style: [{code, colour, spec}]}``; ``titles`` its one-style shop listing titles;
    ``entries`` its picture entries.  The optional module arguments are test seams; production loads the same repo
    files lazily.  ``reserved(code, style, item_id) -> str`` is normally ``platforms.reserved_hat(..., ids=())``: a
    public full catalogue excludes every reserved style, including one kept for a named creator.  The answer has the
    old builders' keys plus ``visual`` (one 96-d entry per shown colour).
    """
    say = say or (lambda text: None)
    catalog_conf = conf["catalog"]
    root = Path(hat_index or catalog_conf.get("hat_index") or DEFAULT_HAT_INDEX).expanduser()
    task_stage = task_stage or _full_module("task_stage")
    draft_context = draft_context or _full_module("draft_context")
    visual = visual or _full_module("visual")
    platforms = platforms or _load_platforms()
    if skus is None:
        skus = task_stage.read_skus(root)
    if not isinstance(skus, dict) or not skus:
        raise SiteError("unconfigured", f"full 目录读不到帽子图库的 skus.json（{root}）")
    titles = task_stage.read_titles(root) if titles is None else titles
    title_of = {}
    for style, title in titles or ():
        title_of.setdefault(str(style), str(title))
    entries = draft_context.index_entries({"hat_index": root}) if entries is None else entries
    indexes = {shop: shop_index(products, shop, on_sale_only=True) for shop in ("dy", "xhs")}
    hosts = image_hosts(catalog_conf)
    fetch = fetch or (lambda url: fetch_picture(url, hosts))
    names = catalog_conf.get("names") if isinstance(catalog_conf.get("names"), dict) else {}
    descs = catalog_conf.get("descs") if isinstance(catalog_conf.get("descs"), dict) else {}
    prefer = catalog_conf.get("prefer_items") or ()
    notes, skipped, results = [], [], []
    seen_codes: dict = {}
    for shop in ("dy", "xhs"):
        part = ((products or {}).get("platforms") or {}).get(shop) or {}
        if part.get("ok") is False:
            notes.append(f"{shop} 商品目录上次没同步成功：full 使用它保留下来的目录，请先重新同步")
        if part.get("complete") is False:
            notes.append(f"{shop} 商品目录上次没读全：full 可能少款，请先重新同步")

    for style in sorted(str(s) for s in skus):
        rows = skus[style]
        if not _CODE.match(style) or not isinstance(rows, list):
            continue
        clean, codes = [], []
        for row in rows:
            code = str(row.get("code") or "") if isinstance(row, dict) else ""
            if not _CODE.match(code):
                continue
            if code in seen_codes:
                notes.append(f"{style}：编码 {code} 已经放在 {seen_codes[code]}，这里不重复放")
                continue
            seen_codes[code] = style
            clean.append(row)
            codes.append(code)
        if not clean:
            continue
        candidates = {}
        for shop in ("dy", "xhs"):
            chosen = pick_products(codes, indexes[shop], prefer=prefer)
            found = {}
            for code in codes:
                item = chosen.get(code)
                if item is None:
                    continue
                item_id = str(item.get("item_id") or "")
                held = reserved(code, style, item_id) if reserved is not None else ""
                if held:
                    notes.append(f"{style}：{held}，full 不放")
                    continue
                found[code] = {"shop": shop, "item_id": item_id, "sku_id": str(item["sku_id"]), "style": style,
                               "name": "", "title": str(item.get("title") or ""),
                               "image_file": str(item.get("image_file") or ""),
                               "colour": colour_label(next(r for r in clean if r["code"] == code).get("colour")),
                               "size": size_label(next(r for r in clean if r["code"] == code).get("spec"))}
            candidates[shop] = found
        shops, wanted = _coverage(candidates)
        if not wanted:
            skipped.append({"rank": None, "code": style, "name": title_of.get(style, ""), "sales": None,
                            "why": "dy/xhs 在售目录和帽子图库没有共有的可下单编码，或者是独享款"})
            continue
        plain_titles = [item["title"] for shop in candidates.values() for item in shop.values()
                        if item.get("title") and "专属" not in item["title"]]
        name = str(names.get(style) or title_of.get(style) or (plain_titles[0] if plain_titles else "") or style).strip()[:60]
        for shop in candidates.values():
            for item in shop.values():
                item["name"] = name
        groups: dict = {}
        for row in clean:
            code = row["code"]
            if code not in wanted:
                continue
            groups.setdefault(colour_label(row.get("colour")), []).append(row)

        def raw_colour(code: str, colour: str) -> bytes:
            try:
                path, whole = draft_context.sku_picture(code, entries, root)
            except Exception:
                path, whole = None, False
            if path is not None and not whole:
                data = _read_local_picture(path)
                if data:
                    return data
            data = _square_file(root, style, colour)
            if data:
                return data
            try:
                data = fetch(picture_url(catalog_conf, style, colour))
            except Exception:
                data = b""
            if data:
                return data
            if local_image is not None:
                for shop in ("dy", "xhs"):
                    item = candidates.get(shop, {}).get(code)
                    if item is not None:
                        return local_image(item) or b""
            return b""

        colours, used = [], set()
        for colour, colour_rows in groups.items():
            data, kind = b"", ""
            for row in colour_rows:
                data, kind = shrink(raw_colour(row["code"], colour))
                if data:
                    break
            if not data:
                notes.append(f"{style}（{name}）{colour}：帽子图库和商品主图都没有能用的图，这个颜色没放")
                continue
            sizes = []
            for row in colour_rows:
                code = row["code"]
                label = size_label(row.get("spec"))
                if any(z["label"] == label for z in sizes):
                    notes.append(f"{style}：{colour} {label} 有两个编码，只放了第一个")
                    continue
                sizes.append({"label": label, "sku": code})
                used.add(code)
            if not sizes:
                continue
            key = image_key(data)
            colours.append({"name": colour, "image": key, "sizes": sizes, "_data": data, "_kind": kind})
        shops, wanted = _coverage({shop: {code: row for code, row in candidates[shop].items() if code in used}
                                   for shop in ("dy", "xhs")})
        colours = [{**c, "sizes": [z for z in c["sizes"] if z["sku"] in wanted]} for c in colours]
        colours = [c for c in colours if c["sizes"]]
        if not colours:
            skipped.append({"rank": None, "code": style, "name": name, "sales": None,
                            "why": "没有能放上网站的颜色（没有图，或者各平台没有共有的可下单编码）"})
            continue
        primary = "dy" if "dy" in shops else "xhs"
        style_map = {code: candidates[primary][code] for code in wanted}
        plain_colours = [{k: v for k, v in c.items() if not k.startswith("_")} for c in colours]
        extra = style_pictures(plain_colours, style_map, indexes[primary], local_image, extra_images_of(catalog_conf))
        doc_style = {"code": style, "name": name, "colours": plain_colours, "group": FULL_REST_GROUP,
                     "shops": [shop for shop in ("dy", "xhs") if shop in shops]}
        category = _full_category(name, platforms)
        if category:
            doc_style["category"] = category
        desc = str(descs.get(style) or "").strip()[:120]
        if desc:
            doc_style["desc"] = desc
        if extra:
            doc_style["images"] = [key for key, _data, _kind in extra]
        style_images = {c["image"]: (c["_data"], c["_kind"]) for c in colours}
        style_images.update({key: (data, kind) for key, data, kind in extra})
        style_map_all = {}
        for code in wanted:
            if "dy" in shops:
                style_map_all[code] = candidates["dy"][code]
            if "xhs" in shops:
                style_map_all[f"xhs:{code}"] = candidates["xhs"][code]
        visual_rows = [{"code": style, "colour": c["name"], "image": c["image"],
                        "vector": visual.feature_of_image(c["_data"])} for c in colours]
        results.append({"doc": doc_style, "images": style_images, "map": style_map_all, "visual": visual_rows,
                        "shown": {"rank": None, "code": style, "name": name, "sales": None,
                                  "pictures": len({c["image"] for c in colours}) + len(extra),
                                  "colours": [f"{c['name']}（{'/'.join(z['label'] for z in c['sizes'])}）"
                                              for c in plain_colours]},
                        "dy_items": {item["item_id"] for key, item in style_map_all.items()
                                     if not key.startswith("xhs:")},
                        "listing": _one_listing(primary, style_map), "styles": [style],
                        "titles": [item["title"] for item in style_map_all.values() if item.get("title")],
                        "ids": [item["item_id"] for item in style_map_all.values() if item.get("item_id")]})
    results = _merge_same_listing(results, notes)
    by_sales = str(catalog_conf.get("order") or "sales") != "code"
    rows = _shop_sales(jst, catalog_conf, notes, sleep) if by_sales and jst is not None else None
    if by_sales and not rows:
        notes.append("这次没有各店的销量（这台电脑没配聚水潭、没登录，或者读不到）：全店图库先按款号排，新的在前")
    _take_sales(results, rows or [])
    for result in results:
        aka = _other_names(result)
        if aka:
            result["doc"]["aka"] = aka
        result["shown"]["sales"] = result["sales"] if rows else None

    pinned = []
    first = str(catalog_conf.get("huopan_file") or "").strip()
    more = str(catalog_conf.get("huopan_new_file") or "").strip()
    if first:
        pinned += read_huopan(first, FULL_GROUP)
    if more:
        pinned += read_huopan(more, HUOPAN_GROUP)
    numbers = [row["no"] for row in pinned]
    if len(set(numbers)) != len(numbers):
        twice = sorted({n for n in numbers if numbers.count(n) > 1})
        raise SiteError("unconfigured", "货盘和上新图的单子里有同一个序号：" + "、".join(f"{n:02d}" for n in twice))
    used_numbers, pinned_styles = set(), set()
    # (a hat sold from two 抖店 listings is on the site under the one the catalogue chose; the 货盘 may name the other:
    # then it is the card that holds one of that listing's codes)
    listing_codes = {str(item.get("id")): {str(s.get("code") or "") for s in item.get("skus") or [] if isinstance(s, dict)}
                     for item in (((products or {}).get("platforms") or {}).get("dy") or {}).get("items") or []
                     if isinstance(item, dict)}
    for row in pinned:
        matches = [r for r in results if row["dy"] in r["dy_items"]]
        if not matches:
            codes = listing_codes.get(str(row["dy"]), set()) - {""}
            matches = [r for r in results if codes & {key for key in r["map"] if not key.startswith("xhs:")}]
        if len(matches) != 1:
            notes.append(f"{huopan_label(row['no'], row['group'])}：{'没有唯一一款' if matches else '没有一款'}能和这个抖店商品对上")
            continue
        found = matches[0]
        if found["doc"]["code"] in pinned_styles or row["no"] in used_numbers:
            notes.append(f"{huopan_label(row['no'], row['group'])}：这款或序号已经标过，后面这次不重复标")
            continue
        found["doc"].update(no=row["no"], group=row["group"], tags=[row["group"]])
        found["shown"].update(no=row["no"], group=row["group"])
        used_numbers.add(row["no"])
        pinned_styles.add(found["doc"]["code"])
    # The numbered 货盘 first, then 上新, then the rest of the shop: what sold most first; among those that sold the
    # same (and when there are no sales to go by) the newest code first (the shop's codes carry their date, ACE7CN +
    # yyyymmdd + n, and sort after the older A7... ones).  What the guard drops is the end of that.
    order = {FULL_GROUP: 0, HUOPAN_GROUP: 1, FULL_REST_GROUP: 2}
    results.sort(key=lambda r: r["doc"]["code"], reverse=True)
    results.sort(key=lambda r: -r["sales"])
    results.sort(key=lambda r: (order.get(r["doc"].get("group"), 2), r["doc"].get("no", 0)))
    if len(results) > FULL_MAX_STYLES:
        left = results[FULL_MAX_STYLES:]
        notes.append(f"full 一共有 {len(results)} 款能上架，网站最多放 {FULL_MAX_STYLES} 款：排在最后的 {len(left)} 款没放"
                     f"（{left[0]['doc']['code']} 起）")
    elif len(results) > FULL_HEAVY_STYLES:
        notes.append(f"full 有 {len(results)} 款：一页放这么多，手机上打开会慢，留意一下")
    results = results[:FULL_MAX_STYLES]
    if not results:
        raise SiteError("error", "full 没有能放上网站的款：商品目录、skus.json、颜色图或独享款设置要检查")
    doc = {"styles": [r["doc"] for r in results]}
    images = {key: value for r in results for key, value in r["images"].items()}
    mapping = {key: value for r in results for key, value in r["map"].items()}
    visual_rows = [row for r in results for row in r["visual"]]
    shown = [r["shown"] for r in results]
    say(f"来源：full（dy + xhs 在售目录和帽子图库）；{len(doc['styles'])} 款、{len(visual_rows)} 个颜色")
    return {"doc": doc, "images": images, "map": mapping, "visual": visual_rows, "notes": notes,
            "styles": shown, "skipped": skipped, "source": FULL_SOURCE}


def _one_listing(shop: str, style_map: dict) -> Optional[tuple]:
    """``(shop, item id)`` when every code of a style is sold from one listing of its main shop, else None."""
    ids = {str(item.get("item_id") or "") for item in style_map.values()}
    return (shop, ids.pop()) if len(ids) == 1 and "" not in ids else None


def _merge_same_listing(results: list, notes: list) -> list:
    """One card for one shop listing.  聚水潭 gives each colour of a hat its own 款号, so the hat index has one "style" per
    colour and a 12-colour listing came out as 12 cards of one colour each.  Styles whose codes are all sold from the
    same listing (and on the same shops) are put together: the card takes the smallest of their codes, every colour
    keeps its own codes, picture and sizes.  A style stays a card of its own when its colour is already on the card
    with the same size, or the card is full (the site's colours and sizes per style)."""
    groups, cards = {}, []
    for result in results:
        key = result.get("listing") and (result["listing"], tuple(result["doc"].get("shops") or ()))
        if not key:
            cards.append([result])
        elif key in groups:
            groups[key].append(result)
        else:
            groups[key] = [result]
            cards.append(groups[key])
    out, joined = [], 0
    for members in cards:
        members.sort(key=lambda r: r["doc"]["code"])
        head, rest = members[0], members[1:]
        if not rest:
            out.append(head)
            continue
        colours = [{**c, "sizes": list(c["sizes"])} for c in head["doc"]["colours"]]
        taken, apart = [head], []
        for other in rest:
            trial = [{**c, "sizes": list(c["sizes"])} for c in colours]
            fits = True
            for colour in other["doc"]["colours"]:
                same = next((c for c in trial if c["name"] == colour["name"]), None)
                if same is None:
                    trial.append({**colour, "sizes": list(colour["sizes"])})
                elif {z["label"] for z in same["sizes"]} & {z["label"] for z in colour["sizes"]}:
                    fits = False
                else:
                    same["sizes"].extend(colour["sizes"])
            if fits and len(trial) <= SITE_MAX_COLOURS and all(len(c["sizes"]) <= SITE_MAX_SIZES for c in trial):
                colours = trial
                taken.append(other)
            else:
                apart.append(other)
        if len(taken) == 1:
            out.extend(members)
            continue
        code = head["doc"]["code"]
        doc = {**head["doc"], "colours": colours}
        desc = next((r["doc"]["desc"] for r in taken if r["doc"].get("desc")), "")
        if desc:
            doc["desc"] = desc
        used = {c["image"] for c in colours}
        extra = [key for key in dict.fromkeys(k for r in taken for k in r["doc"].get("images") or ()) if key not in used]
        extra = extra[:SITE_MAX_STYLE_IMAGES]
        doc.pop("images", None)
        if extra:
            doc["images"] = extra
        images = {key: value for r in taken for key, value in r["images"].items() if key in used or key in extra}
        out.append({"doc": doc, "images": images,
                    "map": {key: value for r in taken for key, value in r["map"].items()},
                    "visual": [{**row, "code": code} for r in taken for row in r["visual"]
                               if any(c["name"] == row["colour"] and c["image"] == row["image"] for c in colours)],
                    "shown": {**head["shown"], "pictures": len(used) + len(extra),
                              "colours": [f"{c['name']}（{'/'.join(z['label'] for z in c['sizes'])}）" for c in colours]},
                    "dy_items": set().union(*(r["dy_items"] for r in taken)), "listing": head["listing"],
                    "styles": [s for r in taken for s in r["styles"]],
                    "titles": [x for r in taken for x in r["titles"]], "ids": [x for r in taken for x in r["ids"]]})
        out.extend(apart)
        joined += len(taken)
    if joined:
        notes.append(f"同一个商品链接的各颜色合成一张卡：{joined} 个款号并成 {len(out) - (len(results) - joined)} 张")
    return out


def _shop_sales(jst: Callable, catalog_conf: dict, notes: list, sleep: Callable) -> list:
    """Every listing our shops sell with what it sold in ``catalog.days`` (`jst shop-goods --all`, read only; one call a
    shop, ``JST_GAP_SEC`` apart): ``[{"shop", "product", "code", "style", "title", "sold"}]``.  A shop that cannot be
    read (this sub-account does not see it, the login ran out) is said in ``notes`` and left out."""
    days = catalog_conf.get("days") if catalog_conf.get("days") in TB_PERIODS else 30
    field, out = TB_PERIODS[days], []
    for at, (shop, name) in enumerate(SALES_SHOPS):
        if at:
            sleep(JST_GAP_SEC)
        try:
            data = jst(["shop-goods", f"--platform={shop}", "--all"])
        except SiteError as e:
            notes.append(f"{name}的销量这次读不到（{str(e)[:80]}）：排序没算它")
            continue
        for row in (data.get("rows") if isinstance(data, dict) else None) or []:
            if isinstance(row, dict):
                out.append({"shop": shop, "product": str(row.get("productId") or ""), "code": str(row.get("itemCode") or ""),
                            "style": str(row.get("styleCode") or ""), "title": str(row.get("title") or ""),
                            "sold": max(0, _sold(row, field))})
    return out


def _take_sales(results: list, rows: list) -> None:
    """Give each card what its listings sold (``result["sales"]``, all shops together) and, for the search, the titles
    and product ids of the listings the shop catalogue did not have (the Taobao shop's).  A listing is a card's when
    its one ERP code is one of the card's, else by its 款号, else by its product id."""
    by_code, by_style, by_item = {}, {}, {}
    for result in results:
        result["sales"] = 0
        for key, item in result["map"].items():
            by_code.setdefault(key.split(":", 1)[-1], result)
            by_item.setdefault(str(item.get("item_id") or ""), result)
        for style in result["styles"]:
            by_style.setdefault(style, result)
    for row in rows:
        card = by_code.get(row["code"]) or by_style.get(row["style"]) or by_item.get(row["product"])
        if card is None:
            continue
        card["sales"] += row["sold"]
        if row["title"]:
            card["titles"].append(row["title"])
        if row["product"]:
            card["ids"].append(row["product"])


def _other_names(result: dict) -> list:
    """What a card is also found by on the site, never shown: its titles in our other shops (a creator who saw the hat
    in the Taobao or 小红书 shop types that name) and its product ids there (she pastes the link)."""
    def clean(text) -> str:
        return " ".join("".join(ch if ch.isprintable() else " " for ch in str(text)).split())[:AKA_TEXT]

    name = result["doc"]["name"]
    titles = [t for t in dict.fromkeys(clean(x) for x in result["titles"]) if t and "专属" not in t and not t.startswith(name)]
    ids = [i for i in dict.fromkeys(clean(x) for x in result["ids"]) if i]
    titles = titles[:max(AKA_MAX // 2, AKA_MAX - len(ids))]
    return titles + ids[:AKA_MAX - len(titles)]


def save_map(mapping: dict, home: Optional[Path] = None, version=None) -> Path:
    """Write catalog-map.json (0600, atomically): what an order's codes are changed by (``order_action``)."""
    path = state_dir(home) / MAP_FILE
    part = path.with_name(path.name + ".part")
    fd = os.open(str(part), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"version": 1, "saved_at": time.time(), "site_version": version, "skus": mapping}, f,
                  ensure_ascii=False, indent=1)
    os.replace(str(part), str(path))
    return path


def load_map(home: Optional[Path] = None) -> dict:
    """``{sku: {...}}`` of catalog-map.json; {} when there is none yet (no catalogue was uploaded from this Mac)."""
    try:
        value = json.loads((Path(home or HOME_DIR) / STATE_DIR / MAP_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    skus = value.get("skus") if isinstance(value, dict) else None
    return {k: v for k, v in skus.items() if isinstance(v, dict)} if isinstance(skus, dict) else {}


def upload_catalog(client: SiteClient, built: dict, home: Optional[Path] = None, keep: Optional[dict] = None) -> dict:
    """Send the pictures the site does not have yet, then the catalogue; then write the map (the codes of the map
    before, ``keep``, stay in it: a creator may have picked one a minute ago).  Returns the site's answer."""
    have = client.image_keys()
    sent = 0
    for key, (data, kind) in built["images"].items():
        if key not in have:
            client.put_image(key, data, kind)
            sent += 1
    answer = client.put_catalog(built["doc"])
    visual_answer = client.put_visual_index(built["visual"]) if "visual" in built else None
    save_map({**(keep or {}), **built["map"]}, home, version=answer.get("version"))
    return {**answer, "images_sent": sent,
            **({"visual_entries": visual_answer.get("entries")} if isinstance(visual_answer, dict) else {})}


# ── a link for one creator, as a draft ──────────────────────────────────────

def party_ref(party_id) -> str:
    """How a link says whose it is (``ref``): the bot's party number, nothing of hers."""
    return f"p{int(party_id)}"


def link_draft(client: SiteClient, conf: dict, asked: dict, party_id: int) -> dict:
    """「发选款链接」 (the bot's ``meta.site_link``: ``{"by", "max"?, "ask_account"?}``): one link for this creator and
    the draft that sends it, a fixed sentence (``link_text``), never the model's: the link must go out exactly as the
    site gave it.  The draft's shape is the worker's PRM_SCHEMA (the bot's ``parse_draft``)."""
    wanted = asked.get("max")
    most = wanted if isinstance(wanted, int) and not isinstance(wanted, bool) and 1 <= wanted <= 10 else conf["max_items"]
    link = client.create_link(ref=party_ref(party_id), owner=conf["owner"], max_items=most,
                              expires_days=conf["expires_days"], ask_account=asked.get("ask_account") is True)
    text = conf["link_text"].replace("{url}", str(link["url"]))
    return {"intent": f"发选款链接（最多选 {most} 顶，{conf['expires_days']} 天内有效）", "slots": {}, "stage_proposal": "",
            "message_kind": "other", "reply_draft": text, "attachments_to_send": [], "attachments_named": [],
            "needs_attention": False, "reason": "",
            "site_link": {"id": link.get("id"), "max": most, "expires_at": link.get("expires_at")}}


# ── what came in ────────────────────────────────────────────────────────────

def _text(value, limit: int) -> str:
    return re.sub(r"[\x00-\x1f\x7f]", " ", str(value if isinstance(value, (str, int)) else "")).strip()[:limit]


def clean_submission(raw: dict) -> Optional[dict]:
    """One submission as the bot gets it (None for one that is not one): only what an order needs."""
    if isinstance(raw.get("id"), bool) or not isinstance(raw.get("id"), int) or raw["id"] <= 0:
        return None
    items = []
    for item in raw.get("items") if isinstance(raw.get("items"), list) else []:
        if isinstance(item, dict) and _CODE.match(str(item.get("sku") or "")):
            items.append({"sku": str(item["sku"]), "name": _text(item.get("style_name"), 60),
                          "colour": _text(item.get("colour"), 60), "size": _text(item.get("size"), 60),
                          "image": str(item.get("image") or "") if _KEY.match(str(item.get("image") or "")) else ""})
    receiver = raw.get("receiver") if isinstance(raw.get("receiver"), dict) else {}
    account = str(raw.get("account") or "").strip()
    return {"id": raw["id"], "rev": raw.get("rev") if isinstance(raw.get("rev"), int) else 1,
            "ref": str(raw.get("ref") or "") if _REF.match(str(raw.get("ref") or "")) else "",
            "kind": "general" if raw.get("kind") == "general" else "personal",
            "platform": raw.get("platform") if raw.get("platform") in ("dy", "xhs") else "dy",
            "tier_label": _text(raw.get("tier_label"), 40),
            "account": account if _ACCOUNT.match(account) else "", "items": items[:10],
            "receiver": {key: _text(receiver.get(key), limit) for key, limit in (
                ("name", 30), ("phone", 20), ("province", 20), ("city", 20), ("district", 20), ("address", 120))},
            "purged": raw.get("purged") is True,
            "submitted_at": raw.get("submitted_at") if isinstance(raw.get("submitted_at"), (int, float)) else None}


def pull(client: SiteClient, conf: dict, acks: list) -> dict:
    """One round (the bot's ``meta.op = "site_pull"``): the bot's ``acks`` (the submissions it has stored: the site
    then keeps only masked remnants of their receivers) first, then every submission not acked yet (new ones are
    locked by this very call).  ``{"version", "op", "acked", "submissions", "stopped"}``."""
    ids = sorted({i for i in acks or [] if isinstance(i, int) and not isinstance(i, bool) and i > 0})[:500]
    acked = []
    if ids:
        answer = client.ack(conf["owner"], ids)
        acked = [i for i in answer.get("acked") or [] if isinstance(i, int)]
    rows = [clean_submission(raw) for raw in client.pull(conf["owner"])]
    return {"version": 1, "op": "site_pull", "acked": acked, "submissions": [r for r in rows if r is not None],
            "stopped": None}


def stopped_result(error: SiteError) -> dict:
    return {"version": 1, "op": "site_pull", "acked": [], "submissions": [],
            "stopped": {"verdict": error.verdict, "message": str(error)[:300]}}


# ── her choice as a sample order ────────────────────────────────────────────

def order_action(order: dict, mapping: dict, conf: dict) -> dict:
    """The ``jst.sample_order`` of one submission, on the link's own platform.  dy keeps the old un-namespaced map
    keys; xhs reads ``xhs:<code>`` and never falls back to a dy product.  A submission without ``platform`` behaves
    exactly as the old dy-only one."""
    account = str(order.get("account") or "").strip()
    platform = str(order.get("platform") or conf.get("shop") or "dy")
    if platform not in ("dy", "xhs"):
        raise SiteError("refused", "这份提交的平台认不出：重新生成并上传双平台目录后再试")
    if not _ACCOUNT.match(account):
        label = "抖音号" if platform == "dy" else "小红书号"
        raise SiteError("refused", f"不知道她的{label}（链接没让她填，合作单上也没有）：在达人名单里补上{label}，"
                                   "机器人下一轮会自己再试")
    items: dict = {}
    for item in order.get("items") or []:
        code = str((item or {}).get("sku") or "")
        entry = mapping.get(f"{platform}:{code}")
        if platform == "dy" and entry is None:
            entry = mapping.get(code)
        if entry is None or entry.get("shop") != platform:
            raise SiteError("refused", f"她选的编码 {code} 在{_this()}的 {platform} 目录表里没有"
                                       "（目录是别的电脑传的，或者这个编码只有另一家店卖）："
                                       f"在{_this()}上重新生成并上传一次目录，机器人下一轮会自己再试")
        skus = items.setdefault(str(entry["item_id"]), [])
        if not any(s["sku_id"] == str(entry["sku_id"]) for s in skus):
            skus.append({"sku_id": str(entry["sku_id"]), "qty": 1})
    if not items:
        raise SiteError("refused", "这份提交里没有选款")
    action = {"action": "jst.sample_order", "shop": platform, "creator_platform": platform,
              "creator_account": account, "items": [{"item_id": k, "skus": v} for k, v in items.items()]}
    receiver = order.get("receiver") if isinstance(order.get("receiver"), dict) else {}
    action["receiver"] = {key: str(receiver.get(key) or "") for key in
                          ("name", "phone", "province", "city", "district", "address")}
    if conf.get("logistics"):
        action["logistics"] = str(conf["logistics"])
    return action


def order_draft(conf: dict, order: dict, block: dict, files: list) -> dict:
    """The answer of a site order's job: the fixed reply (``order_reply``, sent only after the order is made and
    verified), the preview, the 选款单, and the mark that says this order needs no photo check."""
    count = len(order.get("items") or [])
    return {"intent": f"选款网站：她自己选了 {count} 顶", "slots": {}, "stage_proposal": "", "message_kind": "other",
            "reply_draft": conf["order_reply"], "attachments_to_send": [], "attachments_named": [],
            "needs_attention": False, "reason": "", "platform": block,
            **({"operator_files": files} if files else {}),
            "site_order": {"v": 1, "id": order.get("id"), "photo_check": False, "why": NO_PHOTO_CHECK}}


def failed_block(action, why: str) -> dict:
    """A preview that could not be made (``order_action`` refused): shown on the card, never executable."""
    return {"version": 1, "action": None, "requested": None, "verdict": "invalid", "problems": [str(why)[:400]],
            "facts": [], "steps": [], "run": {}, "previewed_at": time.time()}


SHEET_FONTS = ("/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/STHeiti Medium.ttc",
               "/System/Library/Fonts/Hiragino Sans GB.ttc", "C:\\Windows\\Fonts\\msyh.ttc",
               "C:\\Windows\\Fonts\\msyhbd.ttc", "C:\\Windows\\Fonts\\simhei.ttf", "C:\\Windows\\Fonts\\simsun.ttc")


def sheet_font(size: int):
    """The 选款单's font: the first of SHEET_FONTS this computer has (its words are Chinese; the Windows ones since
    2026-11-23: the worker runs on the PC, where only Pillow's built-in font was left and it has no Chinese)."""
    from PIL import ImageFont
    for name in SHEET_FONTS:
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    return ImageFont.load_default()


def pick_sheet(items: list, picture: Callable, path: Path) -> Optional[Path]:
    """The 选款单: one row a hat she picked (its picture as the site showed it to her, its name, colour, size), a JPEG
    at ``path``; None without Pillow or without any row.  Nothing of the receiver is on it."""
    try:
        from PIL import Image, ImageDraw
    except Exception:
        return None
    rows = []
    for item in items or []:
        try:
            with Image.open(io.BytesIO(picture(item.get("image")))) as image:
                thumb = image.convert("RGB")
                thumb.thumbnail((200, 200))
        except Exception:
            thumb = None
        rows.append((thumb, f"{item.get('name') or ''}", f"{item.get('colour') or ''} · {item.get('size') or ''}",
                     str(item.get("sku") or "")))
    if not rows:
        return None

    big, small = sheet_font(30), sheet_font(22)
    width, row_h, top = 760, 220, 70
    sheet = Image.new("RGB", (width, top + row_h * len(rows) + 20), "white")
    draw = ImageDraw.Draw(sheet)
    draw.text((20, 18), f"选款单：她在网站上自己选的 {len(rows)} 顶", fill="black", font=big)
    for n, (thumb, name, spec, code) in enumerate(rows):
        y = top + n * row_h
        draw.line([(20, y), (width - 20, y)], fill=(210, 210, 210))
        if thumb is not None:
            sheet.paste(thumb, (20, y + 10))
        draw.text((240, y + 30), name, fill="black", font=big)
        draw.text((240, y + 80), spec, fill=(60, 60, 60), font=small)
        draw.text((240, y + 120), f"编码 {code}", fill=(120, 120, 120), font=small)
    path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(str(path), "JPEG", quality=85)
    return path


# ── the command line ────────────────────────────────────────────────────────

def _load_platforms():
    spec = importlib.util.spec_from_file_location("webot_prm_platforms", str(PLATFORMS_FILE))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# The read-only 聚水潭 commands a catalogue may run, each with its timeout in seconds (`shop-goods --all` pages through
# the whole shop, 3 s between two pages).
READ_ONLY = {"goods": 120, "goods-detail": 120, "sku-styles": 120, "shop-goods": 600}


def jst_runner(platforms, cfg: dict, say: Callable = None) -> Callable:
    """``jst(words) -> dict``: one read-only 聚水潭 command (never ``--execute``) under the Mac's one-CLI-at-a-time lock,
    with ``--expect-uid`` when this Mac names its sub-account."""
    if "jst" not in cfg.get("dirs", {}):
        raise SiteError("unconfigured", cfg.get("missing", {}).get("jst") or f"{_this()}没配聚水潭的命令行（platforms.jst）")
    who = [f"--expect-uid={cfg['jst_expect_uid']}"] if cfg.get("jst_expect_uid") else []

    def jst(words: list) -> dict:
        if any(str(w).startswith("--execute") for w in words) or words[0] not in READ_ONLY:
            raise SiteError("error", "目录只跑聚水潭的只读命令")
        with platforms.CliLock(HOME_DIR / "platform" / "cli.lock"):
            run = platforms.run_cli([cfg["node"], platforms.CLI_FILES["jst"], *words, *who], cfg["dirs"]["jst"],
                                    timeout=READ_ONLY[words[0]], env=platforms.cli_env(cfg), interruptible=True)
        data = platforms.parse_json(run.stdout)
        if say:
            say(f"jst {words[0]} -> 退出码 {run.exit_code}")
        if run.exit_code != 0 or not isinstance(data, dict):
            raise SiteError("error", f"聚水潭 {words[0]} 没读成（退出码 {run.exit_code}："
                                     f"{platforms.EXIT_CODES.get(run.exit_code, '')}）")
        return data
    return jst


def _local_image(workspace: Optional[Path]) -> Callable:
    def read(entry: dict) -> bytes:
        rel = str((entry or {}).get("image_file") or "")
        if not workspace or not rel or ".." in rel:
            return b""
        try:
            return (workspace / rel).read_bytes()
        except OSError:
            return b""
    return read


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="选款网站：目录、链接、状态（Mac 这一侧）")
    parser.add_argument("--config", default=str(HOME_DIR / "config.json"))
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("status", help="网站连不连得上、目录是哪一版、有几份没取的提交")
    cat = sub.add_parser("catalog", help="按 sample_site.catalog 的规则生成目录并传到网站（只读聚水潭）")
    cat.add_argument("--dry-run", action="store_true", help="只生成、不传（也不写目录表）")
    cat.add_argument("--out", help="把生成的目录（不含图片）另存一份 JSON")
    link = sub.add_parser("link", help="手动建一个链接（通用链接给老板发群里；专属链接平时由机器人建）")
    link.add_argument("--general", action="store_true", help="通用链接：达人自己填抖音号")
    link.add_argument("--ref", default="", help="专属链接是谁的（机器人里的达人编号，如 p12）")
    link.add_argument("--max", type=int, default=0, help="最多选几顶（默认照设置）")
    link.add_argument("--days", type=int, default=0, help="几天内有效（默认照设置）")
    args = parser.parse_args(argv)
    try:
        config = json.loads(Path(args.config).expanduser().read_text(encoding="utf-8-sig"))     # (Notepad's BOM too)
    except (OSError, ValueError) as e:
        print(f"读不了设置 {args.config}：{e}", file=sys.stderr)
        return 2
    try:
        client, conf = client_of(config)
        if args.command == "status":
            status = client.status()
            print(json.dumps({k: status.get(k) for k in ("catalog", "links", "submissions")}, ensure_ascii=False))
            print(f"目录表：{len(load_map())} 个编码（{state_dir() / MAP_FILE}）")
            return 0
        if args.command == "link":
            most, days = args.max or conf["max_items"], args.days or conf["expires_days"]
            if not args.general and not _REF.match(args.ref):
                print("专属链接要写 --ref（如 p12）；要给老板发群里的用 --general", file=sys.stderr)
                return 2
            made = client.create_link(ref=args.ref or "general", owner=conf["owner"], max_items=most,
                                      expires_days=days, general=args.general, ask_account=True)
            print(made["url"])
            return 0
        platforms = _load_platforms()
        cfg = platforms.config(config)
        workspace = Path(str(config.get("prm_workspace") or "")).expanduser() if config.get("prm_workspace") else None
        products = platforms.load_catalog(workspace) if workspace else None
        if products is None:
            raise SiteError("unconfigured", "没有抖店商品目录（kb/products.json）：先跑 worker.py --sync-products")
        full = conf["catalog"].get("source") == FULL_SOURCE
        reserved = hat_index = None
        if full:
            hat_index = _full_module("draft_context").options(config)["hat_index"]
            if conf["catalog"].get("hat_index"):
                hat_index = Path(conf["catalog"]["hat_index"]).expanduser()

            def reserved(code, style, item_id):
                return platforms.reserved_hat(cfg, code=code, style=style, item_id=item_id, ids=())

        # full is built from the synced shop catalogue and the local hat index; 聚水潭 is only read for the sales it is
        # ordered by (catalog.order "sales"), and a Mac without it still builds: by code.  The old sources need it.
        runner = None
        if not full:
            runner = jst_runner(platforms, cfg, say=print)
        elif conf["catalog"].get("order") != "code":
            try:
                runner = jst_runner(platforms, cfg, say=print)
            except SiteError as e:
                print(f"  · 聚水潭用不了（{str(e)[:80]}）：全店图库不按销量排")
        built = build_catalog(conf, jst=runner, products=products, local_image=_local_image(workspace), say=print,
                              reserved=reserved, hat_index=hat_index)
        if built["source"] == HUOPAN_SOURCE:
            print_huopan(built)
        else:
            print_ranked(built)
        if args.out:
            kept = {"doc": built["doc"], "styles": built["styles"]}
            if built["source"] == HUOPAN_SOURCE:
                kept["skipped"] = built["skipped"]
            Path(args.out).write_text(json.dumps(kept, ensure_ascii=False, indent=1), encoding="utf-8")
        skus = sum(len(c["sizes"]) for s in built["doc"]["styles"] for c in s["colours"])
        if args.dry_run:
            print(f"只是试生成：{len(built['doc']['styles'])} 款、{skus} 个编码、{len(built['images'])} 张图，没有传")
            return 0
        answer = upload_catalog(client, built, keep=load_map())
        print(f"已上传：第 {answer.get('version')} 版，{answer.get('styles')} 款、{answer.get('skus')} 个编码，"
              f"新传 {answer.get('images_sent')} 张图")
        return 0
    except SiteError as e:
        print(f"没做成（{e.verdict}）：{e}", file=sys.stderr)
        return 1


def print_ranked(built: dict) -> None:
    """What ``catalog`` prints for a ranking (tb_shop, jst_hot30, manual)."""
    print("会上架的款（排行里第几、款号、款名、销量、颜色、几张图）：")
    for n, style in enumerate(built["styles"], 1):
        rank = f"第 {style['rank']}" if style.get("rank") else "置顶"
        sales = style["sales"] if style.get("sales") is not None else "—"
        print(f"  {n:>2}. {rank} | {style['code']} | {style['name']} | {sales} | {'、'.join(style['colours'])}"
              f" | {style.get('pictures', 0)} 张图")
    if built["skipped"]:
        print("排行里更靠前、但这次没上架的款（为什么）：")
        for style in built["skipped"]:
            rank = f"第 {style['rank']}" if style.get("rank") else "置顶"
            sales = style["sales"] if style.get("sales") is not None else "—"
            print(f"  · {rank} | {style['code']} | {style['name']} | {sales} | {style['why']}")
    for note in built["notes"]:
        print(f"  · {note}")


def print_huopan(built: dict) -> None:
    """What ``catalog`` prints for the 货盘: what goes on the site by number, then every 货盘 number a creator will
    not find there and why (the operator's list of what to tell her otherwise)."""
    print("会上架的款（货盘序号、款名、款号、颜色、几张图）：")
    for style in built["styles"]:
        listed = style.get("listed")
        fewer = f" | 货盘上 {listed} 色、网站上 {len(style['colours'])} 色" if listed and listed != len(style["colours"]) else ""
        warn = "".join(f" | 注意：{w}" for w in style.get("warn") or [])
        print(f"  {huopan_label(style['no'], style.get('group'))} | {style['name']} | {style['code']} | "
              f"{'、'.join(style['colours'])}{fewer} | {style.get('pictures', 0)} 张图{warn}")
    if built["skipped"]:
        print(f"货盘上有、网站上没有的 {len(built['skipped'])} 款（达人在网站上找不到这几个序号）：")
        for style in built["skipped"]:
            print(f"  · {huopan_label(style['no'], style.get('group'))} | {style['name']} | {style['why']}")
    else:
        print("货盘上的每一款网站上都有")
    for note in built["notes"]:
        print(f"  · {note}")


if __name__ == "__main__":
    sys.exit(main())
