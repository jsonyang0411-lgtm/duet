#!/usr/bin/env python3
"""直播战报图：把 ``qc_engine.py snapshot`` 的 JSON 画成一张手机竖屏 PNG（宽 1080，高度随内容）。

只画快照里有的数，读不到的写「—」，不算、不猜。依赖 Pillow 和一款系统自带的中文字体（Windows 微软雅黑 / 黑体，
macOS 冬青黑体 / 华文黑体，Linux Noto / 文泉驿）；都没有就抛 ``RenderError``，由调用方决定怎么办。

命令行：``python -X utf8 render_card.py <snapshot.json> <out.png>``
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any, Optional

WIDTH = 1080
PAD = 48
MAX_TASK_ROWS = 12
LIVE_STATUS = "delivery-ok"

BG, CARD, HEAD = "#F3F4F6", "#FFFFFF", "#111827"
INK, MUTED, LINE = "#111827", "#6B7280", "#E5E7EB"
RED, RED_BG, GREEN, BLUE = "#DC2626", "#FEF2F2", "#16A34A", "#2563EB"

FONTS = {
    "regular": ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/msyh.ttf", "C:/Windows/Fonts/simhei.ttf",
                "/System/Library/Fonts/Hiragino Sans GB.ttc", "/System/Library/Fonts/STHeiti Light.ttc",
                "/System/Library/Fonts/PingFang.ttc",
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
                "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"),
    "bold": ("C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/msyhbd.ttf", "C:/Windows/Fonts/simhei.ttf",
             "/System/Library/Fonts/STHeiti Medium.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
             "/System/Library/Fonts/PingFang.ttc",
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


def num(value: Any, prefix: str = "", suffix: str = "") -> str:
    """最多两位小数、不带多余的 0；读不到的是「—」。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return "—"
    text = f"{float(value):.2f}".rstrip("0").rstrip(".") or "0"
    return f"{prefix}{text}{suffix}"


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
        if self.draw.textlength(text, font=font) <= width:
            return text
        while text and self.draw.textlength(text + "…", font=font) > width:
            text = text[:-1]
        return text + "…"

    def text(self, xy: tuple, text: str, size: int, fill: str = INK, weight: str = "regular", width: float = None,
             anchor: str = "la") -> None:
        font = self.font(size, weight)
        self.draw.text(xy, self.fit(text, font, width) if width else text, font=font, fill=fill, anchor=anchor)

    def box(self, top: int, height: int, fill: str = CARD, left: int = PAD, right: int = WIDTH - PAD) -> None:
        self.draw.rounded_rectangle((left, top, right, top + height), radius=24, fill=fill)


def status_word(text: Any) -> str:
    """和引擎同一个写法：``DeliveryOk`` / ``delivery-ok`` 都是 ``delivery-ok``。"""
    text = "" if text is None else str(text)
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "-", text).lower() if re.fullmatch(r"[A-Za-z0-9_-]+", text) else text


def is_ended(task: dict) -> bool:
    return bool(task["ended"]) if "ended" in task else task.get("short_no") is None


def ordered(tasks: list, alerted: set) -> list:
    """给人看的顺序：命中预警的 > 在投的（调控中 / 已暂停，花得多的在前）> 已结束的（花得多的在前）。"""
    def cost(task: dict) -> float:
        return task["cost"] if isinstance(task.get("cost"), (int, float)) and not isinstance(task["cost"], bool) else 0.0
    return sorted(tasks, key=lambda t: (str(t.get("task_id")) not in alerted, is_ended(t), -cost(t)))


def heat_title(tasks: list) -> str:
    return f"素材追投 在投 {sum(1 for t in tasks if not is_ended(t))} / 总 {len(tasks)}"


def _clock(snapshot: dict) -> str:
    """``2026-12-08T16:15:02+08:00`` → ``12-08 16:15``。"""
    at = str(snapshot.get("snapshot_at") or "")
    return f"{at[5:10]} {at[11:16]}" if len(at) >= 16 else at


def _mode(task: dict) -> str:
    if task.get("mode") == "nobid":
        return "放量"
    if task.get("mode") == "custom":
        return "控成本·净ROI" if task.get("goal") == "net-roi" else "控成本"
    return "追投"


def render(snapshot: dict, out_path) -> str:
    """画图并存到 ``out_path``（PNG），返回这个路径。"""
    plan = snapshot.get("plan") if isinstance(snapshot.get("plan"), dict) else {}
    tasks = [t for t in snapshot.get("heat_tasks") or [] if isinstance(t, dict)]
    alerts = [a for a in snapshot.get("alerts") or [] if isinstance(a, dict)]
    alerted = {str(a.get("task_id")) for a in alerts}
    tasks = ordered(tasks, alerted)
    shown = tasks[:MAX_TASK_ROWS]
    height = 260 + 3 * 200 + 200 + len(shown) * 148 + len(alerts) * 64 + 520       # 画完再按实际高度裁
    c = _Canvas(height)
    inner = WIDTH - 2 * PAD

    # 头部
    c.draw.rectangle((0, 0, WIDTH, 236), fill=HEAD)
    c.text((PAD, 52), "直播投放战报", 56, "#FFFFFF", "bold")
    c.text((WIDTH - PAD, 68), _clock(snapshot), 36, "#D1D5DB", anchor="ra")
    live = status_word(plan.get("status")) == LIVE_STATUS
    pill = "投放中" if live else str(plan.get("status_text") or plan.get("status") or "状态未知")
    pill_font = c.font(30, "bold")
    pill_width = int(c.draw.textlength(c.fit(pill, pill_font, 300), font=pill_font)) + 40
    c.draw.rounded_rectangle((WIDTH - PAD - pill_width, 148, WIDTH - PAD, 204), radius=28,
                             fill=GREEN if live else "#4B5563")
    c.text((WIDTH - PAD - pill_width / 2, 176), pill, 30, "#FFFFFF", "bold", width=300, anchor="mm")
    c.text((PAD, 154), str(plan.get("name") or plan.get("id") or "直播大计划"), 36, "#E5E7EB",
           width=inner - pill_width - 24)
    y = 236 + 32

    # 六个大数
    cost, budget = plan.get("overall_cost"), plan.get("budget")
    tiles = [("整体消耗", num(cost, "¥"), INK), ("成交", num(plan.get("overall_orders"), suffix=" 单"), INK),
             ("净 ROI", num(plan.get("overall_net_roi")), BLUE), ("支付 ROI", num(plan.get("overall_pay_roi")), INK),
             ("ROI 目标", num(plan.get("roi_goal")), INK), ("日预算", num(budget, "¥"), INK)]
    gap, tile_height = 24, 176
    tile_width = (inner - gap) // 2
    for i, (label, value, color) in enumerate(tiles):
        left = PAD + (i % 2) * (tile_width + gap)
        top = y + (i // 2) * (tile_height + gap)
        c.box(top, tile_height, left=left, right=left + tile_width)
        c.text((left + 32, top + 28), label, 30, MUTED)
        c.text((left + 32, top + 76), value, 64, color, "bold", width=tile_width - 64)
    y += 3 * (tile_height + gap) + 8
    if isinstance(cost, (int, float)) and isinstance(budget, (int, float)) and budget > 0:
        used = max(0.0, min(1.0, cost / budget))
        c.text((PAD, y), f"预算已用 {used * 100:.0f}%", 30, MUTED)
        c.draw.rounded_rectangle((PAD + 260, y + 10, WIDTH - PAD, y + 30), radius=10, fill=LINE)
        if used > 0:
            c.draw.rounded_rectangle((PAD + 260, y + 10, PAD + 260 + max(20, int((inner - 260) * used)), y + 30),
                                     radius=10, fill=RED if used >= 0.9 else BLUE)
        y += 64

    # 预警
    if alerts:
        c.text((PAD, y), f"预警 {len(alerts)} 条", 40, RED, "bold")
        y += 64
        c.box(y, len(alerts) * 64 + 24, RED_BG)
        for i, alert in enumerate(alerts):
            c.text((PAD + 28, y + 18 + i * 64), "! " + str(alert.get("summary") or alert.get("rule") or ""), 32, RED,
                   width=inner - 56)                      # （引擎把金额和单数写在前面：超宽只截掉末尾的任务名）
        y += len(alerts) * 64 + 24 + 32

    # 素材追投
    c.text((PAD, y), heat_title(tasks), 40, INK, "bold")
    y += 64
    if not tasks:
        c.box(y, 96)
        c.text((PAD + 32, y + 28), "现在没有追投任务", 32, MUTED)
        y += 96 + 20
    for task in shown:
        warn = str(task.get("task_id")) in alerted
        c.box(y, 128)
        if warn:
            c.draw.rounded_rectangle((PAD, y, PAD + 12, y + 128), radius=6, fill=RED)
        number = f"#{task['short_no']}" if task.get("short_no") is not None else "已结束"
        c.text((PAD + 36, y + 22), number, 36, RED if warn else MUTED if is_ended(task) else BLUE, "bold")
        c.text((PAD + 150, y + 22), str(task.get("video_label") or task.get("task_id") or ""), 36, INK, width=440)
        c.text((PAD + 150, y + 76), f"{_mode(task)}｜预算 {num(task.get('budget'), '¥')}｜{task.get('status') or '—'}",
               28, MUTED, width=440)
        right = WIDTH - PAD - 32
        c.text((right, y + 22), f"{num(task.get('cost'), '¥')} / {num(task.get('orders'), suffix=' 单')}", 36,
               RED if warn else INK, "bold", anchor="ra")
        c.text((right, y + 76), f"净ROI {num(task.get('net_roi'))}", 28, MUTED, anchor="ra")
        y += 128 + 20
    if len(tasks) > len(shown):
        hidden = tasks[len(shown):]
        c.text((PAD, y), f"还有 {len(hidden)} 条没列出（在投 {sum(1 for t in hidden if not is_ended(t))} 条）", 28, MUTED)
        y += 52

    # 其他投放（只数没结束的）、读不全的地方
    others = [f"{label} {sum(1 for r in snapshot.get(key) or [] if not (isinstance(r, dict) and r.get('ended')))}" for key, label in
              (("boost_tasks", "一键起量"), ("search_boost_tasks", "搜索抢首屏"), ("heating_plans", "直播加热"))]
    y += 12
    c.text((PAD, y), "｜".join(others), 30, MUTED, width=inner)
    y += 52
    if snapshot.get("problems"):
        c.text((PAD, y), f"有 {len(snapshot['problems'])} 项数据没读到，以千川页面为准", 28, RED, width=inner)
        y += 48
    c.text((PAD, y), f"数据时间 {str(snapshot.get('snapshot_at') or '')[:19].replace('T', ' ')}", 26, "#9CA3AF")
    y += 26 + PAD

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
