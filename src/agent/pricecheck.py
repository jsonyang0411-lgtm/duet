"""Read-only cross-shop checks for a proposed XHS plan. Amounts here are integer fen.

All reads use the existing platform adapter and its runner. A catalogue maps SKU IDs
to merchant codes. It never proves a creator's price or an activity signup.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
from contextlib import closing
from datetime import datetime
from decimal import Decimal, ROUND_CEILING
from pathlib import Path

from . import dossier, price_scope

ACTIONS = ("xhs.direct_plan", "xhs.coupon_replace")


class Unclear(ValueError):
    pass


class MissingAccount(Unclear):
    """Only a unique, verified XHS buyer can be the subject of an owner follow-up."""

    def __init__(self, message, scope):
        super().__init__(message)
        self.scope = scope


def _one(values, what):
    if len(values) != 1:
        raise Unclear(what + ("取不到数据" if not values else "有多条匹配，无法唯一确定"))
    return values[0]


class AccessStopped(Unclear):
    """A login, account or rate-limit failure stops the whole batch."""


def _check_access(response, platform):
    issue = {76: "限流，暂停查询", 77: "需要重新登录", 79: "登录账号与配置不符"}.get(response.exit_code)
    if issue:
        raise AccessStopped(platform + issue)


def _find_uid(api, cfg, run, number):
    """One unambiguous, authenticated read. Never cache it or update a dossier."""
    if not cfg.get("jst_expect_uid") or "jst" not in cfg["dirs"] or not api.creator_account_ok(number):
        raise Unclear("抖音 UID 未核实，缺少可验证的聚水潭账号或抖音号")
    response = run(api.find_argv(cfg, "DY", number), "jst", False)
    _check_access(response, "聚水潭")
    data = api.parse_json(response.stdout)
    if (response.error or response.stopped or response.exit_code != 0 or not isinstance(data, dict)
            or data.get("platform") != "DY" or data.get("stopped") or data.get("hasNext") is not False
            or data.get("pagesRead") != 1 or not isinstance(data.get("rows"), list)
            or type(data.get("total")) is not int or data["total"] != len(data["rows"])
            or any(not isinstance(r, dict) or r.get("platform") != "DY" for r in data["rows"])):
        raise Unclear("聚水潭未完整返回抖音账号")
    row = _one([r for r in data["rows"] if api.find_matches(r, "no", number)], "聚水潭按抖音号查 UID ")
    candidate = api.find_candidate(row, "DY")
    if not candidate or not dossier._UID.fullmatch(candidate["uid"]) or not 15 <= len(candidate["uid"]) <= 19:
        raise Unclear("聚水潭未返回完整抖音 UID")
    return candidate["uid"]


def accounts(settings, who, *, api=None, cfg=None, run=None, focus="", scope=None):
    """No nickname, last-four, heard fact, or account shared between dossiers."""
    path = Path(settings.agent_home) / "dossiers.db"
    if not path.is_file():
        raise Unclear("取不到同达人账号档案")
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        rows = db.execute("SELECT creator_id,kind,value,vkey,f.state,f.detail FROM facts f JOIN creators c "
                          "ON c.id=f.creator_id WHERE c.merged_into IS NULL "
                          "AND kind IN ('xhs_no','dy_uid','dy_no','wx_id')").fetchall()

        def owners(kind, value):
            return [r["creator_id"] for r in rows if r["kind"] == kind and r["state"] != "rejected"
                    and r["vkey"] == dossier.akey(value)]

        live = [r for r in rows if r["state"] in ("confirmed", "checked")]
        creator = _one(owners("xhs_no", who), "达人账号")
        if not any(r["kind"] == "xhs_no" and r["vkey"] == dossier.akey(who) for r in live):
            raise Unclear("小红书号归属未核实")
        if focus and not db.execute("SELECT 1 FROM links WHERE creator_id=? AND ref=?",
                                    (creator, focus.strip().lower())).fetchone():
            raise Unclear("当前聊天与小红书买手档案不符")

    def mine(kind):
        return [r for r in live if r["creator_id"] == creator and r["kind"] == kind]

    absent = scope["absent"] if scope is not None else []
    binding = dict(creator=creator, account=dossier.akey(who), absent=absent)
    if scope is not None and (absent not in (["dy"], ["wx"], ["dy", "wx"])
                              or scope.get("account") != binding["account"]
                              or scope.get("creator", creator) != creator):
        raise Unclear("核价范围与小红书买手档案不符，请重新核实")
    result, missing = {}, []
    if absent:
        result["price_scope"] = binding
    unrecorded = []
    for shop, kind, label in (("dy", "dy_uid", "抖音 UID"), ("wx", "wx_id", "微信带货 ID")):
        kinds = ("dy_uid", "dy_no") if shop == "dy" else ("wx_id",)
        recorded = any(r["creator_id"] == creator and r["kind"] in kinds and r["state"] != "rejected"
                       for r in rows)
        if not recorded:
            unrecorded.append(shop)
        if shop in absent:
            if recorded:
                raise Unclear(f"档案中已有{price_scope.LABELS[shop]}账号线索，与无账号说明冲突，请先核实")
            continue
        matches = mine(kind)
        if kind == "dy_uid" and len(matches) > 1:
            primary = [r for r in matches if dossier._detail(r).get("verified") in dossier.VERIFIED]
            if len(primary) == 1:
                matches = primary
        if kind == "dy_uid" and not matches and run and len(mine("dy_no")) == 1:
            number = mine("dy_no")[0]["value"]
            try:
                if owners("dy_no", number) != [creator]:
                    raise Unclear("抖音号归属冲突")
                uid = _find_uid(api, cfg, run, number)
                related = [r for r in rows if r["kind"] == kind and r["creator_id"] == creator]
                rejected = any(r["vkey"] == uid and r["state"] == "rejected" for r in related)
                conflict = any(r["vkey"] != uid and r["state"] != "rejected" for r in related)
                if owners(kind, uid) not in ([], [creator]) or rejected or conflict:
                    raise Unclear("补查的抖音 UID 与档案冲突")
                result.update(dy_uid=uid, dy_no=number)
            except Unclear as exc:
                missing.append(str(exc))
            continue
        if len(matches) != 1:
            missing.append(label + ("有多条，需核对归属" if matches else "未核实"))
            continue
        value = matches[0]["value"]
        if owners(kind, value) != [creator]:
            raise Unclear("账号归属不一致")
        result[kind] = value
    if missing:
        if set(unrecorded) - set(absent):
            raise MissingAccount("同一达人档案中" + "、".join(missing), dict(binding, unrecorded=unrecorded))
        raise Unclear("同一达人档案中" + "、".join(missing))
    return result


def activity(api, rows, price):
    """A zero-row response and a failed read have different meanings."""
    if rows is None:
        return "取不到数据", None
    base, why, _, active = api._activity_base(rows, price)
    if not rows:
        return "缺报（报名 0 条）", base
    relevant = [r for r in rows if r["status"] not in api.XHS_SIGNUP_OUT]
    if not relevant:
        return "失效（已驳回、撤销或清退）", None
    if any(r["status"] in (2, 7, 8, 12) for r in relevant):
        return "待审，待生效后再核价", None
    if any(r["status"] != api.XHS_SIGNUP_ACTIVE for r in relevant):
        return "状态异常，" + why, None
    skus = set(price.get("skus") or [])
    covered = {r["sku"] for r in relevant}
    if not skus:
        return "取不到可售 SKU 数据", None
    if skus - covered:
        return f"部分 SKU（{len(skus & covered)}/{len(skus)} 生效）", None
    if len(covered) != len(relevant) or len({r["price"] for r in relevant if r["sku"] in skus}) != 1:
        return "SKU 重复或直降价不一致，不能按最低价配整款券", None
    if not active or not base:
        return "取不到有效活动价，" + why, None
    return f"有效（{len(skus)}/{len(skus)} SKU）", base


def _index(catalog, shop):
    index = {}
    for item in ((catalog or {}).get("platforms", {}).get(shop) or {}).get("items", []):
        for sku in item.get("skus") or []:
            code = str(sku.get("code") or "").strip().upper()
            if code and item.get("id") and sku.get("id"):
                index.setdefault(code, []).append((str(item["id"]), str(sku["id"])))
    return index


def _read(api, run, argv, platform, *, campaign=False):
    response = run(argv, platform, False)
    _check_access(response, "抖音" if platform == "dy" else "微信小店")
    data = api.parse_json(response.stdout)
    if (response.error or response.stopped or response.exit_code != 0 or not isinstance(data, dict)
            or ((data.get("list") or {}) if campaign else data).get("complete") is not True
            or not isinstance(data.get("rows"), list)):
        raise Unclear("取不到完整的" + ("抖音渠道品" if platform == "dy" else "微信专属价") + "数据")
    return data


def _fen(value):
    if type(value) is not int or value <= 0:
        raise Unclear("取不到有效价格")
    return value


def _applied(api, cfg, run, camp):
    # A campaign-apply dry run is not evidence of approval. Only read 已报名.
    argv = [cfg["node"], api.CLI_FILES["dy"], "fxg", "campaign-products",
            "--id=" + camp["id"], "--type=channel", "--tab=applied"]
    if cfg.get("dy_expect_shop_id"):
        argv.append("--expect-shop-id=" + cfg["dy_expect_shop_id"])
    data = _read(api, run, argv, "dy", campaign=True)
    if (data.get("type") != "channel" or data.get("tab") != "applied"
            or (data.get("activity") or {}).get("id") != camp["id"] or data["list"].get("duplicates")):
        raise Unclear("抖音大促报名清单不符")
    return data["rows"]


def _dy(api, cfg, run, uid, item, now, layers, campaigns):
    action = {"creator_platform_id": uid, "item_id": item}
    data = _read(api, run, api._dy_argv(cfg, "bound", action, execute=False), "dy")
    filters = data.get("filters") or {}
    if str(filters.get("kolId")) != uid or str(filters.get("mainProductId")) != item:
        raise Unclear("抖音达人或主商品不匹配")
    if not data["rows"]:
        raise Unclear("抖音查询完整，该达人本款无绑定渠道品")
    row = _one([r for r in data["rows"] if str(r.get("mainProductId")) == item and r.get("status") == 2],
               "该达人在售抖音渠道品")
    end = None
    if row.get("longTerm") is not True:
        start, end = row.get("startTime"), row.get("endTime")
        if not (type(start) is int and type(end) is int and start <= now < end):
            raise Unclear("抖音渠道价期限不明或已失效")
    # minPrice/maxPrice in the normal list have no guaranteed unit or SKU scope.
    argv = api._dy_argv(cfg, "bound", action, execute=False)
    detail = _read(api, run, [*argv, "--stock-details", "--status=2", "--page-size=20"], "dy")
    channel = row["channelId"]
    bound = _one([r for r in detail["rows"] if r.get("productId") == item and r.get("channelId") == channel
                  and uid in (r.get("creators") or {})], "该达人绑定的抖音渠道规格")
    camp = api.dy_campaign(cfg, now)
    pct = layers["dy_percent"]
    record = None
    if camp:
        if pct and pct != camp["discount"]:
            raise Unclear("抖音立减比例配置不一致")
        if "applied" not in campaigns:
            campaigns["applied"] = _applied(api, cfg, run, camp)
        signup = _one([r for r in campaigns["applied"] if r.get("channelId") == channel
                       and r.get("mainProductId") == item], "抖音渠道品大促报名")
        record = signup.get("recordId")
        if not record or signup.get("statusForBusiness") != 8 or signup.get("pendingReview") is not False:
            raise Unclear("抖音渠道品大促待审或未生效，先查报名状态")
        if signup.get("instantDiscount") != camp["discount"] * 100:
            raise Unclear("抖音渠道品立减比例不明或不符，先核实活动价")
        pct = Decimal(camp["discount"])
        end = min(end or camp["until"], camp["until"])
    elif pct:
        raise Unclear("有抖音立减比例但取不到有效活动，先核实报名及期限")
    return bound["skus"], end, channel, pct, record


def channel_net(raw, pct):
    """Channel price in fen, instant discount rounded up to a whole yuan."""
    cut = int((Decimal(raw) * pct / 10000).to_integral_value(rounding=ROUND_CEILING)) * 100 if pct else 0
    return _fen(raw - cut)


def _dy_price(channel, sku, code):
    skus, end, ident, pct, record = channel
    entry = _one([k for k in skus if k.get("id") == sku], "该达人对应规格的抖音渠道价")
    if entry.get("code") and entry["code"].strip().upper() != code:
        raise Unclear("抖音渠道规格商家编码与目录不符")
    raw = _fen(entry.get("priceFen"))
    return channel_net(raw, pct), end, (ident, raw, str(pct), record)


def _wx(api, cfg, run, appid):
    if not cfg.get("wx_expect_shop") or appid == cfg["wx_expect_shop"]:
        raise Unclear("微信小店或带货者身份未核实")
    data = _read(api, run, api._wx_argv(cfg, "ex-list", []), "wx")
    identity = data.get("identity") or {}
    if identity.get("verdict") != "MATCH" or identity.get("expected") != cfg["wx_expect_shop"]:
        raise Unclear("微信小店身份核对失败")
    return [r for r in data["rows"] if r.get("promoterId") == appid]


def _wx_price(api, rows, item, sku, now, layers):
    found = []
    for row in rows:
        if str(row.get("spu")) != item or row.get("status") != api.WX_LIVE_STATUS:
            continue
        window = row.get("window") or {}
        if not (window.get("beginTime") and window.get("endTime") and window["beginTime"] <= now < window["endTime"]):
            continue
        for entry in row.get("skus") or []:
            if str(entry.get("skuId")) == sku:
                raw = _fen(entry.get("priceFen"))
                cut = api.wx_step(Decimal(raw) / 100, layers["steps"])
                found.append((_fen(raw - int(cut * 100)), window["endTime"], (raw, window["beginTime"])))
    return _one(found, "该达人对应规格生效中的微信专属价")


def _coupon(api, spec, listing, item, base, now):
    """Always check the list, including a new plan and cases where the old preview skipped a product."""
    if not spec:
        return base, None, "不配券", []
    if listing is None:
        raise Unclear("取不到完整券列表，不重复建券")
    skipped = [s for s in spec.get("skip", []) if s.get("item_id") == item]
    if skipped:
        raise Unclear("原预览跳过此款，" + str(skipped[0].get("why") or "需核对旧券"))
    live = [c for c in listing if item in c["items"] and api._hers(c, spec["nick"]) and c["status"] not in api.COUPON_ENDED]
    terms = sorted((c["id"], c["claim"], c["use"], c["status"]) for c in live)
    if any(c["channel"] not in (None, api.COUPON_CHANNEL, str(api.COUPON_CHANNEL)) or c["stock"] not in (-1, None)
           for c in live):
        raise Unclear("旧券渠道或库存不符，先核实再换券")
    amounts = api.coupon_amounts(base, spec["ratio"])
    if not amounts:
        raise Unclear("价格或折扣无效")
    threshold, discount, net = amounts
    if item in spec.get("have", []):
        c = _one(live, "已有券")
        if api._coupon_live(c) != net or c["threshold"] != base or c["items"] != [item]:
            raise Unclear("已有券面额或范围不对，核实后单独预览换券")
        for start, end in (c["claim"], c["use"]):
            if not start or not end or not start <= now < end:
                raise Unclear("已有券领取或使用期限失效")
        return net, min(c["claim"][1], c["use"][1]), "已有券，不重复建", terms
    old = [e for e in spec.get("old", []) if e["item_id"] == item]
    if (sorted((e["template_id"], e["threshold"], e["discount"]) for e in old)
            != sorted((c["id"], c["threshold"], c["discount"]) for c in live)
            or any(c["items"] != [item] or c["status"] not in api.COUPON_ENDABLE for c in live)):
        raise Unclear("已有券或旧券已变化，不能重复发券，先核对券列表和原卡")
    new = _one([e for e in spec["make"] if e["item_id"] == item], "待建券")
    if (new["price"], new["discount"]) != (threshold, discount):
        raise Unclear("券面额与最新售价或直降不符，作废旧卡后重算")
    if (spec["start"], spec["end"]) != api.coupon_window(now):
        raise Unclear("券期限已变，重新预览")
    return net, spec["end"], f"满{api._fen_text(base)}减{api._fen_text(discount)}", terms


def _when(api, epoch):
    return datetime.fromtimestamp(epoch, api._BEIJING).strftime("%Y-%m-%d %H:%M")


def audit(settings, api, cfg, catalog, action, plan, *, card_prices=None, focus="", scope=None):
    """Return stable evidence for the approval digest. No model-supplied price or identity is accepted."""
    spec = plan.get("coupons") or {}
    if not spec and plan.get("steps") == ["code"]:
        return [], [], {}
    if not spec and set(plan.get("steps", ())) & {"replace", "coupons"}:
        raise Unclear("待建券明细缺失")
    items = [action.get("item_id"), *(action.get("extra_item_ids") or ()), *(spec.get("have") or ())]
    for group in (plan.get("items"), plan.get("add"), spec.get("make"), spec.get("skip")):
        items.extend(row["item_id"] for row in group or [])
    items = list(dict.fromkeys(i for i in items if i))
    if not items:
        raise Unclear("取不到定向商品明细")
    now = api._wx_clock()
    run = api._runner(cfg, None)
    step = api._note_step("coupon_prices")
    prices = api._coupon_prices(cfg, run, step, items)
    if not prices:
        raise Unclear("取不到小红书商品与可售 SKU 数据")
    config = cfg.get("xhs_price_activity") or {}
    act = api.xhs_price_activity(cfg, now)
    absent = (scope or {}).get("absent", [])
    use_dy, use_wx = "dy" not in absent, "wx" not in absent
    if (config.get("problems") or (use_dy and (cfg.get("dy_campaign") or {}).get("problems"))
            or ((use_dy or use_wx) and (cfg.get("wx_price") or {}).get("problems"))):
        raise Unclear("活动设置错误，核对活动编号、叠加和期限")
    layers = api.wx_price_layers(cfg, now) if use_dy or use_wx else {}
    dy_until = layers["dy_until"] if use_dy else None
    wx_until = layers["steps_until"] if use_wx else None
    listing = api._coupon_listing(cfg, run, api._note_step("coupon_list"), spec["nick"]) if spec else []
    dy = _index(catalog, "dy") if use_dy else {}
    wx = _index(catalog, "wx") if use_wx else {}
    campaigns = {}
    channels, evidence, facts, problems = {}, [], [], []
    question = {}
    try:
        ids = accounts(settings, action["creator_platform_id"], api=api, cfg=cfg, run=run, focus=focus, scope=scope)
        if not ({"dy", "wx"} - set(absent)) <= set(cfg["dirs"]):
            raise Unclear("取不到抖音或微信小店数据，检查平台配置")
        offers = _wx(api, cfg, run, ids["wx_id"]) if use_wx else []
        unknown = ""
    except MissingAccount as exc:
        question = {"price_question": exc.scope}
        unknown = str(exc)
    except Unclear as exc:
        unknown = str(exc)
    scope_label = "三平台"
    if absent and not unknown:
        scope_label = "小红书" + ("、抖音" if use_dy else "") + ("、视频号" if use_wx else "")
        labels = "、".join(price_scope.LABELS[p] for p in absent)
        facts.append(f"店主确认该买手无{labels}账号，本次只核{scope_label}，须店主手动审批。")
    for item in items:
        label = "商品尾号 " + item[-4:]
        price = prices.get(item) or {}
        if price.get("buyable") is not True or not price.get("skus") or not price.get("min"):
            problems.append(label + " 取不到可售 SKU 或售价")
            continue
        rows = api._signup_read(cfg, run, step, act, item) if act else None
        if act:
            state, base = activity(api, rows, price)
        elif config.get("id"):
            state, base = "已失效，需核实当期活动", None
        else:
            state, base = "未配置活动，取不到报名数据", None
        label += " 单品直降" + state
        if base is None:
            problems.append(label + "，先核实整款所有规格生效情况")
            continue
        try:
            if (not rows or card_prices is not None) and price["min"] != price["max"]:
                raise Unclear("各规格售价不同，不能用最低价代替")
            if unknown:
                raise Unclear(unknown)
            xhs = api.catalog_item(catalog, "xhs", item) or {}
            sku_map = {str(s["id"]): str(s.get("code") or "").strip().upper() for s in xhs.get("skus", [])}
            if len(sku_map) != len(xhs.get("skus", [])):
                raise Unclear("小红书目录 SKU 重复")
            net, coupon_end, detail, terms = _coupon(api, spec, listing, item, base, now)
            ends = [v for v in (act["until"], wx_until, dy_until, coupon_end) if v]
            quotes = []
            if len({sku_map.get(s) for s in price["skus"]}) != len(price["skus"]):
                raise Unclear("可售规格或商家编码重复，先核实规格对应关系")
            for sku in sorted(price["skus"]):
                code = sku_map.get(sku)
                if not code:
                    raise Unclear("可售规格缺商家编码，先同步商品目录")
                product = dy_sku = channel = d = until = None
                spu = wx_sku = w = wx_end = wx_terms = None
                if use_wx:
                    spu, wx_sku = _one(wx.get(code, []), f"{code} 微信同规格")
                    w, wx_end, wx_terms = _wx_price(api, offers, spu, wx_sku, now, layers)
                    ends.append(wx_end)
                if use_dy:
                    product, dy_sku = _one(dy.get(code, []), f"{code} 抖音同规格")
                    try:
                        if product not in channels:
                            channels[product] = _dy(api, cfg, run, ids["dy_uid"], product, now, layers, campaigns)
                        d, until, channel = _dy_price(channels[product], dy_sku, code)
                    except AccessStopped:
                        raise
                    except Unclear as exc:
                        if not use_wx:
                            raise
                        raise Unclear(f"{code} 小红书 {api._fen_text(net)}、微信 {api._fen_text(w)} 元"
                                      + ("，到手价不一致" if net != w else "") + f"。{exc}") from exc
                    if until:
                        ends.append(until)
                quotes.append((sku, code, channel, product, dy_sku, spu, wx_sku, d, w, wx_end, until, wx_terms))
                if (use_dy and d != net) or (use_wx and w != net):
                    advice = ("先核对直降漏报，补报影响整条商品、所有达人，必须单独请店主审批，"
                              "全 SKU 生效并复核后再配券" if not rows else "先核对各平台活动、券和叠加，重新预览")
                    amounts = "、".join(f"{name} {api._fen_text(value)}" for name, value in
                                       (("小红书", net), ("抖音", d), ("微信", w)) if value is not None)
                    raise Unclear(f"{code} 到手价不一致，{amounts} 元。{advice}")
            through = min(ends)
            line = (f"{label}，核对 {len(quotes)} 个规格，{detail}，{scope_label}到手 {api._fen_text(net)} 元，"
                    f"共同有效至 {_when(api, through)}")
            if coupon_end and coupon_end > through:
                line += f"。券到 {_when(api, coupon_end)}，跨期可能不同价，须店主确认并到期复核"
            if not rows and (use_dy or use_wx):
                line += "。现价已对齐，无需自动补报"
            facts.append(line)
            evidence.append((item, state, base, net, through, coupon_end, terms, quotes))
        except AccessStopped as exc:
            problems.append(str(exc))
            break
        except Unclear as exc:
            problems.append(f"{label}，{exc}")
    if problems:
        return facts, problems, question
    camp = (api.dy_campaign(cfg, now) or {}) if use_dy else {}
    data = [ids, act["id"], act["until"], camp.get("id"), camp.get("until"),
            dy_until, wx_until, evidence]
    digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    if card_prices is not None:
        # Publish figures only once the whole batch has passed, never on partial success.
        card_prices.update({item: dict(base=base, net=net, until=through,
                                       skus={q[0] for q in quotes}, daily=prices[item]["min"])
                            for item, _, base, net, through, _, _, quotes in evidence})
    extra = {"price_check": digest}
    if absent:
        extra["price_scope"] = ids["price_scope"]
    return facts, [], extra
