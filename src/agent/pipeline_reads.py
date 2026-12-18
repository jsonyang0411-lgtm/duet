"""Read-only evidence for P17. Missing, incomplete and ambiguous reads never count as zero."""
from __future__ import annotations

import json
import math
import re
import secrets
from pathlib import Path

from tools.claude_relay import sample_site

from .base import Ctx
from .inventory import StockCLI
from .tools import platform_tools, site_tools


def require(ok):
    if not ok:
        raise ValueError("未能唯一核实")


class Reads:
    def __init__(self, settings):
        self.settings = settings

    def _read(self, cli, verb, *flags):
        require((cli, verb) in {("jst", "mine"), ("jst", "returns"), ("xhs", "stock")})
        env = platform_tools.Env(self.settings)
        cfg, p = env.cfg, env.platforms
        argv = [cfg["node"], p.CLI_FILES[cli], verb, *flags]
        if cli == "jst":
            require(cfg.get("jst_expect_uid"))
            argv.append("--expect-uid=" + cfg["jst_expect_uid"])
        with env.lock(0, cli):
            run = p.run_cli(argv, cfg["dirs"][cli], timeout=cfg["preview_timeout_sec"], env=env.generic.read_env(cfg))
        require(run.exit_code == 0 and not run.error and not run.stopped)
        data = p.parse_json(run.stdout)
        require(isinstance(data, dict))
        return data

    def returns(self):
        data = self._read("jst", "returns")
        rows = data["rows"]
        require(isinstance(rows, list) and len(rows) == data["total"])
        parse = platform_tools.Env(self.settings).platforms.jst_time
        return [(str(r["platformNo"]), parse(r["applyTime"])) for r in rows if r.get("platformNo")]

    def sales(self, row):
        account, platform = row["account"], row["platform"].upper()
        data = self._read("jst", "mine", "--platform=" + platform, "--no=" + account)
        require(data["platform"] == platform and not data.get("hasNext") and data.get("total", 1) == 1
                and len(data["rows"]) == 1)
        found = data["rows"][0]
        require(found["platformNo"].casefold() == account.casefold())
        sales = found["coop30d"]
        require(all(type(sales[k]) in (int, float) and math.isfinite(sales[k]) and sales[k] >= 0
                    for k in ("netAmount", "orders", "commission", "amount")))
        require(type(sales["orders"]) is int)
        return sales

    def threshold(self, platform):
        return site_tools._number(site_tools._rules(self.settings, platform)["coop_a_min"],
                                  site_tools.DEFAULT_RULES[platform]["coop_a_min"])

    def check(self, row, uid):
        wanted = json.loads(row["selected_codes"])
        if not wanted:
            return ["缺选款编码，核对本场货盘"]
        mapping = sample_site.load_map(self.settings.home)
        items = {code: (mapping.get(row["platform"] + ":" + code) or
                        (mapping.get(code) if row["platform"] == "dy" else None) or {}).get("item_id") for code in wanted}
        issues = []
        try:
            if row["platform"] == "dy":
                if not uid:
                    issues.append("缺已核实的抖音主 UID，核对渠道和库存")
                else:
                    cli = StockCLI(self.settings, "dy")
                    with cli.lock(0):
                        links = cli.dy_links(creator=uid)
                    for code in wanted:
                        matches = [(c["productId"], s["sale"]) for c in links.values() for s in c["skus"]
                                   if s.get("code") == code and (not items[code] or c["productId"] == items[code])]
                        if not matches:
                            issues.append(f"{code} 无在售渠道，查下架或漏绑")
                        elif len(matches) != 1:
                            issues.append(f"{code} 多条渠道，核对本场链接")
                        else:
                            items[code], qty = matches[0]
                            if qty < self.settings.pipeline["min_stock"]:
                                issues.append(f"{code} 可售 {qty}，查补货并提调库审批")
            else:
                issues.extend(self._xhs(row["account"], items))
        except Exception:
            issues.append("平台数据未读全，复查登录、链接与库存")
        if not all(items.values()):
            issues.append("商品映射不全，核对选款目录")
        missing = set(filter(None, items.values())) - set(json.loads(row["cards"]))
        if missing:
            issues.append(f"{len(missing)} 款未核实手卡送达，核对后补发")
        return issues

    def _xhs(self, account, items):
        ctx = Ctx(self.settings, "p17-" + secrets.token_hex(8), Path(self.settings.workspace), turn=1)

        def read(view, **args):
            result = platform_tools._read(ctx, {"view": "xhs." + view, "args": args})
            require(not result.error)
            data = json.loads(result.text)
            require(not data.get("cut"))
            return data

        found = read("find_buyer", who=account)
        require(found["matches"] == 1 and len(found["buyers"]) == 1)
        plans = read("plans", buyer_id=found["buyers"][0]["user_id"])
        require(plans["complete"] is True)
        active = [p for p in plans["her_plans"] if p["status"] == 2]
        issues = []
        if len(active) != 1:
            issues.append("核对推广中的定向计划和口令" if active else "无推广中计划，核对排期、建计划和口令")
        else:
            plan = read("plan", group_id=active[0]["group_id"])
            require(plan["group"]["groupId"] == active[0]["group_id"] and plan["group"]["status"] == 2)
            if plan["group"].get("hasInviteCode") is not True:
                issues.append("口令未核实，查计划口令")
            missing = set(filter(None, items.values())) - {p["item_id"] for p in plan["items"]}
            if missing:
                issues.append(f"定向计划缺 {len(missing)} 款，核对后加款")
        require(all(re.fullmatch(r"[\w.-]+", k) for k in items))
        stock = self._read("xhs", "stock", "--code=" + ",".join(items))
        require(stock["complete"] is True)
        for code, pid in items.items():
            rows = [s for s in stock["skus"] if s.get("erpCode") == code and s.get("itemId") == pid]
            if len(rows) != 1 or rows[0].get("buyable") is not True:
                issues.append(f"{code} 未核实在售，查商品和库存")
                continue
            counts = [s["stock"] for s in rows[0]["baseStockInfos"]]
            require(counts and all(type(n) is int and n >= 0 for n in counts))
            if sum(counts) < self.settings.pipeline["min_stock"]:
                issues.append(f"{code} 库存不足，核对补货")
        return issues
