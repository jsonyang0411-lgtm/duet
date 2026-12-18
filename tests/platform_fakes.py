"""Fakes of the platform CLIs for the platform-action tests (src/prm/platforms.py).

``FakeNode`` is a ``node`` executable (a Python script) that answers the way
xiaohongshu-engineering, douyin-engineering, campaign-engineering, jushuitan-engineering
and weixinshop (微信小店: the catalogue, 2026-12-07; 专属佣金 and 专属价, 2026-12-09) do: the rules a test gives say what a command prints (stdout, stderr, exit code); every
call is logged (argv, cwd, and the order file a ``--spec=`` or the agreement an
``--agreement=`` names, with its mode, read before the caller removes it).  A rule may say
``agreement``: it answers only a run with (true) or without (false) an ``--agreement=``.
The answers below are built from the CLIs' code and tests (their key names are exact; the
values are invented, like the CLIs' own fixtures).
"""

import json
import sys
import textwrap
from pathlib import Path

XHS_ITEM = "64f1a2b3c4d5e6f7a8b9c0d1"
XHS_SKU = "64f1a2b3c4d5e6f7a8b9c0d2"
XHS_BUYER = "5e9a8b7c6d5e4f3a2b1c0d9e"
XHS_ACTIVITY = "6b00000000000000000000a0"          # a 千帆 activity and its 单品直降 sub-activity (invented)
XHS_SUB_ACTIVITY = "6b00000000000000000000a1"
DY_ITEM = "3000000000000000101"
DY_SKU = "3100000000000000201"
DY_ITEM2, DY_SKU2, DY_SKU2B = "3000000000000000102", "3100000000000000202", "3100000000000000203"
DY_ITEM3, DY_SKU3 = "3000000000000000103", "3100000000000000204"
DY_UID = "5100000000000002"
DY_CHANNEL = "7200000000000001"
DY_LINK = (f"https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id={DY_ITEM}"
           f"&origin_type=604&channel_id={DY_CHANNEL}&channel_type=4")
TB_ITEM = "9000123456789"
TB_CROWD = "90000400001"
TB_CAMPAIGN = "90000000555"
JST_SHOP_DY = "30000001"            # 聚水潭's ids of this Mac's shops (not the platforms')
JST_SHOP_XHS = "30000002"
JST_UID = "900001"                  # the 聚水潭 sub-account the CLI is logged in as
JST_ORDER = "YP2610260000001"

FAKE_NODE = textwrap.dedent("""\
    import json, os, sys, time
    argv = sys.argv[1:]
    entry = {"argv": argv, "cwd": os.getcwd(), "at": time.time()}
    for a in argv:
        if a.startswith("--spec="):
            entry["spec"] = json.load(open(a[len("--spec="):], encoding="utf-8"))
            entry["spec_mode"] = oct(os.stat(a[len("--spec="):]).st_mode & 0o777)
        if a.startswith("--agreement="):
            path = a[len("--agreement="):]
            entry["agreement"] = json.load(open(path, encoding="utf-8"))
            entry["agreement_mode"] = oct(os.stat(path).st_mode & 0o777)
            entry["agreement_path"] = path
        if a.startswith("--body-file="):
            path = a[len("--body-file="):]
            entry["body"] = json.load(open(path, encoding="utf-8"))
            entry["body_mode"] = oct(os.stat(path).st_mode & 0o777)
            entry["body_path"] = path
    with open(os.environ["FAKE_NODE_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\\n")
    rules = json.load(open(os.environ["FAKE_NODE_RULES"], encoding="utf-8"))
    used_file = os.environ["FAKE_NODE_RULES"] + ".used"
    used = json.load(open(used_file, encoding="utf-8")) if os.path.exists(used_file) else {}
    executing = any(a in ("--execute", "--execute=true") for a in argv)
    agreed = any(a.startswith("--agreement=") for a in argv)
    body = json.dumps(entry.get("body"), ensure_ascii=False)
    for n, rule in enumerate(rules):
        if (all(token in argv for token in rule["match"]) and rule.get("execute", executing) == executing
                and rule.get("agreement", agreed) == agreed and rule.get("body", "") in body
                and used.get(str(n), 0) < rule.get("max", 10 ** 9)):
            used[str(n)] = used.get(str(n), 0) + 1
            json.dump(used, open(used_file, "w", encoding="utf-8"))
            time.sleep(rule.get("sleep", 0))
            out = rule.get("stdout")
            if out is not None:
                sys.stdout.write(out if isinstance(out, str) else json.dumps(out, ensure_ascii=False, indent=2) + "\\n")
            sys.stderr.write(rule.get("stderr", ""))
            sys.exit(rule.get("exit", 0))
    sys.stderr.write("[FAKE] no rule for " + " ".join(argv) + "\\n")
    sys.exit(99)
""")


class FakeNode:
    """A fake ``node`` and the three CLI folders it answers for."""

    def __init__(self, root: Path, monkeypatch, *, python_cli=False):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        # Windows cannot execute a shebang script as node. Run each fake CLI
        # through Python, restoring node's argv and UTF-8 pipe encoding.
        if python_cli:
            self.path = Path(sys.executable)
        else:
            self.path = self.root / "node"
            self.path.write_text(f"#!{sys.executable}\n" + FAKE_NODE, encoding="utf-8")
            self.path.chmod(0o755)

        def write_cli(folder, cli):
            body = "// fake\n"
            if python_cli:
                body = ("import sys\nsys.stdout.reconfigure(encoding='utf-8')\n"
                        "sys.stderr.reconfigure(encoding='utf-8')\n"
                        f"sys.argv[:1] = ['node', {cli!r}]\n" + FAKE_NODE)
            (folder / cli).write_text(body, encoding="utf-8")

        self.dirs = {}
        for platform, cli in (("xhs", "bin/xhs.mjs"), ("dy", "bin/dy.mjs"), ("tb", "bin/oc.mjs"), ("jst", "bin/jst.mjs")):
            folder = self.root / f"{platform}-engineering"
            (folder / "bin").mkdir(parents=True)
            write_cli(folder, cli)
            self.dirs[platform] = folder
        (self.dirs["xhs"] / "tools").mkdir()
        write_cli(self.dirs["xhs"], "tools/dry-execute.mjs")
        # 微信小店 (weixinshop, 2026-12-07): its folder is there, but only a test that names it configures it
        # (``settings(wx=str(node.wx))``): the other tests' --sync-products stay as they were
        self.wx = self.root / "wx-engineering"
        (self.wx / "bin").mkdir(parents=True)
        write_cli(self.wx, "bin/wx.mjs")
        self.log = self.root / "node-calls.jsonl"
        self.rules_file = self.root / "node-rules.json"
        self.rules([])
        monkeypatch.setenv("FAKE_NODE_LOG", str(self.log))
        monkeypatch.setenv("FAKE_NODE_RULES", str(self.rules_file))

    def rules(self, rules: list) -> None:
        self.rules_file.write_text(json.dumps(rules, ensure_ascii=False), encoding="utf-8")
        Path(str(self.rules_file) + ".used").unlink(missing_ok=True)     # (a rule's ``max`` counts from here)

    def calls(self) -> list:
        if not self.log.exists():
            return []
        return [json.loads(line) for line in self.log.read_text(encoding="utf-8").splitlines()]

    def settings(self, **extra) -> dict:
        """config.json's "platforms" for these folders."""
        values = {"node_bin": str(self.path), **{k: str(v) for k, v in self.dirs.items()}}
        values.update(extra)
        return {"platforms": values}


def rule(match, stdout=None, *, execute=None, stderr="", exit=0, sleep=0, agreement=None, body=None,
         max=None) -> dict:
    """``body``: answers only a run whose ``--body-file=`` JSON has this text; ``max``: answers at most so many runs
    (the next rule that matches answers the later ones: a read before and after a write)."""
    out = {"match": list(match), "stdout": stdout, "stderr": stderr, "exit": exit, "sleep": sleep}
    if execute is not None:
        out["execute"] = execute
    if agreement is not None:
        out["agreement"] = agreement
    if body is not None:
        out["body"] = body
    if max is not None:
        out["max"] = max
    return out


def catalog() -> dict:
    """A catalogue (kb/products.json): products of each platform (three of the 抖店's, for sample orders)."""
    return {"version": 1, "synced_at": 1761400000.0, "platforms": {
        "xhs": {"ok": True, "items": [{"id": XHS_ITEM, "title": "防晒霜", "price": "99.00",
                                       "skus": [{"id": XHS_SKU, "name": "50ml", "price": "99.00"}]}]},
        "dy": {"ok": True, "items": [{"id": DY_ITEM, "title": "测试主品", "price": "19.99",
                                      "skus": [{"id": DY_SKU, "name": "红色/M", "price": "19.99"}]},
                                     {"id": DY_ITEM2, "title": "测试贝雷帽 秋冬羊毛款", "price": "220.00",
                                      "skus": [{"id": DY_SKU2, "name": "均码黑色", "price": "220.00"},
                                               {"id": DY_SKU2B, "name": "均码咖啡", "price": "220.00"}]},
                                     {"id": DY_ITEM3, "title": "测试药盒帽", "price": "300.00",
                                      "skus": [{"id": DY_SKU3, "name": "均码粉色", "price": "300.00"}]}]},
        "tb": {"ok": True, "items": [{"id": TB_ITEM, "title": "连衣裙 夏季", "price": "199.00", "skus": []}]},
    }}


def _summary(**counts) -> dict:
    base = {k: 0 for k in ("PREVIEW", "VERIFIED_SUCCESS", "FAILED", "ACCEPTED_UNVERIFIED", "CHANGED_WITH_SIDE_EFFECT",
                           "OBSERVED_DESIRED_STATE", "INDETERMINATE", "STATE_CONFLICT", "NO_CHANGE_NEEDED")}
    base.update(counts)
    return {"overall": "PREVIEW_ONLY", "counts": base, "wroteToPlatform": False}


# ── 抖音 ──────────────────────────────────────────────────────────────────

def dy_row(target, outcome="PREVIEW", detail="", **extra) -> dict:
    row = {"targetKind": "product_id", "targetId": target, "outcome": outcome, "detail": detail,
           "currentValue": "(status=2; cos_ratio=5)", "desiredValue": "created", "unlocated": False, "blocked": False}
    row.update(extra)
    return row


def dy_result(command, rows, *, executed=False, **fields) -> dict:
    return {"site": "buyin" if command.startswith("promotion") else "fxg", "command": command, "executed": executed,
            "overall": "VERIFIED" if executed else "PREVIEW_ONLY", "platformWrites": int(executed),
            "summary": _summary(), "items": rows, "restore": [],
            "note": "nothing was written; add --execute to write." if not executed else "", **fields,
            "transport": {"kind": "page", "pageSignature": True, "platformRequests": 4}}


def dy_designated_preview(*, blocked="", unlocated=False, addable=True) -> dict:
    row = dy_row(DY_ITEM, detail=f"product {DY_ITEM}, status 2 (推广中) -> create ONE designated-creator strategy: "
                                 "fixed commission 20%; ends never (长期有效, 3000-01-01 00:00:00); 1 creator(s) of 抖音火山")
    if unlocated:
        row.update(unlocated=True, currentValue=None, desiredValue=None,
                   detail=f"no row for product {DY_ITEM} in 已推广商品 (create its promotion first)")
    if blocked:
        row.update(blocked=True, detail=f"blocked — {blocked}; nothing is sent for it")
    return dy_result("promotion-strategy-create-designated", [row], creators={"check": {"verdicts": [
        {"uid": DY_UID, "addable": addable, "reminder": "", "reason": "" if addable else "达人已在其他策略中", "errors": []}]}},
        lowCommission={"status": 2, "floor": 5, "rule": "effect period: a value below the floor is refused"})


def dy_designated_done(outcome="VERIFIED_SUCCESS") -> dict:
    row = dy_row(DY_ITEM, outcome, "the platform acknowledged this target with no reported error, and a re-read "
                                   "shows the requested value", observedValue="created")
    return dy_result("promotion-strategy-create-designated", [row], executed=True, createdStrategies=[
        {"productId": DY_ITEM, "strategyId": "7600000000000000001", "kind": 2, "status": 1, "type": 1, "ratio": 20}])


def dy_promotion(outcome="PREVIEW") -> dict:
    row = dy_row(DY_ITEM, outcome, f"product {DY_ITEM} has no row in 已推广商品 (the answer is complete) -> send the "
                                   "page's StrategyPromotionCreate for it", currentValue="(no promotion row)")
    return dy_result("promotion-create", [row], executed=outcome != "PREVIEW")


# The page's own texts the create command repeats in every answer (douyin-engineering PAGE_WARNINGS, cut short).
DY_PAGE_WARNINGS = ["创建渠道商品后，主商品仍有可能在商城部分位置展示并售卖，请及时修改主商品相关优惠避免破价造成资损。",
                    "渠道品链接（直接打开链接无达人信息，仅支持预览查看，下单可能被拦截，请到达人橱窗或直播间下单验证）"]
SALE_CHANNELS = {"kol": {"option": "kol", "card": 2, "label": "达人带货", "channelType": 4, "isKolExclusive": False},
                 "kol-exclusive": {"option": "kol-exclusive", "card": 3, "label": "专属达人带货", "channelType": 4,
                                   "isKolExclusive": True}}


def _counted(text: str) -> int:
    """The page's count (a Han character 2), for the fixtures' own prefixes."""
    return sum(2 if "\u4e00" <= ch <= "\u9fff" else 1 for ch in text)


def _channel_goods(sale, skus, *, item=DY_ITEM, prefix=None, blockers=(), price_kind="pass", lower=False,
                   warnings=(), prefix_max=12) -> dict:
    """``channelGoods`` of a create preview: ``skus`` are ``(sku_id, name, main_price, channel_price, channel_stock,
    assignable)`` as the CLI prints them (prices "315.00", a stock "增 100" or "shared with the main product")."""
    title = {"text": "测试贝雷帽 秋冬羊毛款", "platformPrefix": "", "counted": 21, "min": 0, "max": 60}
    if prefix:
        title.update(prefix=prefix, prefixCounted=_counted(prefix), prefixMax=prefix_max)
    return {
        "saleChannel": SALE_CHANNELS[sale],
        "mainProduct": {"id": item, "channelProductsNow": 0, "perProductLimit": "300",
                        "saleChannelOperation": {"status": "enable", "reason": ""}},
        "shopFlag": {"enable_sale_channel_shop": True}, "title": title,
        "skus": [{"skuId": s, "name": n, "mainPrice": m, "channelPrice": p, "channelStock": c, "assignableStock": a}
                 for s, n, m, p, c, a in skus],
        "period": "长期有效", "stockDefaultedToZero": False,
        "priceCheck": {"verdict": price_kind, "kind": price_kind, "existPriceLowerThanMain": lower,
                       "reasons": [] if price_kind == "pass" else ["渠道价低于近30天最低价"], "warningAccepted": False},
        "blockers": list(blockers), "warnings": [*warnings, *DY_PAGE_WARNINGS], "redirect": None, "note": None,
        "requestBody": None if blockers else {"main_product_id": item, "channel_type": 4},
        "created": None, "links": {"channelLink": None, "mainProductLink": None}, "review": None, "next": None}


def dy_read_preview(skus, *, item=DY_ITEM, blockers=(), prefix="【小美专属】", prefix_max=12) -> dict:
    """What ``fxg channel-goods-create --product-id … --sale-channel=kol [--title-prefix …]`` prints: the first read of
    a 专属链接's preview (达人带货, price and stock following the main product; the prefix counted against the product's
    own limit, ``prefix_max``: its config's name_prefix_max_length).  ``skus`` are ``(sku_id, name, main_price,
    assignable)``."""
    row = dy_row(item, detail=(f"blocked ({'; '.join(blockers)}); nothing would be sent" if blockers else
                               f"create a 达人带货 channel product of the main product with {len(skus)} SKU(s) "
                               "(price follows the main product; stock shared with the main product; 长期有效)"),
                 currentValue="(no channel product yet)", blocked=bool(blockers))
    return dy_result("channel-goods-create", [row], channelGoods=_channel_goods(
        "kol", [(s, n, m, "follows the main product", "shared with the main product", a) for s, n, m, a in skus],
        item=item, blockers=blockers, prefix=prefix, prefix_max=prefix_max))


def dy_agreed_preview(skus, *, item=DY_ITEM, prefix="【小美专属】", sale="kol-exclusive", blockers=(),
                      price_kind="pass", warnings=(), prefix_max=12) -> dict:
    """What ``fxg channel-goods-create --agreement=<file>`` prints without --execute.  ``skus`` are ``(sku_id, name,
    main_price, channel_price, stock, assignable)`` (``stock`` None: shared); a 9 折 price checks ``pass`` with
    ``existPriceLowerThanMain`` true (2026-11-09, the real ones)."""
    row = dy_row(item, detail=(f"blocked ({'; '.join(blockers)}); nothing would be sent" if blockers else
                               f"create a {SALE_CHANNELS[sale]['label']} channel product of the main product with "
                               f"{len(skus)} SKU(s) (channel price set; 增 stock set; 长期有效; title prefix {prefix})"),
                 currentValue="(no channel product yet)", blocked=bool(blockers))
    return dy_result("channel-goods-create", [row], channelGoods=_channel_goods(
        sale, [(s, n, m, p, "shared with the main product" if c is None else f"增 {c}", a) for s, n, m, p, c, a in skus],
        item=item, prefix=prefix, blockers=blockers, price_kind=price_kind, lower=True, warnings=warnings,
        prefix_max=prefix_max))


def dy_bound_list(*channels, item=DY_ITEM, uid=DY_UID) -> dict:
    """What ``fxg channel-goods-list --product-id … --uid …`` prints (read only): the channel products of the main
    product the talent is bound to; ``channels`` are ``(channel_id, status)`` (2 售卖中, 0 已下架 …)."""
    names = {0: "已下架", 2: "售卖中", 3: "已封禁", 4: "审核中", 5: "审核不通过"}
    rows = [{"mainProductId": item, "channelId": channel, "channelType": 4, "saleChannel": "专属达人带货",
             "kolExclusive": True, "status": status, "statusName": names.get(status), "checkStatus": 3,
             "checkStatusName": None, "startTime": None, "endTime": None, "longTerm": True, "shareMainStock": False,
             "priceFollowMain": False, "stock": 100, "remainStock": 98, "minPrice": 28300, "maxPrice": 28300,
             "operations": [{"key": "copy_url", "status": "enable", "reason": ""}],
             "link": f"https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id={item}&origin_type=604"
                     f"&channel_id={channel}&channel_type=4"} for channel, status in channels]
    return {"site": "fxg", "command": "channel-goods-list", "filters": {"mainProductId": item, "kolId": uid},
            "total": len(rows), "returned": len(rows), "complete": True, "pages": 1, "rows": rows}


def dy_create_done(outcome="VERIFIED_SUCCESS", link=DY_LINK, item=DY_ITEM) -> dict:
    row = dy_row(item, outcome, "the platform acknowledged this target with no reported error, and a re-read "
                                "shows the requested value", observedValue="created")
    return dy_result("channel-goods-create", [row], executed=True, channelGoods={
        "created": {"channelId": DY_CHANNEL, "productId": item},
        "links": {"channelLink": link, "mainProductLink": link.split("&channel_id")[0] if link else None},
        "review": "渠道品已新建成功，审核通过后生效",
        "readBack": {"reads": 1, "listRowFound": True, "status": 2, "statusName": "售卖中", "checkStatus": 3},
        "next": f"dy fxg channel-goods-bind --product-id {item} --channel-id {DY_CHANNEL} --uid <the 达人 UID (exactly one)> --execute"})


def dy_bind_preview(*, blocked=False, already=False) -> dict:
    if already:
        row = dy_row(f"already-bound:{DY_UID}", "NO_CHANGE_NEEDED", targetKind="author_id",
                     currentValue="bound", desiredValue="bound")
    else:
        row = dy_row(DY_UID, targetKind="author_id", currentValue="not-bound", desiredValue="bound", blocked=blocked,
                     detail="blocked (the platform refuses this UID (authors/byIds): 达人未开通带货权限); nothing would be "
                            "sent for it" if blocked else "")
    return dy_result("channel-goods-bind", [row], channelGoods={
        "channel": {"productId": DY_ITEM, "channelId": DY_CHANNEL, "channelType": 4, "kolExclusive": False,
                    "status": 2, "statusName": "审核中"}, "warnings": [], "failedTalents": []})


def dy_bind_done(outcome="VERIFIED_SUCCESS") -> dict:
    row = dy_row(DY_UID, outcome, "bound", targetKind="author_id", currentValue="not-bound", desiredValue="bound",
                 observedValue="bound")
    return dy_result("channel-goods-bind", [row], executed=True, channelGoods={"failedTalents": [], "boundAfter": 1})


# ── 小红书 ────────────────────────────────────────────────────────────────

def xhs_buyers(*buyers) -> dict:
    return {"site": "ark", "view": "find-buyer", "matches": len(buyers), "buyers": [
        {"note_cnt": 3, "user_id": uid, "nick_name": nick, "avatar": "https://example.com/a.jpg", "fan_cnt": 12000}
        for uid, nick in buyers], **({} if buyers else {"refusal": "未找到该主播，请检查姓名是否正确"})}


def xhs_plan(outcome="INDETERMINATE", *, detail="", target=None, stopped=None, executed=True) -> dict:
    return {"site": "ark", "object": "direct-plan", "action": "create", "name": "达人合作7-1026101500", "buyers": 1,
            "window": {"start": "2026-10-26 10:15:00", "end": "长期有效 (3000-01-01 00:00:00)", "longTerm": True},
            "items": [{"targetKind": "direct-plan", "targetId": target, "outcome": outcome, "detail": detail,
                       "request": {"method": "POST", "url": "https://ark.xiaohongshu.com/api/edith/distribution/plans/create_group_with_plan",
                                   "body": {"group_info": {"name": "达人合作7-1026101500", "distributor_ids": [XHS_BUYER]},
                                            "plan_infos": [{"distributor_rate": "20", "item_id": XHS_ITEM}]}},
                       **({"readBack": {"matched": ["name"], "mismatched": [], "unverified": [],
                                        "info": {"taskId": "30000001", "task": {"status": "ALL_SUCCESS", "reads": 1}}}}
                          if outcome == "VERIFIED_SUCCESS" else {})}],
            "executed": executed, "write": {"id": "direct.plan.create", "risk": "buyer-visible"},
            "summary": _summary(), "stopped": stopped}


DRY_STDERR = ("[DRY-EXECUTE] reads sent: 6; writes refused: 1 "
              "(POST /api/edith/distribution/plans/create_group_with_plan)\n")


def xhs_channel_preview(*, blocked=(), problem="") -> dict:
    out = {"site": "ark", "object": "channel-item", "action": "create", "mainItemId": XHS_ITEM,
           "items": [{"targetKind": "channel-item", "targetId": None, "outcome": "PREVIEW", "detail": "",
                      "request": {"method": "POST", "url": "https://ark.xiaohongshu.com/api/edith/product/batch_create_item"}}],
           "executed": False, "summary": _summary(PREVIEW=1), "stopped": None,
           "current": {"blocked": list(blocked), "unsupported": [], "channelItemsOfThisMainItem": 0,
                       "rules": {"title": {"min": 16, "max": 60, "weighted": True}},
                       "skus": [{"skuId": XHS_SKU, "mainSkuId": XHS_SKU, "price": "99.00", "available": True, "stock": 40,
                                 "newPrice": "79.00"}]}}
    if problem:
        out["adjustmentProblem"] = problem
    else:
        out["wouldSend"] = {"title": "防晒霜", "shortTitle": "防晒霜 达人专享", "customFields": ["PRICE"],
                            "available": True, "skuCount": 1, "bodyChars": 2000}
    return out


def xhs_channel_done() -> dict:
    new = "6a0000000000000000000b02"
    return {"site": "ark", "object": "channel-item", "action": "create", "executed": True,
            "items": [{"targetKind": "channel-item", "targetId": new, "outcome": "ACCEPTED_UNVERIFIED",
                       "detail": "sent but not verifiable: form constants, copied form",
                       "readBack": {"matched": ["price"], "mismatched": [], "unverified": [],
                                    "cannotVerify": ["form constants", "copied form"],
                                    "info": {"taskId": "T1", "checkStatus": 2, "itemId": new}}}],
            "summary": _summary(ACCEPTED_UNVERIFIED=1), "stopped": None}


# ── 淘宝 ──────────────────────────────────────────────────────────────────

def tb_row(outcome="PREVIEW", **extra) -> dict:
    row = {"targetKind": "itemId", "targetId": TB_ITEM, "outcome": outcome, "currentValue": "(no campaign yet)",
           "desiredValue": "new onebpDisplay 自定义推广 campaign name=达人合作7_10261015 bidTargetV2=display_pay "
                           "dmcType=normal dayBudget=50 crowds=1", "observedValue": None, "platformWrites": 0,
           "detail": "人群 90000400001@0.80(建议价) | creation starts delivery immediately | --pause-after-create: …",
           "phase": "PREVIEW", "requestState": "NOT_SENT", "errorCode": None, "platformCodes": [],
           "evidence": {"schemaVersion": 1, "write": None},
           "risk": {"schemaVersion": 1, "stopRequired": False, "codes": [], "signals": []}}
    row.update(extra)
    return row


def tb_done(create="VERIFIED_SUCCESS", pause="VERIFIED_SUCCESS") -> list:
    return [tb_row(create, targetKind="campaignId", targetId=TB_CAMPAIGN, platformWrites=1, phase="READBACK",
                   currentValue="status=paused onlineStatus=0 dayBudget=50"),
            tb_row(pause, targetKind="campaignId", targetId=TB_CAMPAIGN, currentValue="start", desiredValue="pause",
                   observedValue="pause", platformWrites=1, detail="--pause-after-create, before the read-back")]


TB_PRECHECK = ("note: 互斥前检……\nok: false\nerror:\n  code: CREATE_PRECHECK_NOT_ALLOWED\n"
               "  message: '[NOT_ALLOWED] the platform reports item 9000123456789 as not promotable in onebpDisplay "
               "(accessAllowed=false, reason: 商品已下架). Nothing was created.'\n  exitCode: 2\n")


# ── 聚水潭 ─────────────────────────────────────────────────────────────────

def jst_view(**extra) -> dict:
    """What ``jst sample-create`` prints besides its outcome (the receiver comes masked)."""
    out = {"command": "sample-create", "account": {"uid": JST_UID},
           "daren": {"darenId": "D1", "platform": "DY", "platformNo": "test_daren_01", "platformUid": DY_UID,
                     "referrerId": DY_UID, "nickName": "测试达人", "fansNum": 12000, "inLibrary": True,
                     "belongs": "mine", "followers": ["我"]},
           "receiver": {"source": "新增到达人名下", "name": "张*", "phone": "（预览里没有电话，提交时给）",
                        "region": "广东省 佛山市 南海区", "address": "某某路 100…（12 字）"},
           "logistics": {"code": "SF", "name": "菜鸟顺丰-优惠陆运"},
           "goods": [{"platform": "DY", "shopId": JST_SHOP_DY, "shopName": "测试抖店", "productId": DY_ITEM,
                      "title": "测试主品", "pic": None, "link": None,
                      "skus": [{"itemCode": "T100-RED-M", "shopSkuId": DY_SKU, "name": "测试主品 红色/M", "pic": None,
                                "price": 19.99, "properties": "红色/M", "qty": 1, "platformStock": 100}]}],
           "totalCount": 1, "repeat": [], "quota": None, "willDo": ["新增收货地址", "提交寄样单"],
           "notes": ["SKU 的 platformStock 是平台同步的库存，不是仓库实际库存", "提交后单子在寄样管理里，审核后仓库发货"]}
    out.update(extra)
    return out


def jst_preview(**extra) -> dict:
    return {"outcome": "PREVIEW", **jst_view(**extra), "note": "只是预览，加 --execute 才提交"}


def jst_blocked(*reasons) -> dict:
    return {"outcome": "FAILED", **jst_view(), "blocked": list(reasons), "note": "有问题，什么都没发"}


def jst_sample_row(order=JST_ORDER, status="INIT", *, waybills=(), send_time=None, sign_time=None, reject=None) -> dict:
    """One row of ``jst samples`` without --raw (jushuitan-engineering's projectSample: no receiver), the creator,
    shop and products in it too (the bot must not keep them).  ``waybills``: ``(company, number, sendTime)``."""
    return {"orderNo": order, "status": status, "orderType": "SALES_APPLY", "platform": "DY",
            "applyTime": "2026-10-26 10:00:00", "sendTime": send_time, "signTime": sign_time,
            "daren": {"darenId": "D1", "platform": "DY", "platformNo": "test_daren_01", "nickName": "测试达人"},
            "shop": {"shopId": JST_SHOP_DY, "shopName": "测试抖店"},
            "items": [{"itemCode": "T100-RED-M", "styleCode": "T100", "name": "测试主品", "sku": "红色/M", "count": 1,
                       "sent": 1 if waybills else 0, "signed": 1 if status == "SIGNED" else 0, "price": 19.99,
                       "status": status}],
            "totalCount": 1,
            "erpOrders": [{"erpOrderNo": f"E{i}", "logisticsCompany": company, "logisticsNo": number, "sendTime": sent}
                          for i, (company, number, sent) in enumerate(waybills, 1)],
            "rejectReason": reject}


def jst_samples(*rows, total=None, has_next=False) -> dict:
    """What ``jst samples`` prints (exit 0): ``{command, total, hasNext, rows, sensitive}``."""
    return {"command": "samples", "total": len(rows) if total is None else total, "hasNext": has_next,
            "rows": list(rows), "sensitive": False}


def jst_done(outcome="VERIFIED_SUCCESS", order=JST_ORDER, note="") -> dict:
    out = {"outcome": outcome, **jst_view(receiver={**jst_view()["receiver"], "phone": "139****1111"}),
           "done": ["新增收货地址", "提交寄样单"], "checks": [],
           "note": note or (f"已建单 {order}，读回核对一致；在寄样管理里审核后仓库发货" if outcome == "VERIFIED_SUCCESS" else "")}
    if order:
        out.update(orderNo=order, status="INIT")
    return out


# ── 小红书 口令 (xhs.direct_plan with items_from: the system picks her products) ─────────────────────────────────
# Every name, number, id, code and 口令 below is invented.

XHS_ITEM2 = "64f1a2b3c4d5e6f7a8b9c0e1"
XHS_SKU2 = "64f1a2b3c4d5e6f7a8b9c0e2"
XHS_ITEM3 = "64f1a2b3c4d5e6f7a8b9c0f1"          # a product of the catalogue she was never sent
XHS_NO = "testxhs_0427"                           # her 小红书号
XHS_CODE, XHS_CODE2, XHS_CODE3 = "Z9990101001X-F", "Z9990101002Y-M", "Z9990101003W-F"   # 聚水潭 商品编码
XHS_GROUP, XHS_GROUP2 = "6b0000000000000000000c01", "6b0000000000000000000c02"
XHS_INVITE = "Tq7Kx2Mw9Pz4"                       # a plan's 口令


def xhs_catalog() -> dict:
    """``catalog()`` with two 小红书 products whose SKUs carry 聚水潭 codes (and their pictures), and a third one."""
    cat = catalog()
    cat["platforms"]["xhs"]["items"] = [
        {"id": XHS_ITEM, "title": "测试羊毛贝雷帽 复古款", "price": "399.00", "image_file": f"assets/products/xhs-{XHS_ITEM}.jpg",
         "skus": [{"id": XHS_SKU, "name": "咖啡色", "price": "399.00", "code": XHS_CODE},
                  {"id": "64f1a2b3c4d5e6f7a8b9c0d3", "name": "黑色", "price": "399.00", "code": XHS_CODE3}]},
        {"id": XHS_ITEM2, "title": "测试小众药盒帽 手工蝴蝶结", "price": "359.00",
         "image_file": f"assets/products/xhs-{XHS_ITEM2}.jpg",
         "skus": [{"id": XHS_SKU2, "name": "黑色", "price": "359.00", "code": XHS_CODE2}]},
        {"id": XHS_ITEM3, "title": "测试渔夫帽", "price": "199.00", "skus": [{"id": "64f1a2b3c4d5e6f7a8b9c0f2", "name": "白色",
                                                                           "price": "199.00", "code": "Z9990101009Q-F"}]}]
    return cat


def xhs_sample_row(order, status, *codes, no=XHS_NO, platform="XHS", waybill=None, reject=None) -> dict:
    """One row of ``jst samples --mine`` (projectSample: no receiver) of a 小红书 creator; ``codes`` are
    ``(code, colour)``."""
    return {"orderNo": order, "status": status, "orderType": "SALES_APPLY", "platform": platform,
            "applyTime": "2026-11-10 10:00:00", "sendTime": None, "signTime": None,
            "daren": {"darenId": "D9", "platform": platform, "platformNo": no, "nickName": "测试小红书达人"},
            "shop": {"shopId": JST_SHOP_XHS, "shopName": "测试小红书店"},
            "items": [{"itemCode": code, "styleCode": code.split("-")[0], "name": "测试帽子", "sku": colour, "count": 1,
                       "sent": 1, "signed": 0, "price": 1, "status": status} for code, colour in codes],
            "totalCount": len(codes),
            "erpOrders": [{"erpOrderNo": "E1", "logisticsCompany": "顺丰", "logisticsNo": waybill, "sendTime": None}]
            if waybill else [],
            "rejectReason": reject}


def jst_mine(*rows, others=3, has_next=False) -> dict:
    """What ``jst samples --mine`` prints: our sub-account's rows of the page, how many were others'."""
    return {"total": 300, "hasNext": has_next, "mine": {"kept": len(rows), "others": others, "unknownOwner": 0},
            "rows": list(rows), "sensitive": False}


def xhs_group_row(group, name, status, buyers, items, code=XHS_INVITE) -> dict:
    """One raw row of ``xhs direct-plans --raw`` (the platform's own keys: distrbutor_infos is its spelling)."""
    return {"group_id": group, "name": name, "status": status, "start_time": 1763000000000,
            "end_time": 32503651200000, "create_user_id": "u1", "invite_code": code, "all_item_num": len(items),
            "part_item_infos": [{"item_id": i, "name": "测试帽子"} for i in items[:3]],
            "distrbutor_infos": [{"user_id": b, "nick_name": "测试买手", "avatar": "https://example.com/a.jpg"}
                                 for b in buyers]}


def xhs_groups(*rows, complete=True) -> dict:
    """What ``xhs direct-plans --all --raw`` prints."""
    return {"site": "ark", "view": "list", "total": len(rows), "read": len(rows), "complete": complete, "problems": [],
            "filters": {}, "filtersChecked": [], "groups": list(rows)}


def xhs_group_view(group, name, status, items, *, raw=False, buyers=(XHS_BUYER,), code=XHS_INVITE,
                   coupons=None) -> dict:
    """What ``xhs direct-plans --group-id … [--raw]`` prints: the header, every item row (``items``: item ids, or
    ``(item id, status)``), with --raw the buyers' ids and the 口令.  ``coupons`` ({item id: count, None = null}): each
    row's ``coupons`` (an item not in it: null); without it the rows have no such key (a CLI from before it)."""
    rows = [i if isinstance(i, tuple) else (i, 2) for i in items]
    out = {"site": "ark", "view": "group",
           "group": {"groupId": group, "name": name, "status": status, "statusLabel": {1: "待开始", 2: "推广中", 3: "已结束"}
                     .get(status), "start": "2026-11-13 10:00:00", "end": "长期有效", "longTerm": True, "buyers": len(buyers),
                     "items": None, "itemsShown": None, "createdByAgent": True, "hasInviteCode": code is not None},
           "itemCount": sum(1 for _, s in rows if s != 4),
           "items": [{"planId": plan_row_id(n), "itemId": i, "itemName": "测试帽子", "ratePercent": "25.0",
                      "rateBasisPoints": 2500, "status": s, "statusLabel": "推广中",
                      **({"coupons": coupons.get(i), "hasSellingPoint": False, "hasContract": False, "buyable": True}
                         if coupons is not None else {})}
                     for n, (i, s) in enumerate(rows)], "problems": []}
    if raw:
        out["raw"] = {"group": {"group_id": group}, "buyerIds": list(buyers), "inviteCode": code}
    else:
        out["withheld"] = ["the buyers (ids, nicknames, avatars)", "the invite code"]
    return out


def plan_row_id(n: int) -> str:
    """An item's own plan id inside a plan group (``planId``; invented)."""
    return f"88000000000000{n:02d}"


# ── 小红书 直播价券 (the 口令's 买手专属券: `xhs item`, `xhs api … batch-create-coupons`, `xhs coupons`) ─────────────
# The key names and shapes as real answers of 2026-11-25 had them (the coordinator ran them on the operator's machine);
# every name, number and id is invented.

def xhs_sku_of(item: str, n: int = 0) -> str:
    """The id of an item's ``n``-th SKU in these fakes (24 letters and digits, like 千帆's)."""
    return f"5c{n:02d}" + item[4:]


def xhs_item_prices(*items, not_found=(), skus=None) -> dict:
    """What ``xhs item --item-id=a,b --raw`` prints: ``items`` are ``(item id, min 分, max 分, buyable[, item_name])``;
    inside ``item`` the id is ``item_id`` and the title ``item_name`` (no ``id`` / ``name`` / ``title``); ids it did not
    find in ``notFound``.  Each item's SKUs (raw: ``skuId``, ``buyable``, ``basePriceInfo.price`` in 分): one at its min
    price, unless ``skus`` ({item id: [(price 分, buyable)]}) says them."""
    rows = []
    for i, low, high, buyable, *name in items:
        title = name[0] if name else "测试帽子"
        own = (skus or {}).get(i) or [(low, True)]
        rows.append({"item": {"item_id": i, "item_name": title, "item_name_with_brand_name": f"测试品牌 {title}",
                              "min_price": low, "max_price": high, "buyable": buyable},
                     "skus": [{"skuId": xhs_sku_of(i, n), "itemId": i, "buyable": ok, "basePriceInfo": {"price": price}}
                              for n, (price, ok) in enumerate(own)]})
    return {"site": "ark", "notFound": list(not_found), "items": rows}


def xhs_signup_answer(item: str, *rows, total=None, ok=True) -> dict:
    """What ``xhs probe --path=/api/edith/campaign/search-signup-target … --execute`` prints (``api``'s report): this
    item's enrolled rows in the sub-activity, each ``(sku n, status, activity price 元)`` (2: 待审核, 3: 活动中, 6: 撤销报名
    …); ``total`` the platform's count (the rows', unless given).  An empty answer is ``{"total": 0}`` with no list."""
    targets = [{"id": f"6b1a{n:04d}" + item[8:], "activity_price": price, "activity_price_tax": {"post_tax": price},
                "status": status, "pending_cancel": False, "target_type": 1, "target_id": xhs_sku_of(item, sku),
                "sku_target_info": json.dumps({"item_id": item, "sku_id": xhs_sku_of(item, sku), "goods_price": 570.0,
                                               "activity_validate_price": price, "buyable": True}),
                "sub_activity_info": json.dumps({"activity_id": XHS_ACTIVITY})}
               for n, (sku, status, price) in enumerate(rows)]
    data = {"total": len(rows) if total is None else total, **({"targets": targets} if rows else {})}
    return {"executed": True, "site": "ark", "method": "POST",
            "url": "https://ark.xiaohongshu.com/api/edith/campaign/search-signup-target", "httpStatus": 200,
            "envelope": {"code": 0, "success": ok, "message": "ok", "ok": ok, "innerOk": None, "login": False,
                         "riskControl": False},
            "response": {"success": ok, "msg": "ok", "data": data}, "transport": "page"}


def xhs_api_answer(*, http=200, code=0, success=True, msg="ok", ok=None, risk=False, login=False, executed=True) -> dict:
    """What ``xhs api --path … --method POST --body-file … --execute`` prints (exit 0: the platform answered).  The
    envelope's ``login`` / ``riskControl`` are true only when the answer is a login / risk-control page: false on a
    normal answer (the real success has ``"login": false``)."""
    ok = (http == 200 and code == 0 and success) if ok is None else ok
    return {"executed": executed, "site": "ark", "method": "POST",
            "url": "https://ark.xiaohongshu.com/api/edith/distribution/plans/batch-create-coupons",
            "wire": {"path": "/api/edith/distribution/plans/batch-create-coupons"}, "signedWith": {"kind": "page"},
            "httpStatus": http, "finalUrl": "https://ark.xiaohongshu.com/api/edith/distribution/plans/batch-create-coupons",
            "contentType": "application/json; charset=utf-8",
            "envelope": {"code": code, "success": success, "message": msg, "ok": ok, "innerOk": None, "login": login,
                         "riskControl": risk},
            "response": {"code": code, "success": success, "msg": msg}}


def xhs_coupon(item, threshold, discount, *, coupon_name, name="", status=2, start=0, end=0, stock=-1, tid="T1") -> dict:
    """One coupon of ``xhs coupons --channel 57 --name … --raw``."""
    return {"basic_info": {"template_id": tid, "template_name": coupon_name, "activity_name": name, "display_status": status,
                           "claim_time_config": {"claim_start_ts_second": start, "claim_end_ts_second": end},
                           "use_time_config": {"use_start_ts_second": start, "use_end_ts_second": end},
                           "promotion_channel": 57},
            "discount_info": {"threshold_amount_fen": threshold, "discount_amount_fen": discount},
            "use_limit": {"product_use_limit": {"item_id": item}},
            "claim_limit": {"claim_amount_info": {"total_stock": stock}}}


def xhs_coupons(*rows, complete=True) -> dict:
    """What ``xhs coupons --channel=57 --name=<text> --all --raw`` prints (the platform filtered ``--name`` on the
    activity name)."""
    return {"complete": complete, "coupons": list(rows), "total": len(rows), "filters": {"channel": 57},
            "filtersChecked": ["activity_name or template_name contains the text"], "pages": 1, "problems": [],
            "read": len(rows), "site": "ark", "stop": None, "units": {"amounts": "fen"}}


def xhs_plan_made(name, items, outcome="VERIFIED_SUCCESS", target=XHS_GROUP) -> dict:
    """``direct-plan --action create`` for several items: the dry run's (INDETERMINATE, the write refused) or the
    execution's answer."""
    out = xhs_plan(outcome, target=target if outcome != "INDETERMINATE" else None)
    out["name"] = name
    out["items"][0]["request"]["body"] = {"group_info": {"name": name, "distributor_ids": [XHS_BUYER]},
                                          "plan_infos": [{"distributor_rate": "25", "item_id": i} for i in items]}
    return out


# ── 聚水潭 退样单 (jst.return_order: `jst return-create` / `jst returns`) ───────────────────────────────────────
# Shapes from jushuitan-engineering src/commands/returns.mjs and its tests; every name, number, id and waybill is
# invented.

RET_NO = "Test_Ret_0815"                          # her 抖音号 as 聚水潭 has it (the draft may write it in another case)
RET_NICK = "测试退样达人"                          # her nickname in 聚水潭 (not her WeChat name)
RET_DAREN = "D7001"                               # her id in the company's 达人库
RET_WAYBILL, RET_WAYBILL2 = "SF0000000000123", "YT0000000000456"
RET_ORDER = "TY0000000000088"                     # a 退样单's number
RET_OUT = "SF0000000000999"                       # the waybill of OUR sample order to her (never hers back)


def ret_sample_row(order="YP9900000101", status="SIGNED", *, no=RET_NO, nick=RET_NICK, platform="DY", daren=RET_DAREN,
                   waybill=RET_OUT) -> dict:
    """One row of ``jst samples --mine`` (projectSample: no receiver) of her: her entry, our waybill to her."""
    return {"orderNo": order, "status": status, "orderType": "SALES_APPLY", "platform": platform,
            "applyTime": "2026-11-01 10:00:00", "sendTime": "2026-11-02 10:00:00", "signTime": None,
            "daren": {"darenId": daren, "platform": platform, "platformNo": no, "nickName": nick},
            "shop": {"shopId": JST_SHOP_DY, "shopName": "测试抖店"},
            "items": [{"itemCode": "T100-RED-M", "styleCode": "T100", "name": "测试主品", "sku": "红色/M", "count": 1,
                       "sent": 1, "signed": 1, "price": 19.99, "status": status}],
            "totalCount": 1,
            "erpOrders": [{"erpOrderNo": "E1", "logisticsCompany": "顺丰", "logisticsNo": waybill, "sendTime": None}]
            if waybill else [],
            "rejectReason": None}


def ret_row(order=RET_ORDER, lids=RET_WAYBILL, *, no=RET_NO, nick=RET_NICK, status="INIT") -> dict:
    """One 退样单 as the CLI prints it (viewReturn)."""
    return {"orderNo": order, "status": status, "daren": nick, "platformNo": no, "logisticsLid": lids,
            "comments": "", "applyTime": "2026-11-20 10:00:00", "afterSale": [], "items": []}


def ret_view(lids=(RET_WAYBILL,), comments="", *, left=3, sent=3, back=0, belong=JST_UID, platform="DY") -> dict:
    """What return-create shows of her (the CLI's ``shown``): her entry as 聚水潭 found it, the waybills, the counts."""
    return {"platform": platform,
            "daren": {"darenId": RET_DAREN, "nickName": RET_NICK, "platformNo": RET_NO, "uid": "1000000000000077",
                      "belongUid": belong, "belongUser": "测试运营"},
            "lids": list(lids), "comments": comments,
            "samples": None if left is None else {"notReturned": left, "sent": sent, "returned": back}}


def ret_preview(*lids, comments="", **view) -> dict:
    return {"command": "return-create", "outcome": "PREVIEW", **ret_view(lids or (RET_WAYBILL,), comments, **view),
            "note": "只是预览：加 --execute 建这张退样单"}


def ret_already(*rows, lids=(RET_WAYBILL,)) -> dict:
    return {"command": "return-create", "outcome": "ALREADY_DONE", **ret_view(lids), "existing": list(rows),
            "note": "这个退回物流单号已经有退样单了，没有再建"}


def ret_done(outcome="VERIFIED_SUCCESS", *, lids=(RET_WAYBILL,), order_nos=(RET_ORDER,), rows=None) -> dict:
    """What return-create --execute prints (VERIFIED_SUCCESS: the list read back has it; ACCEPTED_UNVERIFIED: a number
    answered, the list not; INDETERMINATE: no answer, the list not; FAILED: no number)."""
    out = {"command": "return-create", "outcome": outcome, **ret_view(lids), "orderNos": list(order_nos)}
    if outcome == "VERIFIED_SUCCESS":
        out["rows"] = [ret_row(lids=",".join(lids))] if rows is None else rows
        out["note"] = "读回列表里有了：退样单建好了，仓库入库后会显示退回的商品"
    elif outcome == "ACCEPTED_UNVERIFIED":
        out["note"] = f"平台回了单号 {'、'.join(order_nos)}，但读回列表里还没有：不要重发，过一会儿用 returns --lid 看"
    elif outcome == "INDETERMINATE":
        out.pop("orderNos")
        out["note"] = "POST 没有拿到应答（socket hang up）：写入可能已经生效；读回列表还没有：不要重发，过一会儿用 returns --lid 看"
    else:
        out["orderNos"] = []
        out["note"] = "平台没有建单：应答里没有单号"
    return out


def ret_list(*rows) -> dict:
    """What ``jst returns --lid …`` prints."""
    return {"command": "returns", "total": len(rows), "rows": list(rows)}


# ... an offline (SELF, 自建 / 线下) creator (2026-12-08: `return-create --platform SELF --daren <昵称 exactly>`, no --no:
# the CLI finds her by her exact nickname; its preview reads what she was sent and has not sent back, 「寄了 N / 未退 M」).
# The shapes as the brief of that day says them (the CLI's own source was not read here): her entry without a number.
RET_SELF_NICK = "测试线下达人"                    # an offline record's nickname (made up)
RET_SELF_DAREN = "D7101"
RET_SELF_OLD = "[USAGE] --platform 只能是 DY、XHS、KS、WXSPH：什么都没发\n"   # an older CLI's usage error (exit 2)


def ret_self_row(order="YP9900000201", status="SIGNED", *, nick=RET_SELF_NICK, daren=RET_SELF_DAREN, no=None,
                 waybill=RET_OUT) -> dict:
    """One row of ``jst samples --mine`` of an offline record as the CLI gives it (fix round 2026-12-08: no platform
    number, ``platformNo`` null, ``shop`` null, unless ``no``)."""
    row = ret_sample_row(order, status, no=no, nick=nick, platform="SELF", daren=daren, waybill=waybill)
    row["shop"] = None
    return row


def ret_self_daren(nick=RET_SELF_NICK, daren=RET_SELF_DAREN, no=None) -> dict:
    """The offline record as return-create shows it (its preview and its --execute echo the same)."""
    return {"darenId": daren, "nickName": nick, "platformNo": no, "belongUid": JST_UID, "belongUser": "测试运营"}


def ret_self_preview(*lids, comments="", left=13, sent=13, nick=RET_SELF_NICK, no=None, daren=RET_SELF_DAREN) -> dict:
    """return-create's preview of an offline record (``--platform SELF``)."""
    out = ret_preview(*lids, comments=comments, left=left, sent=sent, platform="SELF")
    out["daren"] = ret_self_daren(nick, daren, no)
    return out


def ret_self_done(outcome="VERIFIED_SUCCESS", *, nick=RET_SELF_NICK, daren=RET_SELF_DAREN, lids=(RET_WAYBILL,)) -> dict:
    """return-create --execute of an offline record: the SAME ``daren`` it previewed (or another, to prove the check),
    its 退样单 rows by nickname (``platformNo`` null, ``daren`` a string)."""
    rows = [ret_row(lids=",".join(lids), nick=nick, no=None)]
    out = {**ret_done(outcome, lids=lids, rows=rows if outcome == "VERIFIED_SUCCESS" else None), "platform": "SELF"}
    out["daren"] = ret_self_daren(nick, daren)
    return out


# ── 微信小店 (weixinshop `wx item-catalog --on-sale`, 2026-12-07) ────────────────────────────────────────────────
# Shapes from weixinshop src/goods/catalog.mjs and src/cli.mjs; every id, AppID, title, code and price is invented.

WX_SHOP = "wx0123456789abcdef"                    # an AppID of the shop (made up)
WX_OTHER_SHOP = "wxfedcba9876543210"              # another shop's (made up)
WX_ITEM, WX_ITEM2, WX_ITEM3 = "10000000000001", "10000000000002", "10000000000003"
WX_SKU, WX_SKU2, WX_SKU3 = "2000000000000001", "2000000000000002", "2000000000000003"
WX_IMG = "https://wst.wxapp.tc.qq.com/161/20304/stodownload?m=test-main-picture&bizid=1023"


def wx_sku(sku_id, code, spec, price, stock=10) -> dict:
    return {"skuId": sku_id, "code": code, "spec": spec, "price": price, "stock": stock}


def wx_row(product_id, title, price, skus, *, image=WX_IMG, unread="") -> dict:
    """One row of ``wx item-catalog``: ``skus`` a list, or None (its ``skusUnread`` then says why)."""
    row = {"productId": product_id, "title": title, "code": "", "style": "", "image": image, "status": 5,
           "statusText": "销售中", "onSale": True, "price": price, "stock": 30, "skus": skus,
           "skuSource": None if skus is None else "batch"}
    if skus is None:
        row["skusUnread"] = unread or "逐个读详情超过上限 100 个，没读"
    return row


def wx_catalog(*rows, complete=True, stop="", units=None) -> dict:
    """What ``wx item-catalog --on-sale`` prints (without --out)."""
    out = {"command": "item-catalog", "filter": "on-sale", "units": units or {"price": "元", "stock": "件"},
           "total": len(rows), "shopTotal": len(rows) + 5, "read": len(rows) + 5, "complete": complete,
           "skuReads": {"batch": 1, "detail": 0, "missingFromBatch": []}, "rows": list(rows),
           "requests": {"total": 3, "writes": 0}}
    if stop:
        out["stop"] = stop
    return out


# ── 微信小店 writes (weixinshop `wx plan-add` / `wx ex-add` / `wx plan-list` / `wx ex-list`, 2026-12-09) ─────────────
# Shapes from weixinshop src/write-run.mjs, src/commands/plans.mjs, src/commands/exclusive.mjs and src/league/*.mjs, and
# the weixinshop session's answers of 2026-12-09; every AppID, name, id, code and price is invented.

WX_CREATOR = "wx0000000000000001"                # her 视频号「带货 ID」 (made up; the shop's AppID shape)
WX_CREATOR2 = "wx00000000000000a2"               # another creator's (made up)
WX_CONFIRM, WX_CONFIRM2 = "a1b2c3d4e5f6", "0f1e2d3c4b5a"
WX_BEGIN = 1765300000                            # an ex-add window's begin (seconds), as the CLI said it
WX_PLAN_ID = "1000000000000001"


def wx_talent(appid=WX_CREATOR, *, name="示例带货者", can_join=True, reason="") -> dict:
    out = {"appid": appid, "name": name, "accounts": ["示例视频号"], "canJoin": can_join}
    if reason:
        out["cannotJoinReason"] = reason
    return out


def _wx_write(command, rows, *, execute, outcome, sent, confirm, identity, extra) -> dict:
    out = {"command": command, **({} if execute else {"preview": True}), "outcome": outcome, "sent": sent,
           "confirm": confirm, "rows": list(rows), **extra}
    if not execute:
        out["hint"] = f"加 --execute 才真的写；带上 --confirm {confirm}，执行时情况和现在不一样就不会发"
    if identity:
        out["identity"] = {"verdict": "MATCH", "expected": WX_SHOP}
    out["requests"] = {"total": 5, "writes": 1 if sent else 0}
    return out


def wx_plan_row(spu, outcome="PREVIEW", *, title="示例帽子", current=None, blocked="", detail="", rate=25,
                observed=True) -> dict:
    """One row of `wx plan-add`: a preview's (``willSet``), blocked (``blocked``), done (``observed`` planId / rate)."""
    row = {"targetId": spu, "title": title, "currentRate": current, "willSet": f"指定带货者 普通佣金率 {rate}% 长期有效",
           "outcome": outcome}
    if blocked:
        row.update(blocked=blocked, detail=blocked)
    if outcome not in ("PREVIEW", "STATE_CONFLICT") and observed:
        row["observed"] = {"planId": WX_PLAN_ID, "rate": rate, "boost": None}
    if detail:
        row["detail"] = detail
    return row


def wx_plan_add(*rows, execute=False, outcome=None, sent=None, confirm=WX_CONFIRM, identity=True,
                talent=None) -> dict:
    """What `wx plan-add` prints (``rows`` of ``wx_plan_row``); ``talent`` top level, one person a call."""
    worst = outcome or ("PREVIEW" if not execute else "VERIFIED_SUCCESS")
    return _wx_write("plan-add", rows, execute=execute, outcome=worst,
                     sent=bool(execute and worst not in ("STATE_CONFLICT",)) if sent is None else sent,
                     confirm=confirm, identity=identity, extra={"talent": talent or wx_talent()})


def wx_sku_row(sku, code, spec, price, ex_fen) -> dict:
    """A SKU of an `ex-add` preview: its current ``price`` (元) and the 专属价 asked (``ex_fen``, 分: --sku-price)."""
    fen = ex_fen
    return {"skuId": sku, "code": code, "spec": spec, "price": price, "assignable": 100, "exPrice": fen / 100,
            "exPriceFen": fen}


def wx_ex_row(spu, outcome="PREVIEW", *, appid=WX_CREATOR, skus=None, blocked="", observed=None, detail="",
              begin=WX_BEGIN, talent=None) -> dict:
    """One row of `wx ex-add` (a product a call): its SKUs (``wx_sku_row``; by default the one SKU of WX_ITEM at 399, its
    专属价 359: her 抖音 到手价 of a 399 main SKU without 大促 or 满减), the window; after the write ``observed`` (her row of
    the list as the CLI read it back)."""
    row = {"targetId": f"{spu}:{appid}", "spu": spu, "talent": talent or wx_talent(appid), "productTitle": "示例帽子",
           "exTitle": "（不改标题）", "outcome": outcome}
    if blocked:
        row.update(blocked=blocked, detail=blocked)
    else:
        row["skus"] = skus if skus is not None else [wx_sku_row("2000000000000001", "A7000000001A-F", "黑色 / 均码", 399,
                                                                35900)]
        row["window"] = {"days": 180, "beginTime": begin, "endTime": begin + 180 * 86400, "begin": "2026-12-09 10:00:00",
                         "end": "2027-06-07 10:00:00"}
    if observed is not None:
        row["observed"] = observed
    if detail:
        row["detail"] = detail
    return row


def wx_ex_add(row, *, execute=False, outcome=None, sent=None, confirm=WX_CONFIRM, identity=True) -> dict:
    """What `wx ex-add` prints (one ``wx_ex_row``)."""
    worst = outcome or ("PREVIEW" if not execute else "ACCEPTED_UNVERIFIED")
    return _wx_write("ex-add", [row], execute=execute, outcome=worst,
                     sent=bool(execute and worst != "STATE_CONFLICT") if sent is None else sent,
                     confirm=confirm, identity=identity, extra={})


def wx_listed(spu, status, *, appid=WX_CREATOR, begin=WX_BEGIN, fen=None, reason="", promoter="示例带货者",
              sku="2000000000000001") -> dict:
    """One row of `wx ex-list` (briefExclusive's shape: status 3 生效中, 11 审核中, 13 审核不通过)."""
    names = {1: "未生效", 2: "已结束", 3: "生效中", 4: "已删除", 11: "审核中", 12: "审核通过", 13: "审核不通过"}
    row = {"spu": spu, "promoterId": appid, "promoter": promoter, "title": "示例帽子", "status": status,
           "statusName": names.get(status, f"未知({status})"), "exTitle": "",
           "window": {"beginTime": begin, "endTime": begin + 180 * 86400, "begin": "2026-12-09 10:00:00",
                      "end": "2027-06-07 10:00:00"},
           "price": {"min": 359, "max": 359}, "stock": None, "remainStock": None,
           "skus": [{"skuId": sku, "priceFen": 35900 if fen is None else fen, "stock": None}]}
    if reason:
        row["auditFailReason"] = reason
    return row


def wx_ex_list(*rows, complete=True) -> dict:
    return {"command": "ex-list", "total": len(rows), "complete": complete, "units": {"price": "元"}, "rows": list(rows),
            "identity": {"verdict": "MATCH", "expected": WX_SHOP}, "requests": {"total": 1, "writes": 0}}


def wx_plan_entry(plan_id=WX_PLAN_ID, appids=(WX_CREATOR,), rate=25, *, active=True, long_term=True, type_=300) -> dict:
    """One plan of `wx plan-list` (briefPlan's shape: type 300 指定带货者)."""
    return {"planId": plan_id, "state": "active" if active else "ended", "active": active,
            "status": "生效中" if active else "已结束", "type": type_, "typeName": "指定带货者", "rate": rate,
            "longTerm": long_term, "boost": None,
            "talents": [{"appid": a, "name": f"带货者{n}"} for n, a in enumerate(appids)], "talentTotal": len(appids)}


def wx_plan_list(spu, *plans) -> dict:
    return {"command": "plan-list", "spu": spu, "total": len(plans), "complete": True,
            "units": {"rate": "%", "boost": "%"}, "rows": list(plans), "identity": {"verdict": "MATCH", "expected": WX_SHOP},
            "requests": {"total": 1, "writes": 0}}
