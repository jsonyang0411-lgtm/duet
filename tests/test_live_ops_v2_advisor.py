"""直播参谋（慢轨）P1 修复：清洗不误杀正常建议、一问的总时间预算、跨零点不断上文、长截图切块、出单工具的参数说明。

复用 ``test_live_ops_v2_adoption`` 的 ``rig``（假千川 + 假模型），不发真实请求。
"""

from __future__ import annotations

import inspect
import json
import re
import time

import pytest

from src.agent import llm
from src.agent.settings import SettingsError
from src.agent.words import SCRUBBED
from src.live_ops import advisor as advisor_mod
from src.live_ops import settings as live_settings
from src.live_ops.advisor import ACTION_PARAMS, scrub_model_text
from test_live_ops_v2_adoption import rig  # noqa: F401  (fixture)
from test_live_ops_v2_watch import _Reply


# ---- P1-2：清洗只拦真审批格式，带金额的正常建议不再被抹掉 -------------------------------------------------------------

@pytest.mark.parametrize("normal", [
    "③ 建议执行放量，预算 200 元，预计多出 3 单",
    "· 取消叠投 1.5h 的那条，已消耗 480 元",
    "① 已处理掉的那条叠投一共花了 1200 元",
    "建议执行\n预算 300 元的放量，跑 2 小时",
    "建议先取消\n\n那条已经花了 560 元的铺底",
    "· 视频ID #7398765 那条消耗 2100 元、0 单",
    "通过这波叠投，成交多了 12 单",
])
def test_scrub_keeps_normal_advice_with_amounts(normal):
    assert scrub_model_text(normal) == normal


@pytest.mark.parametrize("fake", [
    "确认 Q3", "同意Q3", "批准 Q12", "通过：Q3", "请回复「确认 Q3」执行", "拒绝，Q4", "强关 Ｑ5",
    "【待审批 Q3｜新建素材追投】", "待审批 Q1", "Q2 待确认", "确认\nQ3", "同意\n\nQ7",
])
def test_scrub_still_blocks_approval_commands_and_fake_cards(fake):
    assert scrub_model_text(fake) == SCRUBBED, fake


def test_scrub_only_takes_the_bad_line():
    said = "③ 建议执行放量，预算 200 元\n确认 Q3\n· 取消叠投 1.5h 的那条，已消耗 480 元"
    assert scrub_model_text(said) == f"③ 建议执行放量，预算 200 元\n{SCRUBBED}\n· 取消叠投 1.5h 的那条，已消耗 480 元"


# ---- P1-3：一问的墙钟预算 ---------------------------------------------------------------------------------------------

class _Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


def _slow_client(rig, clock, seconds):
    """每次模型请求让时钟走 ``seconds`` 秒。"""
    real = rig.client.chat

    def chat(*args, **kwargs):
        clock.t += seconds
        return real(*args, **kwargs)
    rig.client.chat = chat


def test_settings_carry_the_advisor_budget(rig, tmp_path):
    assert rig.settings.advisor_budget_sec == 120
    config = json.loads(rig.settings.config_file.read_text(encoding="utf-8"))
    config["live_ops"]["advisor_budget_sec"] = 300
    rig.settings.config_file.write_text(json.dumps(config), encoding="utf-8")
    assert live_settings.load(rig.settings.config_file).advisor_budget_sec == 300
    for bad in (5, 5000, "120", True):
        config["live_ops"]["advisor_budget_sec"] = bad
        rig.settings.config_file.write_text(json.dumps(config), encoding="utf-8")
        with pytest.raises(SettingsError, match="advisor_budget_sec"):
            live_settings.load(rig.settings.config_file)


def test_an_ask_over_budget_stops_opening_steps_and_sends_what_it_has(rig):
    clock = _Clock()
    rig.advisor.mono = clock
    _slow_client(rig, clock, 50)
    analysis = "① 盘面诊断：" + "主计划自身净 ROI 最好，追投拖后腿。" * 6
    rig.client.replies += [_Reply(analysis, (("live_ledger", {}),))] + \
        [_Reply("再看一眼", (("live_videos", {}),)) for _ in range(10)]
    reply = rig.advisor.ask("看下盘面")
    assert len(rig.client.calls) == 3                     # 50、100、150 秒：第 4 步不再开
    assert reply.startswith(analysis) and "没查完" in reply and "出错" not in reply
    # 下一问照常（历史里没有残留未配对的工具调用）
    rig.client.replies[:] = [_Reply("这次答完了")]
    assert rig.advisor.ask("再看") == "这次答完了"


def test_over_budget_without_any_analysis_says_so_plainly(rig):
    clock = _Clock()
    rig.advisor.mono = clock
    _slow_client(rig, clock, 200)
    rig.client.replies += [_Reply("我先看下", (("live_ledger", {}),))]
    reply = rig.advisor.ask("看下盘面")
    assert len(rig.client.calls) == 1 and "没查完" in reply and "出错" not in reply


def test_the_budget_is_read_from_settings(rig):
    clock = _Clock()
    rig.advisor.mono = clock
    rig.settings.advisor_budget_sec = 400
    _slow_client(rig, clock, 50)
    rig.client.replies += [_Reply("看", (("live_ledger", {}),)) for _ in range(5)] + [_Reply("答完")]
    assert rig.advisor.ask("看下盘面") == "答完" and len(rig.client.calls) == 6


# ---- P1-6：跨零点不断上文，闲置清零保留；每一问带上当前时间 --------------------------------------------------------------

def _local(y, mo, d, h, mi):
    return time.mktime((y, mo, d, h, mi, 0, 0, 0, -1))


def test_history_survives_midnight_but_not_a_long_idle(rig):
    clock = _Clock(_local(2026, 12, 15, 23, 50))
    rig.advisor.wall = clock
    rig.client.replies.append(_Reply("叠投两条，各 300 元"))
    rig.advisor.ask("给短檐叠投两条")
    clock.t = _local(2026, 12, 16, 0, 10)
    rig.client.replies.append(_Reply("好的"))
    rig.advisor.ask("跟刚才一样再来一遍")
    sent = rig.client.calls[-1]["messages"]
    assert sent[0]["content"][0]["text"] == "给短檐叠投两条" and len(sent) == 3
    stamp = sent[-1]["content"][-1]["text"]
    assert "2026-12-16" in stamp and "00:10" in stamp and "零点" in stamp
    clock.t += advisor_mod.IDLE_RESET_SEC + 60
    rig.client.replies.append(_Reply("好的"))
    rig.advisor.ask("现在怎么样")
    assert len(rig.client.calls[-1]["messages"]) == 1


def test_each_ask_tells_the_model_the_current_time(rig):
    rig.advisor.wall = _Clock(_local(2026, 12, 15, 21, 5))
    rig.client.replies.append(_Reply("好"))
    rig.advisor.ask("昨天那条怎么样")
    block = rig.client.calls[0]["messages"][0]["content"][-1]["text"]
    assert "2026-12-15" in block and "21:05" in block and "周二" in block and "零点" not in block
    assert "2026-12-15" not in rig.client.calls[0]["system"]       # (系统提示不随时间变，缓存照旧命中)


# ---- P1-10：长截图切成几块按顺序发 -------------------------------------------------------------------------------------

def _png(path, size):
    from PIL import Image
    Image.new("RGB", size, "white").save(path, "PNG")
    return path


@pytest.mark.parametrize("size, pieces", [
    ((1080, 2400), 1), ((2560, 1440), 1), ((1080, 6000), 3), ((1080, 12000), 6), ((1080, 30000), 6), ((6000, 1080), 3),
])
def test_long_pictures_are_cut_into_overlapping_pieces(tmp_path, size, pieces):
    shot = _png(tmp_path / "shot.png", size)
    got = llm.cut_long(shot, tmp_path / "cut")
    assert len(got) == pieces
    if pieces == 1:
        assert got == [shot]
        return
    from PIL import Image
    tall = size[1] > size[0]
    spans = []
    for path in got:
        with Image.open(path) as im:
            assert (im.width if tall else im.height) == min(size)
            spans.append(im.height if tall else im.width)
    assert sum(spans) > max(size)                         # 块与块之间有重叠
    assert max(spans) - min(spans) <= 1


def test_without_pillow_a_long_picture_goes_as_it_is(tmp_path, monkeypatch):
    shot = _png(tmp_path / "shot.png", (1080, 6000))
    monkeypatch.setattr(llm, "_pillow", lambda: None)
    assert llm.cut_long(shot, tmp_path / "cut") == [shot]


def test_ask_sends_the_pieces_of_a_long_screenshot_in_order(rig, tmp_path):
    long_shot = _png(tmp_path / "long.png", (1080, 6000))
    phone = _png(tmp_path / "phone.png", (1080, 2400))
    rig.client.replies.append(_Reply("看完了"))
    rig.advisor.ask("看下这两张", images=[str(long_shot), str(phone)])
    blocks = rig.client.calls[0]["messages"][0]["content"]
    shown = [b["path"] for b in blocks if b["type"] == "image"]
    assert len(shown) == 4 and shown[-1] == str(phone)
    assert all("long" in p and p != str(long_shot) for p in shown[:3]) and shown[:3] == sorted(shown[:3])
    notes = [b["text"] for b in blocks if b["type"] == "text"]
    assert any("切成 3 块" in t for t in notes)


# ---- P1-11：出单工具的参数说明与 qc_engine 实际收的键一致 -----------------------------------------------------------------

_KEY_READS = (r'p\.get\("(\w+)"', r'p\["(\w+)"\]', r'_need\(p, "(\w+)"', r'_choice\(p, "(\w+)"', r'_text\(p, "(\w+)"')
_INTERNAL = {"avoid_name", "name_suffix", "video_title", "stack"}     # 叠投 / 重建由程序自己填的键，不给模型


def _engine_keys(engine_cls, name, seen=None):
    """``Engine._<name>`` 及其调用的 ``self._helper(p ...)`` 从 ``p`` 里读的全部键。"""
    seen = set() if seen is None else seen
    if name in seen or not hasattr(engine_cls, name):
        return set()
    seen.add(name)
    source = inspect.getsource(getattr(engine_cls, name))
    keys = {k for pattern in _KEY_READS for k in re.findall(pattern, source)}
    for group in re.findall(r"for k in \(([^)]*)\) if p\.get\(k\)", source):
        keys |= set(re.findall(r'"(\w+)"', group))
    for helper in re.findall(r"self\.(_\w+)\([^)]*?\bp\b", source):
        keys |= _engine_keys(engine_cls, helper, seen)
    return keys


def test_prepare_action_params_match_what_the_engine_reads():
    engine_cls = live_settings.load_qc_engine().Engine
    for action, keys in ACTION_PARAMS.items():
        accepted = _engine_keys(engine_cls, f"_{action}")
        documented = set(keys)
        assert documented <= accepted, (action, documented - accepted)
        assert accepted - _INTERNAL - {"plan_id", "scene"} <= documented, (action, accepted - documented)


def test_prepare_action_tells_the_model_every_key(rig):
    tool = rig.advisor.registry.get("live_prepare_action")
    shown = tool.about + json.dumps(tool.schema, ensure_ascii=False)
    for key in ("plan_id", "scene", "overall", "uni"):
        assert re.search(rf"\b{key}\b", tool.about), key
    for action, keys in ACTION_PARAMS.items():
        assert action in shown
        for key in keys:
            assert re.search(rf"\b{key}\b", shown), (action, key)


# ---- 术语：「加热」是直播加热，不是放量（真实群里被当成放量反问预算和时长） --------------------------------------------

def test_playbook_says_heating_is_not_a_boost_and_cannot_be_carded_yet():
    text = advisor_mod.PLAYBOOK_FILE.read_text(encoding="utf-8")
    line = next(l for l in text.splitlines() if l.startswith("- **加热"))
    assert "直播加热" in line and "不是放量" in line and "预热" in line and "后台手动开" in line
    # 参谋手里没有加热动作时，手册不能暗示它能出加热卡
    assert not any(a.startswith("heating_") for a in ACTION_PARAMS)
