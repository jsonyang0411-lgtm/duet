"""WeChat presentation only. Work from masked preview lines, never re-query or rewrite a proposal."""
from __future__ import annotations

import re

from .kinds import STATE_WORDS, plain, safe
from .words import CLEAN_HOW, looks_like_card, shown_name, without_paths

_RISK = re.compile(r"⚠|[！!]|提醒|注意|风险|需确认|需复核|要再看|错色|不符|缺货|没货|零库存|缺图|无库存|"
                   r"(?:库存|现货|可用|可售)\s*(?:为|[:：]|剩)?\s*0(?!\d)|待定|不确定|未核|未审|"
                   r"覆盖|过期|跨期|重寄|再寄|寄过|7\s*天内|特批|佣金.{0,10}(?:2[6-9]|30)(?:\.\d+)?%|"
                   r"保价|借样|核账|请核对|不一致|先核对|执行前请|问题：|缺报|价会变|待核|缺少")
_LONG_ID = re.compile(r"(?<![A-Za-z0-9])[A-Za-z0-9]{20,}(?![A-Za-z0-9])")


def subject_of(items):
    chats = {i["payload"].get("ref"): i["payload"].get("name") for i in items if i["kind"] == "send"}
    if len(chats) > 1:
        return f"{len(chats)} 个聊天"
    name = next(iter(chats.values()), "")
    if not name:
        name = next((m[1] for i in items for x in i["lines"] if (m := re.search(r"昵称：([^）]+)", x))), "")
    if not name:
        name = next((a.get("nickname") or a.get("creator_name") or a.get("creator_nickname")
                     for it in items for a in (it["payload"], _action(it))
                     if a.get("nickname") or a.get("creator_name") or a.get("creator_nickname")), "")
    if not name:
        names = {it["payload"]["source_chat"] for it in items if it["payload"].get("source_chat")}
        name = next(iter(names)) if len(names) == 1 else ""
    if name and not looks_like_card(name):
        return shown_name(safe(name))
    title = items[0]["title"]
    fallback = title.split(" · ")[-1] if items[0]["kind"] == "order" else title.split(" · ")[0]
    return _LONG_ID.sub(lambda m: "…" + m[0][-4:], plain(fallback))[:20]


def _named_rows(lines):
    """Fold only the known named-plan facts. Ambiguous tails and unfamiliar rows stay visible."""
    products, prices = {}, {}
    for x in lines:
        m = re.fullmatch(r"商品 \d+：(.+?)（ID 尾号 (\w{4})，售价 ([\d.]+) 元）：佣金 ([\d.]+%)；(.+)", x)
        if m:
            if m[2] in products:
                return lines
            products[m[2]] = m
        price = re.fullmatch(r"商品尾号 (\w{4}) (.+)，核对 (\d+) 个规格，(.+)，"
                             r"((?:三平台|小红书(?:、抖音|、视频号)?)到手 [\d.]+ 元)，共同有效至 (.+)", x)
        if price:
            if price[1] in prices:
                return lines
            prices[price[1]] = price
    if not products or products.keys() != prices.keys():
        return lines
    rows, terms = [], []
    for tail, product in products.items():
        p = prices[tail]
        name = re.sub(r"^…\w{4} → ", "", product[1])
        rows.append(f"{name}（尾号 {tail}） · {product[3]} 元 · 佣金 {product[4]} · {product[5]}")
        rows.append(f"{p[2]}，{p[3]} 个规格，{p[4]}，{p[5]}")
        terms.append(p[6].removesuffix("。现价已对齐，无需自动补报"))
    if len(set(terms)) == 1:
        rows.append("共同有效至 " + terms[0])
    else:
        for i, term in reversed(list(enumerate(terms))):
            rows.insert(i * 2 + 2, "共同有效至 " + term)
    folded = {m[0] for m in [*products.values(), *prices.values()]}
    for x in lines:
        if x in folded or re.fullmatch(r"将写入：商品 …\w{4} 佣金率 [\d.]+%(；商品 …\w{4} 佣金率 [\d.]+%)*", x):
            continue
        if x.startswith("佣金率（%）：") and all(x.endswith(m[4]) for m in products.values()):
            continue
        if x.startswith("口令：她还没有在跑的定向计划：新建") and "执行成功后读出它的口令" in x:
            x = "新建定向计划并读回口令"
        if x.startswith("有效期："):
            x = x.removesuffix(" (3000-01-01 00:00:00)")
        if x.startswith("店主确认该买手无"):
            rows.insert(0, x)
            continue
        if re.fullmatch(r"券 \d+：.+（ID 尾号 \w{4}）：.+ → 满 \d+ 减 \d+，直播价 \d+ 元；券「.+」", x) and not _RISK.search(x):
            continue
        if x.startswith("直播价券：执行时给她计划里"):
            x = re.sub(r"执行时给她计划里 (\d+) 款各建一张买手专属券（(.+?折)：满售价.+?取整到元；",
                       r"\1 款各一张（\2；", x).removesuffix("，每张建完读回核验")
        if x.startswith("单品直降：") and "价会变高" in x:
            x = x.partition("。到时用")[0]
        rows.append(x)
    return rows


def _platform(title, lines):
    products = {m[1] for x in lines if (m := re.match(r"商品 (\d+)：", x))}
    if products:
        title += f" · {len(products)} 款"
    out = []
    for x in lines:
        if x.startswith(("商品 ID：", "要做的：", "商品：点名的款：按编码", "商品：系统按她的小红书寄样单挑")):
            continue
        if products and x.startswith("点名的款（编码）：") and _LONG_ID.search(x):
            continue
        x = _LONG_ID.sub(lambda m: "…" + m[0][-4:], x)
        x = re.sub(r"^(商品 \d+：)…\w{4} → ", r"\1", x)
        if x not in out:
            out.append(x)
    return _LONG_ID.sub(lambda m: "…" + m[0][-4:], title), _named_rows(out) if products else out


def _order(title, lines):
    out = []
    services = {x[3:].partition("（")[0] for x in lines if x.startswith("快递：")}
    for x in lines:
        if x.startswith("要建的寄样单（"):
            x = "货源：" + x.removeprefix("要建的寄样单（").rstrip("）：")
        if re.fullmatch(r"帽子 \d+ 顶：", x):
            title = title.replace("寄样单", "寄样 " + x[3:-1])
            continue
        if x.startswith("快递选定：") and "按 agent.sample_logistics 选的" in x and not _RISK.search(x):
            chosen = x.partition("：")[2].partition("（")[0]
            if services == {chosen}:
                continue
            x = f"快递选定 {chosen}，请核对预览中的快递"
        if "包含她曾寄过的商品（已启用 allowRepeat）" in x:
            x = x.replace("（已启用 allowRepeat）", "").removeprefix("！")
        if x.startswith("快递："):
            service = x[3:].removesuffix("（寄付，邮费我们出）")
            title += " · " + {"SF.DIANSHNAG": "顺丰电商", "SF": "顺丰配送", "ZTO": "中通"}.get(service, service)
            continue
        if x.startswith("聚水潭 / 平台说："):
            if x.endswith(("预览通过，可以批准执行", "预览通过", "可以执行")):
                continue
            x = x.split("：", 1)[1]
        if x.startswith("手机 ") and "的聊天里读到的" in x and not _RISK.search(x):
            continue
        if x.startswith("收件地区（"):
            x = "地区：" + x.partition("：")[2].partition("（")[0]
        if x.startswith("对图单：全部") and x.endswith("顶对得上"):
            title += "（对图全对）"
            continue
        out.append(x)
    return title, out


def item_lines(item, lines, subject):
    title, kind = plain(item["title"]), item["kind"]
    lines = [plain(x).strip() for x in lines if str(x).strip()]
    if kind == "platform":
        title, lines = _platform(title, lines)
    elif kind == "order":
        title, lines = _order(title, lines)
    elif kind == "send" and not item["payload"].get("deliver_at"):
        target = "回群" if item["payload"].get("chat_kind") == "group" else "私聊"
        if len(lines) == 1 and lines[0].startswith("内容："):
            name = shown_name(item["payload"].get("name"))
            where = "" if name == subject else title.removeprefix("发微信")
            title = target + where + "：" + lines.pop()[3:]
    title += STATE_WORDS.get(item["state"], "")
    out = [f"{item['n']}. {without_paths(title)}"]
    for line in lines:
        if line.startswith("做了会怎样：") and not _RISK.search(line):
            continue
        line = without_paths(line.removeprefix("做了会怎样："))
        if _RISK.search(line) and not line.startswith(("内容", "⚠")):
            line = "⚠️ " + line.removeprefix("提醒：")
        out.append("   " + line)
    return out


def header(bundle, items, subject):
    count = f"（{len(items)} 项）" if len(items) > 1 else ""
    return f"📌 #{bundle} · {without_paths(subject)}{count}"


def footer(bundle):
    return CLEAN_HOW.format(b=bundle)


def _done(step, item):
    lines = [plain(s).strip() for s in step.lines]
    kind = item["kind"]
    if kind == "wechat.name_group":
        return lines[0]
    if kind == "send":
        if item["payload"].get("deliver_at"):
            return lines[0]
        return "群消息已发出" if item["payload"].get("chat_kind") == "group" else "私聊已发出"
    if kind == "order":
        order = next((m[1] + " " + m[2] for s in lines if (m := re.match(r"(寄样单|退样单|借样单)号：([\w-]+)", s))), "")
        status = next((m[1] for s in lines if (m := re.search(r"读回：聚水潭现在写着「([^」]+)」", s))), "")
        if not status and any("没读到" in s for s in lines):
            status = "⚠️ 未读回，请核对"
        return (order or step.title) + (f"（{status}）" if status else "")
    if kind == "platform":
        if "可复制草稿" in lines:
            return "链接草稿（未发送） " + " ".join(lines[lines.index("可复制草稿") + 1:])
        goods = [s for s in lines if s.startswith(("口令：", "专属链接：", "带货链接：", "寄样单号：", "退样单号：", "状态：", "大促报名："))]
        return " ".join(goods) or step.title
    return step.title


def receipt(number, steps, todo, skipped, waits, left, unsure, partial=False):
    by_n = {it["n"]: it for it in todo}
    pending = {i["n"] for i in unsure} | {s.n for s in steps if s.state == "unknown"}
    problems = [s for s in steps if not s.ok and s.n not in pending]
    done = []
    for step in steps:
        it = by_n[step.n]
        if not step.ok and step.n not in pending:
            continue
        detail = _done(step, it) if step.ok else "待核对"
        if len(steps) > 1:
            a = _action(it)
            if a.get("item_id"):
                action = {"dy.designated_commission": "佣金", "dy.channel_goods": "专属链接"}.get(a.get("action"), "")
                if detail == step.title and action:
                    detail = action + "已完成"
                detail = short_product(it) + " " + detail
            detail = f"{step.n}. {detail}"
        if step.ok or len(steps) > 1:
            done.append(detail)
    extra = []
    if pending:
        title = f"⚠️ #{number} 第 {'、'.join(map(str, sorted(pending)))} 项结果待核对"
        if waits:
            extra.append("没有动、在等核对的：" + "；".join(f"第 {it['n']} 项等第 {on['n']} 项" for it, on in waits))
        for n in sorted(pending):
            blocked = next((s.lines[0] for s in steps if s.n == n and s.lines and s.target_refused), "")
            if blocked:
                extra.append(plain(blocked))
                continue
            where = "微信" if by_n.get(n, {}).get("kind") in ("send", "wechat.name_group") else "后台"
            after = [str(w["n"]) for w, on in waits if on["n"] == n]
            then = f"，再回「执行 {number} 的 {'、'.join(after)}」接着做" if after else ""
            extra.append(f"先查{where}，勿重做，核实后回「已处理 {number} 的 {n}」{then}。")
    elif problems:
        title = f"❌ #{number} 第 {problems[0].n} 项未完成"
    else:
        scope = f" 第 {'、'.join(str(s.n) for s in steps)} 项" if partial else ""
        title = f"✅ #{number}{scope} 已完成"
    for s in problems:
        why = plain(s.lines[0])[:90].rstrip("：")
        extra.append(why + (f"，请回「看 {number}」核对" if "请" not in why else ""))
    if left:
        extra.append("未执行第 " + "、".join(map(str, left)) + " 项")
    if skipped:
        extra.append("跳过第 " + "、".join(str(it["n"]) for it in skipped) + " 项")
    if len(steps) > 1:
        return without_paths("\n".join([title, *done, *extra]))
    return without_paths(title + ("：" + "；".join(done) if done else "") + ("\n" + "；".join(extra) if extra else ""))


def _action(it):
    value = it["payload"].get("action")
    return value if isinstance(value, dict) else {}


def short_product(it):
    title = next((x.strip()[3:] for x in it["lines"] if x.strip().startswith("商品：")), "")
    return plain(title or "商品")[:14] + "…" + str(_action(it).get("item_id", ""))[-4:]


def _terms(it):
    a, run = _action(it), it.get("run") or {}
    if a["action"] == "dy.designated_commission":
        return str(a["commission_rate"]).rstrip("%") + "%佣金"
    label = ("专属链接" if a.get("exclusive", True) else "普通链接") + a["title_prefix"]
    camp = run.get("campaign")
    if camp:
        until = re.search(r"活动到\s*([\d:-]+(?: \d\d:\d\d)?)", " ".join(it["lines"]))
        label += f" + 报大促立减{camp['discount']}%（至{until[1] if until else '待核实'}）"
    return label


def _prices(it):
    from decimal import Decimal
    run = it.get("run") or {}
    discount = (run.get("campaign") or {}).get("discount")
    rows = run.get("skus") or []
    if not rows:
        return next((l.strip() for l in it["lines"] if l.strip().startswith("SKU：")), "⚠️ 渠道价和库存待核实")
    groups = {}
    names = it["payload"].get("sku_names", {})
    for row in rows:
        price, stock = row["price"], row.get("stock")
        label = names.get(str(row["id"])) or row.get("name") or "…" + str(row["id"])[-4:]
        groups.setdefault((price, stock), []).append(label.replace("均码", "") or "均码")
    parts = []
    for (price, stock), labels in groups.items():
        after = f"（约{Decimal(str(price)) * (100-int(discount))/100:.2f}）" if discount else ""
        count = ("共享" if stock is None else ("各" if len(labels)>1 else "") + str(stock))
        parts.append(f"{'/'.join(labels)} ¥{price}{after}｜库存{count}")
    return "，".join(parts)


def decisions(items):
    """Group by complete creator/product identifiers. Original item numbers remain the sole approval scopes."""
    groups, rendered = {}, {}
    for it in items:
        a = _action(it)
        if it["kind"] != "platform" or it["state"] != "proposed" or a.get("action") not in ("dy.designated_commission", "dy.channel_goods"):
            continue
        if not all(a.get(k) for k in ("creator_platform_id", "item_id", "title_prefix" if a["action"] == "dy.channel_goods" else "commission_rate")):
            continue
        groups.setdefault(a["creator_platform_id"], {}).setdefault(a["item_id"], []).append(it)
    for uid, products in groups.items():
        all_items = [it for group in products.values() for it in group]
        terms, rows, risks = [], [], []
        for group in products.values():
            group.sort(key=lambda i: _action(i)["action"] != "dy.designated_commission")
            term = " + ".join(_terms(it) for it in group)
            terms.append(term)
            ids = ",".join(str(it["n"]) for it in group)
            row = f"[{ids}] {short_product(group[0])}"
            for it in group:
                a = _action(it)
                if a["action"] == "dy.channel_goods":
                    row += "｜" + _prices(it)
                    if any(str(s.get("stock")) == "0" for s in (it.get("run") or {}).get("skus", [])):
                        risks.append(f"第{it['n']}项有零库存")
                else:
                    rate = float(str(a["commission_rate"]).rstrip("%"))
                    if rate > 25:
                        risks.append(f"第{it['n']}项超标准佣金")
                    for preview in re.findall(r"(?:固定佣金|fixed commission)\s*([0-9]+(?:\.[0-9]+)?)%", " ".join(it["lines"])):
                        if float(preview) != rate:
                            risks.append(f"第{it['n']}项平台预览 {preview}% 与申请不一致")
                for line in it["lines"] + it["payload"].get("warnings", []):
                    if re.search(r"⚠|锁价冲突|低于锁价(?!款)|缺货|特批|价格异常|不一致|设置写得不对|风险|零库存", line.replace("不低于锁价", "")):
                        risks.append(f"第{it['n']}项 " + line.strip())
            rows.append(row)
        common = len(set(terms)) == 1
        title = f"抖音 {len(products)} 款 · …{str(uid)[-4:]}" + (" · " + terms[0] if common else "")
        out = [title, *(row if common else row + "｜" + term for row, term in zip(rows, terms))]
        if risks:
            out.append("⚠️ " + "；".join(dict.fromkeys(risks)))
        for it in all_items:
            rendered[it["n"]] = []
        if len(groups) > 1:
            out[0] = subject_of(all_items) + " · " + out[0]
        rendered[min(it["n"] for it in all_items)] = [without_paths(plain(safe(x, [uid]))) for x in out]
    return rendered
