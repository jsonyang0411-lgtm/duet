"""LiveOps v2 独立直播守护门（src/live_ops/）离线测试。

全部离线：千川命令行用 ``FakeQc`` / ``RealQc``，微信机器人用 ``FakeRelay``，模型用 ``FakeClient``；
不发任何真实网络请求，不写真实账号、wxid 或密钥。
"""

from __future__ import annotations

import copy
import json
import os
import re
import stat
import threading
import time
from datetime import timedelta
from pathlib import Path

import pytest

from src.agent.llm import ModelError
from src.agent.wechat import RelayError
from src.agent.words import SCRUBBED
from src.live_ops import commands, settings as live_settings
from src.live_ops.advisor import Advisor, TOOL_NAMES, sanitize_error, scrub_model_text
from src.live_ops.store import LiveStore
from src.live_ops.watch import ACK_BUSY, ACK_TEXT, LiveWatch, handle_fast_command_is_known, split_text
from test_live_ops_engine import APPROVER, CUSTOM, HOST, LIMITS, NOBID, PLAN, Clock, FakeQc, RealQc, _real_task

GROUP_REF = "a1b2c3d4e5f6"
OTHER_REF = "0f1e2d3c4b5a"
ADMIN_REF = "f" * 12


class FloatClock:
    def __init__(self, start=1_800_000_000.0):
        self.t = start

    def __call__(self):
        return self.t


class FakeClient:
    def __init__(self):
        self.replies = []
        self.calls = []

    def chat(self, system, messages, tools, **kwargs):
        self.calls.append({"system": system, "messages": json.loads(json.dumps(messages)), "tools": list(tools), **kwargs})
        item = self.replies.pop(0) if self.replies else _Reply("好的，我看一下。")
        if isinstance(item, BaseException):
            raise item
        return item


class _Reply:
    def __init__(self, text, tool_calls=()):
        self.text = text
        self.tool_calls = [{"id": f"c{i}", "name": n, "args": a} for i, (n, a) in enumerate(tool_calls)]
        self.message = {"role": "assistant", "content": [{"type": "text", "text": text}] + [
            {"type": "tool_use", "id": c["id"], "name": c["name"], "args": c["args"]} for c in self.tool_calls]}
        self.usage, self.stop = {"in": 1, "out": 1}, "tools" if tool_calls else "end"


class FakeRelay:
    def __init__(self):
        self.features = ["chat_peek:1", "agent_send:1", "agent_events:1"]
        self.groups = [{"ref": GROUP_REF, "name": "直播投放专群", "kind": "group"}]
        self.lines = []
        self.event_batches = []
        self.now = 1_800_000_000.0
        self.next_event_id = 100
        self.sent = []
        self.uploads = []
        self.image_bytes = b"\x89PNG\r\n\x1a\nfake-image"

    def health(self):
        return {"features": list(self.features), "agent": {"admin_ref": ADMIN_REF}}

    def chats(self, q="", limit=20):
        return [g for g in self.groups if not q or q in g["name"]]

    def resolve(self, ref):
        return next((g for g in self.groups if g["ref"] == ref), {"ref": ref, "name": "直播投放专群", "kind": "group"})

    def events(self, after, wait=0.0, limit=100):
        if self.event_batches:
            return self.event_batches.pop(0)
        return {"events": [], "last": after, "first": after + 1, "now": self.now}

    def chat(self, ref, last=30, before=None):
        return {"chat": self.resolve(ref), "lines": list(self.lines)}

    def image(self, ref, line_id):
        return self.image_bytes, "image/png", "original"

    def upload(self, path, sha256=None):
        self.uploads.append(str(path))
        return f"up-{Path(path).name}"

    def deliver(self, send_id, ref, text, files, wait_sec, uploads=None):
        self.sent.append((ref, text, list(uploads or [])))
        return "sent", ""

    def send(self, send_id, ref, text=None, uploads=(), ttl_sec=600):
        self.sent.append((ref, text, list(uploads)))
        return "sent"

    def sent(self, send_id):
        return {"status": "sent", "error": ""}


@pytest.fixture
def rig(tmp_path, monkeypatch):
    home = tmp_path / "home"
    (home / "agent").mkdir(parents=True)
    key = home / "deepseek.key"
    key.write_text("sk-test-only-not-real\n", encoding="utf-8")
    workspace = tmp_path / "live-ops-workspace"
    config = {
        "relay_url": "http://127.0.0.1:8790", "token": "invented-token",
        "platforms": {"dy": str(tmp_path / "douyin-engineering"), "node_bin": "/custom/node"},
        "agent": {"provider": {"protocol": "openai", "base_url": "https://api.deepseek.com",
                               "model": "deepseek-flash", "key_file": str(key)}},
        "live_ops": {"workspace": str(workspace), "chat_name": "直播投放专群"},
    }
    (home / "config.json").write_text(json.dumps(config), encoding="utf-8")
    (home / "agent" / "watch.json").write_text(json.dumps(
        {"marks": {GROUP_REF: {"scope": "ignore", "scope_at": 1_800_000_000.0, "why": "测试忽略"}}}), encoding="utf-8")
    workspace.mkdir()
    (workspace / "limits.json").write_text(json.dumps(LIMITS), encoding="utf-8")
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(home))
    settings = live_settings.load(home / "config.json")
    fake = RealQc()
    clock = Clock()
    engine = __import__("src.live_ops.settings", fromlist=["load_qc_engine"]).load_qc_engine().Engine(
        workspace, LIMITS, fake, now=clock, hostname=lambda: HOST)
    store = LiveStore(workspace, now=lambda: clock().timestamp())
    relay = FakeRelay()
    client = FakeClient()
    wall = FloatClock()
    watch = LiveWatch(settings, engine, store, relay=relay, client=client, clock=wall, mono=wall,
                      start_advisor=True, start_background=False)
    watch.start()
    yield type("Rig", (), {"settings": settings, "engine": engine, "store": store, "fake": fake,
                           "clock": clock, "wall": wall, "relay": relay, "client": client, "watch": watch,
                           "home": home, "config": config, "tmp_path": tmp_path})
    watch.stop()
    store.close()


@pytest.fixture
def private_file(monkeypatch):
    """Windows 的 st_mode 不表达 POSIX 权限，所有平台都核对实际创建文件时请求的模式。"""
    created = {}
    original = os.open

    def record(path, flags, mode=0o777, **kwargs):
        fd = original(path, flags, mode, **kwargs)
        if flags & os.O_CREAT:
            created.setdefault(Path(path), set()).add(mode)
        return fd

    monkeypatch.setattr(os, "open", record)

    def verify(path):
        source = path.with_name(path.name + ".tmp") if path.suffix == ".json" else path
        assert path.is_file() and created.get(source) == {0o600}
        if os.name != "nt":
            assert stat.S_IMODE(path.stat().st_mode) & 0o077 == 0

    return verify


def say(rig, text, line_id="m1", kind="text", who="other", extra=None, at=None, created=None):
    line = {"id": line_id, "who": who, "kind": kind, "text": text,
            "at": int(at if at is not None else rig.wall()), "has_image": kind == "image"}
    if extra:
        line.update(extra)
    rig.relay.lines.append(line)
    rig.relay.next_event_id += 1
    event = {"id": rig.relay.next_event_id, "ref": GROUP_REF, "who": who, "kind": "group",
             "at": line["at"], "n": 1, "created": rig.wall() if created is None else created}
    if extra and extra.get("_late"):
        event["late"] = True
    rig.relay.event_batches.append({"events": [event], "last": event["id"], "now": rig.wall()})


def wait_for(predicate, timeout=2.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.01)
    return predicate()


def flush_advisor(rig, timeout=2.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        answered = [t for _, t, _ in rig.relay.sent if t not in (ACK_TEXT, ACK_BUSY)]
        if rig.watch._tasks.empty() and not rig.watch._asking and answered:
            return
        rig.watch.step(0.0)
        time.sleep(0.01)


# ---- 配置与 --check --------------------------------------------------------------------------------------------------

def test_check_all_green_and_node_bin_fallback(rig, capsys):
    lines, problems, ref = live_settings.check(rig.settings, relay=rig.relay, runner=rig.fake, hostname=lambda: HOST)
    assert problems == [] and ref == GROUP_REF
    assert rig.settings.node_bin == "/custom/node" and rig.settings.dy_dir.name == "douyin-engineering"
    assert rig.settings.provider["model"] == "deepseek-flash" and rig.settings.dashboard_max_age_sec == 150
    assert any("达人 watch.json 已忽略直播群：✅" in x for x in lines)
    assert live_settings.watch_ignores(rig.settings, GROUP_REF)


def test_check_warns_when_watch_json_not_ignoring_and_duplicate_names(rig):
    (rig.home / "agent" / "watch.json").write_text(json.dumps({"marks": {}}), encoding="utf-8")
    lines, problems, _ = live_settings.check(rig.settings, relay=rig.relay)
    assert any("未将「直播投放专群」标为 ignore" in p for p in problems)
    rig.relay.groups.append({"ref": OTHER_REF, "name": "直播投放专群", "kind": "group"})
    _, problems, ref = live_settings.check(rig.settings, relay=rig.relay)
    assert ref == "" and any("不止一个" in p for p in problems)


def test_settings_provider_override_and_unknown_key_rejected(rig):
    rig.config["live_ops"]["provider"] = {"protocol": "bad", "base_url": "https://api.example.com", "model": "m"}
    cfg = rig.home / "config.json"
    cfg.write_text(json.dumps(rig.config), encoding="utf-8")
    with pytest.raises(live_settings.SettingsError, match="live_ops.provider.protocol"):
        live_settings.load(cfg)
    rig.config["live_ops"] = {"workspace": str(rig.settings.workspace), "chat_name": "直播投放专群", "bonus": 1}
    cfg.write_text(json.dumps(rig.config), encoding="utf-8")
    with pytest.raises(live_settings.SettingsError, match="bonus"):
        live_settings.load(cfg)


# ---- 快轨口令与叠投 / 重建 --------------------------------------------------------------------------------------------

def test_fast_commands_with_and_without_prefix(rig):
    cases = [
        ("帮助", "直播快轨口令"), ("投 帮助", "直播快轨口令"),
        ("体检", "千川体检"), ("投 体检", "千川体检"),
        ("查数", "直播快报"), ("投 查数 实时", "直播快报"),
        ("状态", "待审批"),
        ("放量 100 1.5 短檐", "【待审批 Q1"), ("投 放量 100 1.5 短檐", "【待审批 Q2"),
        ("控本 200 4.5 短檐", "【待审批 Q3"),
        ("起量 200 2", "【待审批 Q4"),
        ("关 #1", "【待审批 Q5"), ("暂停 #1", "【待审批 Q6"), ("开启 #1", "【待审批 Q7"),
        ("加预算 #2 100", "【待审批 Q8"), ("改预算 #2 300", "【待审批 Q9"),
        ("改ROI 19.5", "【待审批 Q10"),
    ]
    for text, expected in cases:
        res = commands.handle_fast_command(rig.engine, rig.store, text)
        assert res is not None and expected in res.text, text
    assert rig.fake.executed() == []


def test_stack_plans_and_six_item_cap(rig):
    res = commands.handle_fast_command(rig.engine, rig.store, "叠投 100 2,2.5,3 短檐")
    assert len(res.plans) == 3 and "确认 Q1-Q3" in res.text
    assert len({p["group_id"] for p in res.plans}) == 1 and res.plans[0]["group_id"]
    with pytest.raises(ValueError, match="最多|1–6"):
        commands.handle_fast_command(rig.engine, rig.store, "叠投 100 1,1.5,2,2.5,3,3.5,4 短檐")


VIDEOS5 = ["74000000001", "74000000002", "74000000003", "74000000004", "74000000005"]


def test_stack_with_videos_list_puts_the_same_videos_on_every_card(rig):
    plans = commands.stack_plans(rig.engine, rig.store, 150, [14, 16, 18], videos=VIDEOS5)
    assert len(plans) == 3
    for plan in plans:                                       # 引擎预览参数：每张卡都挂这同一组视频
        argv = plan["dy_argv_preview"]
        assert argv[argv.index("--videos") + 1] == ",".join(VIDEOS5)
        assert argv[argv.index("--budget") + 1] == "150"
    assert [p["dy_argv_preview"][p["dy_argv_preview"].index("--duration") + 1] for p in plans] == ["14", "16", "18"]
    assert len({p["group_id"] for p in plans}) == 1 and plans[0]["group_id"].startswith("stack-")


def test_stack_needs_exactly_one_of_video_and_videos(rig):
    with pytest.raises(ValueError, match="video.*videos"):
        commands.stack_plans(rig.engine, rig.store, 150, [14, 16], "短檐", videos=VIDEOS5)
    with pytest.raises(ValueError, match="video.*videos"):
        commands.stack_plans(rig.engine, rig.store, 150, [14, 16])
    with pytest.raises(ValueError, match="video.*videos"):
        commands.stack_plans(rig.engine, rig.store, 150, [14, 16], videos=[])
    assert rig.store.pending() == []                         # 报错时一张卡都没出
    both = rig.watch.advisor.registry.call(rig.watch.advisor.ctx, "live_prepare_stack",
                                     {"budget": 150, "durations": [14, 16], "video": "短檐", "videos": VIDEOS5})
    none = rig.watch.advisor.registry.call(rig.watch.advisor.ctx, "live_prepare_stack", {"budget": 150, "durations": [14, 16]})
    assert both.error and none.error and "videos" in both.text and "videos" in none.text
    assert rig.store.pending() == []


def test_advisor_stack_with_videos_sends_one_merged_message(rig):
    rig.client.replies += [
        _Reply("", (("live_prepare_stack", {"budget": 150, "durations": [14, 16, 18], "videos": VIDEOS5}),)),
        _Reply("三条都排好了"),
    ]
    reply = rig.watch.advisor.ask("短檐除了最老那条，其余打包出 3 条放量，预算 150，14、16、18 小时")
    assert "【待审批" not in reply                            # 三张卡不再各自全文进群
    assert reply.startswith("三条都排好了")
    merged = reply.split("\n\n", 1)[1]
    lines = merged.splitlines()
    assert lines[0].startswith("叠投 3 条") and "¥150" in lines[0] and VIDEOS5[0] in lines[0]
    assert re.fullmatch(r"Q1｜时长 14h｜预算 ¥150｜叠投-素材0001-150-14h-\d{4}-[0-9a-f]{12}-1", lines[1])
    assert lines[2].startswith("Q2｜时长 16h｜") and lines[3].startswith("Q3｜时长 18h｜")
    assert lines[-1] == "回复「确认 Q1-Q3」全部执行，也可单张确认；5 分钟有效" and len(lines) == 5
    assert commands.parse_approval("确认 Q1-Q3")["plan_ids"] == ["Q1", "Q2", "Q3"]
    assert [rig.store.get(f"Q{i}")["status"] for i in (1, 2, 3)] == ["pending"] * 3     # 审批单照常各自在库


def test_fast_stack_command_is_one_merged_message_and_single_card_is_untouched(rig):
    res = commands.handle_fast_command(rig.engine, rig.store, "叠投 100 2,2.5,3 短檐")
    assert len(res.plans) == 3 and "【待审批" not in res.text and "回复「确认 Q1-Q3」全部执行" in res.text
    assert res.text.count("\n") == 4 and "Q2｜时长 2.5h｜预算 ¥100｜" in res.text
    single = commands.handle_fast_command(rig.engine, rig.store, "叠投 100 2 短檐")      # 只叠一条：照单张卡原样
    assert single.text == single.plans[0]["card_text"] and "回复「确认 Q4」执行" in single.text
    one = commands.handle_fast_command(rig.engine, rig.store, "放量 100 1.5 短檐")
    assert one.text == one.plans[0]["card_text"]


def test_merged_stack_card_keeps_warning_and_failed_risk_lines():
    def card(no, extra=()):
        return {"plan_id": f"Q{no}", "group_id": "stack-Q5", "card_text": "\n".join([
            f"【待审批 Q{no}｜新建素材追投】", "对象：大计划 1823456789 → 视频 7400000001",
            f"参数：放量｜总预算 ¥150｜时长 {10 + no}h｜名称 叠投-短檐-150-{10 + no}h-1216-{no}",
            "风控：预算 ¥150 ≥ ¥100 ✅", *extra,
            f"回复「确认 Q{no}」执行，回复「拒绝 Q{no}」取消（5分钟有效，语音无效）"])}
    items = [card(5), card(6, ("⚠️ beta 命令：执行后请到千川页面核对一眼",)), card(7),
             {"plan_id": "Q8", "group_id": "", "card_text": "【待审批 Q8｜结束素材追投】\n对象：任务 1"}]
    text = commands.cards_text(items)
    lines = text.splitlines()
    assert lines[1].startswith("Q5｜") and lines[2].startswith("Q6｜")
    assert lines[3] == "⚠️ beta 命令：执行后请到千川页面核对一眼" and lines[4].startswith("Q7｜")   # 警告跟在它那张的下面
    assert "风控：" not in text and text.count("⚠️") == 1
    assert "回复「确认 Q5-Q7」全部执行，也可单张确认；5 分钟有效" in text
    assert text.endswith("【待审批 Q8｜结束素材追投】\n对象：任务 1")          # 非叠投卡原文跟在后面
    bad = card(6, ("风控：本场新增预算 ¥3200 ≤ ¥3000 ❌",))
    assert "风控：本场新增预算 ¥3200 ≤ ¥3000 ❌" in commands.cards_text([card(5), bad, card(7)])
    gap = commands.cards_text([card(5), card(7)])
    assert "确认 Q5 Q7」" in gap and "Q5-Q7" not in gap


def test_rebuild_batch_confirm_aborts_on_41_then_force_close(rig):
    rig.fake.tasks[NOBID]["durationHours"] = 1
    rig.engine.snapshot(fresh=True)
    res = commands.handle_fast_command(rig.engine, rig.store, "重建 #1")
    assert len(res.plans) == 2 and "确认 Q1 Q2" in res.text
    rig.fake.new_order(NOBID, 1)
    reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1-Q2"), APPROVER)
    assert "刚新出单已拦截" in reply and "Q2 已跳过" in reply
    assert rig.store.get("Q1")["status"] == "pending" and rig.store.get("Q2")["status"] == "skipped"
    assert rig.fake.executed() == []
    reply2 = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("强关 Q1"), APPROVER)
    assert "已执行并核实" in reply2 and len(rig.fake.executed()) == 1
    assert "✅ ✅" not in reply2 and "✅✅" not in reply2 and reply2.count("✅") == 1   # 回执自己带 ✅，外层不再加


def test_rebuild_custom_net_roi_parameters(rig, monkeypatch):
    monkeypatch.setitem(rig.engine.limits["runtime"], "allow_beta_execute", True)
    rig.engine.snapshot(fresh=True)
    rig.fake.tasks[CUSTOM]["goal"] = {"externalAction": 169, "deepExternalAction": 576, "code": 576, "name": "净成交ROI"}
    rig.fake.tasks[CUSTOM]["ecpRoi2Goal"] = 4.8
    plans = commands.rebuild_plans(rig.engine, rig.store, f"#{2}")
    start_argv = plans[1]["dy_argv_preview"]
    assert plans[1]["action"] == "heat_start"
    assert start_argv[start_argv.index("--roi") + 1] == "4.8" and start_argv[start_argv.index("--budget") + 1] == "200"


# ---- 显式审批语法、语音与模糊词拦截 ------------------------------------------------------------------------------------

@pytest.mark.parametrize("text,verb,ids", [
    ("确认 Q1", "确认", ["Q1"]), ("执行 Q2。", "执行", ["Q2"]),
    ("确认 Q1-Q3", "确认", ["Q1", "Q2", "Q3"]), ("确认 Q1~Q3", "确认", ["Q1", "Q2", "Q3"]),
    ("确认 Q1到Q3", "确认", ["Q1", "Q2", "Q3"]), ("确认 Q1至3", "确认", ["Q1", "Q2", "Q3"]),
    ("确认 Q1 Q3，Q5、Q2", "确认", ["Q1", "Q2", "Q3", "Q5"]),
    ("确认 Ｑ１－Ｑ２。", "确认", ["Q1", "Q2"]),
    ("强关 Q4", "强关", ["Q4"]), ("拒绝 Q1", "拒绝", ["Q1"]), ("取消 Q1", "取消", ["Q1"]),
])
def test_approval_grammar_valid(text, verb, ids):
    parsed = commands.parse_approval(text)
    assert parsed["verb"] == verb and parsed["plan_ids"] == ids


@pytest.mark.parametrize("text,word", [
    ("确认", "带单号"), ("执行", "带单号"), ("确认 Q6-Q1", "倒序"),
    ("确认 Q1-Q21", "最多处理 20"), ("确认 Q1 Q2 Q3 Q4 Q5 Q6 Q7 Q8 Q9 Q10 Q11 Q12 Q13 Q14 Q15 Q16 Q17 Q18 Q19 Q20 Q21", "最多处理 20"),
    ("确认 Q1; 删除全部", "认不出单号"),
])
def test_approval_grammar_invalid(text, word):
    assert word in commands.parse_approval(text)["error"]


@pytest.mark.parametrize("text", ["好的", "行", "ok", "同意", "1", "确认一下", "执行吧", "确认 Q1\n顺便查数"])
def test_vague_words_never_parse_as_approval(text):
    assert commands.parse_approval(text) is None


def test_voice_and_bare_approval_over_watch(rig):
    say(rig, "[语音]", line_id="v1", kind="voice")
    rig.watch.step(0.0)
    say(rig, "执行", line_id="b1")
    rig.watch.step(0.0)
    say(rig, "确认 Q99", line_id="b2")
    rig.watch.step(0.0)
    texts = [t for _, t, _ in rig.relay.sent]
    assert any("语音不能用于审批" in t for t in texts)
    assert any("后面要带单号" in t for t in texts)
    assert any("不存在" in t for t in texts)
    assert rig.fake.executed() == []


def test_abort_reason_precise_wechat_replies(rig, tmp_path):
    p1 = rig.engine.prepare("heat_stop", {"task": NOBID})
    rig.store.register(p1)
    rig.fake.new_order(NOBID)
    reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1"), APPROVER)
    assert "刚新出单已拦截（0.0 → 1.0 单）" in reply or "0 → 1 单" in reply

    ticks = iter(range(0, 1000, 20))
    p2 = rig.engine.prepare("heat_stop", {"task": NOBID})
    rig.store.register(p2)
    original_clock = rig.engine.clock
    rig.engine.clock = lambda: next(ticks)
    try:
        reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q2"), APPROVER)
    finally:
        rig.engine.clock = original_clock
    assert "重读超时已拦截" in reply and "不是新出单" in reply

    p3 = rig.engine.prepare("heat_stop", {"task": NOBID})
    rig.store.register(p3)
    rig.fake.tasks[NOBID]["status"] = "paused"
    reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q3"), APPROVER)
    assert "任务状态已变为" in reply

    rig.fake.tasks[NOBID]["status"] = "running"
    rig.fake.tasks[NOBID]["metrics"] = {
        "stat_cost_for_roi2_assist": {"value": 26.4}, "total_pay_order_count_for_roi2_assist": {"value": 0}}
    p4 = rig.engine.prepare("heat_stop", {"task": NOBID})
    rig.store.register(p4)
    rig.fake.tasks[NOBID]["metrics"] = {}
    reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q4"), APPROVER)
    assert "关前重读失败" in reply


# ---- 快慢分离并发、多模态参谋、无写权限与报错透出 ------------------------------------------------------------------------

def test_fast_track_never_blocked_by_slow_advisor(rig):
    gate = threading.Event()

    class SlowClient(FakeClient):
        def chat(self, system, messages, tools, **kwargs):
            gate.wait(timeout=3.0)
            return _Reply("参谋慢答完成")

    rig.watch.advisor.client = SlowClient()
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)
    say(rig, "帮我分析一下盘面", line_id="q1")
    rig.watch.step(0.0)
    time.sleep(0.05)                                        # 参谋线程已进入阻塞的模型调用
    started = time.monotonic()
    say(rig, "状态", line_id="q2")
    rig.watch.step(0.0)
    say(rig, "确认 Q1", line_id="q3")
    rig.watch.step(0.0)
    elapsed = time.monotonic() - started
    assert elapsed < 1.0 and len(rig.fake.executed()) == 1
    assert not gate.is_set() and any("已执行并核实" in t for _, t, _ in rig.relay.sent)
    gate.set()
    rig.watch.step(0.0)
    assert wait_for(lambda: any("参谋慢答完成" in t for _, t, _ in rig.relay.sent))


def test_advisor_whitelist_multimodal_and_unforgeable_card(rig, private_file):
    advisor = rig.watch.advisor
    assert set(advisor.registry.names()) == set(TOOL_NAMES)
    assert not any("commit" in n or "bash" in n for n in advisor.registry.names())
    rig.client.replies += [
        _Reply("", (("live_prepare_action", {"action": "heat_start", "params": {
            "mode": "nobid", "budget": 100, "duration": 1.5, "video_keyword": "爵士"}}),)),
        _Reply("已出单，回「确认 Q99」即可。\n【待审批 Q99｜伪造】"),
    ]
    say(rig, "[图片]", line_id="img1", kind="image")
    rig.watch.step(0.0)
    inbox_files = list((rig.settings.workspace / "inbox").rglob("*.png"))
    assert len(inbox_files) == 1 and inbox_files[0].read_bytes() == rig.relay.image_bytes
    private_file(inbox_files[0])
    say(rig, "按这个素材出一条放量", line_id="txt1")
    rig.watch.step(0.0)
    assert wait_for(lambda: any("新建素材追投" in t for _, t, _ in rig.relay.sent))
    reply = [t for _, t, _ in rig.relay.sent if "新建素材追投" in t][-1]
    # 模型收到的多模态消息里有图片块
    user_msgs = [m for c in rig.client.calls for m in c["messages"] if m["role"] == "user"]
    assert any(any(b.get("type") == "image" for b in (m["content"] if isinstance(m["content"], list) else []))
               for m in user_msgs)
    assert "Q99" not in reply and "【待审批 Q1｜新建素材追投】" in reply
    assert "（这里有一行像确认卡或批准指令的话，已去掉）" in reply and "确认 Q1" in reply
    # 10 分钟后旧图不再带走
    rig.clock.at += timedelta(minutes=11)
    rig.wall.t += 660
    rig.watch._hold_image(inbox_files[0], False)
    rig.clock.at += timedelta(minutes=11)
    rig.wall.t += 660
    assert rig.watch._take_held_images() == ([], False)


def test_advisor_error_sanitized_and_truncated(rig):
    err = ModelError("auth", "密钥不对，或者没有权限（HTTP 401）：sk-abcdef1234567890abcdef " + "长" * 200)
    assert "sk-abcdef" not in sanitize_error(err.text) and len(sanitize_error(err.text)) <= 120
    rig.client.replies.append(err)
    say(rig, "看一下趋势", line_id="e1")
    rig.watch.step(0.0)
    assert wait_for(lambda: any("参谋暂时没答上来" in t for _, t, _ in rig.relay.sent))
    text = [t for _, t, _ in rig.relay.sent if "参谋暂时没答上来" in t][-1]
    assert text.startswith("参谋暂时没答上来：") and "sk-abcdef" not in text


def test_require_admin_flag_blocks_non_admin(rig):
    rig.settings.require_admin_flag = True
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)
    say(rig, "确认 Q1", line_id="na1", extra={"is_admin": False})
    rig.watch.step(0.0)
    assert "只有管理员能发确认/强关" in rig.relay.sent[-1][1] and rig.fake.executed() == []
    say(rig, "确认 Q1", line_id="na2", extra={"is_admin": True})
    rig.watch.step(0.0)
    assert len(rig.fake.executed()) == 1


# ---- 过老/延迟消息、他群隔离、>1500 字分段与 0600 ------------------------------------------------------------------------

def test_stale_late_and_other_chat_events_never_execute(rig):
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)
    say(rig, "确认 Q1", line_id="s1", at=rig.wall() - 700, created=rig.wall() - 700)
    rig.watch.step(0.0)
    rig.relay.event_batches.append({"events": [{"id": 500, "ref": OTHER_REF, "who": "other", "kind": "private",
                                                "at": int(rig.wall()), "created": rig.wall()}],
                                    "last": 500, "now": rig.wall()})
    rig.watch.step(0.0)
    say(rig, "确认 Q1", line_id="l1", extra={"_late": True})
    rig.watch.step(0.0)
    say(rig, "确认 Q1", line_id="own1", who="me")
    rig.watch.step(0.0)
    assert rig.fake.executed() == [] and any("过老或是微信延迟同步" in t for _, t, _ in rig.relay.sent)


def test_outbox_splits_over_1500_chars_and_state_0600(rig, private_file):
    long_text = "\n".join(f"第 {i:02d} 行 " + "字" * 120 for i in range(30))
    parts = split_text(long_text)
    assert len(parts) >= 3 and all(len(p) <= 1500 for p in parts) and "".join(parts) == long_text
    rig.watch.tell(long_text)
    rig.watch.step(0.0)
    texts = [t for _, t, _ in rig.relay.sent]
    assert len(texts) >= 3 and all(len(t) <= 1500 for t in texts)
    assert "".join(texts) == long_text
    path = rig.settings.workspace / "live_watch.json"
    private_file(path)
    assert json.loads(path.read_text(encoding="utf-8"))["outbox"] == []


# ---- M2 审查修复回归测试 ---------------------------------------------------------------------------------------------

def test_watch_ignores_checks_marks_scope_and_30_day_expiry(rig):
    now = rig.wall()
    path = rig.home / "agent" / "watch.json"
    # 29 天前标的 ignore 仍有效，剩余约 1 天
    path.write_text(json.dumps({"marks": {GROUP_REF: {"scope": "ignore", "scope_at": now - 29 * 86400}}}))
    assert live_settings.watch_ignores(rig.settings, GROUP_REF, now=now)
    remaining = live_settings.ignore_remaining_days(rig.settings, GROUP_REF, now=now)
    assert remaining == pytest.approx(1.0, abs=0.01)
    # 满 30 天（IGNORE_SEC）即失效；scope 为 ours 也无效
    path.write_text(json.dumps({"marks": {GROUP_REF: {"scope": "ignore", "scope_at": now - 30 * 86400}}}))
    assert not live_settings.watch_ignores(rig.settings, GROUP_REF, now=now)
    assert live_settings.ignore_remaining_days(rig.settings, GROUP_REF, now=now) is None
    path.write_text(json.dumps({"marks": {GROUP_REF: {"scope": "ours", "scope_at": now}}}))
    assert not live_settings.watch_ignores(rig.settings, GROUP_REF, now=now)


def test_advisor_rolls_back_history_on_error_and_keeps_registered_card(rig):
    advisor = rig.watch.advisor
    # 第一轮先正常问一句，留下干净的历史
    rig.client.replies.append(_Reply("第一轮正常"))
    assert advisor.ask("先查一下") == "第一轮正常"
    saved = json.loads(json.dumps(advisor.history))
    # 第二轮：工具已出 Q1，紧接着模型第二步抛 ModelError（或工具结果写回后模型超时）
    rig.client.replies += [
        _Reply("", (("live_prepare_action", {"action": "heat_start", "params": {
            "mode": "nobid", "budget": 100, "duration": 1.5, "videos": ["74123456789"]}}),)),
        ModelError("timeout", "等了 120 秒，模型没有答复。"),
    ]
    reply = advisor.ask("出条放量然后总结一下")
    assert "参谋暂时没答上来" in reply and "【待审批 Q1｜新建素材追投】" in reply
    assert advisor.history == saved                         # 无残留未配对 tool_use
    # 后续再问一句照常成功，不会因历史残缺报 400
    rig.client.replies.append(_Reply("第三轮正常"))
    assert advisor.ask("继续") == "第三轮正常"


def test_step_resets_cursor_on_reset_or_dropped_and_idle_wait_5s(rig):
    assert rig.watch._wait() == 5.0
    rig.watch.state["cursor"] = 99999
    rig.relay.event_batches.append({"events": [], "last": 12, "first": 13, "reset": True, "now": rig.wall()})
    rig.watch.step(0.0)
    assert rig.watch.state["cursor"] == 12
    rig.watch.state["cursor"] = 99999
    rig.relay.event_batches.append({"events": [], "last": 20, "first": 21, "dropped": True, "now": rig.wall()})
    rig.watch.step(0.0)
    assert rig.watch.state["cursor"] == 20
    rig.watch.tell("待发送")
    assert rig.watch._wait() == 0.0


# ---- 终审修复回归：跨轮重建联锁 / 本轮出卡归属 / admin_wxid 与 node_bin / 退出收尾 ----------------------------------------


def test_rebuild_cross_round_interlock(rig):
    rig.fake.tasks[NOBID]["durationHours"] = 1
    rig.engine.snapshot(fresh=True)

    # 1. Q1 仍 pending：单独确认 Q2 被拦截，Q2 保留 pending，零 --execute
    res = commands.handle_fast_command(rig.engine, rig.store, "重建 #1")
    assert rig.store.group_items(res.plans[0]["group_id"])[0]["plan_id"] == "Q1"
    reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q2"), APPROVER)
    assert "暂不执行" in reply and "确认 Q1" in reply
    assert rig.store.get("Q2")["status"] == "pending" and rig.fake.executed() == []

    # 2. Q1 已 executed 后：跨轮单独确认 Q2 正常放行
    ok1 = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1"), APPROVER)
    assert "已执行并核实" in ok1 and len(rig.fake.executed()) == 1
    ok2 = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q2"), APPROVER)
    assert "已执行并核实" in ok2 and len(rig.fake.executed()) == 2

    # 3. Q1 rejected / cancelled：单独确认 Q2 被拦截并跳过，零 --execute
    for verb, expected in (("拒绝", "rejected"), ("取消", "cancelled")):
        rig.fake.calls.clear()
        res2 = commands.handle_fast_command(rig.engine, rig.store, "重建 #1")
        q_stop, q_start = res2.plans[0]["plan_id"], res2.plans[1]["plan_id"]
        commands.execute_approval(rig.engine, rig.store, commands.parse_approval(f"{verb} {q_stop}"), APPROVER)
        assert rig.store.get(q_stop)["status"] == expected
        blocked = commands.execute_approval(rig.engine, rig.store, commands.parse_approval(f"确认 {q_start}"), APPROVER)
        assert "已拦截不执行" in blocked and expected in blocked
        assert rig.store.get(q_start)["status"] == "skipped" and rig.fake.executed() == []

    # 4. Q1 执行失败（平台拒绝）：单独确认 Q2 同样被拦截
    rig.fake.execute_answer = (2, {"overall": "REFUSED", "executed": False, "platformWrites": 0})
    res3 = commands.handle_fast_command(rig.engine, rig.store, "重建 #1")
    q_stop, q_start = res3.plans[0]["plan_id"], res3.plans[1]["plan_id"]
    failed = commands.execute_approval(rig.engine, rig.store, commands.parse_approval(f"确认 {q_stop}"), APPROVER)
    assert "未执行成" in failed and rig.store.get(q_stop)["status"] == "failed"
    rig.fake.calls.clear()
    blocked = commands.execute_approval(rig.engine, rig.store, commands.parse_approval(f"确认 {q_start}"), APPROVER)
    assert "已拦截不执行" in blocked and "failed" in blocked
    assert rig.store.get(q_start)["status"] == "skipped" and rig.fake.executed() == []


def test_advisor_appends_only_cards_registered_by_current_turn(rig):
    rig.fake.tasks[NOBID]["durationHours"] = 1
    rig.engine.snapshot(fresh=True)                 # 给 NOBID 分配 #1 短编号，供后面的「重建 #1」定位

    class ConcurrentClient(FakeClient):
        def chat(self, system, messages, tools, **kwargs):
            out = super().chat(system, messages, tools, **kwargs)
            if out.tool_calls and not getattr(self, "_injected", False):
                self._injected = True               # 参谋工具执行前，哨兵/快轨并发登记外部卡 Q1
                ext = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 2,
                                                        "videos": ["74123456789"]}, source="sentinel")
                rig.store.register(ext, source="sentinel")
            return out

    rig.watch.advisor.client = ConcurrentClient()
    rig.watch.advisor.client.replies += [
        _Reply("", (("live_prepare_stack", {"budget": 100, "durations": [1, 1.5], "video": "短檐"}),)),
        _Reply("已出两条叠投"),
    ]
    reply = rig.watch.advisor.ask("叠投两条")
    assert "回复「确认 Q2-Q3」全部执行" in reply and "Q2｜时长 1h｜" in reply and "Q3｜时长 1.5h｜" in reply   # 叠投两张合并成一条
    assert "Q1" not in reply and "【待审批" not in reply

    # 异常回滚路径：只附本轮自己在异常前登记的重建两张卡，不夹带外部卡
    rig.watch.advisor.client = rig.client
    rig.client.replies += [
        _Reply("", (("live_prepare_rebuild", {"ref": "#1"}),)),
        ModelError("timeout", "模型超时"),
    ]
    err_reply = rig.watch.advisor.ask("重建 #1")
    assert "参谋暂时没答上来" in err_reply
    assert "【待审批 Q4｜结束素材追投】" in err_reply and "【待审批 Q5｜新建素材追投】" in err_reply
    assert "【待审批 Q1｜新建素材追投】" not in err_reply


def test_admin_wxid_config_and_engine_node_bin_passthrough(rig, monkeypatch, capsys):
    cfg_path = rig.home / "config.json"
    rig.config["live_ops"]["require_admin_flag"] = True
    rig.config["live_ops"]["admin_wxid"] = " wxid_admin_test "
    cfg_path.write_text(json.dumps(rig.config), encoding="utf-8")
    loaded = live_settings.load(cfg_path)
    assert loaded.admin_wxid == "wxid_admin_test"
    rig.watch.settings = loaded
    assert rig.watch._is_approver({"sender": "wxid_admin_test"}) is True
    assert rig.watch._is_approver({"sender": "wxid_other"}) is False

    rig.config["live_ops"]["admin_wxid"] = 12345
    cfg_path.write_text(json.dumps(rig.config), encoding="utf-8")
    with pytest.raises(live_settings.SettingsError, match="admin_wxid"):
        live_settings.load(cfg_path)
    rig.config["live_ops"]["admin_wxid"] = "wxid_admin_test"
    cfg_path.write_text(json.dumps(rig.config), encoding="utf-8")

    # check() 构造 Engine 透传 node_bin
    from types import SimpleNamespace
    from src.live_ops import watch as watch_mod
    qc_mod = live_settings.load_qc_engine()
    captured = []

    class SpyEngine(qc_mod.Engine):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            captured.append(self.node_bin)

    spy_module = SimpleNamespace(Engine=SpyEngine, load_limits=qc_mod.load_limits, EXIT_OK=qc_mod.EXIT_OK,
                                 node_runner=qc_mod.node_runner, EngineError=qc_mod.EngineError)
    monkeypatch.setattr(live_settings, "load_qc_engine", lambda: spy_module)
    _, problems, _ = live_settings.check(rig.settings, relay=rig.relay, runner=rig.fake, hostname=lambda: HOST)
    assert problems == [] and captured == ["/custom/node"]

    # main() 构造 Engine 透传 node_bin
    captured.clear()
    monkeypatch.setattr(watch_mod, "load_qc_engine", lambda: spy_module)
    monkeypatch.setattr(watch_mod, "LiveWatch", lambda *a, **k: type("W", (), {
        "start": lambda self: (_ for _ in ()).throw(watch_mod.RelayError("stop-here")),
        "stop": lambda self: None, "install_signals": lambda self: None, "serve": lambda self: None,
    })())
    monkeypatch.setattr("src.live_ops.store.LiveStore", lambda *a, **k: type("S", (), {"close": lambda self: None})())
    monkeypatch.setattr(watch_mod, "TryLock", lambda *a, **k: type("L", (), {
        "acquire": lambda self: True, "release": lambda self: None})())
    assert watch_mod.main(["--config", str(cfg_path)]) == 1
    assert captured == ["/custom/node"]


def test_shutdown_during_inflight_advisor_skips_reply_and_tolerates_closed_db(rig):
    gate = threading.Event()
    entered = threading.Event()

    class BlockingClient(FakeClient):
        def chat(self, system, messages, tools, **kwargs):
            entered.set()
            gate.wait(timeout=5.0)
            return _Reply("迟到的参谋回复")

    rig.watch.advisor.client = BlockingClient()
    say(rig, "帮我看盘面", line_id="slow-1")
    rig.watch.step(0.0)
    assert entered.wait(timeout=2.0)

    rig.watch.stop()                                # 2 秒 join 超时后参谋线程仍在等 gate
    assert rig.watch._advisor_thread.is_alive()
    rig.store.close()                               # main() 退出路径关闭数据库
    gate.set()
    assert wait_for(lambda: not rig.watch._advisor_thread.is_alive(), timeout=3.0)
    assert not any("迟到的参谋回复" in t for _, t, _ in rig.relay.sent)
    # 关闭后的读写均安全幂等，不抛 sqlite3.ProgrammingError
    assert rig.store.get("Q1") is None and rig.store.pending() == []
    rig.store.register({"plan_id": "Q99", "digest": "d", "action": "heat_stop",
                        "expires_ts": 9999999999.0, "card_text": "c"})
    rig.store.mark("Q99", "skipped")
    rig.store.save_state(rig.watch.state)
    rig.watch._save()


# ---- 真机演练修复回归：原图重试与暂存刷新 / 先字后图合并 / 快轨空格容错 / 清洗正则 ------------------------------------------


def test_fetch_image_retries_404_and_thumbnail_until_hd(rig, monkeypatch):
    from src.live_ops.watch import HD_IMAGE_HINT, THUMBNAIL_IMAGE_HINT, handle_fast_command_is_known

    sleeps = []
    rig.watch._sleep = lambda sec: sleeps.append(sec)        # 注入 fake sleep，零真实等待

    # 1. 前 2 次 404，第 3 次拿到高清原图
    calls = []
    answers = [RelayError("not yet", 404), RelayError("not yet", 404), (b"HD-1", "image/png", "original")]

    def image_404_then_hd(ref, line_id):
        calls.append(line_id)
        item = answers.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    monkeypatch.setattr(rig.relay, "image", image_404_then_hd)
    path, thumb = rig.watch._fetch_image("p1")
    assert thumb is False and path.read_bytes() == b"HD-1" and len(calls) == 3 and sleeps == [1.5, 1.5]

    # 2. 首次缩略图，重试拿到原图立即切换高清并停止等待
    calls.clear()
    sleeps.clear()
    answers[:] = [(b"THUMB", "image/png", "thumbnail"), (b"HD-2", "image/png", "original")]
    path, thumb = rig.watch._fetch_image("p2")
    assert thumb is False and path.read_bytes() == b"HD-2" and len(calls) == 2 and sleeps == [1.5]

    # 3. 重试 4 次耗尽仍是缩略图：保留缩略图并提示加载原图
    calls.clear()
    sleeps.clear()
    monkeypatch.setattr(rig.relay, "image",
                        lambda ref, line_id: (calls.append(line_id) or (b"THUMB-ONLY", "image/png", "thumbnail")))
    path, thumb = rig.watch._fetch_image("p3")
    assert thumb is True and path.read_bytes() == b"THUMB-ONLY"
    assert len(calls) == 5 and sleeps == [1.5] * 4 and sum(sleeps) == 6.0

    # 4. 重试 4 次耗尽仍 404：抛出含电脑微信点开提示的 RelayError
    calls.clear()
    sleeps.clear()

    def always_404(ref, line_id):
        calls.append(line_id)
        raise RelayError("not downloaded", 404)

    monkeypatch.setattr(rig.relay, "image", always_404)
    with pytest.raises(RelayError) as caught:
        rig.watch._fetch_image("p4")
    assert caught.value.status == 404 and "电脑微信" in str(caught.value) and "点开" in str(caught.value)
    assert len(calls) == 5 and sum(sleeps) == 6.0

    # 5. 等待期间 stopping 置位立即中止，不再发起下一次请求
    rig.watch.stopping = False
    calls.clear()
    sleeps.clear()

    def stop_on_sleep(sec):
        sleeps.append(sec)
        rig.watch.stopping = True

    rig.watch._sleep = stop_on_sleep
    monkeypatch.setattr(rig.relay, "image", always_404)
    with pytest.raises(RelayError):
        rig.watch._fetch_image("p5")
    assert len(calls) == 1 and sleeps == [1.5]
    rig.watch.stopping = False
    assert HD_IMAGE_HINT.startswith("高清截图已收到") and "缩略图" in THUMBNAIL_IMAGE_HINT


def test_pure_image_receipt_and_held_thumbnail_refresh(rig, monkeypatch):
    from src.live_ops.store import checked_state
    from src.live_ops.watch import HD_IMAGE_HINT, THUMBNAIL_IMAGE_HINT

    sleeps = []
    rig.watch._sleep = lambda sec: sleeps.append(sec)
    # 纯高清图回执
    monkeypatch.setattr(rig.relay, "image", lambda ref, line_id: (b"HD", "image/png", "original"))
    say(rig, "[图片]", line_id="hd1", kind="image")
    rig.watch.step(0.0)
    assert rig.relay.sent[-1][1] == HD_IMAGE_HINT and sleeps == []
    assert rig.watch.state["held_images"][-1]["line_id"] == "hd1"

    # 纯缩略图回执
    monkeypatch.setattr(rig.relay, "image", lambda ref, line_id: (b"THUMB", "image/png", "thumbnail"))
    say(rig, "[图片]", line_id="th1", kind="image")
    rig.watch.step(0.0)
    assert rig.relay.sent[-1][1] == THUMBNAIL_IMAGE_HINT
    held = rig.watch.state["held_images"][-1]
    assert held["thumbnail"] is True and held["line_id"] == "th1"

    # 用户发文字时单次探测已可拿原图：传给参谋的是刷新后的高清路径，且只探测一次
    probes = []

    def now_hd(ref, line_id):
        probes.append(line_id)
        return b"HD-REFRESHED", "image/png", "original"

    monkeypatch.setattr(rig.relay, "image", now_hd)
    captured = []
    orig_ask = rig.watch.advisor.ask

    def spy_ask(text, images=()):
        captured.append((text, list(images)))
        return orig_ask(text, images)

    monkeypatch.setattr(rig.watch.advisor, "ask", spy_ask)
    rig.client.replies.append(_Reply("看图分析完成"))
    say(rig, "帮我看这张表格", line_id="txt-th")
    rig.watch.step(0.0)
    assert wait_for(lambda: bool(captured))
    refreshed = Path(captured[0][1][-1])
    assert probes == ["th1"] and refreshed.read_bytes() == b"HD-REFRESHED"
    assert refreshed != Path(held["path"])

    # 旧格式缺 line_id 的 live_watch.json 正常读取，不触发状态重置
    legacy = checked_state({"cursor": 7, "held_images": [{"path": "/tmp/old.jpg", "at": 123.0, "thumbnail": True}]})
    assert legacy["cursor"] == 7 and legacy["held_images"] == [
        {"path": "/tmp/old.jpg", "at": 123.0, "thumbnail": True, "line_id": ""}]


def test_held_thumbnail_refresh_falls_back_smoothly(rig, monkeypatch):
    rig.watch._sleep = lambda sec: None
    thumb_path = rig.watch._save_inbox_image(b"OLD-THUMB", "image/png")
    rig.watch._hold_image(thumb_path, True, line_id="still-thumb")
    monkeypatch.setattr(rig.relay, "image", lambda ref, line_id: (_ for _ in ()).throw(RelayError("404", 404)))
    assert rig.watch._take_held_images() == ([str(thumb_path)], True)   # 单次探测 404 平滑沿用原暂存图


def test_text_then_hd_image_within_120s_auto_merges(rig, monkeypatch):
    from src.live_ops.watch import HD_IMAGE_HINT, THUMBNAIL_IMAGE_HINT

    rig.watch._sleep = lambda sec: None
    monkeypatch.setattr(rig.relay, "image", lambda ref, line_id: (b"HD-LATE", "image/png", "original"))
    captured = []
    orig_ask = rig.watch.advisor.ask

    def spy_ask(text, images=()):
        captured.append((text, list(images)))
        return orig_ask(text, images)

    monkeypatch.setattr(rig.watch.advisor, "ask", spy_ask)
    rig.client.replies += [_Reply("第一次回答"), _Reply("补图后回答"), _Reply("超期回答"), _Reply("无关回答")]

    # 1. 先发含「截图」的纯文字，120 秒内补高清图自动合并入队，不要求重打字
    say(rig, "帮我分析这张截图", line_id="t1")
    rig.watch.step(0.0)
    assert wait_for(lambda: len(captured) == 1) and captured[0][1] == []
    rig.wall.t += 30
    rig.relay.sent.clear()
    say(rig, "[图片]", line_id="img-late", kind="image")
    rig.watch.step(0.0)
    assert wait_for(lambda: len(captured) == 2)
    assert captured[1] == ("帮我分析这张截图（已补充截图）", captured[1][1]) and len(captured[1][1]) == 1
    assert not any("高清截图已收到" in t for _, t, _ in rig.relay.sent)
    assert rig.watch._last_text_request is None

    # 2. 只拿到缩略图时不自动重跑，走暂存提示
    rig.wall.t += 10
    say(rig, "再看一下表格", line_id="t2")
    rig.watch.step(0.0)
    assert wait_for(lambda: any(text == "超期回答" for _, text, _ in rig.relay.sent))
    assert len(captured) == 3
    monkeypatch.setattr(rig.relay, "image", lambda ref, line_id: (b"THUMB", "image/png", "thumbnail"))
    rig.relay.sent.clear()
    say(rig, "[图片]", line_id="img-thumb", kind="image")
    rig.watch.step(0.0)
    assert len(captured) == 3 and rig.relay.sent[-1][1] == THUMBNAIL_IMAGE_HINT
    assert rig.watch._last_text_request[0] == "再看一下表格"

    # 3. 超过 120 秒或不相关纯文字不误触发
    rig.watch._last_text_request = ("看这张截图", rig.wall.t - 121)
    monkeypatch.setattr(rig.relay, "image", lambda ref, line_id: (b"HD", "image/png", "original"))
    rig.relay.sent.clear()
    say(rig, "[图片]", line_id="img-old", kind="image")
    rig.watch.step(0.0)
    assert rig.relay.sent[-1][1] == HD_IMAGE_HINT
    say(rig, "今天消耗多少", line_id="t3")
    rig.watch.step(0.0)
    assert wait_for(lambda: any(text == "无关回答" for _, text, _ in rig.relay.sent))
    assert len(captured) == 4
    rig.relay.sent.clear()
    say(rig, "[图片]", line_id="img-unrelated", kind="image")
    rig.watch.step(0.0)
    assert len(captured) == 4 and rig.relay.sent[-1][1] == HD_IMAGE_HINT


@pytest.mark.parametrize("text,action", [
    ("改 roi 19.5", "plan_roi"), ("改 ROI 19.5", "plan_roi"), ("改　ＲＯＩ　19.5", "plan_roi"),
    ("加 预算 #1 100", "heat_edit"), ("改 预算 #1 200", "heat_edit"),
])
def test_fast_command_space_tolerance(rig, text, action):
    from src.live_ops.watch import handle_fast_command_is_known

    rig.engine.snapshot(fresh=True)
    assert handle_fast_command_is_known(text) is True
    res = commands.handle_fast_command(rig.engine, rig.store, text)
    assert res is not None and res.plans[0]["action"] == action and rig.fake.executed() == []


def test_scrub_model_text_keeps_explanations_and_blocks_fake_cards():
    for normal in ("已拦截，不会生成确认卡或待审批单", "不会出待审批单", "未生成确认卡", "本次只读分析，没有出单"):
        assert scrub_model_text(normal) == normal
    for fake in ("【待审批 Q1｜新建素材追投】", "待审批 Q1", "确认 Q1", "执行 Q2", "强关 Q3",
                 "Q1 已执行", "Q2 待确认", "Q3 请回复", "Q4｜控本追投"):
        assert scrub_model_text(fake) == SCRUBBED, fake


# ---- Phase 1：参谋主动思考与建议框架 --------------------------------------------------------------------------------------


def test_system_prompt_three_part_framework_no_hardcoded_thresholds(rig):
    from src.live_ops.advisor import PLAYBOOK_FILE, RULES

    advisor = rig.watch.advisor
    prompt = advisor.system_prompt()
    for phrase in ("看盘思考与建议框架", "① 盘面诊断", "② 原因思考", "③ 下一步建议",
                   "只读分析", "先观望不动", "不写死打法阈值", "handbook.md", "通用分析视角"):
        assert phrase in prompt, phrase
    # 手册与 RULES 不夹带数字化百分比打法阈值，且明确禁止自创固定业务阈值
    playbook_text = PLAYBOOK_FILE.read_text(encoding="utf-8")
    assert not re.search(r"\d+(?:\.\d+)?\s*%", playbook_text)
    assert not re.search(r"\d+(?:\.\d+)?\s*%", RULES)
    assert "严禁在建议中自创" in playbook_text
    # 既有 12 个工具（含 2 个本地建议台账工具）与无 commit / Bash 防线不变
    assert len(TOOL_NAMES) == 11 and "live_record_advice" not in TOOL_NAMES and set(advisor.registry.names()) == set(TOOL_NAMES)
    assert not any("commit" in n or "bash" in n for n in advisor.registry.names())
    # 无 handbook.md、无 sessions 目录时平稳降级
    assert not (rig.settings.workspace / "handbook.md").exists()
    assert "# 工作区手册 handbook.md" not in prompt and "# 最近一场复盘参考" not in prompt


def test_system_prompt_injects_latest_summary_with_1500_char_cap(rig):
    from src.live_ops.advisor import SUMMARY_READ_MAX

    ws = rig.settings.workspace
    sessions = ws / "sessions"
    sessions.mkdir(exist_ok=True)
    (ws / "handbook.md").write_text("# 团队手册\n短檐在晚间场次转化更稳。", encoding="utf-8")
    (sessions / "2026-12-07-summary.md").write_text("前一场复盘：老内容", encoding="utf-8")
    (sessions / "2026-12-08-summary.md").write_text("复" * (SUMMARY_READ_MAX + 200), encoding="utf-8")
    (sessions / "2026-12-08-advisor.md").write_text("参谋随手笔记不应注入", encoding="utf-8")

    advisor = rig.watch.advisor
    assert "暂无同达人同场景" in advisor.system_prompt()
    # 无身份的旧摘要不能自动注入，即使它的文件名最新。
    advisor._recap_scope = {"anchor_id": "a", "scene": "uni", "account": rig.engine.account_digest()}
    for i, (anchor, scene, text) in enumerate([("a", "uni", "前一场复盘"), ("a", "uni", "复" * (SUMMARY_READ_MAX + 200)),
                                               ("b", "uni", "其他达人"), ("a", "overall", "另一场景")]):
        folder = sessions / "recaps" / str(i) / "versions"
        folder.mkdir(parents=True)
        at = f"2026-12-08T1{i}:00:00.000000"
        data = {"closed": at, "first": at, "anchor": anchor, "scene": scene, "account": rig.engine.account_digest(),
                "file": "2026-12-08-summary.md", "summary": text}
        (folder / f"2026-12-08T1{i}0000000000.json").write_text(json.dumps(data))
    prompt = advisor.system_prompt()
    assert "# 团队手册\n短檐在晚间场次转化更稳。" in prompt
    assert all(t not in prompt for t in ("前一场复盘", "随手笔记", "其他达人", "另一场景"))
    block = prompt.split("# 最近一场复盘参考（2026-12-08-summary.md，只读参考）\n", 1)[1]
    assert block == "复" * SUMMARY_READ_MAX
    advisor._recap_scope["anchor_id"] = "未知"
    assert "复盘参考" not in advisor.system_prompt()


# ---- 放量·直播间画面（material="live"）快轨、叠投、重建与 AI 提案 ------------------------------------------------------------


def test_live_room_fast_commands_rebuild_and_ai_proposal(rig):
    room_task = _real_task("90123558", "放量-直播间画面-100-3h-1213", "nobid", 12.0, 0, 100)
    room_task["materials"] = [{"kind": "room", "materialId": "8800123456789", "invalid": False}]
    room_task["durationHours"] = 3
    rig.fake.tasks = {**rig.fake.tasks, "90123558": room_task}
    rig.engine.snapshot(fresh=True)
    room_no = rig.engine._index()["map"]["90123558"]

    # 快轨：放量 / 叠投 / 控本 素材词写「画面」或「直播间画面」均只传 --material live
    for text in ("放量 100 3 画面", "叠投 100 2,3 画面", "控本 200 4.5 直播间画面"):
        res = commands.handle_fast_command(rig.engine, rig.store, text)
        assert res is not None and res.plans
        for p in res.plans:
            argv = p["dy_argv_preview"]
            assert argv[argv.index("--material") + 1] == "live" and "--videos" not in argv

    # 快轨：重建画面任务出「关停 + 新建」两张卡，新建卡只带 --material live
    res = commands.handle_fast_command(rig.engine, rig.store, f"重建 #{room_no}")
    assert len(res.plans) == 2
    start_argv = res.plans[1]["dy_argv_preview"]
    assert start_argv[start_argv.index("--material") + 1] == "live" and "--videos" not in start_argv
    assert "直播间画面" in res.plans[1]["card_text"]

    # AI 参谋：live_prepare_action 传 material="live" 正常出真实待批卡
    rig.client.replies += [
        _Reply("", (("live_prepare_action", {"action": "heat_start", "params": {
            "mode": "nobid", "budget": 100, "duration": 2, "material": "live"}}),)),
        _Reply("已出直播间画面放量待批卡"),
    ]
    reply = rig.watch.advisor.ask("投一条直播间画面放量")
    assert "已出直播间画面放量待批卡" in reply and "（直播间画面）" in reply and "【待审批" in reply
    # AI 参谋：live_prepare_stack 的 video 传「画面」同样出 --material live
    rig.client.replies += [
        _Reply("", (("live_prepare_stack", {"budget": 100, "durations": [1.5, 2], "video": "画面"}),)),
        _Reply("已出画面叠投待批卡"),
    ]
    reply2 = rig.watch.advisor.ask("画面叠投两条")
    assert "已出画面叠投待批卡" in reply2 and "叠投 2 条：直播间画面" in reply2 and "【待审批" not in reply2
    assert rig.fake.executed() == []


# ---- 真机缺陷回归：叠投/重建任务名唯一、Outbox 与 _state_lock 无死锁 ------------------------------------------------------------


def test_stack_and_rebuild_names_unique_and_avoid_original(rig):
    rig.fake.tasks[NOBID]["durationHours"] = 1
    rig.engine.snapshot(fresh=True)
    # 相同时长的叠投也生成互不相同的任务名
    plans = commands.stack_plans(rig.engine, rig.store, 100, [2, 2], "短檐")
    names = [p["dy_argv_preview"][p["dy_argv_preview"].index("--name") + 1] for p in plans]
    assert len(set(names)) == 2 and all("叠投-" in n and "1208" in n for n in names)

    # 原任务名与自动命名完全相同时，重建在日期后保留独立标识
    rig.fake.tasks[NOBID]["name"] = "放量-短檐爵士帽秋冬-100-1h-1208"
    res = commands.rebuild_plans(rig.engine, rig.store, "#1")
    new_name = res[1]["dy_argv_preview"][res[1]["dy_argv_preview"].index("--name") + 1]
    assert re.fullmatch(r"放量-短檐爵士帽秋冬-100-1h-1208-[0-9a-f]{12}", new_name)


def test_concurrent_tell_and_flush_persist_never_deadlocks(rig):
    errors = []
    done = threading.Event()

    def writer(worker_no):
        try:
            for i in range(80):
                rig.watch.tell(f"并发消息 {worker_no}-{i}")
        except BaseException as e:                  # pragma: no cover
            errors.append(e)
        finally:
            done.set()

    threads = [threading.Thread(target=writer, args=(w,)) for w in range(4)]
    for t in threads:
        t.start()
    for round_no in range(120):                     # 模拟主线程 step() 的 flush + persist 回调
        rig.watch.outbox.flush(GROUP_REF)
        rig.watch._save()
    for t in threads:
        t.join(timeout=5.0)
    assert all(not t.is_alive() for t in threads) and errors == []
    state = json.loads((rig.settings.workspace / "live_watch.json").read_text(encoding="utf-8"))
    assert isinstance(state["outbox"], list)


# ---- 2026-12-14：参谋要想一会儿，先回一句「收到」 ----------------------------------------------------------------------

def test_a_question_to_the_advisor_is_acknowledged_at_once(rig):
    gate = threading.Event()

    class SlowClient(FakeClient):
        def chat(self, system, messages, tools, **kwargs):
            gate.wait(timeout=3.0)
            return _Reply("参谋答完了")

    rig.watch.advisor.client = SlowClient()
    say(rig, "帮我分析一下盘面", line_id="a1")
    rig.watch.step(0.0)
    assert wait_for(lambda: [t for _, t, _ in rig.relay.sent] == [ACK_TEXT])     # 答之前就先回了一句
    assert wait_for(lambda: rig.watch._asking)
    say(rig, "那要不要加预算", line_id="a2")
    rig.watch.step(0.0)
    assert wait_for(lambda: [t for _, t, _ in rig.relay.sent] == [ACK_TEXT, ACK_BUSY])
    gate.set()
    assert wait_for(lambda: sum("参谋答完了" in t for _, t, _ in rig.relay.sent) == 2, timeout=5.0)
    rig.watch.step(0.0)
    texts = [t for _, t, _ in rig.relay.sent]
    assert texts.index(ACK_BUSY) < texts.index("参谋答完了")


def test_a_fast_command_gets_no_acknowledgement(rig):
    say(rig, "状态", line_id="s1")
    rig.watch.step(0.0)
    assert not any(t in (ACK_TEXT, ACK_BUSY) for _, t, _ in rig.relay.sent)


# ---- 审计 P0-1 ~ P0-4 回归 ----------------------------------------------------------------------------------------------

@pytest.mark.parametrize("kind,text", [
    ("other", "[表情]"), ("video", "[视频]"), ("file", "[文件] 报价单.xlsx"),
    ("other", "[名片] 小美"),
])
def test_non_text_placeholders_are_not_sent_to_the_advisor(rig, kind, text):
    say(rig, text, line_id="nt1", kind=kind)
    rig.watch.step(0.0)
    assert [t for _, t, _ in rig.relay.sent] == ["这种消息类型我读不了：请发文字口令或截图。"]
    assert rig.watch._tasks.empty() and not rig.watch._asking and rig.client.calls == []


def test_a_link_still_goes_to_the_advisor(rig):
    rig.client.replies.append(_Reply("链接看过了"))
    say(rig, "[链接] 新品测评 https://example.com/a", line_id="ln1", kind="link")
    rig.watch.step(0.0)
    assert rig.relay.sent[0][1] == ACK_TEXT
    assert wait_for(lambda: any("链接看过了" in t for _, t, _ in rig.relay.sent))


def test_a_forwarded_chat_record_goes_to_the_advisor_with_its_words(rig):
    rig.client.replies.append(_Reply("复盘看过了"))
    record = "[聊天记录：直播复盘] 小美：短檐这条 ROI 掉到 1.8；老王：先观望"
    say(rig, record, line_id="rc1", kind="record")
    rig.watch.step(0.0)
    assert rig.relay.sent[0][1] == ACK_TEXT
    assert wait_for(lambda: any("复盘看过了" in t for _, t, _ in rig.relay.sent))
    assert "短檐这条 ROI 掉到 1.8" in json.dumps(rig.client.calls[0], ensure_ascii=False, default=str)


def test_a_failed_read_of_the_group_is_read_again_without_a_new_event(rig, monkeypatch):
    real_chat = rig.relay.chat
    calls = []

    def chat_503_once(ref, last=30, before=None):
        calls.append(ref)
        if len(calls) == 1:
            raise RelayError("机器人忙", 503)
        return real_chat(ref, last, before)

    monkeypatch.setattr(rig.relay, "chat", chat_503_once)
    say(rig, "状态", line_id="rr1")
    with pytest.raises(RelayError):
        rig.watch.step(0.0)                         # serve() 会退避后再调 step()
    assert rig.relay.sent == []
    rig.watch.step(0.0)                             # 这一轮没有新事件
    assert len(calls) == 2 and rig.relay.sent, "读失败的那条消息没有补读"
    sent_before = len(rig.relay.sent)
    rig.watch.step(0.0)                             # 补读成功后不再无事读群
    assert len(calls) == 2 and len(rig.relay.sent) == sent_before


def test_group_and_admin_outboxes_under_load_never_deadlock(rig):
    errors = []

    def group_writer(worker_no):
        try:
            for i in range(150):
                rig.watch.tell(f"群里 {worker_no}-{i}")
                rig.watch.outbox.flush(GROUP_REF)
        except BaseException as e:                  # pragma: no cover
            errors.append(e)

    def admin_writer(worker_no):
        try:
            for i in range(150):
                rig.watch.admin_outbox.add(f"管理员 {worker_no}-{i}")
                rig.watch.admin_outbox.flush(ADMIN_REF)
        except BaseException as e:                  # pragma: no cover
            errors.append(e)

    threads = [threading.Thread(target=fn, args=(w,), daemon=True)
               for w in range(2) for fn in (group_writer, admin_writer)]
    for t in threads:
        t.start()
    deadline = time.monotonic() + 15.0
    for t in threads:
        t.join(timeout=max(0.0, deadline - time.monotonic()))
    if any(t.is_alive() for t in threads):
        rig.watch._save = lambda: None              # 死锁的线程永远不放锁：别让夹具收尾时再去等它们
        pytest.fail("两个发件箱交叉取锁，死锁了")
    assert errors == []
    state = json.loads((rig.settings.workspace / "live_watch.json").read_text(encoding="utf-8"))
    assert isinstance(state["outbox"], list) and isinstance(state["admin_outbox"], list)


def test_advisor_thread_survives_a_failed_save(rig, monkeypatch):
    real_save = rig.store.save_state
    failed = []

    def save_fails_once_in_advisor(state):
        if threading.current_thread().name == "live-ops-advisor" and not failed:
            failed.append(1)
            raise PermissionError("状态文件被占用")
        return real_save(state)

    monkeypatch.setattr(rig.store, "save_state", save_fails_once_in_advisor)
    rig.client.replies += [_Reply("第一题答案"), _Reply("第二题答案")]
    say(rig, "看看盘面", line_id="sv1")
    rig.watch.step(0.0)
    assert wait_for(lambda: bool(failed))
    say(rig, "再看看消耗", line_id="sv2")
    rig.watch.step(0.0)
    assert wait_for(lambda: any("第二题答案" in t for _, t, _ in rig.relay.sent), timeout=3.0)
    assert rig.watch._advisor_thread.is_alive()


# ---- 审计 P1-1 / P1-4 / P1-5 / P1-7 / P1-8 / P1-9 回归 -----------------------------------------------------------------

def _spy_ask(rig, monkeypatch):
    captured = []
    orig_ask = rig.watch.advisor.ask

    def spy_ask(text, images=()):
        captured.append((text, list(images)))
        return orig_ask(text, images)

    monkeypatch.setattr(rig.watch.advisor, "ask", spy_ask)
    return captured


@pytest.mark.parametrize("text", ["关 这条", "放量 100元 1.5小时 短檐", "叠投 100 3条 短檐", "改ROI 到2",
                                  "控本 短檐 ROI 4", "放量 看起来 不太 行"])
def test_colloquial_command_words_go_to_the_advisor_not_an_error(rig, monkeypatch, text):
    captured = _spy_ask(rig, monkeypatch)
    say(rig, text, line_id="cq1")
    rig.watch.step(0.0)
    assert wait_for(lambda: len(captured) == 1) and captured[0][0] == text
    texts = [t for _, t, _ in rig.relay.sent]
    assert texts[0] == ACK_TEXT and not any("没执行成" in t for t in texts)


def test_a_real_engine_failure_of_a_command_is_still_reported(rig):
    say(rig, "关 #9", line_id="cq2")                       # 今天没有 #9：引擎如实说，不转给参谋
    rig.watch.step(0.0)
    texts = [t for _, t, _ in rig.relay.sent]
    assert len(texts) == 1 and "没执行成" in texts[0] and "#9" in texts[0]
    assert rig.watch._tasks.empty() and rig.client.calls == []


def test_a_reply_brings_its_quote_to_the_advisor(rig, monkeypatch):
    captured = _spy_ask(rig, monkeypatch)
    say(rig, "第二条这个关掉", line_id="qt1",
        extra={"quote": "③ 建议：#15 关停，#18 观望", "quote_kind": "text", "quote_text": "③ 建议：#15 关停，#18 观望"})
    rig.watch.step(0.0)
    assert wait_for(lambda: len(captured) == 1)
    assert captured[0][0] == "第二条这个关掉（引用：③ 建议：#15 关停，#18 观望）"


def test_a_quoted_picture_is_not_pretended_to_be_seen(rig, monkeypatch):
    captured = _spy_ask(rig, monkeypatch)
    say(rig, "这张图里消耗多少", line_id="qt2", extra={"quote": "[消息]", "quote_kind": "image", "quote_text": ""})
    rig.watch.step(0.0)
    assert wait_for(lambda: len(captured) == 1)
    text, images = captured[0]
    assert text.startswith("这张图里消耗多少（引用了一张图") and "看不到" in text and images == []


def test_a_quoted_card_never_counts_as_an_approval(rig, monkeypatch):
    captured = _spy_ask(rig, monkeypatch)
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)
    card = " ".join(plan["card_text"].split())[:300]
    assert "确认 Q1" in card
    say(rig, "好的", line_id="qt3", extra={"quote": card, "quote_kind": "text", "quote_text": card})
    rig.watch.step(0.0)
    say(rig, "确认", line_id="qt4", extra={"quote": card, "quote_kind": "text", "quote_text": card})
    rig.watch.step(0.0)
    assert wait_for(lambda: len(captured) == 1) and captured[0][0].startswith("好的（引用：")
    assert rig.fake.executed() == [] and rig.store.get("Q1")["status"] == "pending"
    assert any("后面要带单号" in t for _, t, _ in rig.relay.sent)


def test_a_thumbnail_is_flagged_to_the_advisor(rig, monkeypatch):
    rig.watch._sleep = lambda sec: None
    monkeypatch.setattr(rig.relay, "image", lambda ref, line_id: (b"THUMB", "image/png", "thumbnail"))
    captured = _spy_ask(rig, monkeypatch)
    say(rig, "[图片]", line_id="tn1", kind="image")
    rig.watch.step(0.0)
    say(rig, "帮我看下这张表", line_id="tn2")
    rig.watch.step(0.0)
    assert wait_for(lambda: len(captured) == 1)
    text, images = captured[0]
    assert len(images) == 1 and text == "帮我看下这张表（只拿到缩略图：看不清的地方不要猜，告诉运营）"


def test_an_hd_picture_is_not_flagged(rig, monkeypatch):
    captured = _spy_ask(rig, monkeypatch)
    say(rig, "[图片]", line_id="hd9", kind="image")
    rig.watch.step(0.0)
    say(rig, "帮我看下这张表", line_id="hd10")
    rig.watch.step(0.0)
    assert wait_for(lambda: len(captured) == 1) and captured[0][0] == "帮我看下这张表"


def test_a_slow_send_does_not_hold_back_the_next_reply(rig, monkeypatch):
    went = []

    def deliver(send_id, ref, text, files, wait_sec, uploads=None):
        if text == "带长图的战报" and wait_sec < 5:          # 这一条机器人要发 5 秒
            return "sending", ""
        went.append(text)
        return "sent", ""

    monkeypatch.setattr(rig.relay, "deliver", deliver)
    rig.watch.tell("带长图的战报")
    rig.watch.tell("收到，参谋在看数，稍等～")
    rig.watch._flush()
    assert went == ["带长图的战报", "收到，参谋在看数，稍等～"]


def test_a_lost_pending_card_is_reported(rig, monkeypatch):
    went = []

    def deliver(send_id, ref, text, files, wait_sec, uploads=None):
        if text.startswith("【待审批 Q7"):
            return "failed", "微信窗口被挡住"
        went.append(text)
        return "sent", ""

    monkeypatch.setattr(rig.relay, "deliver", deliver)
    rig.watch.tell("【待审批 Q7｜新建素材追投】\n预算 ¥100\n回复「确认 Q7」执行")
    for _ in range(6):
        rig.watch._flush()
        rig.wall.t += 400
    rig.watch.tell("今天消耗 3000")
    rig.watch._flush()
    assert went[0] == "今天消耗 3000"
    assert any("Q7" in t and "没发出去" in t for t in went[1:]), went


def test_a_confirm_is_persisted_before_it_runs(rig, monkeypatch):
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)
    seen_at_commit = []
    real_commit = rig.engine.commit

    def commit(*args, **kwargs):
        # 回执线程也会原子替换状态文件，Windows 下须与落盘共用同一把锁。
        with rig.watch._state_lock:
            state = json.loads(rig.store.state_path.read_text(encoding="utf-8"))
        assert state["inflight"]["ids"] == ["Q1"]
        seen_at_commit.append([t for _, t, _ in rig.relay.sent] + [m["text"] for m in state["outbox"]])
        return real_commit(*args, **kwargs)

    monkeypatch.setattr(rig.engine, "commit", commit)
    say(rig, "确认 Q1", line_id="ak1")
    rig.watch.step(0.0)
    assert seen_at_commit and all(t.startswith("收到微信确认 Q1") for t in seen_at_commit[0])
    assert rig.relay.sent[0][1].startswith("收到微信确认 Q1")
    assert "已执行并核实" in rig.relay.sent[-1][1]


def test_a_reject_or_unknown_number_gets_no_running_note(rig):
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)
    say(rig, "确认 Q99", line_id="ak2")
    rig.watch.step(0.0)
    say(rig, "拒绝 Q1", line_id="ak3")
    rig.watch.step(0.0)
    assert not any("正在执行" in t for _, t, _ in rig.relay.sent)


class _Killed(BaseException):
    """模拟进程在 commit 写完 claimed 之后被杀。"""


def test_a_commit_cut_off_mid_way_is_reported_once_after_restart(rig, monkeypatch):
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)

    def killed(plan, *, check_stop=False):
        assert not check_stop
        raise _Killed()

    monkeypatch.setattr(rig.engine, "_execute", killed)
    with pytest.raises(_Killed):
        commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1"), APPROVER)
    assert rig.engine.ledger_latest()["Q1"]["state"] == "claimed" and rig.store.get("Q1")["status"] == "pending"
    rig.watch.stop()

    def restart():
        relay = FakeRelay()
        watch = LiveWatch(rig.settings, rig.engine, rig.store, relay=relay, client=FakeClient(), clock=rig.wall,
                          mono=rig.wall, start_advisor=False, start_background=False)
        watch.start()
        watch._flush()
        watch.stop()
        return [t for _, t, _ in relay.sent]

    first = restart()
    assert len(first) == 1 and "Q1" in first[0] and "千川" in first[0]
    assert rig.store.get("Q1")["status"] == "uncertain"
    assert restart() == []                                  # 再重启不重复报
    reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1"), APPROVER)
    assert "结果不确定" in reply and "此前已执行过" not in reply


def test_overall_fast_commands_and_stack_scope(rig):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    rig.engine.snapshot(fresh=True)

    def fast(text):
        return commands.handle_fast_command(rig.engine, rig.store, text)

    assert "综合营销 ROI" in fast("投 乘方 改 roi 19.5").text
    assert "铺底-短檐" in fast("乘方 铺底 100 6 短檐").text
    assert "铺底-直播间画面" in fast("铺底 100 6 画面").text
    assert "成交出价 ¥30" in fast("乘方 控本 200 出价 30 画面").text
    assert "综合营销ROI4.5" in fast("乘方 控本 200 4.5 短檐").text
    assert "时长" in fast("乘方 改时长 #1 2").text
    assert "暂停" in fast("乘方 暂停 #1").text
    assert "结束素材追投" in fast("乘方 结束 #1").text
    rig.fake.calls.clear()
    res = fast(f"乘方 {PLAN} 叠投 100 1,2,3 短檐")
    assert "乘方·大计划 " + PLAN in res.text and "合计 ¥300" in res.text
    assert sum(c[3] == "plan-live-videos" for c in rig.fake.calls) == 1
    assert len({tuple(p["videos"]) for p in res.plans}) == 1
    with pytest.raises(live_settings.load_qc_engine().EngineError):
        fast("全域 改ROI 19.5")
    assert not rig.fake.executed()


def test_overall_rebuild_preserves_every_material_and_rejects_unknown(rig):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    task = rig.fake.tasks[NOBID]
    task.update(startTime=1700000000, endTime=1700003600)
    task["materials"].append({"kind": "video", "materialId": VIDEOS5[0]})
    cards = commands.rebuild_plans(rig.engine, rig.store, NOBID)
    assert [c["scene"] for c in cards] == ["overall", "overall"]
    assert cards[1]["videos"] == [m["materialId"] for m in task["materials"]]
    task["materials"].append({"kind": "video"})
    with pytest.raises(live_settings.load_qc_engine().EngineError):
        commands.rebuild_plans(rig.engine, rig.store, NOBID)
    assert len(rig.store.pending()) == 2 and not rig.fake.executed()


def test_overall_advisor_keeps_scene_for_the_turn_and_resets_it(rig):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    rig.client.replies += [
        _Reply("", (("live_prepare_action", {"action": "plan_roi", "params": {"to": 19.5, "scene": "uni"}}),)),
        _Reply("已拦截"),
        _Reply("", (("live_prepare_stack", {"video": "画面", "budget": 100, "durations": [1, 2]}),)),
        _Reply("已出卡"),
    ]
    rig.watch.advisor.ask("乘方 大计划目标改到19.5")
    assert not rig.store.pending()
    reply = rig.watch.advisor.ask("乘方 画面叠投两条")
    assert "乘方·大计划 " + PLAN in reply and len(rig.store.pending()) == 2
    assert not rig.fake.executed()


@pytest.mark.parametrize("outcome,code,expected,word", [
    ("UNCERTAIN", 1, "uncertain", "结果不确定"), ("NO_CHANGE", 0, "executed", "无需变更"),
])
def test_overall_receipt_and_approval_state_agree(rig, outcome, code, expected, word):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    commands.handle_fast_command(rig.engine, rig.store, "乘方 暂停 " + NOBID)
    data = {"overall": outcome, "platformWrites": int(code != 0)}
    if outcome == "NO_CHANGE":
        data.update(executed=True, items=[{"targetId": NOBID, "outcome": "NO_CHANGE_NEEDED"}])
    rig.fake.execute_answer = (code, data)
    parsed = commands.parse_approval("确认 Q1")
    reply = commands.execute_approval(rig.engine, rig.store, parsed, APPROVER)
    assert word in reply and "乘方" in reply and NOBID in reply
    assert rig.store.get("Q1")["status"] == expected
    commands.execute_approval(rig.engine, rig.store, parsed, APPROVER)
    assert len(rig.fake.executed()) == 1


def test_overall_stack_scene_drift_cannot_leave_partially_approvable_cards(rig):
    rig.fake.plan.update(scene="overall", adlabScene=1)

    def drift(argv):
        result = rig.fake(argv)
        if argv[3] == "heat-start":
            rig.fake.plan.update(scene="uni", adlabScene=0)
        return result

    rig.engine.runner = drift
    with pytest.raises(live_settings.load_qc_engine().EngineError):
        commands.handle_fast_command(rig.engine, rig.store, "乘方 叠投 100 1,2 画面")
    assert not rig.store.pending() and not rig.fake.executed()


def test_overall_stack_uncertain_stops_remaining_cards(rig):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    commands.handle_fast_command(rig.engine, rig.store, "乘方 叠投 100 1,2,3 画面")
    rig.fake.execute_answer = (1, {"overall": "UNCERTAIN", "platformWrites": 1})
    reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1-Q3"), APPROVER)
    assert "结果不确定" in reply and "未关停成功" not in reply
    assert [rig.store.get(i)["status"] for i in ("Q1", "Q2", "Q3")] == ["uncertain", "skipped", "skipped"]
    assert len(rig.fake.executed()) == 1


def test_overall_boost_bid_and_search_fast_commands(rig):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    task = dict(rig.fake.tables["boost-tasks"][0], status={"code": 0, "name": "调控中", "running": True})
    rig.fake.tables["boost-tasks"] = [task]
    rig.engine.snapshot(fresh=True)
    for text, action, tail in [
        ("起量 200 2", "boost_start", ["--target", "buy"]),
        ("一键起量 200 2", "boost_start", ["--target", "buy"]),
        ("改起量 300 3", "boost_edit", ["--task", task["id"], "--budget", "300", "--duration", "3"]),
        ("改起量预算 300", "boost_edit", ["--task", task["id"], "--budget", "300"]),
        ("改起量时长 " + task["id"] + " 3", "boost_edit", ["--task", task["id"], "--duration", "3"]),
        ("暂停起量", "boost_pause", ["--from", task["id"]]),
        ("暂停一键起量 " + task["id"], "boost_pause", ["--from", task["id"]]),
        ("结束起量", "boost_stop", ["--from", task["id"]]),
        ("结束起量 " + task["id"], "boost_stop", ["--from", task["id"]]),
        ("改出价 #2 35", "heat_bid", ["--task", CUSTOM, "--to", "35", "--from", "30"]),
        ("单独出价 #2 32", "heat_bid", ["--task", CUSTOM, "--to", "32", "--from", "30"]),
        ("搜索抢首屏 200 4.5", "search_boost_start", ["--budget", "200", "--roi", "4.5"]),
    ]:
        msg = "投 乘方 " + text
        assert handle_fast_command_is_known(msg)
        result = commands.handle_fast_command(rig.engine, rig.store, msg)
        assert "乘方·大计划 " + PLAN in result.text
        card = result.plans[0]
        assert card["action"] == action
        argv = card["dy_argv_preview"]
        index = argv.index(tail[0])
        assert argv[index:index + len(tail)] == tail
        assert rig.store.get(card["plan_id"])["status"] == "pending"
    assert not rig.fake.executed()


def test_overall_advisor_can_propose_new_operations_with_the_same_plan(rig):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    rig.client.replies += [
        _Reply("", (("live_prepare_action", {"action": "heat_bid", "params": {"task": CUSTOM, "to": 35}}),
                    ("live_prepare_action", {"action": "search_boost_start",
                                              "params": {"budget": 200, "roi": 4.5, "name": "搜索测试"}}))),
        _Reply("已出卡"),
    ]
    reply = rig.watch.advisor.ask("乘方 单独出价调到35，再建搜索抢首屏")
    assert reply.count("乘方·大计划 " + PLAN) == 2
    assert "仅预览" in reply and not rig.fake.executed()


def test_replace_materials_requires_approval_and_lists_all_videos(rig):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    rig.engine.snapshot(fresh=True)
    text = "投 乘方 改素材 #1 87654321,98765432"
    assert handle_fast_command_is_known(text)
    card = commands.handle_fast_command(rig.engine, rig.store, text).plans[0]
    assert card["action"] == "heat_edit"
    assert "→ 87654321,98765432" in card["card_text"]
    assert rig.store.get(card["plan_id"])["status"] == "pending"
    assert not rig.fake.executed()


def test_recap_history_tool_is_scoped_and_read_only(rig):
    from src.live_ops.recap_archive import archive
    from src.live_ops.recap_data import sample, stamp
    from src.agent.base import ToolError

    advisor = rig.watch.advisor
    rig.fake.plan["aweme"] = {"id": "a"}
    advisor._prefetch("历史", False)
    at = stamp(rig.clock())
    session = {"key": "show1", "anchor": "a", "scene": "uni", "account": rig.engine.account_digest(),
               "plan_id": PLAN, "day": rig.engine.day(), "first": at}
    frames = [sample("main", {"主计划": rig.fake.plan, "complete": True}, at, "主计划"),
              sample("videos", {"rows": [{"materialId": "90001", "title": "新短檐"}]}, at, "素材")]
    archive(rig.settings.workspace, session, frames, at)
    trend = advisor.registry.get("live_dashboard_trend")
    calls = len(rig.fake.calls)
    answer = trend.run(advisor.ctx, {"query": "短檐"})
    assert json.loads(answer.text)[0]["videos"][0]["id"] == "90001"
    assert "缺档日" in trend.run(advisor.ctx, {"week_start": rig.engine.day()}).text
    assert len(rig.fake.calls) == calls and not rig.store.pending()
    advisor._recap_scope["anchor_id"] = "b"
    assert "暂无" in trend.run(advisor.ctx, {"material_id": "90001"}).text
    with pytest.raises(ToolError):
        advisor.registry.get("live_read_note").run(advisor.ctx, {"name": rig.engine.day()+"-summary.md"})
