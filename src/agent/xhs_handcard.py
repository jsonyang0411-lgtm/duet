"""XHS live cards. Read the existing buyer plan and current terms, never create one."""
from __future__ import annotations

import importlib.util
import re
from contextlib import ExitStack
from decimal import Decimal
from typing import NamedTuple

from . import dossier, pricecheck
from .base import ToolError
from .kinds import PREVIEW_WAIT_SEC, PlatformKind

_PERIOD = re.compile(r"(?:现货|预售)?\s*(\d{1,2})\s*(小时|天)\s*内?发货\s*$")


def require(ok, problem):
    if not ok:
        raise ToolError(problem)


def colour(hc, item, sku, index):
    """Take the variant, never the complete listing title or its delivery suffix."""
    name = str(sku.get("name") or "").strip()
    title = str(item.get("title") or "").strip()
    if title and name.startswith(title):
        name = name[len(title):].strip()
    value, _ = hc.parse_sku_name(_PERIOD.sub("", name))
    if not re.fullmatch(r"[\u4e00-\u9fff]{1,7}", value) or re.search("发货|预售|帽|小时|现货|退换", value):
        value = (index.get(str(sku.get("code") or "")) or {}).get("colour", "")
    require(re.fullmatch(r"[\u4e00-\u9fff]{1,7}", value) and not re.search("发货|预售|帽|小时|现货|退换", value),
            "商品颜色无法从规格中核实，请核对商品目录。")
    return value


class Batch(NamedTuple):
    presale: bool
    hours: int
    count: int


def batch(row):
    """Match the variant promise to the platform's relative delivery time (type 4, hours)."""
    names = [str(row.get(k) or "") for k in ("variantName", "skuName")]
    periods = {int(m[1]) * (24 if m[2] == "天" else 1) for name in names if (m := _PERIOD.search(name))}
    shipping = row.get("deliveryTime") or {}
    if shipping:
        hours = shipping.get("time")
        require(shipping.get("type") == 4 and isinstance(hours, str) and re.fullmatch(r"[1-9][0-9]*", hours),
                "配送时间不是可核对的相对发货周期。")
        periods.add(int(hours))
    require(len(periods) == 1 and 0 not in periods, "小红书发货周期缺失或冲突，暂不出手卡。")
    hours = periods.pop()
    flags = [r["isPresale"] for r in (row, shipping) if "isPresale" in r]
    require(flags and type(flags[0]) is bool and all(f is flags[0] for f in flags)
            and not any(("现货" if flags[0] else "预售") in name for name in names),
            "现货和预售批次不明，暂不出手卡。")
    n = row.get("stockTotal")
    require(type(n) is int and n >= 0, "小红书可售库存未知，不能写充足。")
    return Batch(flags[0], hours, n)


def stock_rows(data, prices):
    require(isinstance(data, dict) and data.get("complete") is True and not data.get("problems")
            and not data.get("itemsNotReturned") and isinstance(data.get("skus"), list)
            and data.get("total") == len(data["skus"]), "小红书规格库存没读全，暂不出手卡。")
    expected = {(item, sid) for item, p in prices.items() for sid in p["skus"]}
    result = {item: {} for item in prices}
    for row in data["skus"]:
        key = (row.get("itemId"), row.get("skuId"))
        if row.get("deleted") is True or row.get("buyable") is False:
            require(key not in expected, "小红书可售规格已变化，请重新核价。")
            continue
        require(key in expected and row.get("available") is True and row.get("buyable") is True
                and row.get("deleted") is False and not row.get("isChannel") and not row.get("freeze")
                and not row.get("itemFreeze"), "库存含重复、非本款或无法销售的规格，暂不出手卡。")
        expected.remove(key)
        result[key[0]][key[1]] = batch(row)
    require(not expected, "小红书少了可售规格，暂不出手卡。")
    return result


def read(ctx, account, ids, token, commission):
    """Use the preview locks and price checks. No dry-run writes, even on missing coupons."""
    kind = PlatformKind(ctx.settings)
    action = dict(action="xhs.direct_plan", creator_platform_id=account)
    with ExitStack() as stack:
        kind.enter(stack, PREVIEW_WAIT_SEC, {"action": action})
        _, api, _, cfg, catalog = kind._env()
        require(api.creator_account_ok(account) and "xhs" in cfg["dirs"], "请核对小红书号及店铺配置。")
        if ctx.focus:
            require(dossier.chat_belongs_to_account(ctx.settings.agent_home / "dossiers.db", ctx.focus, account),
                    "当前聊天还没关联这位买手，先核实达人档案。")
        run = api._runner(cfg, None)
        block = {"steps": []}
        buyer = api._find_buyer(cfg, action, run, block)
        require(buyer and buyer["nick"], "没查到唯一的小红书买手，暂停制卡。")
        groups = api._her_live(api._plan_groups(cfg, run, block) or [], buyer["id"])
        require(len(groups) == 1, "未找到唯一有效的定向计划，先核对口令。")
        gid = groups[0]["id"]
        reply = run([cfg["node"], api.CLI_FILES["xhs"], "direct-plans", "--group-id=" + gid, "--raw"], "xhs", False)
        data = api.parse_json(reply.stdout)
        items = [dict(item_id=i) for i in ids]
        require(not api._code_problem(reply, data, gid, dict(items=items, buyer_id=buyer["id"])),
                "口令、买手或商品范围未核实，暂不出手卡。")
        code = str(data["raw"]["inviteCode"])
        require(not token or code == token, "口令已变化，请核对当前计划。")
        require(not data.get("problems") and data["group"]["status"] == 2
                and all(sum(r.get("itemId") == i and r.get("status") == 2 for r in data["items"]) == 1
                        for i in ids), "计划尚未生效或商品不唯一。")
        rows = api._plan_rows(data)
        for i in ids:
            require(rows[i]["coupons"] == 1, "计划里的直播券未核实，暂不出手卡。")
            require(Decimal(rows[i]["rate"]) == Decimal(str(commission).rstrip("%％")), "计划佣金与手卡设置不一致。")
        spec = dict(have=ids, nick=api.coupon_nick(buyer["nick"]), ratio=api.COUPON_DEFAULT)
        require(spec["nick"], "未核实专属券归属。")
        prices = {}
        _, problems, _ = pricecheck.audit(ctx.settings, api, cfg, catalog, action,
                                          dict(items=items, coupons=spec), card_prices=prices, focus=ctx.focus)
        require(not problems, "手卡暂停，" + (problems[0] if problems else ""))
        reply = run([cfg["node"], api.CLI_FILES["xhs"], "item-skus", "--all", "--item-id=" + ",".join(ids)], "xhs", False)
        require(not reply.error and not reply.stopped and reply.exit_code == 0, "小红书库存读取失败，暂不出手卡。")
        stock = stock_rows(api.parse_json(reply.stdout), prices)
        return code, prices, stock


def renderer(path, prices, stock):
    """Private copy of the frozen renderer per job. No process-global overrides between creators."""
    spec = importlib.util.spec_from_file_location("webot_xhs_cards", path)
    hc = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(hc)
    build, facts = hc.build_sheet, hc.item_facts

    def unique_sizes(item, index):
        result = facts(item, index)
        spans = {}
        for label, span in result["sizes"]:
            if label and span:
                require(spans.setdefault(label, span) == span, "同尺码对应不同头围，请核对尺码表。")
        result["sizes"] = [(k, v) for k, v in result["sizes"] if v or k not in spans]
        return result

    hc.item_facts = unique_sizes

    def checked(request, **kwargs):
        catalog = dict(kwargs["catalog"])
        included = {}
        for row in request["products"]:
            key = row["item_id"]
            if key not in catalog:
                continue
            product = catalog[key]
            skus = []
            selected = {hc._norm_colour(c) for c in row.get("colors") or []}
            included[key] = []
            for sku in product["skus"]:
                if prices and sku["id"] not in prices[key]["skus"]:
                    continue
                name = colour(hc, product, sku, kwargs["skus"])
                if prices and (not selected or hc._norm_colour(name) in selected):
                    included[key].append(sku["id"])
                if sku.get("code") not in kwargs["skus"]:
                    _, sizes = hc.parse_sku_name(_PERIOD.sub("", sku["name"].removeprefix(product["title"])))
                    if not sizes and (suffix := re.search(r"-(XS|S|M|L|XL|XXL|F)$", str(sku.get("code", "")))):
                        sizes = hc.parse_spec("均码" if suffix[1] == "F" else suffix[1])
                    name += " " + " ".join(label + span for label, span in sizes)
                skus.append(dict(sku, name=name))
            if prices:
                require(len(skus) == len(stock[key]) and {s["id"] for s in skus} == set(stock[key]),
                        "目录与在售规格不同，请同步后重做。")
            catalog[key] = dict(product, skus=skus)
        kwargs["catalog"] = catalog
        sheet, photos, report = build(request, **kwargs)
        if not sheet or report["problems"]:
            return sheet, photos, report
        if prices:
            require(not any("要的颜色" in n for n in report["notes"]), "所选颜色不全，暂不出手卡。")
        for card, record in zip(sheet["products"], report["items"]):
            key = card["id"]
            require(len(card["colors"]) <= 45, "颜色栏放不下，请按本次寄样颜色分别制作。")
            if not prices:
                continue
            price = prices[key]
            require(card["daily"] and card["daily"] * 100 == price["daily"], "日常价已经变化，请同步目录。")
            base, net = price["base"], price["net"]
            def yuan(n):
                return str(Decimal(n) / 100)
            require(net % 100 == 0, "券后价不是整数元，模板无法准确显示。")
            card["live"] = record["live"] = net // 100
            card["coupon"] = f"满 {yuan(base)} 减 {yuan(base-net)}"
            batches = [stock[key][sid] for sid in included[key]]
            require(batches, "所选颜色没有对应的在售规格。")
            spot = sum(b.count for b in batches if not b.presale)
            card["stock"] = f"现货合计 {spot} 顶"
            times = []
            for presale, label in ((False, "现货"), (True, "预售")):
                periods = {b.hours for b in batches if b.presale == presale}
                if not periods:
                    continue
                require(len(periods) == 1, label + "有不同发货周期，请分颜色制卡。")
                h = periods.pop()
                duration = f"{h//24}天内" if presale and h % 24 == 0 else f"{h}小时"
                times.append(label + duration + "发货")
            card["note"] = "，".join(times) + "；" + card["note"]
        if prices:
            sheet["globals"]["ship_time"] = "分批次，见注意事项"
        return sheet, photos, report

    hc.build_sheet = checked
    return hc
