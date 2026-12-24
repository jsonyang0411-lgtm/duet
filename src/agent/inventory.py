"""Owner stock operations. Read real SKU rows, approve a fixed set, verify each stage separately."""
from __future__ import annotations

import copy
import hashlib
import json
import re
import secrets
import tempfile
from pathlib import Path

from .base import ToolError
from .kinds import Busy, Kind, Outcome, PlatformKind, Preview, PREVIEW_WAIT_SEC, plain, safe

LABELS = {"spot": "抖音现货", "pre": "抖音7天预售", "channel": "抖音渠道额度", "wx": "微信小店商品库存"}
SOURCES = ("dy_main", "dy_links", "wx_main", "wx_links")


def check(ok, why="平台库存数据不完整，停止操作"):
    if not ok:
        raise ToolError(why)


def number(n):
    check(type(n) is int and n >= 0)
    return n


def identifier(x):
    check(isinstance(x, str) and re.fullmatch("[1-9][0-9]{0,24}", x), "商品、渠道和 SKU ID 要用数字字符串")
    return x


def compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def label(x):
    return safe(str(x or ""))[:60]


def index(rows, key):
    check(isinstance(rows, list))
    out = {}
    for r in rows:
        check(isinstance(r, dict))
        k = identifier(r.get(key))
        check(k not in out, "平台返回重复商品或规格，停止操作")
        out[k] = r
    return out


class StockCLI:
    """Only typed reads and the three specific stock commands. Never accept command lines from tools."""

    def __init__(self, settings, platform):
        _, self.p, _, self.cfg, _ = PlatformKind(settings)._env()
        self.platform = platform
        self.settings = settings
        check(platform in ("dy", "wx") and platform in self.cfg["dirs"], "本机没有配置对应平台 CLI")
        shop = self.cfg["dy_expect_shop_id" if platform == "dy" else "wx_expect_shop"]
        check(shop and (platform == "dy" or self.p.wx_offered(self.cfg)), "须先配置并核对店铺身份")
        self.identity = hashlib.sha256(shop.encode()).hexdigest()

    def lock(self, wait):
        return self.p.CliLock(self.p.cli_lock_path(self.settings.home, self.platform), wait=wait)

    def _call(self, command, args, *, write=False):
        cfg, p = self.cfg, self.platform
        argv = [cfg["node"], self.p.CLI_FILES[p]]
        if p == "dy":
            argv += ["fxg", command, "--expect-shop-id=" + cfg["dy_expect_shop_id"]]
        else:
            argv += [command, "--expect-shop=" + cfg["wx_expect_shop"]]
        argv.extend(args)
        if write:
            argv.append("--execute")
        timeout = cfg["execute_timeout_sec"] if write else self.settings.stock_read_seconds
        run = self.p.run_cli(argv, cfg["dirs"][p], timeout=timeout, env=self.p.cli_env(cfg))
        check(run.exit_code == 0, f"{p} {command} 未通过（退出码 {run.exit_code}），检查登录、店铺、CLI 版本和活动限制")
        data = self.p.parse_json(run.stdout)
        check(isinstance(data, dict))
        if write:
            if p == "dy":
                check(data.get("overall") == "VERIFIED" and data.get("platformWrites") == 1
                      and data.get("executed") is True and not data.get("anomalies"))
            else:
                check(data.get("outcome") == "VERIFIED_SUCCESS" and data.get("sent") is True)
        return data

    def dy_links(self, pid="", creator=""):
        args = ["--stock-details", "--status=2", "--page-size=20"]
        if pid:
            args.append("--product-id=" + identifier(pid))
        if creator:
            args.append("--uid=" + identifier(creator))
        data = self._call("channel-goods-list", args)
        check(data.get("complete") is True, "抖音渠道清单未读全，缩小查询范围再试")
        rows = index(data.get("rows"), "channelId")
        for r in rows.values():
            check(identifier(r.get("productId")) and (not pid or r["productId"] == pid))
            check(type(r.get("shared")) is bool and isinstance(r.get("creators"), dict))
            check(not creator or creator in r["creators"], "渠道绑定的达人与查询不符")
            check(index(r.get("skus"), "id"))
            for k in r["skus"]:
                for key in ("stock", "sale", "priceFen"):
                    number(k.get(key))
        return rows

    def dy_main(self, pid):
        data = self._call("stock-set", ["--product-id=" + identifier(pid), "--batch-view"])
        check(data.get("productId") == pid and data.get("executed") is False)
        rows = index(data.get("rows"), "id")
        check(rows)
        for r in rows.values():
            number(r.get("spot"))
            check("pre" in r and isinstance(r.get("occupied"), dict))
            if r["pre"] is not None:
                number(r["pre"])
        return rows

    def dy_batch(self, pid, changes, confirm=""):
        args = ["--product-id=" + identifier(pid), "--batch-changes=" + compact(changes)]
        if confirm:
            args.append("--batch-confirm=" + confirm)
        return self._call("stock-set", args, write=bool(confirm))

    def allocate(self, pid, cid, selected, delta, write):
        expected = {s["id"]: [s["stock"], s["priceFen"]] for s in selected}
        args = ["--product-id=" + identifier(pid), "--channel-id=" + identifier(cid),
                "--sku-id=" + ",".join(sorted(expected)), "--expect-stock=" + compact(expected),
                ("--stock-add=" if delta > 0 else "--stock-reduce=") + str(abs(delta))]
        answer = self._call("channel-goods-update", args, write=write)
        if not write:
            check(answer.get("overall") == "PREVIEW_ONLY" and answer.get("platformWrites") == 0,
                  "渠道分配未通过平台预检")

    def wx_goods(self, pids):
        args = ["--on-sale", "--spu=" + ",".join(identifier(x) for x in sorted(pids))]
        data = self._call("item-catalog", args)
        check(data.get("complete") is True, "微信小店在售商品没读全")
        goods = index(data.get("rows"), "productId")
        check(set(goods) == set(pids), "部分商品已下架或目录不完整")
        for product in goods.values():
            check(product.get("onSale") is True and index(product.get("skus"), "skuId"))
            for sku in product["skus"]:
                number(sku.get("stock"))
        return goods

    def wx_links(self, pid="", creator=""):
        data = self._call("ex-list", [])
        check(data.get("complete") is True and isinstance(data.get("rows"), list), "微信小店专属活动未读全")
        out = {}
        for r in data["rows"]:
            check(isinstance(r, dict) and type(r.get("status")) is int)
            if r["status"] != 3 or (pid and r.get("spu") != pid) or (creator and r.get("promoterId") != creator):
                continue
            who = r.get("promoterId")
            check(isinstance(who, str) and re.fullmatch("wx[a-f0-9]{16}", who))
            out.setdefault(identifier(r.get("spu")), []).append([who, label(r.get("promoter")), r.get("remainStock")])
        return {k: sorted(v) for k, v in out.items()}

    def wx_stock(self, pid, desired, confirm=""):
        # The CLI binds the file's parsed targets AND the current stock to its preview fingerprint.
        folder = Path(self.settings.workspace)
        folder.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            f = Path(tmp) / "stock.json"
            f.write_text(compact(desired), encoding="utf-8")
            args = ["--spu=" + identifier(pid), "--stock=" + str(f)]
            if confirm:
                args.append("--confirm=" + confirm)
            return self._call("item-stock", args, write=bool(confirm))


def describe(row):
    return " ".join(str(x) for x in (row["pid"], row.get("cid"), row["title"], row["name"], row["code"],
                                     "SKU " + row["id"]) if x)


def wx_row(product, sku, links):
    return dict(pid=product["productId"], id=sku["skuId"], name=label(sku.get("spec")), code=label(sku.get("code")),
                title=label(product.get("title")), stock=sku["stock"], price=sku.get("price"), links=links)


def link_row(channel, sku):
    return dict(pid=channel["productId"], cid=channel["channelId"], title=label(channel.get("title")),
                creators=channel["creators"], shared=channel["shared"], id=sku["id"], code=label(sku.get("code")),
                name=label(sku.get("name")), stock=sku["stock"], sale=sku["sale"], priceFen=sku["priceFen"])


def main_row(pid, r):
    return dict(pid=pid, title="主商品", **r)


def who(row):
    if "creators" in row:
        return "、".join(label(x) for x in row["creators"].values()) or "达人未标明"
    return "、".join(f"{name or uid[-4:]}（活动剩余{n if n is not None else '未知'}）" for uid, name, n in row.get("links", []))


def _wx_catalog(cli, pids):
    """One read per batch of up to 50 products, only for this scan or locked preview."""
    ids = sorted(pids)
    for start in range(0, len(ids), 50):
        yield from cli.wx_goods(ids[start:start+50]).items()


def scan(settings, args, previous=None):
    src = args.get("source")
    check(src in SOURCES and not set(args) - {"source", "product_id", "creator_id", "below", "offset"}, "库存查询参数不对")
    pid, creator = args.get("product_id", ""), args.get("creator_id", "")
    if "product_id" in args:
        identifier(pid)
    if src.endswith("_main"):
        check(pid and "creator_id" not in args, "查主商品要给商品 ID，不指定达人")
    if "creator_id" in args:
        check(isinstance(creator, str) and re.fullmatch("wx[a-f0-9]{16}" if src.startswith("wx") else "[1-9][0-9]{0,24}", creator),
              "请核对带货 ID 或抖音 UID")
    below, offset = args.get("below"), number(args.get("offset", 0))
    if "below" in args:
        number(below)
    query = {k: v for k, v in args.items() if k != "offset"}
    if offset:
        check(previous and previous.get("query") == query, "翻页请沿用上次查询条件，或从第一页重新查")
        return _page(settings, previous, offset)
    cli = StockCLI(settings, src[:2])
    rows = []
    with cli.lock(PREVIEW_WAIT_SEC):
        if src == "dy_main":
            rows = [main_row(pid, r) for r in cli.dy_main(pid).values()]
        elif src == "dy_links":
            rows = [link_row(c, k) for c in cli.dy_links(pid, creator).values() for k in c["skus"]]
        else:
            links = cli.wx_links(pid, creator) if src == "wx_links" else {pid: []}
            for pid, p in _wx_catalog(cli, links):
                rows.extend(wx_row(p, k, links[pid]) for k in p["skus"])

    def qty(r):
        if src == "dy_main":
            return r["spot"] + (r["pre"] or 0)
        return r["sale" if src == "dy_links" else "stock"]

    found = sorted((r for r in rows if below is None or qty(r) < below),
                   key=lambda r: (qty(r), r["pid"], r.get("cid", ""), r["id"]))
    return _page(settings, {"source": src, "shop": cli.identity, "query": query, "found": found, "total": len(rows)}, 0)


def _page(settings, snapshot, offset):
    src, found = snapshot["source"], snapshot["found"]
    check(not offset or offset < len(found), "翻页位置超出查询范围")
    page = found[offset:offset + settings.stock_max_rows]
    token = secrets.token_hex(5)
    lines = [f"查询 {token}，共查 {snapshot['total']} 个规格，符合 {len(found)} 个，本页 {len(page)} 个。"]
    if offset + len(page) < len(found):
        lines.append(f"还有下一页，offset={offset + len(page)}，本页不能代表全部。")
    if src.startswith("wx"):
        lines.append("按商品库存筛选，同一商品多个带货者只算一次。活动剩余量单列，不代表商品可售量。")
    for n, r in enumerate(page, 1):
        if src == "dy_links":
            text = f"在售{r['sale']} " + ("共享主库存" if r["shared"] else f"渠道额度{r['stock']}")
        elif src == "dy_main":
            text = f"现货{r['spot']} 7天预售{r['pre'] if r['pre'] is not None else '未开'}"
        else:
            text = f"商品库存{r['stock']}"
        lines.append(plain(f"{n}. {who(r)} {describe(r)} {text}"))
    return {**snapshot, "rows": page, "scan": token}, "\n".join(lines)


def _channels(cli, pid, selected):
    if not selected:
        return {}
    fresh = cli.dy_links(pid)
    check(set(selected) <= fresh.keys(), "渠道已下架或绑定关系变了")
    return {cid: fresh[cid] for cid in selected}


def _wx_plan(cli, pid, rows, delta, goods, active):
    skus = index(goods["skus"], "skuId")
    desired, lines = {}, []
    for r in rows:
        k = r["id"]
        check(k in skus and wx_row(goods, skus[k], r["links"]) == r and all(x in active for x in r["links"]),
              "微信商品、活动或库存变化，请重新查库存")
        desired[k] = number(r["stock"] + delta)
        lines.append(f"{who(r)} {describe(r)} 商品库存 {r['stock']} → {desired[k]}")
    answer = cli.wx_stock(pid, desired)
    check(answer.get("outcome") == "PREVIEW" and answer.get("sent") is False
          and re.fullmatch("[0-9a-f]{12}", str(answer.get("confirm", ""))), "微信库存预检未通过")
    returned = index(answer.get("rows"), "targetId")
    check(set(returned) == set(desired))
    for k, value in desired.items():
        row = returned[k]
        check(row.get("productId") == pid and row.get("stock") == skus[k]["stock"] and row.get("after") == value,
              "预检返回的规格或库存不一致")
    if answer.get("pageDialog"):
        lines.append("平台提醒 " + plain(str(answer["pageDialog"])))
    return {"pid": pid, "desired": desired, "confirm": answer["confirm"]}, lines


def _dy_plan(cli, pid, rows, mode, delta):
    main = cli.dy_main(pid)
    cids = sorted({r["cid"] for r in rows if "cid" in r})
    links = _channels(cli, pid, cids)
    after = copy.deepcopy(main)
    final = copy.deepcopy(links)
    selected, increments, lines = {}, {}, []
    for r in rows:
        k, cid = r["id"], r.get("cid")
        check(k in main, "主商品没有该 SKU")
        m = main[k]
        prefix = f"{who(r)} {describe(r)}"
        if cid:
            c = links[cid]
            sku = index(c["skus"], "id").get(k)
            check(sku and link_row(c, sku) == r, "达人、渠道、价格或规格库存已变化，请重新查库存")
            if c["shared"]:
                check(mode != "channel", "共享主库存的链接没有单独额度")
                check(k not in increments, "多条链接共享同一 SKU，不能重复补。请按主商品只提一次")
                target = index(final[cid]["skus"], "id")[k]
                target["sale"] = number(r["sale"] + delta)
                lines.append(f"{prefix} 共享主库存，在售 {r['sale']} → {target['sale']}，影响所有共享链接")
            else:
                check(mode == "channel" or delta > 0, "独立渠道减库存用 channel 退回额度，主商品另行预览")
                check(m["occupied"].get(cid, 0) == r["stock"], "渠道额度和主商品占用不一致，请稍后重查")
                target = index(final[cid]["skus"], "id")[k]
                target["stock"] = number(r["stock"] + delta)
                target["sale"] = number(r["sale"] + delta)
                if target["stock"]:
                    after[k]["occupied"][cid] = target["stock"]
                else:
                    after[k]["occupied"].pop(cid, None)
                selected.setdefault(cid, []).append(sku)
                lines.append(f"{prefix} 渠道在售 {r['sale']} → {target['sale']}，额度 {r['stock']} → {target['stock']}")
        else:
            check(main_row(pid, m) == r, "主商品库存变化，请重新查询")
        if mode != "channel":
            # An unshared channel gets its own increment. Never mix a shared and an allocated
            # request for the same SKU, which would double-count the stock available for sale.
            if k in increments:
                check(all(not x.get("shared") for x in rows if x["id"] == k), "共享和独立渠道混在同一规格，请分开预览")
            increments[k] = increments.get(k, 0) + delta

    changes = []
    for k, amount in sorted(increments.items()):
        m = main[k]
        check(m[mode] is not None, "商品没有7天预售批次，不能自动改成现货或开预售")
        check(abs(amount) <= cli.settings.stock_max_delta, "合并后的主商品数量超过单规格上限")
        after[k][mode] = number(m[mode] + amount)
        changes.append({"id": k, "days": 7 if mode == "pre" else 0, "delta": amount})
        lines.append(f"{pid} {label(m['name'])} {label(m['code'])} SKU {k} {LABELS[mode]} {m[mode]} → {after[k][mode]}")
    confirm = ""
    if changes:
        preview = cli.dy_batch(pid, changes)
        desired = copy.deepcopy(after)
        for k, m in main.items():
            desired[k]["occupied"] = m["occupied"]
        confirm = preview.get("confirm")
        check(preview.get("overall") == "PREVIEW_ONLY" and preview.get("platformWrites") == 0
              and preview.get("productId") == pid and index(preview.get("rows"), "id") == main
              and index(preview.get("desired"), "id") == desired and re.fullmatch("[a-f0-9]{64}", str(confirm or "")),
              "主商品分批库存预检未通过")
    else:
        for cid, skus in selected.items():
            cli.allocate(pid, cid, skus, delta, False)
    return dict(pid=pid, before=main, links=links, changes=changes, confirm=confirm, selected=selected,
                after=after, final=final), lines


def _execute_product(cli, plan, delta, done):
    pid = plan["pid"]
    if cli.platform == "wx":
        data = cli.wx_stock(pid, plan["desired"], plan["confirm"])
        rows = index(data.get("rows"), "targetId")
        check(rows.keys() == plan["desired"].keys())
        for k, n in plan["desired"].items():
            r = rows[k]
            check(r.get("productId") == pid and r.get("outcome") == "VERIFIED_SUCCESS"
                  and (r.get("observed") or {}).get("stock") == n)
        done.append(f"{pid} 商品库存已核实")
        return
    check(cli.dy_main(pid) == plan["before"] and _channels(cli, pid, plan["links"]) == plan["links"],
          "执行前库存或渠道状态改变")
    if plan["changes"]:
        cli.dy_batch(pid, plan["changes"], plan["confirm"])
        done.append(f"{pid} 主商品已核实")
    for cid, skus in plan["selected"].items():
        # Only the verified main increment makes this new allocation available.
        cli.allocate(pid, cid, skus, delta, False)
        cli.allocate(pid, cid, skus, delta, True)
        done.append(f"渠道 {cid} 额度已核实")
    actual = cli.dy_main(pid)
    expected = copy.deepcopy(plan["after"])
    for row in [*actual.values(), *expected.values()]:
        row["occupied"] = {k: n for k, n in row["occupied"].items() if n}
    check(actual == expected and _channels(cli, pid, plan["links"]) == plan["final"],
          "主商品、其他渠道占用、销售价或在售库存未对上")


class StockKind(Kind):
    name = "stock"
    recheck_always = True

    def title(self, payload):
        return f"调库存 · {LABELS[payload['mode']]} · {len(payload['rows'])} 个规格各 {payload['delta']:+d} 件"

    def targets(self, payload, run):
        return sorted({f"stock:{payload['shop']}:{r['pid']}:{r['id']}" for r in payload["rows"]})

    def duplicate(self, payload, others, now):
        keys = set(self.targets(payload, None))
        for it in others:
            if keys.intersection(it["targets"]):
                return f"同一规格已有确认卡 #{it['bundle']}，请先核对，避免重复调整"
        return ""

    def make_key(self, item):
        return secrets.token_hex(16)

    def enter(self, stack, wait, payload=None):
        cli = StockCLI(self.s, payload["source"][:2])
        check(cli.identity == payload["shop"], "店铺配置变化，请重新查询")
        try:
            stack.enter_context(cli.lock(wait))
        except (OSError, TimeoutError, cli.p.Cancelled):
            raise Busy("平台正在使用，稍后再试")
        return cli

    def preview(self, payload, held=None):
        try:
            src, mode, delta, rows = (payload[k] for k in ("source", "mode", "delta", "rows"))
            check(src in SOURCES and mode in (("wx",) if src.startswith("wx") else
                  ("spot", "pre", "channel") if src == "dy_links" else ("spot", "pre")), "库存类型与平台不符")
            check(type(delta) is int and 0 < abs(delta) <= self.s.stock_max_delta, "变动量要在单规格上限内且不为 0")
            check(0 < len(rows) <= self.s.stock_max_rows, "请选择本页内的规格")
            groups, seen = {}, set()
            for r in rows:
                key = (identifier(r["pid"]), r.get("cid"), identifier(r["id"]))
                check(key not in seen, "同一规格选了两次")
                seen.add(key)
                groups.setdefault(key[0], []).append(r)
            lines = [{"pre": "调整7天预售，现货不变", "spot": "调整现货，预售不变",
                      "channel": "只调渠道额度，主商品总库存不变", "wx": "改商品库存，所有共享链接受影响，不调整专属额度或发货期限"}[mode]]
            if src == "dy_links" and mode != "channel":
                lines.append("独立渠道先补主商品再分配，分配要再过平台检查。主商品和渠道数量不相加。")
            plans = []
            if mode == "wx":
                goods = dict(_wx_catalog(held, groups))
                # ex-list returns every activity even when wx_links filters by a single product.
                links = held.wx_links() if any(r["links"] for r in rows) else {}
            for pid, items in groups.items():
                if mode == "wx":
                    plan, details = _wx_plan(held, pid, items, delta, goods[pid], links.get(pid, []))
                else:
                    plan, details = _dy_plan(held, pid, items, mode, delta)
                plans.append(plan)
                lines.extend(details)
            return Preview(True, [safe(x) for x in lines], plans)
        except ToolError as e:
            return Preview(False, problems=[str(e)])

    def execute(self, item, key, say, held):
        done = []
        for plan in item["run"]:
            try:
                _execute_product(held, plan, item["payload"]["delta"], done)
            except Exception as e:
                why = str(e) if isinstance(e, ToolError) else type(e).__name__
                msg = f"商品 {plan['pid']} 核验未完成（{why}）。已停止后续操作，可能已部分生效。请查后台，勿重提。"
                return Outcome("unknown", done + [msg], msg, {"verified": done}, msg)
        msg = f"调库存已核实，共 {len(item['payload']['rows'])} 个规格。"
        return Outcome("done", [msg, *done], msg, {"verified": done}, msg)
