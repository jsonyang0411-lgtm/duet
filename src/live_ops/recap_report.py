"""把同一截止时刻的计算结果转成运营摘要、核对表和可追溯明细。"""
from __future__ import annotations

from collections import Counter

from .recap_observed import SOURCES


def fmt(n):
    return "—" if n is None else f"{n:,.2f}"


def count(n):
    return "—" if n is None else f"{n:g}"


def cell(text):
    return str(text or "—").replace("|", "／").replace("\n", " ")


def label(group):
    return f"{group['purpose']} " + (" + ".join(group["materials"]) or "直播画面")


def performance(row):
    return (f"{row['count']} 条花 {fmt(row['cost'])} 元、{count(row['orders'])} 单，"
            f"支付 ROI {fmt(row['pay_roi'])}，支付单成本 {fmt(row['cpa'])} 元")


def observation(g):
    first, later = g["first"], g["later"]
    lines = [f"**{label(g)}**　整组 {performance(g['total'])}。"]
    if first and later:
        lines.append(f"首批 {performance(first)}。后续 {performance(later)}。")
    else:
        lines.append("未识别到可比较的前后两批。")
    lines.append(f"共 {g['total']['zero_count']} 条零单，消耗 {fmt(g['total']['zero_cost'])} 元。")
    if later:
        before = g["batches"][1]["before"]
        lines.append(f"第二批创建前 {before['at'][11:19]}，首批显示 {fmt(before['cost'])} 元、"
                     f"{count(before['orders'])} 单。" if before else "第二批创建前缺少完整读数。")
    return "".join(lines)


def hypothesis(g):
    return (f"下场待验证 · {label(g)}。同达人、同商品和相近开播阶段下，追加前核对已建任务、"
            "消耗、订单、回传及同期动作，记录价格和追加目的。观察后续零单消耗是否减少。"
            "若总订单或主计划消耗速度也下降，不能仅凭少花钱判断改善。缺少对照时只比较表现，"
            "以当场安排和人工审批为准。")


def _row(title, m):
    return (f"| {cell(title)} | {m['count']} | {fmt(m['cost'])} | {count(m['orders'])} | {fmt(m['gmv'])} "
            f"| {fmt(m['pay_roi'])} | {m['zero_count']} | {fmt(m['zero_cost'])} | {fmt(m['net_roi'])} "
            f"| {fmt(m['net_cpa'])} |")


def _summary(r):
    o, h, m = r["overall"], r["heating"], r["materials"]
    scene = {"overall": "乘方", "uni": "全域"}.get(r["scene"], "场景待核对")
    lines = [f"# {cell(r['name'])} · {r['day']} · {scene} 直播投放复盘", "",
             f"主计划 {r['plan'] or '—'}，直播间场次 {r['room'] or '—'}。北京时间，"
             f"主计划读数 {r['sources'].get('main', {}).get('at', '—')}，数据截止 {r['at']}。后续仍可能回传成交和退款。", ""]
    if r.get("scope_note"):
        lines.extend([f"**{r['scope_note']}**", f"平台日累计消耗 {fmt(r['day_overall'].get('cost'))} 元，"
                      f"支付 {count(r['day_overall'].get('orders'))} 单。", ""])
    if r["status"] == "缺数据" or m["status"] == "缺数据":
        lines += ["各表取数时间不同或覆盖不全。下列差额只反映已知小计，不能据此认定漏投。", ""]
    lines += [f"整体消耗 **{fmt(o.get('cost'))} 元**，支付 {count(o.get('orders'))} 单，"
              f"支付 GMV {fmt(o.get('gmv'))} 元，支付 ROI {fmt(o['pay_roi'])}，净 ROI {fmt(o.get('net_roi'))}。"
              f"渠道{r['status']}，素材{m['status']}，整体减素材为 {fmt(m['gap'])} 元。", "",
              f"独立加热{h['status']}，{h['count']} 条有消耗，花费 {fmt(h['cost'])} 元。"
              f"含加热投入 {fmt(h['invested'])} 元，沿用原成交额，支付 ROI {fmt(h['pay_roi'])}，"
              f"净 ROI {fmt(h['net_roi'])}。无法单独归因加热成交。", ""]
    focus = next((g for g in r["groups"] if g["materials"] and g["later"]), None)
    if not focus:
        focus = next((g for g in r["groups"] if g["first"] and g["purpose"] == "叠投"), None)
    if focus:
        lines += [observation(focus), "", hypothesis(focus), ""]
    else:
        lines += ["下场待核对同素材追加前的消耗、成交与回传。当前没有已核实的可比后续批次。", ""]
    if r.get("actions"):
        labels = [f"{label} {n} 条" for key, label in SOURCES.items()
                  if (n := sum(a.get("source", "robot") == key for a in r["actions"]))]
        lines += ["操作核对 · " + "，".join(labels) + "。", ""]
        counts = Counter(c["outcome"] for a in r["actions"] if "evidence" not in a for c in a["children"])
        if counts:
            pending = sum(counts.values()) - sum(counts[x] for x in ("VERIFIED", "NO_CHANGE", "FAILED", "未执行"))
            lines += [f"逐目标核对 · 已核实 {counts['VERIFIED']}，无需变更 {counts['NO_CHANGE']}，"
                      f"失败 {counts['FAILED']}，未执行 {counts['未执行']}，待核实 {pending}。", ""]
        if any(a["source"] in ("observed", "external") for a in r["actions"]):
            lines += ["缺少执行凭据的变化仅作线索，可能与未核实的指令重合。", ""]
    return lines


def render(r):
    lines = _summary(r)
    h, m, delta = r["heating"], r["materials"], r["gap"]
    lines += ["## 收盘对账", "", "| 渠道 | 消耗（元） | 支付单 | 含券支付 GMV（元） | 支付 ROI |",
              "|---|---:|---:|---:|---:|"]
    for k, v in [*r["channels"].items(), ("平台整体", r["overall"])]:
        lines.append(f"| {k} | {fmt(v.get('cost'))} | {count(v.get('orders'))} | {fmt(v.get('gmv'))} | {fmt(v['pay_roi'])} |")
    lines += ["", f"整体减渠道合计为 {fmt(delta['cost'])} 元、{count(delta['orders'])} 单、"
              f"{fmt(delta['gmv'])} 元 GMV。主计划自身消耗占比 {fmt(r['basic_share'])}%。",
              f"整体净成交额 {fmt(r['overall']['net'])} 元（{r['overall']['net_source']}）。"]
    if r["scene"] == "overall":
        marketing = r["marketing"]
        goal = "放量投放，追投和调速不适用" if r.get("bid") == "nobid" else f"目标 ROI {fmt(r['target'])}"
        lines.append(f"综合营销 ROI {fmt(marketing.get('roi'))}，对应消耗 {fmt(marketing.get('costYuan'))} 元、"
                     f"成交额 {fmt(marketing.get('settleAmountYuan'))} 元，{goal}。")
    lines += [f"加热任务 {'、'.join(h['ids']) or '—'}。归属待核对 {fmt(h['unassigned'])} 元。",
              f"视频 {len(m['rows'])} 条（默认、暂停或不可投、删除分别新增 {'、'.join(map(str, m['counts'].values()))} 条），"
              f"合计 {fmt(m['video_cost'])} 元，直播画面 {fmt(m['room'].get('cost'))} 元，共 {fmt(m['cost'])} 元。"
              "与追投范围重叠，差额保留。"]
    for gap in dict.fromkeys(r["issues"] + m["issues"]):
        lines.append("- " + gap)
    lines += ["", "## 素材整体", "", "| 素材 ID | 标题 | 消耗 | 净成交单 | 净成交额 | 净单成本 | 净 ROI | 退款率（%） |",
              "|---|---|---:|---:|---:|---:|---:|---:|"]
    for v in m["rows"]:
        lines.append(f"| {v['id']} | {cell(v['title'])} | {fmt(v['cost'])} | {count(v['net_orders'])} | {fmt(v['net'])} | "
                     f"{fmt(v['net_cpa'])} | {fmt(v['net_roi'])} | {fmt(v['refund_percent'])} |")
    lines += ["", "## 素材与批次", "", "各组先列整组，再列交叉复核范围。最佳按支付 ROI 选择。"
              "历史重建与追加名称仅用于核对。缺净成交额时不按 ROI 反推。"]
    for g in r["groups"]:
        lines += ["", "### " + label(g), "", "| 范围 | 条数 | 消耗 | 支付单 | GMV | 支付 ROI | 零单条数 | 零单消耗 | 净 ROI | 净单成本 |",
                  "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
        for k, title in (("total", "整组"), ("first", "首批"), ("later", "后续"), ("rebuilt", "重建"),
                         ("added", "名称标记追加"), ("best", "最佳单条"), ("rest", "剔除最佳")):
            if g[k] and g[k]["count"]:
                lines.append(_row(title + (" " + g[k]["ids"][0] if k == "best" else ""), g[k]))
        for b in g["batches"]:
            lines.append(_row(f"{b['created'][11:19]} {b['batch']}", b))
        lines.append("")
        for b in g["batches"]:
            lines.append(f"- {b['batch']} · {'、'.join(b['ids'])}")
            for minutes, sample in b["age"].items():
                times = "、".join(p["at"][11:19] for p in sample["observations"])
                lines.append(f"  - 分别创建约 {minutes} 分钟后（{times}），{performance(sample)}。")
            for k, name in (("first_before", "首批"), ("later_before", "后续")):
                pre = b.get(k)
                if pre:
                    lines.append(f"  - 创建前 {pre['at']} 可见{name}{performance(pre)}。依据 {pre['source']}")
    lines += ["", "## 关停与后续回传", "", "结束后的读数变化仍记在原任务。报表变化不能证明关停失败。"]
    for tid, change in r["changes"].items():
        series = r["history"][tid]
        stop, late = change["ended"], change["late"]
        if not stop and not change["breaks"]:
            continue
        times = {series[-1]["at"]}
        if stop:
            times.update([stop["at"], series[series.index(stop)-1]["at"]])
        for d in change["breaks"]:
            times.update([d["from"], d["to"]])
        lines += ["", f"- 任务 {tid}"]
        for p in series:
            if p["at"] in times:
                lines.append(f"  - {p['at'][11:]} {cell(p['status'])}，{fmt(p['cost'])} 元，{count(p['orders'])} 单，{p['source']}")
        if change["breaks"]:
            lines.append("  - " + "、".join(dict.fromkeys(d["break"] for d in change["breaks"])) + "，断点不算新增。")
        if late and "break" not in late:
            lines.append(f"  - 对比结束回读，后续变化 {fmt(late['cost'])} 元、{count(late['orders'])} 单。")
    lines += ["", "## 取数依据", ""]
    for source in r["sources"].values():
        window = source["window"]
        span = f" · 统计 {window[0]} 至 {window[1]}" if all(window) else ""
        lines.append(f"- {source['at']} · {source['source']}{span}" + ("" if source["complete"] else "（列表完整性未确认）"))
    lines += ["", "## 任务核对", "", "| 任务 ID | 类型 | 素材 ID（挂载顺序） | 消耗 | 支付单 | GMV | 状态 |",
              "|---|---|---|---:|---:|---:|---|"]
    for t in r["tasks"]:
        if t["created"][:10] != r["day"] and t["cost"] == 0 and t["orders"] == 0:
            continue
        ids = "直播画面" if t["room"] else "、".join(t["materials"]) or "缺 ID"
        if t.get("material_at"):
            ids += "（依据 " + t["material_at"] + "）"
        if t.get("mixed"):
            ids += "（混合投放）"
        if t.get("creation"):
            ids += " · " + t["creation"]
        lines.append(f"| {t['id']} | {t['channel']} | {ids} | {fmt(t['cost'])} | {count(t['orders'])} | "
                     f"{fmt(t['gmv'])} | {cell(t['status'])} |")
    return "\n".join(lines) + "\n"
