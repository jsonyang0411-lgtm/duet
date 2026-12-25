#!/usr/bin/env python3
"""直播三表战报图（v2）：把 ``qc_engine.py snapshot`` 的 JSON 画成一张 1080px 宽手机竖屏 PNG（高度随内容）。

结构：顶部状态栏 + 日预算进度条 + 6 宫格总览 → 表 1 · 口径拆解表（含较上轮增量）→ 表 2 · 大计划素材明细表 →
表 3 · 分组追投明细表（红色预警置顶，金额与 0 单在前不截断；叠投 / 放量·画面 / 铺底 / 控本 / 搜索五组，
在跑逐条列，已暂停 / 已结束合并小计）。

只画快照里有的数，读不到的写「—」，不算、不猜；兼容旧版没有三表字段的快照 JSON。
依赖 Pillow 和系统自带中文字体（Windows 微软雅黑 / 黑体，macOS 苹方 / 冬青黑体 / 华文黑体，Linux Noto / 文泉驿）；
都没有就抛 ``RenderError``，由调用方决定怎么办。

命令行：``python -X utf8 render_card.py <snapshot.json> <out.png>``
"""

from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path
from typing import Any, Optional

WIDTH = 1080
PAD = 48
MAX_GROUP_ROWS = 30
MAX_VIDEO_ROWS = 15
LIVE_STATUS = "delivery-ok"
HEAT_GROUPS = ("叠投", "放量·画面", "铺底", "控本", "搜索", "放量·素材未知")

BG, CARD, HEAD, SUBHEAD = "#F3F4F6", "#FFFFFF", "#111827", "#F9FAFB"
INK, MUTED, LINE = "#111827", "#6B7280", "#E5E7EB"
RED, RED_BG, GREEN, BLUE, AMBER = "#DC2626", "#FEF2F2", "#16A34A", "#2563EB", "#D97706"

FONTS = {
    "regular": ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/msyh.ttf", "C:/Windows/Fonts/simhei.ttf",
                "/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
                "/System/Library/Fonts/STHeiti Light.ttc",
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
                "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"),
    "bold": ("C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/msyhbd.ttf", "C:/Windows/Fonts/simhei.ttf",
             "/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/STHeiti Medium.ttc",
             "/System/Library/Fonts/Hiragino Sans GB.ttc",
             "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
             "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"),
}


class RenderError(Exception):
    pass


def font_file(weight: str = "regular") -> Optional[str]:
    """这台机器上能用的中文字体文件（没有是 None）。"""
    for path in FONTS[weight]:
        if Path(path).is_file():
            return path
    return None


def _finite(value: Any) -> bool:
    return type(value) in (int, float) and math.isfinite(value)


def num(value: Any, prefix: str = "", suffix: str = "") -> str:
    """最多两位小数、不带多余的 0；读不到的是「—」。"""
    if not _finite(value):
        return "—"
    text = f"{float(value):.2f}".rstrip("0").rstrip(".") or "0"
    return f"{prefix}{text}{suffix}"


def signed(value: Any, prefix: str = "", suffix: str = "") -> str:
    """增量：正数带 ``+``，读不到是空串（不占表格宽度）。"""
    if not _finite(value):
        return ""
    sign = "+" if value > 0 else ("-" if value < 0 else "")
    return f" ({sign}{num(abs(value), prefix, suffix)})"


def pct(value: Any) -> str:
    if not _finite(value):
        return "—"
    return f"{value:.1f}%"


class _Canvas:
    def __init__(self, height: int):
        try:
            from PIL import Image, ImageDraw, ImageFont
        except ImportError as e:
            raise RenderError(f"没装 Pillow（{e}）")
        regular, bold = font_file("regular"), font_file("bold")
        if not regular:
            raise RenderError("这台机器上找不到中文字体")
        self._font_module, self._files, self._fonts = ImageFont, {"regular": regular, "bold": bold or regular}, {}
        self.image = Image.new("RGB", (WIDTH, height), BG)
        self.draw = ImageDraw.Draw(self.image)

    def font(self, size: int, weight: str = "regular"):
        key = (size, weight)
        if key not in self._fonts:
            self._fonts[key] = self._font_module.truetype(self._files[weight], size)
        return self._fonts[key]

    def fit(self, text: str, font, width: float) -> str:
        """超宽就截断加省略号。"""
        text = str(text)
        if self.draw.textlength(text, font=font) <= width:
            return text
        while text and self.draw.textlength(text + "…", font=font) > width:
            text = text[:-1]
        return text + "…"

    def fit_name(self, name: str, font, width: float) -> str:
        """任务名超宽时截中间、留尾巴：`放量-报童7…-100-2h`。

        能区分各条的是尾部「预算-时长(-序号)」，所以先去掉没信息量的 `-MMDD` 日期段，
        再按像素宽度截头部，尾部从第一个纯数字段起整段保留；没有数字段就退回普通截断。
        """
        name = str(name)
        if self.draw.textlength(name, font=font) <= width:
            return name
        # 前面已有带数字的参数段（时长 2h、预算 100、出价51）才认末尾的 -MMDD 是日期，「控本-爵士-1000」这类不动
        if re.search(r"-[^-]*\d[^-]*-(?:[^-]+-)*(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:-\d+)?$", name):
            name = re.sub(r"-(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?=-\d+$|$)", "", name)
        if self.draw.textlength(name, font=font) <= width:
            return name
        # 表 3 按组分了标题，开头的类型词（放量 / 叠投…）是重复信息，让位给商品名
        name = re.sub(r"^(?:放量|叠投|加叠|铺底|控本)-(?=.)", "", name)
        if self.draw.textlength(name, font=font) <= width:
            return name
        parts = name.split("-")
        cut = next((i for i, p in enumerate(parts) if i > 0 and re.fullmatch(r"\d+(?:\.\d+)?", p)), None)
        if cut is None and len(parts) > 2 and re.search(r"\d", parts[-1]):   # 控本「…-出价51」：留最后一个带数字的段
            cut = len(parts) - 1
        if cut is None:
            return self.fit(name, font, width)
        head, tail = "-".join(parts[:cut]), "-" + "-".join(parts[cut:])
        while head and self.draw.textlength(head + "…" + tail, font=font) > width:
            head = head[:-1]
        head = head.rstrip("-")
        if not head:
            return self.fit(name, font, width)
        return head + "…" + tail

    def text(self, xy: tuple, text: str, size: int, fill: str = INK, weight: str = "regular", width: float = None,
             anchor: str = "la") -> None:
        font = self.font(size, weight)
        self.draw.text(xy, self.fit(text, font, width) if width else text, font=font, fill=fill, anchor=anchor)

    def box(self, top: int, height: int, fill: str = CARD, left: int = PAD, right: int = WIDTH - PAD) -> None:
        self.draw.rounded_rectangle((left, top, right, top + height), radius=24, fill=fill)

    def section_title(self, y: int, title: str, subtitle: str = "") -> int:
        self.text((PAD, y), title, 38, INK, "bold")
        if subtitle:
            self.text((WIDTH - PAD, y + 8), subtitle, 26, MUTED, anchor="ra")
        return y + 58


def status_word(text: Any) -> str:
    """和引擎同一个写法：``DeliveryOk`` / ``delivery-ok`` 都是 ``delivery-ok``。"""
    text = "" if text is None else str(text)
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "-", text).lower() if re.fullmatch(r"[A-Za-z0-9_-]+", text) else text


def is_ended(task: dict) -> bool:
    return bool(task["ended"]) if "ended" in task else task.get("short_no") is None


def is_running(task: dict) -> bool:
    if is_ended(task):
        return False
    status = f"{task.get('status') or ''} {task.get('status_text') or ''}".casefold()
    return "paused" not in status and "暂停" not in status


def heat_title(tasks: list) -> str:
    return f"素材追投 在投 {sum(1 for t in tasks if is_running(t))} / 总 {len(tasks)}"


def _clock(snapshot: dict) -> str:
    """``2026-12-08T16:15:02+08:00`` → ``12-08 16:15``。"""
    at = str(snapshot.get("snapshot_at") or "")
    return f"{at[5:10]} {at[11:16]}" if len(at) >= 16 else at


def _mode(task: dict) -> str:
    if task.get("mode") == "nobid":
        return "放量"
    if task.get("mode") == "custom":
        return "控本·净ROI" if task.get("goal") == "net-roi" else "控本"
    return "追投"


def _group_of(task: dict) -> str:
    if task.get("group") in HEAT_GROUPS:
        return task["group"]
    name = f"{task.get('name') or ''} {task.get('video_label') or ''}"
    if "搜索" in name or "首屏" in name:
        return "搜索"
    if "铺底" in name:
        return "铺底"
    if task.get("mode") == "custom":
        return "控本"
    if task.get("materials_complete") is False:
        return "放量·素材未知"
    if task.get("mode") == "nobid" and any(w in name for w in ("画面", "直投")):
        return "放量·画面"
    return "叠投"


def _groups(snapshot: dict, tasks: list) -> dict:
    """优先用引擎算好的 ``heat_groups``；旧快照没有时按 ``heat_tasks`` 现归组。"""
    given = snapshot.get("heat_groups")
    if isinstance(given, dict) and any(isinstance(given.get(g), dict) for g in HEAT_GROUPS):
        return given
    buckets = {g: {"running": [], "inactive_summary": None, "cost": None, "orders": None, "net_roi": None} for g in HEAT_GROUPS}
    for task in tasks:
        group = buckets[_group_of(task)]
        group["count"] = group.get("count", 0) + 1
        if is_running(task):
            group["running"].append(task)
        else:
            group["inactive_summary"] = {"count": group["count"] - len(group["running"])}
    return buckets


def _table_header(c: _Canvas, y: int, cols: list, left: int = PAD + 24) -> int:
    """``cols`` 为 ``[(标题, 相对 x 偏移, 宽度, 对齐)]``；返回表体起始 y。"""
    c.draw.rounded_rectangle((PAD, y, WIDTH - PAD, y + 48), radius=12, fill=SUBHEAD)
    for title, dx, width, align in cols:
        x = left + dx if align == "la" else left + dx + width
        c.text((x, y + 24), title, 24, MUTED, "bold", width=width, anchor="lm" if align == "la" else "rm")
    return y + 48


def _render_overview(c: _Canvas, snapshot: dict, plan: dict, y: int) -> int:
    inner = WIDTH - 2 * PAD
    cost, budget = plan.get("overall_cost"), plan.get("budget")
    tiles = [("整体消耗", num(cost, "¥"), INK), ("成交", num(plan.get("overall_orders"), suffix=" 单"), INK),
             ("净 ROI", num(plan.get("overall_net_roi")), BLUE), ("支付 ROI", num(plan.get("overall_pay_roi")), INK),
             ("ROI 目标", num(plan.get("roi_goal")), INK), ("日预算", num(budget, "¥"), INK)]
    if plan.get("scene") == "overall":          # 乘方：ROI 目标对照的是综合营销 ROI，不是净 ROI
        tiles.insert(4, ("综合营销 ROI", num(plan.get("marketing_roi")), BLUE))
        tiles.insert(6, ("综合成本", num(plan.get("marketing_cost"), "¥"), INK))
    gap, tile_height = 24, 156
    tile_width = (inner - gap) // 2
    for i, (label, value, color) in enumerate(tiles):
        left = PAD + (i % 2) * (tile_width + gap)
        top = y + (i // 2) * (tile_height + gap)
        c.box(top, tile_height, left=left, right=left + tile_width)
        c.text((left + 32, top + 24), label, 28, MUTED)
        c.text((left + 32, top + 68), value, 60, color, "bold", width=tile_width - 64)
    y += ((len(tiles) + 1) // 2) * (tile_height + gap) + 4
    if _finite(cost) and _finite(budget) and budget > 0:
        used = max(0.0, min(1.0, cost / budget))
        c.text((PAD, y), f"日预算已用 {used * 100:.0f}%", 28, MUTED)
        c.draw.rounded_rectangle((PAD + 280, y + 10, WIDTH - PAD, y + 30), radius=10, fill=LINE)
        if used > 0:
            c.draw.rounded_rectangle((PAD + 280, y + 10, PAD + 280 + max(20, int((inner - 280) * used)), y + 30),
                                     radius=10, fill=RED if used >= 0.9 else BLUE)
        y += 62
    return y


def _render_table1(c: _Canvas, snapshot: dict, plan: dict, groups: dict, y: int) -> int:
    inner = WIDTH - 2 * PAD
    deltas = snapshot.get("deltas") if isinstance(snapshot.get("deltas"), dict) else {}
    group_deltas = deltas.get("group_cost_deltas") if isinstance(deltas.get("group_cost_deltas"), dict) else {}
    basic = plan.get("basic") if isinstance(plan.get("basic"), dict) else {}
    boost = snapshot.get("boost_summary") if isinstance(snapshot.get("boost_summary"), dict) else {}
    y = c.section_title(y, "表 1 · 口径拆解", f"较上轮 {str(deltas.get('prev_snapshot_at') or '—')[11:16]}")
    cols = [("口径", 0, 220, "la"), ("消耗（增量）", 230, 330, "la"), ("成交", 570, 150, "la"), ("净 ROI", 740, 200, "ra")]
    share = basic.get("basic_cost_share")
    basic_label = f"主计划（{pct(share * 100)}）" if _finite(share) else "主计划自己"
    rows = [
        ("总达成", plan.get("overall_cost"), deltas.get("overall_cost_delta"),
         plan.get("overall_orders"), deltas.get("overall_orders_delta"), plan.get("overall_net_roi"), True),
        (basic_label, basic.get("basic_cost"), deltas.get("basic_cost_delta"),
         basic.get("basic_orders"), None, basic.get("basic_net_roi"), False),
    ]
    for name in ("叠投", "铺底", "控本"):
        g = groups.get(name) or {}
        rows.append((name, g.get("cost"), group_deltas.get(name), g.get("orders"), None, g.get("net_roi"), False))
    rows.append(("一键起量", boost.get("cost"), group_deltas.get("一键起量"),
                 boost.get("orders"), None, boost.get("net_roi"), False))
    # 放量·画面与搜索若单独有消耗，在表 1 也如实补一行，不并错组
    for name in ("放量·画面", "搜索", "放量·素材未知"):
        g = groups.get(name) or {}
        if g.get("cost") or g.get("orders"):
            rows.append((name, g.get("cost"), group_deltas.get(name), g.get("orders"), None, g.get("net_roi"), False))
    box_height = 56 + len(rows) * 56 + 16
    c.box(y, box_height)
    ty = _table_header(c, y + 8, cols)
    for label, cost, dcost, orders, dorders, net_roi, strong in rows:
        weight = "bold" if strong else "regular"
        c.text((PAD + 24, ty + 28), label, 26, INK, weight, width=230, anchor="lm")
        cost_text = num(cost, "¥")
        delta_text = signed(dcost, "¥")
        c.text((PAD + 24 + 230, ty + 28), cost_text, 26, INK, weight, anchor="lm")
        if delta_text:
            c.text((PAD + 24 + 230 + c.draw.textlength(cost_text, font=c.font(26, weight)) + 6, ty + 28),
                   delta_text, 22, BLUE if dcost > 0 else GREEN, anchor="lm")
        c.text((PAD + 24 + 570, ty + 28), num(orders, suffix=" 单") + signed(dorders), 26, INK, weight, width=170, anchor="lm")
        c.text((PAD + 24 + 740 + 200, ty + 28), num(net_roi), 26, BLUE if strong else INK, weight, anchor="rm")
        ty += 56
    return y + box_height + 28


def _render_table2(c: _Canvas, snapshot: dict, y: int) -> int:
    videos = [v for v in (snapshot.get("videos") or []) if isinstance(v, dict)]
    videos.sort(key=lambda v: -v["cost"] if _finite(v.get("cost")) else math.inf)
    shown = videos[:MAX_VIDEO_ROWS]
    count = f"共 {len(videos)} 条素材" if snapshot.get("videos") is not None else "未读到"
    y = c.section_title(y, "表 2 · 大计划素材明细", count)
    if not shown:
        c.box(y, 88)
        c.text((PAD + 32, y + 44), "没有读到素材数据", 28, MUTED, anchor="lm")
        return y + 112
    cols = [("素材", 0, 250, "la"), ("消耗", 260, 120, "la"), ("展现", 388, 110, "la"),
            ("CPM", 506, 90, "la"), ("CTR", 604, 80, "la"), ("成交", 692, 80, "la"), ("净ROI", 780, 160, "ra")]
    height = 56 + len(shown) * 52 + (48 if len(videos) > len(shown) else 0) + 16
    c.box(y, height)
    ty = _table_header(c, y + 8, cols)
    for i, video in enumerate(shown):
        if i % 2 == 1:
            c.draw.rectangle((PAD + 8, ty, WIDTH - PAD - 8, ty + 52), fill="#FAFAFA")
        title = video.get("title") or video.get("name") or video.get("material_id") or "—"
        c.text((PAD + 24, ty + 26), str(title), 25, INK, width=250, anchor="lm")
        values = [num(video.get("cost"), "¥"), num(video.get("impressions")),
                  num(video.get("cpm")), pct(video.get("ctr")) if video.get("ctr") is not None else "—",
                  num(video.get("orders")), num(video.get("net_roi"))]
        for (_, dx, width, align), value in zip(cols[1:], values):
            x = PAD + 24 + dx if align == "la" else PAD + 24 + dx + width
            c.text((x, ty + 26), value, 25, INK, width=width, anchor="lm" if align == "la" else "rm")
        ty += 52
    if len(videos) > len(shown):
        c.text((PAD + 24, ty + 24), f"另有 {len(videos) - len(shown)} 条低消耗素材未展开", 24, MUTED, anchor="lm")
    return y + height + 28


def _group_blocks(groups: dict):
    """画布与各组共用实际展示行数，未展开提示和小计各自占一行。"""
    for group_name in HEAT_GROUPS:
        group = groups.get(group_name) or {}
        if group_name == "搜索" and group.get("running") is None:
            continue
        if group_name == "放量·素材未知" and not (group.get("count") or group.get("running")):
            continue
        running = [t for t in (group.get("running") or []) if isinstance(t, dict)]
        inactive = group.get("inactive_summary") if isinstance(group.get("inactive_summary"), dict) else None
        shown = running[:MAX_GROUP_ROWS]
        hidden = len(running) - len(shown)
        height = 52 + 48 + max(1, len(shown)) * 68 + 16
        if hidden:
            height += 48
        if inactive is not None:
            height += 48
        yield group_name, shown, hidden, inactive, height


def _render_table3(c: _Canvas, blocks: list, tasks: list, alerts: list, y: int) -> int:
    y = c.section_title(y, "表 3 · 分组追投明细", heat_title(tasks))
    if alerts:
        # 预警置顶：金额与「0单」紧跟编号放在最前，绝不截断头部
        c.box(y, 48 + len(alerts) * 52 + 16, RED_BG)
        c.text((PAD + 24, y + 28), f"止损预警 {len(alerts)} 条（金额 / 0 单置顶）", 28, RED, "bold", anchor="lm")
        ay = y + 48
        for alert in alerts:
            number = f"#{alert['short_no']}" if alert.get("short_no") is not None else "#?"
            head = f"{number} 已花 {num(alert.get('cost'), '¥')} · {num(alert.get('orders'), suffix=' 单')}"
            tail = str(alert.get("summary") or "")
            if "｜" in tail:
                tail = tail.split("｜", 1)[1]
            c.text((PAD + 24, ay + 26), head, 28, RED, "bold", anchor="lm")
            tail = c.fit_name(tail, c.font(26), WIDTH - 2 * PAD - 444)
            c.text((PAD + 420, ay + 26), tail, 26, RED, width=WIDTH - 2 * PAD - 444, anchor="lm")
            ay += 52
        y += 48 + len(alerts) * 52 + 16 + 20

    for group_name, shown, hidden, inactive, height in blocks:
        c.box(y, height)
        c.draw.rounded_rectangle((PAD, y, WIDTH - PAD, y + 52), radius=20, fill=SUBHEAD)
        c.text((PAD + 24, y + 26), f"▍{group_name}（在跑 {len(shown) + hidden}）", 28, INK, "bold", anchor="lm")
        cols = [("编号 · 任务", 0, 280, "la"), ("消耗", 290, 120, "la"), ("剩余/预算", 430, 180, "la"),
                ("成交", 625, 80, "la"), ("净ROI", 715, 90, "la"), ("到期/状态", 808, 140, "ra")]
        ty = _table_header(c, y + 52, cols)
        if not shown:
            c.text((PAD + 24, ty + 32), "当前没有在跑的追投", 26, MUTED, anchor="lm")
            ty += 64
        for task in shown:
            warn = bool(task.get("warning"))
            if warn:
                c.draw.rectangle((PAD, ty, WIDTH - PAD, ty + 68), fill=RED_BG)
                c.draw.rectangle((PAD, ty, PAD + 10, ty + 68), fill=RED)
            short = task.get("short_id") or (f"#{task['short_no']}" if task.get("short_no") is not None else "·")
            label = str(task.get("name") or task.get("video_label") or task.get("task_id") or "")
            name_font = c.font(25, "bold" if warn else "regular")
            prefix = f"{short} "
            label = c.fit_name(label, name_font, 280 - c.draw.textlength(prefix, font=name_font))
            c.text((PAD + 24, ty + 34), prefix + label, 25, RED if warn else INK, "bold" if warn else "regular",
                   width=280, anchor="lm")
            cost = num(task.get("cost"), "¥")
            c.text((PAD + 24 + 290, ty + 34), cost, 26, RED if warn else INK, "bold", anchor="lm")
            remaining = task.get("remaining")
            budget = task.get("budget")
            budget_text = f"{num(remaining, '¥')} / {num(budget, '¥')}" if remaining is not None else num(budget, "¥")
            c.text((PAD + 24 + 430, ty + 34), budget_text, 24, MUTED, width=185, anchor="lm")
            c.text((PAD + 24 + 625, ty + 34), num(task.get("orders"), suffix=" 单"), 25,
                   RED if warn else INK, "bold" if warn else "regular", width=85, anchor="lm")
            c.text((PAD + 24 + 715, ty + 34), num(task.get("net_roi")), 25, INK, width=90, anchor="lm")
            end_text = str(task.get("end_time") or task.get("status") or "—")
            if len(end_text) >= 16 and end_text[4] == "-":
                end_text = end_text[5:16]
            c.text((PAD + 24 + 808 + 140, ty + 34), end_text, 23, MUTED, width=140, anchor="rm")
            ty += 68
        if hidden:
            c.text((PAD + 24, ty + 24), f"另有 {hidden} 条在跑任务未展开", 24, MUTED, anchor="lm")
            ty += 48
        if inactive is not None:
            c.draw.line((PAD + 24, ty, WIDTH - PAD - 24, ty), fill=LINE, width=2)
            c.text((PAD + 24, ty + 24),
                   f"已暂停/已结束 {inactive.get('count', 0)} 条｜合计 {num(inactive.get('cost'), '¥')} · "
                   f"{num(inactive.get('orders'), suffix=' 单')} · 净ROI {num(inactive.get('net_roi'))}",
                   24, MUTED, width=WIDTH - 2 * PAD - 48, anchor="lm")
        y += height + 20
    return y


def render(snapshot: dict, out_path) -> str:
    """画图并存到 ``out_path``（PNG），返回这个路径。"""
    plan = snapshot.get("plan") if isinstance(snapshot.get("plan"), dict) else {}
    tasks = [t for t in snapshot.get("heat_tasks") or [] if isinstance(t, dict)]
    alerts = [a for a in snapshot.get("alerts") or [] if isinstance(a, dict)]
    groups = _groups(snapshot, tasks)
    blocks = list(_group_blocks(groups))
    # 固定区域按八宫格、九行拆解和完整页脚预留。分组可独立于 heat_tasks，不能用后者估高。
    height = 2400 + (MAX_VIDEO_ROWS + len(alerts)) * 52 + sum(h + 20 for _, _, _, _, h in blocks)
    c = _Canvas(height)
    inner = WIDTH - 2 * PAD

    # 顶部状态栏
    c.draw.rectangle((0, 0, WIDTH, 220), fill=HEAD)
    c.text((PAD, 44), "直播投放三表战报", 52, "#FFFFFF", "bold")
    c.text((WIDTH - PAD, 58), _clock(snapshot), 34, "#D1D5DB", anchor="ra")
    live = status_word(plan.get("status")) == LIVE_STATUS
    raw_status = status_word(plan.get("status"))
    pill = ("投放中" if live else "未开播" if raw_status == "live-room-off" else
            str(plan.get("status_text") or plan.get("status") or "状态未知"))
    pill_font = c.font(28, "bold")
    pill_width = int(c.draw.textlength(c.fit(pill, pill_font, 260), font=pill_font)) + 40
    pill_color = GREEN if live else "#4B5563"
    c.draw.rounded_rectangle((WIDTH - PAD - pill_width, 132, WIDTH - PAD, 186), radius=27, fill=pill_color)
    c.text((WIDTH - PAD - pill_width / 2, 159), pill, 28, "#FFFFFF", "bold", width=260, anchor="mm")
    c.text((PAD, 138), str(plan.get("name") or plan.get("id") or "直播大计划"), 34, "#E5E7EB",
           width=inner - pill_width - 24)

    y = _render_overview(c, snapshot, plan, 244)
    y = _render_table1(c, snapshot, plan, groups, y + 16) + 12
    y = _render_table2(c, snapshot, y + 12) + 12
    y = _render_table3(c, blocks, tasks, alerts, y + 12) + 12

    # 其他投放（只数没结束的）、读不全的地方
    others = []
    for key, label in (("boost_tasks", "一键起量"), ("search_boost_tasks", "搜索抢首屏"), ("heating_plans", "直播加热")):
        rows = snapshot.get(key)
        known = isinstance(rows, list) and all(isinstance(r, dict) and type(r.get("ended")) is bool for r in rows)
        count = sum(not r["ended"] for r in rows) if known else "未读到"
        others.append(f"{label} {count}")
    c.text((PAD, y), "｜".join(others), 28, MUTED, width=inner)
    y += 48
    if snapshot.get("problems"):
        c.text((PAD, y), f"有 {len(snapshot['problems'])} 项数据没读到，以千川页面为准", 26, RED, width=inner)
        y += 44
    c.text((PAD, y), f"数据时间 {str(snapshot.get('snapshot_at') or '')[:19].replace('T', ' ')}", 24, "#9CA3AF")
    y += 24 + PAD

    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    c.image.crop((0, 0, WIDTH, max(y, WIDTH + 1))).save(out, "PNG", optimize=True)
    return str(out)


def main(argv: list = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 2:
        print("用法：render_card.py <snapshot.json> <out.png>", file=sys.stderr)
        return 2
    try:
        print(render(json.loads(Path(argv[0]).read_text(encoding="utf-8")), argv[1]))
    except (OSError, ValueError, RenderError) as e:
        print(f"没画成：{e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
