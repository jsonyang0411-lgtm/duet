"""用 Pillow 实际写出的战报和字形范围检查长卡裁切与排版。"""
import pytest
from PIL import Image, ImageColor, ImageDraw

from tools.live_ops import render_card as card


@pytest.fixture
def layout(monkeypatch):
    labels = {}
    boxes = []
    text = ImageDraw.ImageDraw.text
    box = card._Canvas.box

    def capture_text(draw, xy, value, **kwargs):
        labels[value] = draw.textbbox(xy, value, font=kwargs["font"], anchor=kwargs["anchor"])
        return text(draw, xy, value, **kwargs)

    def capture_box(canvas, top, height, *args, **kwargs):
        boxes.append((top, top + height))
        return box(canvas, top, height, *args, **kwargs)

    monkeypatch.setattr(ImageDraw.ImageDraw, "text", capture_text)
    monkeypatch.setattr(card._Canvas, "box", capture_box)
    return labels, boxes


def test_tall_group_snapshot_keeps_footer_and_last_row(tmp_path, layout):
    labels, _ = layout
    rows = [{"name": f"样例任务{i}"} for i in range(card.MAX_GROUP_ROWS)]
    snapshot = {
        "snapshot_at": "2026-12-25T13:14:15+08:00",
        "plan": {"scene": "overall", "budget": 1000, "overall_cost": 10},
        "heat_tasks": rows[:1],
        "heat_groups": {name: {"running": rows, "cost": 10} for name in ("叠投", "搜索")},
        "videos": [{"cost": 1}] * card.MAX_VIDEO_ROWS,
        "alerts": [{"cost": 10, "orders": 0}],
        "problems": ["字段缺失"],
    }
    out = tmp_path / "tall.png"
    card.render(snapshot, out)
    with Image.open(out) as image:
        assert image.width == card.WIDTH
        assert image.getpixel((0, image.height - 1)) == ImageColor.getrgb(card.BG)
        footer = labels["数据时间 2026-12-25 13:14:15"]
        assert footer[3] < image.height
        assert all(lo < hi for lo, hi in image.crop(footer).getextrema())
        last = next(bounds for text, bounds in labels.items() if text.endswith(rows[-1]["name"]))
        assert last[3] < footer[1]
        assert all(lo < hi for lo, hi in image.crop(last).getextrema())


def test_overflow_notes_keep_their_own_row_inside_table(tmp_path, layout):
    labels, boxes = layout
    snapshot = {
        "heat_groups": {"叠投": {"running": [{}] * (card.MAX_GROUP_ROWS + 2), "inactive_summary": {"count": 4}}},
        "videos": [{}] * (card.MAX_VIDEO_ROWS + 3),
    }
    card.render(snapshot, tmp_path / "notes.png")
    videos = labels["另有 3 条低消耗素材未展开"]
    running = labels["另有 2 条在跑任务未展开"]
    inactive = next(bounds for text, bounds in labels.items() if text.startswith("已暂停/已结束 4 条"))
    assert running[3] < inactive[1]
    assert any(top < running[1] and inactive[3] < bottom for top, bottom in boxes)
    assert any(top < videos[1] and videos[3] < bottom for top, bottom in boxes)
