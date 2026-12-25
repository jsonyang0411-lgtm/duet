"""微信口语修正。用临时账本和假千川，审批只核对提案，不提交。"""
import pytest

from src.live_ops.commands import RequestError, request_kind
from src.live_ops.context import rebuild_changes, spoken
from test_live_ops_engine import VIDEO
from test_live_ops_speech import action, arguments, ask, fast, rebuild, rig, room_tasks, stack


@pytest.mark.parametrize("veto", [
    "别给画面", "别给直播间画面补投", "画面别给", "画面别再给我选这个", "别再给我选这个画面",
    "别再给我选这个直播间画面", "不要给画面补投", "不要给这个直播间画面补投", "画面不要给我补投",
    "别把画面加投", "别把直播间画面补投", "不是画面", "不该投画面", "取消画面", "不要把画面放量",
    "把画面取消", "直播间画面不该加投",
])
def test_veto_blocks_both_fast_and_advisor_even_when_model_chooses_live(rig, veto):
    assert request_kind(veto) == "analysis"
    assert fast(rig, f"放量 100 2 {veto}") is None
    request = veto + "，放量100-1 150-2"
    assert request_kind(request) == "analysis" and spoken(request)[1]
    ask(rig, request, action("heat_start", material="live", budget=100, duration=1), stack([100, 150], [1, 2], "画面"))
    assert not rig.store.pending() and not rig.fake.executed()


@pytest.mark.parametrize("request_text", [
    "别投画面，给素材123456放量100-1", "不要给这个画面补投，给视频 123456 放量100元-1小时",
    "别把画面加投，给素材123456放量100-1", "不是画面，给视频 123456 补投100-1",
])
def test_single_positive_target_is_explicit(request_text):
    assert request_kind(request_text) == "heat_start"
    assert spoken(request_text)[:2] == ([(100, 1)], "")


@pytest.mark.parametrize("amounts", ["100-1", "100-1 150-2"])
@pytest.mark.parametrize("video", [VIDEO, VIDEO.translate(str.maketrans("0123456789", "０１２３４５６７８９"))])
def test_mixed_command_can_only_preview_the_specified_material(rig, amounts, video):
    request = f"别投画面，给素材{video}放量{amounts}"
    assert fast(rig, request) is None
    ask(rig, request, action("heat_start", material="live", budget=100, duration=1))
    rows = rig.store.pending()
    assert len(rows) == len(amounts.split())
    for card, pair in zip(rows, amounts.split()):
        args = arguments(rig, card["plan_id"])
        assert args["--videos"] == VIDEO and args["--material"] == "video"
        assert [args["--budget"], args["--duration"]] == pair.split("-")
    assert not rig.fake.executed()


@pytest.mark.parametrize("suffix", ["", "，别出卡", "，先分析", "，再给画面补一条", "，可以吗？"])
def test_mixed_command_does_not_default_to_live_when_video_absent_or_uncertain(rig, suffix):
    request = "别投画面，给素材123456放量100-1" + suffix
    ask(rig, request, stack([100], [1], "画面"))
    assert not rig.store.pending() and not rig.fake.executed()


@pytest.mark.parametrize("command, expected", [
    ("2小时那条改成300元", {"budget": 300}),
    ("2小时的那条改成300块钱", {"budget": 300}),
    ("2h那条改成预算300块", {"budget": 300}),
    ("200元那条改成3小时", {"duration": 3}),
    ("预算200块改成300元", {"budget": 300}),
    ("出价从54元改到56元，预算300元", {"bid": 56, "budget": 300}),
    ("预算200元改为300元，2小时改成3h", {"budget": 300, "duration": 3}),
    ("时长从2小时调到3，出价54元", {"duration": 3, "bid": 54}),
])
def test_rebuild_only_picks_the_requested_changes(command, expected):
    assert rebuild_changes("重建 #1 " + command, {}) == expected


@pytest.mark.parametrize("command", [
    "时长改成300块", "预算200或300元", "200或300元", "2小时改成300块", "2小时改成300块钱", "2h改成300元", "2块改成3小时", "预算200元，300块",
    "预算200，300元", "200元，预算300块", "预算200元改成300元，400元", "200块，300元",
])
def test_ambiguous_money_or_cross_unit_changes_do_not_generate_any_card(rig, command):
    request = "重建 #1 " + command
    with pytest.raises(RequestError):
        rebuild_changes(request, {})
    room_tasks(rig)
    assert fast(rig, request) is None
    ask(rig, request, rebuild("#1"))
    assert not rig.store.pending() and not rig.fake.executed()


def test_rebuild_keeps_live_duration_when_only_budget_is_changed(rig):
    room_tasks(rig)
    request = "重建 #1 2小时那条改成300元"
    assert fast(rig, request) is None
    ask(rig, request, rebuild("#1", budget=300))
    assert [r["action"] for r in rig.store.pending()] == ["heat_stop", "heat_start"]
    args = arguments(rig, "Q2")
    assert args["--duration"] == "3" and args["--budget"] == "300"
    assert not rig.fake.executed()
