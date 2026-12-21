"""Validate a bounded JST sample scan. --mine filters *after* company pagination."""
from __future__ import annotations


class Pages:
    def __init__(self, timestamp, error, *, mine=False):
        self.timestamp, self.error, self.mine = timestamp, error, mine
        self.total = self.oldest = None
        self.seen = 0
        self.numbers = set()
        self.repair = False

    def add(self, data, cutoff=None):
        rows, total, more = data.get("rows"), data.get("total"), data.get("hasNext")
        if (not isinstance(rows, list) or type(more) is not bool or type(total) is not int or total < 1
                or data.get("error") or data.get("partial") or data.get("truncated") or data.get("complete") is False):
            raise self.error("聚水潭寄样单分页字段缺失或不完整")
        if self.total is not None and total != self.total:
            raise self.error(f"聚水潭寄样单总数从 {self.total} 变为 {total}，请核对列表变动")
        self.total = total
        size = len(rows)
        if self.mine:
            m = data.get("mine")
            if (not isinstance(m, dict) or any(type(m.get(k)) is not int for k in ("kept", "others", "unknownOwner"))
                    or m["kept"] != size or m["unknownOwner"] or m["others"] < 0):
                raise self.error("聚水潭寄样单归属不完整")
            size += m["others"]
        elif data.get("mine") is not None:
            raise self.error("公司寄样列表被子账号过滤，不能查重")
        if not size:
            raise self.error(f"聚水潭寄样单出现空页，只核对了 {self.seen}/{total} 张")
        for row in rows:
            number = row.get("orderNo") if isinstance(row, dict) else None
            if not isinstance(number, str) or not number.strip() or number != number.strip():
                raise self.error("聚水潭寄样单号缺失或无效")
            if number in self.numbers:
                raise self.error("聚水潭寄样单号重复，无法核实翻页结果")
            self.numbers.add(number)
            applied = self.timestamp(row.get("applyTime"))
            if applied is None or (self.oldest is not None and applied > self.oldest):
                raise self.error("聚水潭寄样申请时间缺失或未按时间倒序，无法核实查重范围")
            self.oldest = applied
        self.seen += size
        if self.seen > total or (self.seen == total and more):
            raise self.error("聚水潭寄样单累计已达总数但仍有多余记录或下一页")
        if self.seen == total:
            return True
        # Once a false end marker is seen, even a page older than the cutoff cannot clear it.
        self.repair |= not more
        return not self.repair and cutoff is not None and self.oldest < cutoff
