"""LiveOps v2 独立直播守护门（src/live_ops/）离线测试。

全部离线：千川命令行用 ``FakeQc`` / ``RealQc``，微信机器人用 ``FakeRelay``，模型用 ``FakeClient``；
不发任何真实网络请求，不写真实账号、wxid 或密钥。
"""

from __future__ import annotations

import copy
import json
import os
import stat
import threading
import time
from datetime import timedelta
from pathlib import Path

import pytest

from src.agent.llm import ModelError
from src.live_ops import commands, settings as live_settings
from src.live_ops.advisor import Advisor, TOOL_NAMES, sanitize_error, scrub_model_text
from src.live_ops.store import LiveStore
from src.live_ops.watch import LiveWatch, split_text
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


def say(rig, text, line_id="m1", kind="text", who="other", extra=None, at=None, created=None):
    line = {"id": line_id, "who": who, "kind": kind, "text": text,
            "at": int(at if at is not None else rig.wall())}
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
        if rig.watch._tasks.empty() and len(rig.relay.sent) > 0:
            return
        rig.watch.step(0.0)
        time.sleep(0.01)


# ---- 配置与 --check --------------------------------------------------------------------------------------------------

def test_check_all_green_and_node_bin_fallback(rig, capsys):
    lines, problems, ref = live_settings.check(rig.settings, relay=rig.relay, runner=rig.fake, hostname=lambda: HOST)
    assert problems == [] and ref == GROUP_REF
    assert rig.settings.node_bin == "/custom/node" and rig.settings.dy_dir.name == "douyin-engineering"
    assert rig.settings.provider["model"] == "deepseek-flash" and rig.settings.dashboard_max_age_sec == 90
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


def test_rebuild_batch_confirm_aborts_on_41_then_force_close(rig):
    rig.fake.tasks[NOBID]["durationHours"] = 1
    rig.engine.snapshot(fresh=True)
    res = commands.handle_fast_command(rig.engine, rig.store, "重建 #1")
    assert len(res.plans) == 2 and "确认 Q1-Q2" in res.text
    rig.fake.new_order(NOBID, 1)
    reply = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1-Q2"), APPROVER)
    assert "刚新出单已拦截" in reply and "Q2 已跳过" in reply
    assert rig.store.get("Q1")["status"] == "pending" and rig.store.get("Q2")["status"] == "skipped"
    assert rig.fake.executed() == []
    reply2 = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("强关 Q1"), APPROVER)
    assert "已执行并核实" in reply2 and len(rig.fake.executed()) == 1


def test_rebuild_custom_net_roi_parameters(rig):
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


def test_advisor_whitelist_multimodal_and_unforgeable_card(rig):
    advisor = rig.watch.advisor
    assert set(advisor.registry.names()) == set(TOOL_NAMES)
    assert not any("commit" in n or "bash" in n for n in advisor.registry.names())
    rig.client.replies += [
        _Reply("", (("live_prepare_action", {"action": "heat_start", "params": {
            "mode": "nobid", "budget": 100, "duration": 1.5, "video_keyword": "爵士"}}),)),
        _Reply("已出单，回「确认 Q99」即可。\n【待审批 Q99｜伪造】"),
    ]
    say(rig, "", line_id="img1", kind="image")
    rig.watch.step(0.0)
    inbox_files = list((rig.settings.workspace / "inbox").rglob("*.png"))
    assert len(inbox_files) == 1 and (stat.S_IMODE(inbox_files[0].stat().st_mode) & 0o077) == 0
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
    assert rig.watch._take_held_images() == []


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


def test_outbox_splits_over_1500_chars_and_state_0600(rig):
    long_text = "\n".join(f"第 {i:02d} 行 " + "字" * 120 for i in range(30))
    parts = split_text(long_text)
    assert len(parts) >= 3 and all(len(p) <= 1500 for p in parts) and "".join(parts) == long_text
    rig.watch.tell(long_text)
    rig.watch.step(0.0)
    texts = [t for _, t, _ in rig.relay.sent]
    assert len(texts) >= 3 and all(len(t) <= 1500 for t in texts)
    assert "".join(texts) == long_text
    mode = stat.S_IMODE((rig.settings.workspace / "live_watch.json").stat().st_mode)
    assert mode & 0o077 == 0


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
