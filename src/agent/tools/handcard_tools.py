"""``handcard_make`` (LOCAL): the brand's own hand-card PICTURES (直播手卡, one card per product), through the renderer the bot
already has and tests: ``src/prm/handcards.py`` (loaded by its path, never re-implemented).

What the model gives: which products (the 抖店 item id, a short name of at most 6 characters, the brand line, the audience, the
selling points, optionally the colours her picture shows, the cell of a 2×2 main image, whether the big brand letters at its
bottom go, a material word the title also has).  What it NEVER gives, because the renderer derives it from the shop's catalogue
and its settings file: prices (the live price is the daily price × 0.9 floored; ``price_mode`` only picks WHICH of the
renderer's own two prices the live-price column shows, ``final_promo`` = daily × discount × the activity's factor), sizes, the stock (live XHS cards use verified SKU rows), the colour
words, the commission, the shipping lines.  What the renderer cannot find stays a red 待定 on the card and is said in its verdict.

How it is called: ``tools/claude_relay/worker.py`` ``make_handcards`` needs a relay job and a client, so it cannot be called here;
this calls ``handcards.make`` with the arguments that function passes, and supplies by itself: ``config`` (``handcards.config_report``
of ``<home>/handcards.json``, the way the worker reads it), ``workspace`` (config.json's ``prm_workspace``), ``name`` (the creator's
name as given), ``job_id`` (a number of its own: the folder is ``<home>/platform/handcards/<time>-job<id>``, the same place the
worker's cards go and the same 7 days), ``asked`` None, ``others`` 0, no heartbeat, ``reasked`` False, ``douyin_ids`` none
(so a 「抖音-名字-xxxx」 remark keeps its tail in the 「…专属」 line unless ``call`` is given: give ``call``).  The PNGs are copied to
``<workspace>/outbox/手卡-<date>-<n>/`` and handed back as pictures (4 at most, the rest by path).
"""

from __future__ import annotations

import os
import re
import secrets
import shutil
import time
import unicodedata
from pathlib import Path
from typing import Any, Optional

from .. import critic, selfcheck, xhs_handcard
from .write_tools import _known
from .. import settings as agent_settings
from ..base import LOCAL, Ctx, Registry, Tool, ToolError, ToolResult
from ..phones import phone_in
from .local_tools import confine, relative

HANDCARDS_FILE = agent_settings.ROOT / "src" / "prm" / "handcards.py"
SEEN_MAX = 4                                  # pictures attached to the answer (the rest by path)
ITEM_KEYS = ("item_id", "short", "brand_line", "audience", "sells", "colors", "photo_cell", "cut_bottom", "material")
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f؜​-‏‪-‮⁠-⁩﻿]")
_ITEM_ID = re.compile(r"^\d{6,25}$")
_XHS_ITEM_ID = re.compile(r"^[0-9A-Za-z]{24}$")              # (P11: a 小红书 product, as kb/products.json's xhs part has it)
_TOKEN = re.compile(r"^[0-9A-Za-z\u4e00-\u9fff_-]{2,32}$")  # (a 小红书 带货口令)
SHOP_WORDS = {"dy": "抖店", "xhs": "小红书"}


def _module():
    return agent_settings.load_module("webot_agent_handcards", HANDCARDS_FILE)


_NUMBER = r"(?:[0-9][0-9.,]*|[零〇一二三四五六七八九十百千万两半]+)"
_MATERIAL = ("羊毛", "绵羊毛", "羊绒", "山羊绒", "羊驼", "驼毛", "驼绒", "兔毛", "棉", "纯棉", "亚麻", "麻", "真丝", "桑蚕丝", "蚕丝", "丝", "涤纶", "锦纶", "尼龙",
             "腈纶", "氨纶", "聚酯纤维", "纤维", "粘胶", "莫代尔", "牛皮", "羊皮", "皮", "PU", "稻草", "草")
_SHARE = re.compile(r"[0-9]{1,3}\s*%\s*(?=(?:" + "|".join(sorted(_MATERIAL, key=len, reverse=True)) + "))")      # (a fibre's share: 「100%羊毛」)
_CLAIM = [(re.compile(r"[¥￥$]"), "货币符号"), (re.compile(_NUMBER + r"\s*元"), "元"), (re.compile(_NUMBER + r"\s*(?:%|个点)"), "百分比 / 个点"),
          (re.compile(_NUMBER + r"\s*折(?!叠)"), "折"),
          (re.compile("佣金|库存|现货|返现|包邮|免费|赠|最低|秒杀|券|满减|赠送|买一送|送你|送您|送[0-9一二三四五六七八九十]"), None)]


def price_claim(text: str) -> Optional[str]:
    """The word of ``text`` that makes a price, a discount, a stock or a perk (a currency sign, a number with 元 / % / 折 / 个点,
    佣金 库存 现货 返现 包邮 免费 赠 送(你 / 您 / 数字) 最低 秒杀 券 满减), or ``None``.  A fibre's share (「100%羊毛」) is no discount.
    Prices, stock, commission and the perks of a card are the renderer's and the shop's rules, never the model's words."""
    norm = _SHARE.sub("", unicodedata.normalize("NFKC", text))
    for pattern, name in _CLAIM:
        found = pattern.search(norm)
        if found:
            return found.group(0).strip() if name is None else name + "（" + found.group(0).strip() + "）"
    return None


def _line(value: Any, what: str, limit: int, empty_ok: bool = False) -> str:
    if not isinstance(value, str):
        raise ToolError(f"{what} 要写成文字。")
    text = " ".join(value.split())
    if not text and not empty_ok:
        raise ToolError(f"{what} 不能是空的。")
    if _CONTROL.search(value.replace("\n", " ").replace("\t", " ")) or "<" in text or ">" in text:
        raise ToolError(f"{what} 里有控制字符或 < >：卡片是网页做的，这些不收。")
    if phone_in(text) or "〈手机" in text:
        raise ToolError(f"{what} 里有手机号：卡上不能有。")
    claim = price_claim(text)
    if claim:
        raise ToolError(f"{what} 里有「{claim}」：价格、折扣、库存、佣金、包邮、赠品这些是程序按商品目录和店里的规矩写在卡上的，不是你写的话；"
                        "卖点只写帽子本身（款式、材质、场合、人群），去掉它再来。")
    if len(text) > limit:
        raise ToolError(f"{what} 太长了（最多 {limit} 个字）。")
    return text


def _request(hc: Any, items: Any, call: Any, shop: str = "dy") -> dict:
    if not isinstance(items, list) or not 1 <= len(items) <= hc.MAX_CARDS:
        raise ToolError(f"items 写成列表，一款一项，1 到 {hc.MAX_CARDS} 款。")
    products = []
    for n, item in enumerate(items, 1):
        where = f"items 第 {n} 项"
        if not isinstance(item, dict):
            raise ToolError(f"{where} 要是一个对象。")
        extra = sorted(set(item) - set(ITEM_KEYS))
        if extra:
            raise ToolError(f"{where} 里有不认识的项：{'、'.join(extra)}。价格、尺码、库存、颜色的字、佣金都是程序从商品目录和设置里算的，不用写，也不能写；"
                            f"能写的只有 {'、'.join(ITEM_KEYS)}。")
        item_id = str(item.get("item_id") or "").strip()
        if shop == "xhs" and not _XHS_ITEM_ID.match(item_id):
            raise ToolError(f"{where} 的 item_id 要是小红书商品 ID（24 位字母数字，products 工具 shop=xhs 查到的那个）；抖店的商品 shop 写 dy。")
        if shop != "xhs" and not _ITEM_ID.match(item_id):
            raise ToolError(f"{where} 的 item_id 要是抖店商品 ID（一长串数字，商品目录 / products 工具里的那个）"
                            + ("；小红书的商品（24 位字母数字）要写 shop: \"xhs\"。" if _XHS_ITEM_ID.match(item_id) else "。"))
        short = _line(item.get("short"), f"{where} 的 short", 20)
        clean, fits = hc.short_name(short)
        if not clean or not fits:
            raise ToolError(f"{where} 的 short「{short}」卡上放不下：最多 6 个字（字母算半个），改短一点再来（比如「西部巴拿马帽」）。")
        sells = item.get("sells")
        if not isinstance(sells, list) or not 1 <= len(sells) <= 8:
            raise ToolError(f"{where} 的 sells 写成列表：每条 {{head: 加粗的几个字, rest: 后面的一句}}，最多用 4 条。")
        sold = []
        for k, sell in enumerate(sells, 1):
            if not isinstance(sell, dict) or set(sell) - {"head", "rest"} or "head" not in sell:
                raise ToolError(f"{where} 的 sells 第 {k} 条写成 {{head: …, rest: …}}。")
            sold.append({"head": _line(sell.get("head"), f"{where} 的 sells 第 {k} 条 head", 40),
                         "rest": _line(sell.get("rest", ""), f"{where} 的 sells 第 {k} 条 rest", 80, empty_ok=True)})
        entry = {"item_id": item_id, "short": clean, "brand_line": _line(item.get("brand_line"), f"{where} 的 brand_line", 80),
                 "audience": _line(item.get("audience"), f"{where} 的 audience", 60), "sells": sold}
        if item.get("colors") not in (None, []):
            colours = item["colors"]
            if not isinstance(colours, list) or len(colours) > 12:
                raise ToolError(f"{where} 的 colors 写成列表（最多 12 个）：只写她的图上有、店里也有的颜色。")
            entry["colors"] = [_line(c, f"{where} 的 colors", 20) for c in colours]
        if item.get("photo_cell") not in (None, ""):
            if item["photo_cell"] not in hc.CELLS:
                raise ToolError(f"{where} 的 photo_cell 只能是 {'、'.join(hc.CELLS)}（主图是四宫格时用哪一格；不知道就不写）。")
            entry["photo_cell"] = item["photo_cell"]
        if item.get("cut_bottom") not in (None, False):
            if item["cut_bottom"] is not True:
                raise ToolError(f"{where} 的 cut_bottom 写 true 或 false。")
            entry["cut_bottom"] = True
        if item.get("material") not in (None, ""):
            entry["material"] = _line(item["material"], f"{where} 的 material", 30)
        products.append(entry)
    request: dict = {"products": products}
    if call not in (None, ""):
        request["call"] = _line(call, "call", 16)
    return request


def _folder(ctx: Ctx) -> Path:
    day = time.strftime("%Y%m%d")
    for n in range(1, 100):
        path = confine(ctx, f"outbox/手卡-{day}-{n}", "outbox")
        try:
            path.mkdir(parents=True, exist_ok=False)
        except FileExistsError:
            continue
        try:
            os.chmod(str(path), 0o700)
        except OSError:
            pass
        return path
    raise ToolError("outbox 里今天的手卡文件夹太多了：请店主清一清。")


PRICE_MODE_WORDS = {"live_discount": "直播价 = 日常价打折，有大促时下面另写一行活动到手价",
                    "final_promo": "直播价一栏直接写最终优惠到手价，下面不再重复写活动价"}


def _price_mode(hc: Any, value: Any) -> str:
    """``price_mode`` as given: one of the renderer's two words, never a number (which column the card shows is the only
    thing that can be chosen here; every price is still the renderer's own arithmetic)."""
    if value in (None, ""):
        return hc.LIVE_DISCOUNT
    if not isinstance(value, str) or value not in hc.PRICE_MODES:
        raise ToolError("price_mode 只能写 live_discount（默认：" + PRICE_MODE_WORDS["live_discount"] + "）或 final_promo（"
                        + PRICE_MODE_WORDS["final_promo"] + "）。这里选的只是卡上显示哪一种口径：价格的数字一个都不能写，"
                        "全部由程序按商品目录的日常价和店里设好的折扣、活动系数算。")
    return value


def _shop(args: dict) -> tuple:
    """``(shop, token)`` as given (P11): the 抖店's cards by default; a 小红书 card may carry her 带货口令."""
    shop = args.get("shop") if args.get("shop") not in (None, "") else "dy"
    if shop not in SHOP_WORDS:
        raise ToolError("shop 只能写 dy（抖店的卡，默认）或 xhs（小红书的卡：item_id 写 24 位的小红书商品 ID）。")
    token = args.get("token")
    if token in (None, ""):
        return shop, ""
    if shop != "xhs":
        raise ToolError("token（带货口令）只写在小红书的卡上：shop 写 xhs，或者去掉 token。")
    if not isinstance(token, str) or not _TOKEN.match(token.strip()) or phone_in(token):
        raise ToolError("token 写她这次的小红书带货口令（2 到 32 个字母、数字或汉字，照计划里读出来的抄，不要编）。")
    return shop, token.strip()


def promo_words(hc: Any, promo: Any, shop: str, made: dict, mode: str) -> str:
    """(P11) Where the cards' 活动价 comes from, said once so that nobody calls it a breach of a discount floor: the
    activity handcards.json approves for this shop now (its dates, its shops, whether it stacks on the live discount),
    or why these cards carry none."""
    if not promo:
        return ""
    mine = hc.promo_for(promo, shop)
    shops = "、".join(SHOP_WORDS.get(x, x) for x in (promo.get("platforms") or ["dy"]))
    since = f"{promo['from']:%m-%d} 起" if promo.get("from") else ""
    if mine is None:
        return (f"活动口径：店里配置文件（handcards.json）的当期活动只用在{shops}的卡上，这批{SHOP_WORDS[shop]}卡没有活动价，"
                "直播价就是日常价打折。")
    if not made.get("promo_until"):
        return f"活动口径：店里配置文件的活动「{promo['text']}」（{since}到 {promo['until']:%m-%d}）今天不在活动期，这批卡没有活动价。"
    stack = "在直播折扣上再打" if promo.get("stack", True) else "按日常价打、不叠加直播折扣"
    where = "直播价一栏就是活动到手价" if mode == hc.FINAL_PROMO else "卡上另写了一行活动价"
    return (f"活动口径：卡上的活动价出自店里配置文件（handcards.json）已批准的当期活动「{promo['text']}」"
            f"（{since}到 {promo['until']:%m-%d}，{shops}的卡适用，{stack}；{where}）。这是店里批准的当期活动价，"
            "数字全是程序按配置算的：不要再拿别的折扣底线说它不对；过了截止日这批卡就不能再发。")


def _make(settings, ctx: Ctx, args: dict) -> ToolResult:
    extra = sorted(set(args) - {"creator", "items", "call", "price_mode", "shop", "token", "xhs_no"})
    if extra:
        raise ToolError(f"不认识的参数：{'、'.join(extra)}（只有 creator、items、call、price_mode、shop、token、xhs_no；价格的数字不能写）。")
    creator = " ".join(str(args.get("creator") or "").split())
    if not creator or len(creator) > 60 or _CONTROL.search(creator):
        raise ToolError("creator 写达人的名字（微信备注或档案里的，用来写卡上的「…专属」；称呼另外写在 call 里更好）。")
    if phone_in(creator) or "〈手机" in creator:
        raise ToolError("creator 里有手机号：卡上的「…专属」可能用它，写达人的名字，不写号码。")
    try:
        hc = _module()
    except Exception as e:
        raise ToolError(f"手卡的程序（src/prm/handcards.py）读不进来（{type(e).__name__}）：这台电脑做不了手卡，告诉店主。") from None
    asked_mode = _price_mode(hc, args.get("price_mode"))
    shop, token = _shop(args)
    request = _request(hc, args.get("items"), args.get("call"), shop)
    report = hc.config_report(Path(settings.home) / hc.CONFIG_FILE)
    if report["config"] is None:
        raise ToolError(f"这台电脑没有设好直播手卡，做不了：{report['why']}。告诉店主，不要自己去配。")
    account = args.get("xhs_no")
    if account and shop != "xhs":
        raise ToolError("小红书号只能用于小红书手卡。")
    prices, stock = {}, {}
    if shop == "xhs":
        if ctx.by or account:
            if not isinstance(account, str) or not account.strip():
                raise ToolError("先核实买手小红书号 xhs_no 和已生效的口令、券。未核实不制卡，不发待定图。")
            _known(ctx, account)
            try:
                token, prices, stock = xhs_handcard.read(
                    ctx, account.strip(), [p["item_id"] for p in request["products"]], token,
                    report["config"]["globals"].get("commission"))
            except ToolError:
                raise
            except Exception as exc:
                raise ToolError(f"手卡缺少完整的核价或库存依据（{type(exc).__name__}），未出图。") from None
            if not _TOKEN.fullmatch(token) or phone_in(token):
                raise ToolError("口令格式异常，未出图。")
            report["config"] = dict(report["config"], promo=None)
            asked_mode = hc.LIVE_DISCOUNT
        hc = xhs_handcard.renderer(HANDCARDS_FILE, prices, stock)
    mode, fallback = hc.resolve_price_mode(asked_mode, hc.promo_for(report["config"].get("promo"), shop), hc.beijing_today())
    workspace = os.path.expanduser(str((settings.config or {}).get("prm_workspace") or ""))
    if not workspace or not Path(workspace).is_dir():
        raise ToolError("config.json 里没有可用的 prm_workspace：手卡要用里面的商品目录（kb/products.json）和主图（assets/products/）。告诉店主。")
    try:
        made, files = hc.make(request, workspace=workspace, config=report["config"], name=creator,
                              job_id=1_000_000 + secrets.randbelow(9_000_000), home=Path(settings.home) / "platform" / "handcards",
                              price_mode=mode, shop=shop, token=token)
    except ToolError:
        raise
    except Exception as e:                                           # (as the worker: never lose the turn over the cards)
        raise ToolError(f"做手卡出错了（{type(e).__name__}）：{str(e)[:200]}") from None
    if not made["ok"] or not files:
        raise ToolError("手卡没做成：" + "；".join(made.get("problems") or ["没说为什么"])
                        + "。把问题里说的改好再调用一次；商品目录太旧、同步没成功的，请店主先同步目录，别硬做。")
    if prices:
        if hc.flagged(made) or any(p["until"] <= time.time() for p in prices.values()):
            raise ToolError("手卡仍有待定、截断或价格已过期，未交付。请重新核对。")
        made["note"] = "已按买手计划、已生效专属券和三平台同价核对。现货为所列颜色的非预售可售合计，预售另列。"
    folder = _folder(ctx)
    saved = []
    for f in files:
        if f.suffix.lower() != ".png":
            continue
        target = folder / f.name
        shutil.copyfile(str(f), str(target))
        try:
            os.chmod(str(target), 0o600)
        except OSError:
            pass
        saved.append(target)
    if not saved:
        raise ToolError("渲染程序没有给出手卡的图：请店主看一下它的设置。")
    # (what the automation goes by, never an attachment: cards made in another 口径 than the one asked for are the operator's to see first)
    house = report["config"].get("globals") or {}
    rate = re.fullmatch(r"(\d{1,2}(?:\.\d+)?)\s*[%％]", str(house.get("commission", "")).strip())
    standard = bool(rate and 0 < float(rate[1]) <= 25 and float(house.get("discount", 0.9)) >= 0.9
                    and not made.get("promo_until"))
    verdict = critic.review_handcards(ctx, folder, saved, made, creator, standard_terms=standard)
    selfcheck.record_handcards(settings, folder, saved, items=made.get("items") or [],
                               clean=(shop != "xhs" or bool(prices)) and not hc.flagged(made) and not fallback and not (verdict and verdict["issues"]))
    result = "仅本机草稿，未核实价格库存，勿交付" if shop == "xhs" and not prices else "做好了"
    lines = [f"{result} {len(saved)} 张手卡，放在 {relative(ctx, folder)}/：" + "、".join(p.name for p in saved) + "。",
             f"前 {min(SEEN_MAX, len(saved))} 张附在这条回答里给你看" + ("，其余的用 view_image 按路径看。" if len(saved) > SEEN_MAX else "。")
             + "每张都看一遍：卡上红字「待定」的、被截短的，发之前先跟店主说清楚。还没有发给任何人：要发用 propose_wechat_send，files 写这些图的路径。"]
    if asked_mode != hc.LIVE_DISCOUNT or fallback:
        lines.append(f"价格口径：{mode}（{PRICE_MODE_WORDS[mode]}）。" + (f"{fallback}。先把这一点告诉店主，不要当成最终优惠价的卡发出去。" if fallback else ""))
    said = promo_words(hc, report["config"].get("promo"), shop, made, mode)
    if said:
        lines.append(said)
    if hc.flagged(made):
        lines.append("这一批有待定或截短的地方（下面的说明里列了）：不要原样发出去。")
    if made.get("note"):
        lines += ["渲染程序的说明：", made["note"]]
    lines += critic.answer_lines(settings, verdict)
    return ToolResult("\n".join(lines), images=saved[:SEEN_MAX])


def register(registry: Registry, settings) -> None:
    text = {"type": "string"}
    sells = {"type": "array", "maxItems": 8, "items": {"type": "object", "properties": {
        "head": {"type": "string", "description": "加粗的几个字，14 个字以内"}, "rest": {"type": "string", "description": "后面接的一句，26 个字以内"}},
        "required": ["head", "rest"], "additionalProperties": False}}
    item = {"type": "object", "properties": {
        "item_id": {"type": "string", "description": "抖店商品 ID（商品目录里的）；shop 是 xhs 时写 24 位的小红书商品 ID"},
        "short": {"type": "string", "description": "卡上的产品名，最多 6 个字（字母算半个），抓款式特征，如「西部巴拿马帽」"},
        "brand_line": {"type": "string", "description": "品牌句，30 个字以内，按商品标题写"},
        "audience": {"type": "string", "description": "适用人群，24 个字以内"},
        "sells": sells,
        "colors": {"type": "array", "items": {"type": "string"}, "description": "只写她的图上有、店里也有的颜色；不写就是店里全部颜色。颜色的字、尺码、价格由程序按商品目录出，写错的颜色会被忽略并说出来"},
        "photo_cell": {"type": "string", "enum": ["", "左上", "右上", "左下", "右下"], "description": "主图是四宫格时用哪一格；没看过主图就别写"},
        "cut_bottom": {"type": "boolean", "description": "主图底下有大的品牌字要去掉才写 true；没看过主图就别写"},
        "material": {"type": "string", "description": "材质，只有商品标题里也有这几个字才会用"}},
        "required": ["item_id", "short", "brand_line", "audience", "sells"], "additionalProperties": False}
    registry.add(Tool(
        "handcard_make",
        "做直播手卡的图（一款一张，给达人上播时看）：用店里现成的手卡程序，价格（抖店按设置计算，小红书核实券后价）、尺码、库存（小红书按实时可售批次）、颜色的字、佣金、发货信息"
        "都是程序按商品目录和设置算出来的，你不写也不能写；你只写哪几款（item_id）、卡上的名字和卖点这些话。做好的图放在 outbox/手卡-日期-几/，前 4 张直接给你看。"
        "程序的说明会列出哪里是红字「待定」、哪些话被截短、商品目录是哪天同步的：要先跟店主说清楚才发，从不自己编价格、颜色或库存。"
        "没设好手卡的电脑会直接说为什么。creator 是达人的名字，call 是卡上写的称呼（写 call 更稳）。最多 9 款。"
        "小红书的卡写 shop: xhs（item_id 用小红书商品 ID，xhs_no 写已核实的小红书号，程序查口令、专属券和库存，三平台核价不全不出图）。卡上的活动价出自店里配置文件批准的当期活动，回答里会写明。",
        {"type": "object", "properties": {
            "creator": {"type": "string", "description": "达人的名字（微信备注或档案里的）"},
            "items": {"type": "array", "minItems": 1, "maxItems": 9, "items": item},
            "call": {"type": "string", "description": "卡上「XX专属」里的称呼，16 个字以内"},
            "shop": {"type": "string", "enum": ["dy", "xhs"],
                     "description": "哪家店的卡：dy 抖店（默认）；xhs 小红书（item_id 写小红书商品 ID，价格、颜色、尺码、主图取商品目录的小红书部分）"},
            "xhs_no": {"type": "string", "description": "小红书手卡必填。已核对的买手小红书号。"},
            "token": {"type": "string", "description": "可选，仅用于核对平台读回的带货口令。"},
            "price_mode": {"type": "string", "enum": ["live_discount", "final_promo"],
                           "description": "卡上直播价一栏的口径，只有店主明说才改：live_discount（默认）直播价 = 日常价打折，大促时下面另写活动到手价；"
                                          "final_promo 直播价一栏直接写最终优惠到手价、不再重复写活动价（没有在跑的大促会退回默认并说明）。"
                                          "只选口径，价格数字仍然全部由程序算，不能写"}},
         "required": ["creator", "items"], "additionalProperties": False},
        LOCAL, lambda ctx, args: _make(settings, ctx, args)))
