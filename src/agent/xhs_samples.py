"""Read sample balances under PlatformKind's existing JST lock. Never modify returns or plans."""
from __future__ import annotations

import time

from tools.assistant.sample_balance import still_out

# Same upper bound as her-orders. The returns CLI itself stops after five pages of 50.
SAMPLE_PAGES = 20
RETURN_LIMIT = 250


class Unclear(Exception):
    pass


def _rows(api, run_one, argv, what):
    time.sleep(api.PLAN_SAMPLES_GAP_SEC)
    run = run_one(argv, "jst", False)
    data = api.parse_json(run.stdout)
    if (not api._samples_read(run, data) or data.get("error") or data.get("complete") is False
            or data.get("truncated") or data.get("partial")
            or any(not isinstance(row, dict) for row in data["rows"])):
        raise Unclear(f"聚水潭{what}没读全，请核对登录、子账号和列表")
    return data


def _shipments(api, cfg, run_one, who):
    orders, seen, total = {}, 0, None
    for page in range(1, SAMPLE_PAGES + 1):
        argv = api.plan_samples_argv(cfg, page)
        data = _rows(api, run_one, argv, "寄样单")
        if page == 1 and api._samples_empty(data):
            time.sleep(api.PLAN_SAMPLES_EMPTY_SEC)
            data = _rows(api, run_one, argv, "寄样单")
        mine = data.get("mine")
        if (not isinstance(mine, dict) or type(mine.get("kept")) is not int
                or mine["kept"] != len(data["rows"]) or mine.get("unknownOwner") != 0
                or type(mine.get("others")) is not int or mine["others"] < 0
                or type(data.get("hasNext")) is not bool or api._samples_empty(data)):
            raise Unclear("聚水潭寄样单的分页或归属不完整")
        # The CLI reports the company total before filtering to this sub-account.
        seen += mine["kept"] + mine["others"]
        if page == 1:
            total = data.get("total")
        if (type(total) is not int or data.get("total") != total or seen > total
                or data["hasNext"] != (seen < total)):
            raise Unclear("聚水潭寄样单分页总数不一致，请重新核对")
        for row in data["rows"]:
            if not row.get("status"):
                raise Unclear("寄样单缺少发货状态")
            if not api._shipped(row):
                continue
            daren = row.get("daren")
            if not isinstance(daren, dict) or not (daren.get("platform") or row.get("platform")):
                raise Unclear("已发寄样单缺少达人或平台，不能核对寄样归属")
            if (str(daren.get("platform") or row.get("platform")).strip().upper() == "XHS"
                    and not str(daren.get("platformNo") or "").strip()):
                raise Unclear("已发寄样单缺少小红书号，不能核对寄样归属")
            if not api._her_xhs_row(row, who):
                continue
            number = row.get("orderNo")
            if not isinstance(number, str) or not number.strip() or number != number.strip() or number in orders:
                raise Unclear("寄样单号缺失或分页重复，不能确认实际发出数量")
            orders[number] = row
        if not data["hasNext"]:
            return list(orders.values())
    raise Unclear("聚水潭寄样单还有未读页，请先核对更早的寄退样")


def _received(rows, who, names):
    """Only warehouse receipts, never notes, requested quantities or waybills."""
    seen = {}
    for row in rows:
        platform = str(row.get("platform") or "").strip().upper()
        if platform and platform != "XHS":
            continue
        account = str(row.get("platformNo") or "").strip().casefold()
        if not account and (not row.get("daren") or str(row["daren"]).strip().casefold() in names):
            raise Unclear("退样单缺少小红书号，请先核对归属")
        if account != who.strip().casefold():
            continue
        number = row.get("orderNo")
        if not isinstance(number, str) or not number.strip() or number != number.strip():
            raise Unclear("缺少退样单号，不能排除重复入库")
        if number in seen:
            if seen[number] != row:
                raise Unclear("同一退样单的入库记录不一致")
            continue
        seen[number] = row
        state = str(row.get("status") or "").strip().upper()
        sales = row.get("afterSale", [])
        if not isinstance(sales, list) or any(not isinstance(s, dict) for s in sales):
            raise Unclear("退样售后记录格式不完整")
        states = {str(s.get("status") or "").strip().upper() for s in sales}
        received = {"SELLER_RECEIVED", "完成", "已入库", "已收货"}
        if states & received and states - received:
            raise Unclear("同一退样单有多种收货状态，请核对实际入库明细")
        if not states & received and state != "RETURNED":
            if state in {"INIT", "WAITING", "RETURNING", "CANCELLED", "DELETED", "REJECTED"}:
                continue
            raise Unclear("无法核实退样单是否入库")
        if (states and not states & received) or state in {"CANCELLED", "DELETED", "REJECTED"}:
            raise Unclear("退样与仓库收货状态不一致")
        items = row.get("items")
        if not isinstance(items, list) or not items:
            raise Unclear("已入库的退样单缺少商品明细")
        for item in items:
            if (not isinstance(item, dict) or not isinstance(item.get("itemCode"), str)
                    or not item["itemCode"].strip() or type(item.get("count")) is not int or item["count"] <= 0):
                raise Unclear("退样入库编码或数量不完整")
        yield row


def balance(api, orders, returns, who):
    entries, names = [], set()
    for row in orders:
        nick = str(row["daren"].get("nickName") or "").strip().casefold()
        if nick:
            names.add(nick)
        items = row.get("items")
        if not isinstance(items, list) or not items:
            raise Unclear("已发出的寄样单缺少商品明细")
        lines, requested = [], 0
        for item in items:
            if not isinstance(item, dict):
                raise Unclear("寄样明细不完整")
            sent = item.get("sent")
            count = item.get("count")
            if type(count) is not int or count < 0 or type(sent) is not int or sent > count:
                raise Unclear("寄样明细的申请量与发出量无法核对")
            requested += count
            raw = item.get("itemCode")
            code = raw.strip().upper() if isinstance(raw, str) else ""
            if sent < 0 or (sent and not api._ERP_CODE.fullmatch(code)):
                raise Unclear("寄样编码或实际发出数量不完整")
            if sent:
                lines.append(dict(code=code, sent=sent, sku=item.get("sku")))
        if row.get("totalCount") is not None and row["totalCount"] != requested:
            raise Unclear("寄样商品明细与总件数不一致")
        entries.append(dict(order=row, status="SENT", applied_at=api.jst_time(row.get("applyTime")), items=lines))
    result = still_out(entries, _received(returns, who, names), [], ("SENT",))
    if result["got_extra"]:
        raise Unclear("入库编码或数量超出这位达人的寄样记录，请核对跨单和历史寄样")
    if not result["left"]:
        raise Unclear("没有未退的已发商品，不建口令或补券")
    evidence, kept = [], []
    for order in result["orders"]:
        row = order["entry"]["order"]
        items = []
        for line in order["items"]:
            item = line["item"]
            evidence.append([row["orderNo"], item["code"], line["sent"], line["got"]])
            if line["left"]:
                items.append(dict(itemCode=item["code"], sku=item["sku"], sent=line["left"]))
        if items:
            kept.append(dict(row, items=items))
    return kept, sorted(evidence)


def read(api, cfg, run_one, who):
    if "jst" not in cfg.get("dirs", {}):
        raise Unclear("未配置聚水潭，无法核对寄退样")
    orders = _shipments(api, cfg, run_one, who)
    if not orders:
        raise Unclear("没有找到这个小红书号已发出的寄样单")
    argv = [cfg["node"], api.CLI_FILES["jst"], "returns"]
    if cfg.get("jst_expect_uid"):
        argv.append("--expect-uid=" + cfg["jst_expect_uid"])
    data = _rows(api, run_one, argv, "退样单")
    if (type(data.get("total")) is not int or data["total"] != len(data["rows"])
            or data.get("hasNext") or len(data["rows"]) >= RETURN_LIMIT):
        raise Unclear("聚水潭退样单没读全或达到查询上限，不能当成没有退样")
    return balance(api, orders, data["rows"], who)


def source(api, cfg, run_one, who, block):
    step = api._note_step("samples")
    block["steps"].append(step)
    try:
        kept, evidence = read(api, cfg, run_one, who)
    except Unclear as exc:
        step["verdict"] = "blocked"
        step["problems"].append(f"{exc}。暂停自动选款，请核实后重新预览。")
        return None
    sent = sum(line[2] for line in evidence)
    got = sum(line[3] for line in evidence)
    block["sample_balance"] = evidence
    step["facts"].append(api._fact("寄退核对", f"发出 {sent} 顶，退样入库 {got} 顶，未退 {sent-got} 顶"))
    step["verdict"] = "ready"
    return kept
