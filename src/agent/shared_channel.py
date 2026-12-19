"""One human-approved, scoped channel for a creator's multiple accounts.

No separate entry point for writes. PlatformKind holds the CLI locks across the
approval recheck and execution. Never resume a partially submitted sequence.
"""
import json
import re
import sqlite3
import time
from contextlib import closing
from decimal import Decimal
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import dossier, pricecheck
from .base import ToolError

ACTION = "dy.shared_channel"
MEMBERS = Path(__file__).resolve().parents[2] / "tools/agent/dy_members.mjs"


class Stop(ValueError):
    pass


def require(ok, why):
    if not ok:
        raise Stop(why)


def requested(text):
    multiple = (re.search(r"大小号|大号.{0,12}小号|小号.{0,12}大号|[两二多几个双\d](?:个)?(?:账号|号)|共用|共链", text)
                or len(set(re.findall(r"…\d{4}|(?<!\d)\d{15,19}(?!\d)", text))) >= 2)
    same = re.search(r"共链|同一(?:条|个)(?:抖音)?链接|(?:共用|共享|大小号|绑).{0,12}一(?:条|个)(?:抖音)?链接", text)
    denied = re.search(r"(?:不|别|取消|禁止|无需).{0,12}(?:共链|共用|同一|一条链接|共享链接)", text)
    return bool(multiple and same and not denied)


def request(ctx, args):
    text = ctx.shared_request
    if ctx.by not in ("", "operator") or not requested(text):
        raise ToolError("仅店主本轮明确共链才能合办，请先问是否大小号共用同一条抖音链接。")

    def ids(values):
        if not isinstance(values, list) or any(not isinstance(x, str) or not x.strip() for x in values):
            raise ToolError("请逐号列出档案里的账号。")
        return sorted({x.strip() for x in values})

    def resolve(value):
        if not re.fullmatch(r"…\d{4}", value):
            return value
        hits = [u for u in ctx.shared_uids if u.endswith(value[1:])]
        if len(hits) != 1:
            raise ToolError("请本轮先按准确档案读取 UID，尾号不能有歧义。")
        return hits[0]

    raw = ids([args.get("creator_platform_id")] + ids(args.get("additional_uids")))
    uids = sorted({resolve(u) for u in raw})
    wx = ids(args.get("wx_creator_ids", []))
    def specified(group):
        return bool(group) and all(re.search(r"(?<![A-Za-z0-9])" + re.escape(u) + r"(?![A-Za-z0-9])", text)
                                   for u in group)

    if len(uids) < 2:
        raise ToolError("抖音共链需要至少两个不同 UID。")
    if any(len(group) > 2 and not specified(group) for group in (uids, wx)):
        raise ToolError("超过两个账号请店主明确逐号指定，不能把旧号一起绑上。")
    if wx and len(wx) < 2 and "大小号" in text:
        raise ToolError("请先核实视频号大小号的带货 ID。")
    if bool(wx) != ("视频号" in text) or bool(wx) != bool(args.get("wx_item_id")):
        raise ToolError("按店主指明的平台提议，视频号需列齐带货 ID 和对应商品。")
    if re.search(r"独立库存|固定库存|不共享|全部达人|(?:不要?|别|无需|不用|取消).{0,5}(?:报|佣金|视频号|共享)", text):
        raise ToolError("共链仅支持指定账号共享主库存，请澄清库存、佣金、平台和报名要求。")
    if any(len({u[-4:] for u in group}) != len(group) for group in (uids, wx)):
        raise ToolError("账号尾号重复，确认卡无法区分，请先人工核对。")
    rate = str(args.get("commission_rate", ""))
    if not re.fullmatch(r"[1-9]\d?", rate) or int(rate) > 30:
        raise ToolError("共链只接受 1–30 的整数佣金率。")
    asked = re.findall(r"佣金(?:率)?\s*[:：为]?\s*(\d+(?:\.\d+)?)\s*[%％]?", text)
    if (asked and set(asked) != {rate}) or (not asked and ("佣金" in text or rate != "25")):
        raise ToolError("请核对店主指定的佣金比例，未指明时只按常规 25% 提议。")
    prefix = args.get("title_prefix")
    prefixes = re.findall("【[^】]+】", text)
    if not isinstance(prefix, str) or not prefix.strip() or (prefixes and prefixes != [prefix]):
        raise ToolError("请保留店主指定的标题前缀。")
    price = str(args.get("channel_price") or "")
    prices = re.findall(r"渠道价\s*[:：为]?\s*(\d+(?:\.\d+)?)", text)
    if (prices or price or "渠道价" in text) and prices != [price]:
        raise ToolError("改价需要店主本轮明确写出渠道价，不能自行降价。")
    if re.search(r"(?<!\d)8(?:\.5)?\s*折|底价|直播价\s*\d", text) and not prices:
        raise ToolError("请明确本次渠道价，不能把特别折扣套成常规价。")
    return dict(action=ACTION, item_id=args.get("item_id"), uids=uids, title_prefix=prefix,
                sku_ids=args.get("sku_ids", []), commission_rate=rate, price=price,
                wx_ids=wx, wx_item_id=args.get("wx_item_id"), named=specified(uids), wx_named=specified(wx),
                campaign=bool(re.search("报名|报活动|报大促", text)))


def subactions(a):
    for uid in a["uids"]:
        base = dict(item_id=a["item_id"], creator_platform_id=uid)
        yield dict(base, action="dy.designated_commission", commission_rate=a["commission_rate"])
        yield dict(base, action="dy.channel_goods", exclusive=False, title_prefix=a["title_prefix"],
                   sku_ids=a["sku_ids"], **({"price": a["price"]} if a["price"] else {}))
    for uid in a["wx_ids"]:
        base = dict(item_id=a["wx_item_id"], creator_platform_id=uid)
        yield dict(base, action="wx.designated_commission", commission_rate=a["commission_rate"])
        yield dict(base, action="wx.exclusive_price")


def targets(a, plan, *, writes_only=False):
    # A *verified* earlier action that the new card only reads can be reused.
    # Unresolved attempts still reserve all the affected accounts.
    keys = []
    for sub in subactions(a):
        uid, name = sub["creator_platform_id"], sub["action"]
        if writes_only:
            if name == "dy.channel_goods" and uid in plan["bound"]:
                continue
            if name == "dy.designated_commission" and uid in plan["members"]:
                continue
            if name.startswith("wx.") and plan["wx"][uid]["plan" if name == "wx.designated_commission" else "price"]:
                continue
        keys.append(f"platform|{name}|{sub['item_id']}|{uid.lower()}")
    if plan["channel"] and plan["campaign"] and not (writes_only and plan["record"]):
        keys.append(f"platform|dy.campaign_apply|{plan['channel']}|{plan['campaign']['id']}")
    return keys


def owner(settings, a):
    path = Path(settings.agent_home) / "dossiers.db"
    require(path.is_file(), "缺少达人档案。")
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        rows = db.execute("SELECT creator_id,kind,value,vkey,f.detail FROM facts f JOIN creators c ON c.id=f.creator_id "
                          "WHERE c.merged_into IS NULL AND f.state IN ('confirmed','checked') "
                          "AND kind IN ('dy_uid','wx_id')").fetchall()
    if not a["named"]:
        require(not any(k == "dy_uid" and v in a["uids"] and (json.loads(detail or "{}") or {}).get("verified")
                        for _, k, v, _, detail in rows), "存在主 UID 和旧号，请店主点明本次共链的账号。")
    cid = None
    for kind, ids in (("dy_uid", a["uids"]), ("wx_id", a["wx_ids"])):
        for uid in ids:
            matches = [(c, v) for c, k, v, key, _ in rows if k == kind and key == dossier.akey(uid)]
            require(len(matches) == 1 and matches[0][1] == uid and cid in (None, matches[0][0]),
                    "账号归属不唯一、未核实或不属同一达人，请核对档案。")
            cid = matches[0][0]
        if ids and not a["named" if kind == "dy_uid" else "wx_named"]:
            require({v for c, k, v, _, _ in rows if c == cid and k == kind} == set(ids),
                    "大小号与已核实档案不一致，请核清账号再提议。")
    return cid


def locks():
    """Read the dated SKU floors from the shop's single maintained rule."""
    rule = (Path(__file__).parent / "playbook/05-填表.md").read_text(encoding="utf-8")
    line = only([x for x in rule.splitlines() if x.startswith("- 锁价款")], "请核对当期锁价款规则。")
    date = re.search(r"到 (\d{4}-\d\d-\d\d)", line)
    rows = re.findall(r"([A-Z]\d{10})（[^）]+）不低于 (\d+(?:\.\d+)?)", line)
    require(date and rows and len(rows) == line.count("不低于"), "请核对锁价及期限。")
    if time.strftime("%Y-%m-%d", time.gmtime(time.time()+8*3600)) > date[1]:
        return {}
    return {style: fen(price) for style, price in rows}


def fen(number):
    n = Decimal(str(number)) * 100
    require(n > 0 and n == int(n), "价格不明确。")
    return int(n)


def yuan(n):
    return format(Decimal(n) / 100, "f")


def only(rows, why):
    require(len(rows) == 1, why)
    return rows[0]


def indexed(rows, key):
    result = {r[key]: r for r in rows}
    require(len(result) == len(rows), "读回有重复项目。")
    return result


class Flow:
    def __init__(self, settings, api, cfg, a):
        self.settings, self.api, self.cfg, self.a = settings, api, cfg, a
        self.run = api._runner(cfg, None)
        self.product, self.uids = a["item_id"], a["uids"]
        self.wx, self.rate = a["wx_item_id"], Decimal(a["commission_rate"])
        self.sent = []

    def read(self, argv, platform="dy"):
        return pricecheck._read(self.api, self.run, argv, platform)

    def members(self):
        shop = self.cfg["dy_expect_shop_id"]
        data = self.read([self.cfg["node"], str(MEMBERS), self.product, shop, *self.uids])
        require((data["product"], data["shop"], data["uids"]) == (self.product, shop, self.uids),
                "百应账号或店铺不符。")
        found = indexed(data["rows"], "uid")
        require(found.keys() <= set(self.uids) and all(x["strategy"] and Decimal(str(x["rate"])) == self.rate
                                                       for x in found.values()), "指定佣金冲突，不能覆盖。")
        return {k: v["strategy"] for k, v in found.items()}

    def dy(self, step, *, write=False, agreement=None, unchanged=False, **kwargs):
        if write:
            self.sent.append(step)
        if agreement:
            response = self.api._dy_agreement_run(self.cfg, agreement, self.run, execute=write)
        else:
            argv = self.api._dy_argv(self.cfg, step, self.a | kwargs.pop("fields", {}), execute=write, **kwargs)
            response = self.run(argv, "dy", write)
        data = self.api.parse_json(response.stdout)
        rows = self.api._rows(data)
        require(not response.error and not response.stopped and response.exit_code == 0 and data["executed"] is write
                and rows and all(not r.get("blocked") and not r.get("unlocated") and
                                 r["outcome"] == ("VERIFIED_SUCCESS" if write else "NO_CHANGE_NEEDED" if unchanged else "PREVIEW") for r in rows),
                f"抖音 {step} 未完整核实。")
        return data

    def commission(self, missing, write=False):
        fields = {"creator_platform_id": ",".join(missing)}
        data = self.dy("designated", fields=fields)
        check = indexed(data["creators"]["check"]["verdicts"], "uid")
        row = only(data["commission"]["perProduct"], "百应商品不唯一。")
        require(set(check) == set(missing) and all(v["addable"] is True and not v.get("errors")
                and not v.get("reminder") for v in check.values()) and row["productId"] == self.product
                and Decimal(str(row["ratio"])) == self.rate, "百应新增名单或佣金不符。")
        if write:
            self.dy("designated", fields=fields, write=True)
            require(set(self.members()) == set(self.uids), "百应佣金仅部分生效。")

    def locate(self, plan):
        """Reconcile per-account lists with the entire product, including orphan channels."""
        argv = self.api._dy_argv(self.cfg, "leftover", self.a, execute=False)
        rows = self.read(argv)["rows"]
        require(all(r["mainProductId"] == self.product and r["status"] != 4 for r in rows),
                "渠道品待审或商品不符，先核对已有渠道。")
        live = indexed([r for r in rows if r["status"] == 2 and r["channelType"] == 4], "channelId")
        bound = {}
        for uid in self.uids:
            data = self.read(self.api._dy_argv(self.cfg, "bound", dict(self.a, creator_platform_id=uid), execute=False))
            f = data["filters"]
            require(f["mainProductId"] == self.product and f["kolId"] == uid, "绑定查询账号不符。")
            for r in data["rows"]:
                if r["status"] == 0:
                    continue
                key = r["channelId"]
                require(uid not in bound and key in live and r["status"] == 2 and r["mainProductId"] == self.product,
                        "已有绑定冲突或未生效。")
                bound[uid] = key
        details = indexed(self.read([*argv, "--stock-details", "--status=2", "--page-size=20"])["rows"], "channelId")
        require(live.keys() == details.keys(), "渠道库存清单与绑定查询不同步。")
        matches = []
        for key, d in details.items():
            require(d["productId"] == self.product and isinstance(d["creators"], dict), "渠道归属不明。")
            accounts = set(d["creators"])
            require(accounts & set(self.uids) == {u for u in bound if bound[u] == key}, "账号绑定读回不一致。")
            if not (accounts & set(self.uids) or d["title"].startswith(self.a["title_prefix"])):
                continue
            row = live[key]
            require(accounts <= set(self.uids) and d["title"] == plan["title"] and d["shared"] is True
                    and row["kolExclusive"] is False and row["shareMainStock"] is True
                    and row["priceFollowMain"] is False and row["longTerm"] is True and row["checkStatus"] == 3,
                    "已有渠道的绑定、标题、审核或共享库存模式冲突，不能覆盖或另建。")
            skus = indexed(d["skus"], "id")
            require(set(skus) == set(plan["skus"]), "渠道规格范围不符。")
            sale = {}
            for sku, spec in plan["skus"].items():
                v = skus[sku]
                require(v["priceFen"] == spec["price"] and v["code"] == spec["code"]
                        and type(v["sale"]) is int and v["sale"] >= 0, "渠道规格、可售数或价格不符。")
                sale[sku] = v["sale"]
            link = self.api.check_link(row["link"], "dy")
            url = urlsplit(link)
            query = parse_qs(url.query)
            require(url.hostname == "haohuo.jinritemai.com" and query.get("id") == [self.product]
                    and query.get("channel_id") == [key], "渠道链接与商品不符。")
            matches.append(dict(channel=key, link=link, bound=sorted(accounts), sale=sale))
        return only(matches, "存在多条候选共链。") if matches else dict(channel="", link="", bound=[], sale={})

    def binding(self, found, write=False):
        missing = sorted(set(self.uids) - set(found["bound"]))
        fields = {"creator_platform_id": ",".join(missing or self.uids)}
        channel = found["channel"]
        data = self.dy("bind", channel_id=channel, fields=fields, unchanged=not missing)
        g = data["channelGoods"]
        c, body = g["channel"], g["requestBody"]
        require(c["channelId"] == channel and c["productId"] == self.product and c["status"] == 2
                and c["channelType"] == 4 and c["kolExclusive"] is False and g["exclusive"] is False
                and g["boundBefore"] == len(found["bound"]) and g["detail"]["scope"] in (0, 2)
                and g["leavesAllCreators"] is False and not g.get("failedTalents"),
                "绑定范围或原有名单不明，拒绝开放全部达人。")
        if not missing:
            require(body is None and sorted(r["targetId"] for r in data["items"]) ==
                    sorted("already-bound:" + u for u in self.uids), "已有绑定未逐号核实。")
            return
        require(sorted(r["targetId"] for r in data["items"]) == missing
                and body and body["productID"] == self.product and body["channelID"] == channel
                and body["isSelfAll"] is False and sorted(body["authorIDs"]) == self.uids
                and sorted(body["addAuthorIDs"]) == missing and body["delAuthorIDs"] == [],
                "将写入的绑定名单有出入，不能覆盖。")
        if write:
            self.dy("bind", fields=fields, channel_id=channel, write=True)

    def agreement(self, plan, skus):
        data = self.dy("create", agreement=plan["agreement"])
        goods = data["channelGoods"]
        require(not self.api._channel_mismatch(skus, data) and len(goods["skus"]) == len(skus)
                and goods["mainProduct"]["id"] == self.product and goods["saleChannel"]["option"] == "kol"
                and goods["title"]["prefix"] + goods["title"]["text"] == plan["title"]
                and goods["priceCheck"]["verdict"] in ("", "pass") and not goods["blockers"]
                and all(r["channelStock"] == "shared with the main product" for r in goods["skus"]),
                "共链预览的规格、标题、共享库存或价格检查不符。")

    def registration(self, plan, channel):
        camp = plan["campaign"]
        if not camp:
            return ""
        require(self.terms()["campaign"] == camp, "大促已变更或到期。")
        rows = pricecheck._applied(self.api, self.cfg, self.run, camp)
        hits = [r for r in rows if r.get("channelId") == channel] if channel else []
        if not hits:
            return ""
        row = only(hits, "报名记录不唯一。")
        state = row["statusForBusiness"]
        if state == 10:
            raise Stop("大促已驳回，先核对原因，未重报。")
        if row.get("pendingReview") or state in (3, 4, 16):
            raise Stop("大促待审，未重复报名，尚不能报到手价已生效。")
        require(state in (8, 18) and row["pendingReview"] is False and row["recordId"]
                and row["mainProductId"] == self.product and row["instantDiscount"] == camp["discount"] * 100,
                "大促未通过或立减与批准不符。")
        return row["recordId"]

    def campaign(self, plan, channel, write=False):
        camp = plan["campaign"]
        data = self.dy("campaign", channel_id=channel, expect=camp)
        product = only(data["products"], "大促商品不唯一。")
        skus = indexed(product["skus"], "skuId")
        require(data["type"] == "channel" and data["activity"]["id"] == camp["id"]
                and data["discount"]["percent"] == camp["discount"] and product["channelId"] == channel
                and product["mainProductId"] == self.product and skus.keys() == plan["skus"].keys(),
                "活动、商品或规格发生变化。")
        for key, spec in plan["skus"].items():
            row = skus[key]
            require((row["mainPrice"], row["defaultApplyPrice"], row["estimatePriceChecked"]) ==
                    (spec["main"], spec["price"], spec["net"]), "平台逐色测算与批准的到手价不同，停止报名。")
        if write:
            latest = self.locate(plan)
            require(latest["channel"] == channel and latest["bound"] == self.uids, "报名之前绑定已变。")
            self.binding(latest)
            require(owner(self.settings, self.a) == plan["owner"] and set(self.members()) == set(self.uids),
                    "报名前账号或佣金改变。")
            require(not self.registration(plan, channel), "已有报名记录，未重报。")
            self.dy("campaign", channel_id=channel, expect=camp, write=True)
            require(self.registration(plan, channel), "未查到报名回执，禁止重报。")

    def wx_catalog(self, plan):
        # ex-add cannot even preview for a new talent before plan-add has become effective.
        argv = self.api._wx_argv(self.cfg, "item-catalog", ["--on-sale", f"--spu={self.wx}"])
        data = self.read(argv, "wx")
        row = only(data["rows"], "视频号在售商品不唯一。")
        specs = {s["wx_id"]: s for s in plan["skus"].values()}
        live = indexed(row["skus"], "skuId")
        require(data["identity"]["verdict"] == "MATCH" and data["identity"]["expected"] == plan["wx_shop"]
                and data["units"]["price"] == "元" and row["productId"] == self.wx and row["onSale"] is True
                and row["title"] and live.keys() == specs.keys() and all(v["code"] == specs[k]["code"] and
                fen(v["price"]) == specs[k]["wx_main"] for k, v in live.items()), "视频号在售商品、规格或日常价不符。")
        return row["title"]

    def wx_state(self, plan):
        if not self.wx:
            return {}
        data = self.read(self.api._wx_argv(self.cfg, "plan-list", [f"--spu={self.wx}"]), "wx")
        ex = self.read(self.api._wx_argv(self.cfg, "ex-list", []), "wx")
        require(data["spu"] == self.wx and all(d["identity"]["verdict"] == "MATCH" and
                d["identity"]["expected"] == plan["wx_shop"] for d in (data, ex)), "视频号店铺或商品不符。")
        current = {uid: {"plan": "", "price": []} for uid in self.a["wx_ids"]}
        for row in data["rows"]:
            if row["type"] != 300 or row["state"] == "ended":
                continue
            require(len(row["talents"]) == row["talentTotal"], "视频号定向名单不完整。")
            for t in row["talents"]:
                uid = t["appid"]
                if uid in current:
                    require(not current[uid]["plan"] and row["active"] is True and row["longTerm"] is True
                            and row["planId"] and not row.get("pending") and not t.get("pendingChange")
                            and row["boost"] is None and Decimal(str(row["rate"])) == self.rate,
                            "视频号已有定向冲突。")
                    current[uid]["plan"] = row["planId"]
        for row in ex["rows"]:
            if row["spu"] != self.wx or row["promoterId"] not in current or row["status"] in (2, 4):
                continue
            require(row["status"] != 13, "视频号专属价已驳回，请先核对原因。")
            require(row["status"] == self.api.WX_LIVE_STATUS, "视频号专属价待审或未生效，不重提。")
            state = current[row["promoterId"]]
            require(not state["price"] and set(indexed(row["skus"], "skuId")) ==
                    {s["wx_id"] for s in plan["skus"].values()}, "视频号专属价范围不符。")
            for spec in plan["skus"].values():
                got, end, (raw, start) = pricecheck._wx_price(self.api, [row], self.wx, spec["wx_id"],
                                                             time.time(), self.api.wx_price_layers(self.cfg))
                require(raw == spec["ex"] and got == spec["net"], "视频号已有专属价不符，不能覆盖。")
            state["price"] = [start, end]
        return current

    def wx_step(self, plan, uid, step, write=False):
        a = dict(creator_platform_id=uid, item_id=self.wx, commission_rate=self.a["commission_rate"])
        api = self.api
        specs = {s["wx_id"]: s for s in plan["skus"].values()}
        if step == "plan":
            name, opts = "plan_add", api._wx_commission_opts(a)
        else:
            name = "ex_add"
            opts = api._wx_price_opts(a, self.wx, [dict(sku_id=k, fen=s["ex"]) for k, s in specs.items()])
        response, data, rec = api._wx_run(self.cfg, self.run, name, opts)
        rows = api._rows(data, "rows")
        row = only(rows, "视频号预览目标不唯一。")
        rec["verdict"] = api._wx_verdict(response, data, rows, rec)
        api._wx_talent(rec, data.get("talent") or row.get("talent"), a)
        confirm = api._wx_previewed(data, rec)
        require(confirm and data["identity"]["expected"] == plan["wx_shop"] and row["outcome"] == "PREVIEW",
                "视频号预览未核实店铺、账号或确认码。")
        if step == "plan":
            require(row["targetId"] == self.wx and
                    re.search(r"(?<![\d.])" + str(self.rate) + r"(?:\.0+)?%", row["willSet"])
                    and "长期有效" in row["willSet"], "视频号定向佣金不符。")
        else:
            values = indexed(row["skus"], "skuId")
            require(row["spu"] == self.wx and row["productTitle"] == plan["wx_title"]
                    and row["window"]["days"] == api.WX_DAYS and values.keys() == specs.keys()
                    and all(v["exPriceFen"] == specs[k]["ex"] and v["code"] == specs[k]["code"]
                            and fen(v["price"]) == specs[k]["wx_main"] for k, v in values.items()),
                    "视频号专属价规格、价格或期限不符。")
        if write:
            require(owner(self.settings, self.a) == plan["owner"], "视频号提交前账号改变。")
            self.sent.append(name + "…" + uid[-4:])
            response, data, rec = api._wx_run(self.cfg, self.run, name, opts, execute=True, confirm=confirm)
            rows = api._rows(data, "rows")
            require(data and data.get("sent") is True and len(rows) == 1 and rows[0]["targetId"] == row["targetId"]
                    and api._wx_outcome(response, data, rows, rec) in ("VERIFIED_SUCCESS", "ACCEPTED_UNVERIFIED"),
                    "视频号提交未核实。")

    def terms(self):
        camp = self.api.dy_campaign(self.cfg)
        require(not self.a["campaign"] or camp, "没有配置有效大促，先核实活动及期限。")
        layers = self.api.wx_price_layers(self.cfg)
        require(not self.wx or not (self.cfg.get("wx_price") or {}).get("problems"), "视频号优惠配置不完整。")
        require(not self.wx or not layers["dy_percent"] or (camp and layers["dy_percent"] == camp["discount"]),
                "双平台立减比例不一致。")
        return dict(campaign={k: camp[k] for k in ("id", "discount", "until", "name")} if camp else None,
                    steps=[[str(x), str(y)] for x, y in layers["steps"]],
                    steps_until=layers["steps_until"], dy_until=layers["dy_until"])

    def prepare(self, catalog):
        api, a, cfg = self.api, self.a, self.cfg
        require(catalog and cfg.get("dy_expect_shop_id") and "dy" in cfg["dirs"], "缺少目录或抖音店铺身份。")
        plan = dict(owner=owner(self.settings, a), shop=cfg["dy_expect_shop_id"],
                    wx_shop=cfg.get("wx_expect_shop") if self.wx else "", **self.terms())
        for sub in subactions(a):
            checked = api.check_action(sub, catalog=catalog, limits=cfg["limits"])
            problem = api.reserved_problem(checked, cfg, catalog)
            require(not problem, "独享款限制，请核对达人和商品。")
            if checked["action"].startswith("wx."):
                require("wx" in cfg["dirs"] and not api.wx_ready(cfg, checked), "视频号店铺或带货者未核实。")
            if checked["action"] == "dy.channel_goods":
                channel = checked
        rec, data = api._dy_read(cfg, channel, self.run)
        require(rec["verdict"] == "ready", "抖音主商品预览失败。")
        goods = data["channelGoods"]
        require(goods["mainProduct"]["id"] == self.product and goods["title"]["prefix"] == a["title_prefix"],
                "商品或指定前缀不符。")
        require(goods["title"]["text"], "缺少主商品标题。")
        plan["title"] = a["title_prefix"] + goods["title"]["text"]
        skus, _, problems = api.channel_skus(goods["skus"], channel)
        require(skus and not problems, "渠道规格或价格不可用。")
        plan["agreement"] = api.channel_agreement(channel, skus)
        require(plan["agreement"]["saleChannel"] == "kol" and all(s["stock"] is None for s in skus),
                "仅支持普通达人渠道共享主库存。")
        plan.update(self.locate_specs(catalog, skus, plan["campaign"]))
        plan.update(self.locate(plan))
        members = plan["members"] = self.members()
        missing = sorted(set(self.uids) - set(members))
        if missing:
            self.commission(missing)
        if not plan["channel"]:
            self.agreement(plan, skus)
        else:
            self.binding(plan)
        plan["record"] = self.registration(plan, plan["channel"])
        if plan["campaign"] and not plan["record"]:
            require(a["campaign"], "大促期间未报名，请先向店主确认是否报名。")
            if plan["bound"] == self.uids:
                self.campaign(plan, plan["channel"])
        plan["wx_title"] = self.wx_catalog(plan) if self.wx else ""
        plan["wx"] = self.wx_state(plan)
        for uid, state in plan["wx"].items():
            if not state["plan"]:
                self.wx_step(plan, uid, "plan")
            elif not state["price"]:
                self.wx_step(plan, uid, "price")
        return plan

    def locate_specs(self, catalog, skus, camp):
        api, cfg = self.api, self.cfg
        dy = api.catalog_item(catalog, "dy", self.product)
        daily = indexed(dy["skus"], "id")
        require(set(indexed(skus, "id")) == set(self.a["sku_ids"] or daily), "主商品规格范围不符。")
        if self.wx:
            wx = api.catalog_item(catalog, "wx", self.wx)
            by_code = indexed(wx["skus"], "code")
            require(set(by_code) == {daily[s["id"]]["code"] for s in skus} and len(by_code) == len(skus),
                    "双平台商品编码或规格不一一对应。")
        result = {}
        floors = locks()
        for s in skus:
            k = s["id"]
            main, price = fen(s["main_price"]), fen(s["price"])
            code = daily[k]["code"]
            require(code and not re.search(r"[\x00-\x1f]", code) and main == fen(daily[k]["price"]) and price >= main * api.COUPON_RATIOS["8.5"],
                    "日常价或价格权限不符，不能低于底价。")
            api._hold_price(dy, k, Decimal(price)/100, cfg["limits"])
            net = pricecheck.channel_net(price, (camp or {}).get("discount"))
            require(net >= floors.get(code.upper()[:11], 0), "立减后的到手价低于当期锁价，不能提议。")
            api._hold_price(dy, k, Decimal(net)/100, cfg["limits"])
            row = dict(name=s["name"], code=code, main=main, price=price, net=net)
            if self.wx:
                entry = by_code[code]
                p = api.wx_exclusive_for(Decimal(net)/100, api.wx_price_layers(cfg)["steps"])
                require(p and fen(p) < fen(entry["price"]), "视频号无法按当期优惠对齐到手价。")
                api._hold_price(wx, entry["id"], p, cfg["limits"])
                api._hold_price(wx, entry["id"], Decimal(net)/100, cfg["limits"])
                row.update(wx_id=entry["id"], wx_main=fen(entry["price"]), ex=fen(p))
            result[k] = row
        return dict(skus=result)

    def execute(self, plan):
        def check():
            require(owner(self.settings, self.a) == plan["owner"] and all(plan[k] == v for k, v in self.terms().items())
                    and self.cfg["dy_expect_shop_id"] == plan["shop"]
                    and (not self.wx or plan["wx_shop"] == self.cfg["wx_expect_shop"]), "账号、店铺或优惠期限已变。")

        check()
        require(self.members() == plan["members"], "佣金名单已变。")
        missing = sorted(set(self.uids) - set(plan["members"]))
        if missing:
            self.commission(missing, write=True)
        found = self.locate(plan)
        require(all(plan[k] == v for k, v in found.items()), "渠道或库存已变。")
        check()
        if not plan["channel"]:
            created = self.dy("create", agreement=plan["agreement"], write=True)["channelGoods"]["created"]
            self.channel = created["channelId"]
            found = self.locate(plan)
            require(self.channel and found["channel"] == self.channel and created["productId"] == self.product
                    and not found["bound"], "新渠道未核实，暂停绑定。")
        self.channel = found["channel"]
        if found["bound"] != self.uids:
            check()
            self.binding(found, write=True)
            found = self.locate(plan)
        require(found["channel"] == self.channel and found["bound"] == self.uids, "只绑了一部分，停止报名。")
        self.binding(found)
        check()
        require(set(self.members()) == set(self.uids), "佣金读回不全。")
        require(self.registration(plan, self.channel) == plan["record"], "报名状态有变，未重复报名。")
        if plan["campaign"] and not plan["record"]:
            self.campaign(plan, self.channel, write=True)
        state = self.wx_state(plan)
        require(state == plan["wx"], "视频号定向或专属价已变。")
        for uid in state:
            for step in ("plan", "price"):
                if not state[uid][step]:
                    check()
                    self.wx_step(plan, uid, step, write=True)
                    fresh = self.wx_state(plan)
                    state[uid][step] = fresh[uid][step]
                    require(state[uid][step] and fresh == state, "视频号部分成功或读回不全。")
        check()
        last = self.locate(plan)
        require(last["channel"] == self.channel and last["bound"] == self.uids and
                set(self.members()) == set(self.uids) and (not plan["campaign"] or self.registration(plan, self.channel))
                and self.wx_state(plan) == state, "最终读回不符。")
        self.binding(last)
        return last


def day(epoch):
    return time.strftime("%Y-%m-%d %H:%M", time.gmtime(epoch+8*3600))


def preview(settings, api, cfg, catalog, a):
    flow = Flow(settings, api, cfg, a)
    try:
        p = flow.prepare(catalog)
    except pricecheck.Unclear as exc:
        raise Stop(str(exc)) from None
    lines = [p["title"] + " · 商品 " + a["item_id"], ("复用渠道 " + p["channel"] if p["channel"] else "只新建一条渠道品")
             + "，长期共享主库存，不分配独立库存，仅限下列账号。", f"指定普通佣金 {a['commission_rate']}%，长期有效。"]
    for uid in a["uids"]:
        lines.append(f"抖音 {uid} · " + ("佣金已核" if uid in p["members"] else "新增佣金")
                     + (" · 已绑定" if uid in p["bound"] else " · 补绑"))
    if p["campaign"]:
        c = p["campaign"]
        lines.append(f"活动 {c['id']} 立减 {c['discount']}% 至 {day(c['until'])}，" +
                     ("已通过，不重报。" if p["record"] else "全部绑定核验后只报一次，待审即停。"))
        if not p["record"]:
            lines.append("平台已逐色测算。" if p["bound"] == a["uids"] else "以下为预估，绑好后平台逐色测算不符即停。")
    if p["wx"]:
        lines.append(f"视频号 {p['wx_title']} 商品 {a['wx_item_id']}，新专属价自执行起 {api.WX_DAYS} 天，跨期需重新核价。")
        if any(not x["plan"] and not x["price"] for x in p["wx"].values()):
            lines.append("新号先开定向，生效后按以下价格再预览专属价，不符即停。")
        if p["steps"]:
            offers = "、".join(f"满{x}减{y}" for x, y in p["steps"])
            lines.append(f"{offers} 至 {day(p['steps_until'])}")
        for uid, row in p["wx"].items():
            lines.append(f"视频号 {uid} · " + ("定向已核" if row["plan"] else "新增定向")
                         + (" · 专属价至 " + day(row["price"][1]) if row["price"] else " · 新增专属价"))
    for k, s in p["skus"].items():
        stock = str(p["sale"][k]) if k in p["sale"] else "待建后核"
        lines.append(f"{s['name']} {s['code']} · 日常 {yuan(s['main'])} → 渠道 {yuan(s['price'])}"
                     + (f" · 视频号专属 {yuan(s['ex'])}" if p["wx"] else "")
                     + f" · 到手 {yuan(s['net'])} 元 · 共享可售 {stock}")
    lines.append("只生成链接草稿，不代发。中途停下可能已有部分生效，请先核账。")
    return p, lines


def apply(settings, api, cfg, ledger, item, key):
    a, plan = item["payload"]["action"], item["run"]
    entry = dict(packet_id=f"agent-{item['bundle']}-{item['n']}", action=a, status="started", started_at=time.time())
    flow = Flow(settings, api, cfg, a)
    flow.channel = plan["channel"]
    if api.claim(ledger, key, entry) is not None:
        return "unknown", ["批准号用过了，先核账。"], "不重试", {}, "待核对"
    try:
        result = flow.execute(plan)
    except Exception as exc:
        why = str(exc) if isinstance(exc, (Stop, pricecheck.Unclear)) else "未取得完整回执"
        state = "unknown" if flow.sent else "failed"
        note = why + (" 可能部分成功，先核账，不能重做。" if flow.sent else " 未提交。")
        lines = [note] + (["已尝试 " + "、".join(flow.sent)] if flow.sent else [])
    else:
        state = "done"
        note = "逐号读回通过，链接草稿已交店主，未发送。"
        lines = [note, "共享可售 " + "、".join(f"{plan['skus'][k]['code']} {v}" for k, v in result["sale"].items()),
                 "可复制草稿",
                 f"抖音（大小号共用） {result['link']}"]
        if a["wx_ids"]:
            lines.append("视频号 " + api.wx_links([a["wx_item_id"]]))
    if state == "unknown" and str(flow.channel).isdigit():
        lines.append(f"请查渠道 {flow.channel}，核清后回「已处理 {item['bundle']} 的 {item['n']}」。")
    record = dict(outcome={"unknown": "INDETERMINATE", "failed": "FAILED", "done": "VERIFIED_SUCCESS"}[state],
                  attempted=flow.sent, created={"channel_id": flow.channel})
    api.settle(ledger, key, dict(entry, status="done", record=record))
    return state, lines, note, record, note
