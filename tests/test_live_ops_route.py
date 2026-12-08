"""直播千川投放接入 webot（M2）：口令文法、连发豁免、私聊放行、路由步骤、审批状态机、中转的两种新 kind 和
``POST /relay/live-push``、worker 的快慢双轨。

全部离线：一个真的 MessageRouter 和真的 ClaudeRelay（内存库），测试自己扮 worker（``relay.next_job`` /
``relay.finish``）；worker 那一侧的引擎调用由桩顶替，没有任何一条命令发往千川。人和单都是编的。
"""

import importlib.util
import json
import threading
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest

from router_support import NOW, make_router, private_msg

from src.config import _validate_config
from src.live_ops import LiveOpsService
from src.live_ops.commands import parse_code, parse_command
from src.live_ops.store import LiveOpsStore
from src.relay import ClaudeRelay
from src.relay.store import LIVE_AI, LIVE_FAST, RelayStore, session_key
from src.routing import steps as S
from src.wechat.burst import MessageBurstBuffer
from src.wechat.wcdb_backend import WcdbBackend

ROOT = Path(__file__).resolve().parents[1]
TOKEN = "t" * 32
BOSS = "wxid_boss001"            # 审批人，也是管理员、能用 cc
JASON = "wxid_jason01"           # 只能提需求
STRANGER = "wxid_stranger"
DIGEST = "sha256:" + "a" * 64


class Clock:
    def __init__(self):
        self.now = float(NOW)

    def __call__(self):
        return self.now


class Bot:
    """路由器 + 中转 + 投放服务；``sent`` / ``files`` 是发到微信的东西，``worker_*`` 扮 worker。"""

    def __init__(self, tmp_path, live=True, **overrides):
        self.clock = Clock()
        self.sent, self.files = [], []
        self.workspace = tmp_path / "live-ops-workspace"
        (self.workspace / "reports").mkdir(parents=True)
        values = dict(
            claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
            claude_relay_prefix="cc", claude_relay_wxids=[BOSS], claude_relay_db=":memory:",
            claude_relay_max_chars=1500, claude_relay_progress_min=0, admin_wxid=BOSS,
            live_ops_enabled="on", live_ops_prefix="投", live_ops_approver_wxid=BOSS,
            live_ops_requester_wxids=[JASON], live_ops_report_to_requesters="off", live_ops_db=":memory:",
            live_ops_workspace=str(self.workspace))
        values.update(overrides)
        self.router, self.trace = make_router(**values)
        self.config = self.router._config
        self.relay = ClaudeRelay(self.config, store=RelayStore(":memory:"), send=self.send, send_file=self.send_file,
                                 files_dir=tmp_path / "relay-files", clock=self.clock)
        self.router._claude_relay = self.relay
        self.creators = set()
        self.live = None
        if live:
            self.live = LiveOpsService(self.config, self.relay, send=self.send, send_file=self.send_file,
                                       is_creator=lambda wxid: wxid in self.creators, clock=self.clock)
            self.router._live_ops = self.live
        self._n = 0

    def send(self, chat, text):
        self.sent.append((chat, text))
        return True

    def send_file(self, chat, path):
        self.files.append((chat, path))
        return True

    def say(self, sender, content, **extra):
        self._n += 1
        return self.router.handle(private_msg(f"m{self._n}", content, sender_id=sender, **extra))

    def online(self, *kinds):
        self.relay.note_worker(None, kinds=kinds or (LIVE_FAST, LIVE_AI))

    def take(self, kind):
        return self.relay.next_job(0, (kind,))

    def answer(self, job, exit_code, result, **payload):
        text = json.dumps({"op": job["meta"].get("op"), "exit_code": exit_code, "result": result}, ensure_ascii=False)
        self.relay.finish(job["id"], {"ok": True, "text": text, **payload})
        self.relay.tick()

    def told(self, chat):
        return [text for to, text in self.sent if to == chat]

    def plan_ready(self, plan_id="Q1", requester=JASON, action="heat_stop", ttl=300):
        """一张已经登记、审批卡已发的单（走完 ``投 关 #1`` → worker 出单）。"""
        self.online()
        self.say(requester, "投 关 #1")
        job = self.take(LIVE_FAST)
        self.answer(job, 0, {"ok": True, "plan_id": plan_id, "digest": DIGEST, "action": action,
                             "expires_ts": self.clock.now + ttl, "budget_delta_yuan": 0,
                             "card_text": f"【待审批 {plan_id}｜结束素材追投】\n回复「确认 {plan_id}」执行"})
        return job


@pytest.fixture
def bot(tmp_path):
    return Bot(tmp_path)


# ---- 口令文法 --------------------------------------------------------------------------------------------------------

def test_approval_codes_need_the_plan_number():
    assert parse_code("确认 Q17").kind == "approve" and parse_code("执行#Q17").plan_id == "Q17"
    assert parse_code("确认q3").plan_id == "Q3"
    assert parse_code("强关 Q2").kind == "force" and parse_code("拒绝 Q2").kind == "reject"
    assert parse_code("取消Q2").kind == "reject"
    for text in ("好的", "行", "可以", "同意", "确认", "确认 17", "好的 Q17", "确认 Q17 吧", "Q17", "确认 Q17\n确认 Q18", ""):
        assert parse_code(text) is None, text


def test_fixed_commands_and_everything_else_for_the_adviser():
    assert parse_command("投 查数", "投").op == "snapshot" and parse_command("投 看数", "投").op == "snapshot"
    assert parse_command("投 体检", "投").op == "doctor" and parse_command("投 状态", "投").kind == "local"
    start = parse_command("投 放量 100 1.5 短檐 爵士帽", "投")
    assert (start.action, start.params) == ("heat_start", {"mode": "nobid", "budget": 100.0, "duration": 1.5,
                                                          "video_keyword": "短檐 爵士帽"})
    assert parse_command("投 放量 100 1 74123456789,74123456790", "投").params["videos"] == ["74123456789", "74123456790"]
    assert parse_command("投 关 #1", "投").params == {"task": "#1"}
    assert parse_command("投 暂停 90123456", "投").params == {"task": "90123456", "to": "off"}
    assert parse_command("投 开启 #2", "投").params == {"task": "#2", "to": "on"}
    assert parse_command("投 加预算 #2 100", "投").params == {"task": "#2", "add_budget": 100.0}
    assert parse_command("投 改ROI 16.2", "投").params == {"to": 16.2}
    for bad in ("投 放量 100", "投 放量 多 1 帽", "投 关", "投 关 帽子", "投 加预算 #2", "投 改ROI 高一点"):
        assert parse_command(bad, "投").kind == "usage", bad
    adviser = parse_command("投 帮我看下刚才掉流速的原因并出调整单", "投")
    assert adviser.kind == "ai" and adviser.text == "帮我看下刚才掉流速的原因并出调整单"
    assert parse_command("投", "投").op == "help"
    for other in ("投诉一下这个快递", "查数", "cc 查数", "我想投 查数"):
        assert parse_command(other, "投") is None, other


# ---- 连发合并的豁免、私聊放行 ----------------------------------------------------------------------------------------

def test_commands_and_codes_skip_the_burst_wait(bot):
    burst = MessageBurstBuffer(window_sec=2.2, bypass=bot.live.is_fast_message)

    def msg(i, content, sender=JASON):
        return private_msg(f"b{i}", content, sender_id=sender)
    assert burst.push(msg(1, "投 查数"), now=0.0) == [msg(1, "投 查数")]              # 0 毫秒直通
    assert burst.push(msg(2, "确认 Q1", BOSS), now=0.1) == [msg(2, "确认 Q1", BOSS)]
    assert burst.push(msg(3, "今天几点开播"), now=0.2) == []                          # 普通话照旧合并
    assert burst.push(msg(4, "投 查数", STRANGER), now=0.3) == []                     # 不是提需求人：不豁免
    ready = burst.push(msg(5, "投 体检"), now=0.4)                                    # 他前面那句先出，顺序不乱
    assert [m["content"] for m in ready] == ["今天几点开播", "投 体检"]
    assert [m["content"] for m in burst.flush_due(now=5.0)] == ["投 查数"]
    plain = MessageBurstBuffer(window_sec=2.2)
    assert plain.push(msg(6, "投 查数"), now=0.0) == []                               # 没接豁免：和以前一样
    broken = MessageBurstBuffer(bypass=lambda m: 1 / 0)
    assert broken.push(msg(7, "投 查数"), now=0.0) == []


def test_private_filters_add_up():
    backend = object.__new__(WcdbBackend)
    backend._private_filter, backend._extra_private_filters, backend._tracked = None, [], {"x": 1}
    assert not backend._wants_private(BOSS) and not backend._reads_extra_private()
    backend.add_private_filter(lambda username: username in (BOSS, JASON))
    assert backend._tracked == {} and backend._reads_extra_private()
    assert backend._wants_private(JASON) and not backend._wants_private("wxid_creator01")
    backend.set_private_filter(lambda username: username == "wxid_creator01")         # PRM 的：两边都读
    assert backend._wants_private("wxid_creator01") and backend._wants_private(BOSS)
    backend.add_private_filter(lambda username: 1 / 0)                                # 一个坏了不连累别的
    assert backend._wants_private(JASON) and not backend._wants_private(STRANGER)


# ---- 路由：口令 ------------------------------------------------------------------------------------------------------

def test_the_step_sits_between_persist_and_the_relay():
    names = [step.name for step in S.ROUTE_STEPS]
    assert names.index("wechat_review") < names.index("persist") < names.index("live_ops") < names.index("claude_relay")


def test_a_snapshot_goes_to_the_fast_worker_and_comes_back_with_its_picture(bot):
    bot.online()
    assert bot.say(JASON, "投 查数") is None and bot.trace.notes["ended_by"] == "live_ops"
    assert bot.take(LIVE_AI) is None and bot.relay.next_job(0, ("admin", "prm")) is None
    job = bot.take(LIVE_FAST)
    assert job["kind"] == LIVE_FAST and job["meta"] == {"op": "snapshot", "requester": JASON}
    picture = bot.relay.outfile(job["id"], "snap-1.png", iter([b"PNG!"]).__next__ and (lambda n: b"PNG!"), 4)
    assert picture is not None
    bot.answer(job, 0, {"ok": True, "summary_text": "16:15 直播快报｜消耗 ¥2410",
                        "heat_tasks": [{"short_no": 1, "task_id": "90123456", "video_label": "短檐爵士帽",
                                        "mode": "nobid", "cost": 26.4, "orders": 0}],
                        "alerts": [{"summary": "放量 #1 已消耗 ¥26.4 且 0 单"}]})
    text = bot.told(JASON)[-1]
    assert "16:15 直播快报" in text and "#1 短檐爵士帽｜放量" in text and "⚠️ 放量 #1" in text
    assert [chat for chat, _ in bot.files] == [JASON] and bot.files[0][1].endswith("snap-1.png")
    assert bot.told(BOSS) == []
    many = [{"short_no": n, "task_id": str(90000000 + n), "video_label": f"在投{n}", "mode": "nobid", "cost": n, "orders": 0}
            for n in range(1, 16)] + [{"short_no": None, "task_id": "80000001", "video_label": "已结束的", "mode": "nobid"}] * 200
    text = bot.live._snapshot_text({"summary_text": "快报", "heat_tasks": many, "alerts": []})
    assert len(text.splitlines()) == 14 and "已结束的" not in text and "#12 在投12" in text and "在投的还有 3 条" in text


def test_a_worker_that_is_away_is_said_at_once(bot):
    assert "不在线" in bot.say(JASON, "投 查数")
    bot.online(LIVE_FAST)
    assert bot.say(JASON, "投 体检") is None
    assert "不在线" in bot.say(JASON, "投 帮我看看流速")
    bot.clock.now += 181
    assert "不在线" in bot.say(JASON, "投 查数", timestamp=int(bot.clock.now))


def test_prepare_registers_the_plan_and_only_the_approver_gets_the_card(bot):
    bot.online()
    assert bot.say(JASON, "投 放量 100 1.5 短檐") is None
    job = bot.take(LIVE_FAST)
    assert job["meta"] == {"op": "prepare", "requester": JASON, "action": "heat_start",
                           "params": {"mode": "nobid", "budget": 100.0, "duration": 1.5, "video_keyword": "短檐"}}
    bot.answer(job, 0, {"ok": True, "plan_id": "Q1", "digest": DIGEST, "action": "heat_start",
                        "expires_ts": NOW + 300, "budget_delta_yuan": 100.0, "card_text": "【待审批 Q1｜新建素材追投】"})
    assert bot.told(BOSS) == ["【待审批 Q1｜新建素材追投】"] and bot.told(JASON) == ["已出单 Q1，等审批人确认"]
    plan = bot.live.store.get("Q1")
    assert (plan["status"], plan["requester_chat_id"], plan["approver_chat_id"], plan["source"], plan["budget_delta"]) \
        == ("pending", JASON, BOSS, "fast", 100.0)
    bot.relay._send_failed_at.clear()
    assert bot.live.on_fast_result({**bot.relay.store.get(job["id"])}) and len(bot.told(BOSS)) == 1     # 结果重投：卡不重发


def test_a_limit_refusal_and_a_bad_format_are_told_to_the_requester(bot):
    bot.online()
    bot.say(JASON, "投 放量 500 1 短檐")
    bot.answer(bot.take(LIVE_FAST), 40, {"ok": False, "exit_code": 40, "message": "被硬风控拦截：单条 ¥500 ≤ ¥300"})
    assert bot.told(JASON) == ["没做成：被硬风控拦截：单条 ¥500 ≤ ¥300"] and bot.told(BOSS) == []
    assert bot.live.store.get("Q1") is None
    assert bot.say(JASON, "投 关").startswith("格式：投 关") and bot.take(LIVE_FAST) is None
    assert "查数" in bot.say(JASON, "投")


def test_a_fast_job_that_never_came_back_is_said(bot):
    bot.online()
    bot.say(JASON, "投 查数")
    job = bot.take(LIVE_FAST)
    bot.relay.finish(job["id"], {"ok": False, "text": "", "error": "投放引擎没有给出结果"})
    bot.relay.tick()
    assert bot.told(JASON) == ["这条投放指令没做成（worker 掉线或出错），请重发"]


def test_old_messages_and_other_people_are_not_commands(bot):
    bot.online()
    assert bot.say(JASON, "投 查数", timestamp=NOW - 400) is None and bot.trace.notes["ended_by"] == "live_ops"
    assert bot.take(LIVE_FAST) is None                                    # 启动时重放的旧消息：不执行
    bot.say(STRANGER, "投 查数")
    assert bot.trace.notes["ended_by"] == "silence" and bot.take(LIVE_FAST) is None
    bot.router.handle({**private_msg("g1", "投 查数", sender_id=JASON), "is_group": True, "chat_id": "r@chatroom"})
    assert bot.trace.notes["ended_by"] == "silence" and bot.take(LIVE_FAST) is None
    bot.say(JASON, "今天辛苦了")
    assert bot.trace.notes["ended_by"] == "silence"


# ---- 路由：显式审批码与权责分离 --------------------------------------------------------------------------------------

def test_only_the_approver_typing_the_code_commits(bot):
    bot.plan_ready()
    assert bot.say(JASON, "确认 Q1") == "只有审批人能确认执行"                 # 提需求的人不能自己批
    for vague in ("好的", "行", "可以", "同意", "确认", "好的 Q1", "OK"):
        bot.say(BOSS, vague)
        assert bot.trace.notes["ended_by"] != "live_ops", vague
    assert bot.say(BOSS, "[语音] 确认 Q1。", msg_type=34) == "语音不能审批：请打字发审批码"
    assert bot.take(LIVE_FAST) is None and bot.live.store.get("Q1")["status"] == "pending"
    assert bot.relay.store.counts().get("pending", 0) == len(
        [j for j in bot.relay.store.list_jobs() if j["status"] == "pending"])        # 那几句「好的」成了 cc 任务，不是批准
    assert bot.say(BOSS, "确认 Q1") == "Q1 执行中"
    assert bot.say(BOSS, "确认 Q1") == "Q1 现在是「执行中」，不能执行"          # 连发两条只出一个 commit
    job = bot.take(LIVE_FAST)
    assert job["meta"] == {"op": "commit", "plan_id": "Q1", "digest": DIGEST, "approved_by": BOSS, "force_close": False}
    assert bot.take(LIVE_FAST) is None
    bot.answer(job, 0, {"ok": True, "plan_id": "Q1", "state": "verified_success", "receipt": "✅ Q1｜结束素材追投 已执行并核实"})
    assert bot.told(BOSS)[-1] == bot.told(JASON)[-1] == "✅ Q1｜结束素材追投 已执行并核实"
    assert bot.live.store.get("Q1")["status"] == "done"
    assert bot.say(BOSS, "确认 Q1") == "Q1 现在是「已执行」，不能执行"
    kinds = [e["kind"] for e in bot.live.store.events("Q1")]
    assert kinds == ["prepare", "approve_refused", "approve", "commit_ok"]
    assert bot.say(BOSS, "确认 Q9") == "没有 Q9 这张单"


def test_fresh_read_abort_then_force_close(bot):
    bot.plan_ready()
    assert bot.say(BOSS, "强关 Q1") == "Q1 没被「刚出单」拦过：正常发「确认 Q1」"
    bot.say(BOSS, "确认 Q1")
    bot.answer(bot.take(LIVE_FAST), 41, {"ok": False, "exit_code": 41, "message": "刚新出单已拦截。强关请发「强关 Q1」"})
    assert bot.live.store.get("Q1")["status"] == "fresh_aborted" and "强关 Q1" in bot.told(BOSS)[-1]
    assert bot.say(JASON, "强关 Q1") == "只有审批人能确认执行"
    assert bot.say(BOSS, "[语音] 强关 Q1", msg_type=34) == "语音不能审批：请打字发审批码"
    assert bot.say(BOSS, "强关 Q1") == "Q1 执行中"
    job = bot.take(LIVE_FAST)
    assert job["meta"]["force_close"] is True and job["meta"]["approved_by"] == BOSS
    bot.answer(job, 0, {"ok": True, "state": "verified_success", "receipt": "✅ Q1 已执行"})
    assert bot.live.store.get("Q1")["status"] == "done"


@pytest.mark.parametrize("exit_code,result,status", [
    (1, {"ok": False, "state": "uncertain", "receipt": "⚠️ Q1 结果不确定"}, "uncertain"),
    (130, {"ok": False, "state": "uncertain", "receipt": "⚠️ Q1 结果不确定"}, "uncertain"),
    (76, {"ok": False, "state": "uncertain", "receipt": "⚠️ Q1 结果不确定"}, "uncertain"),
    (1, {"ok": False, "state": "failed", "receipt": "❌ Q1 未执行"}, "failed"),
    (40, {"ok": False, "message": "不是审批人，不执行"}, "failed"),
    (2, {"ok": False, "message": "Q1 已过期，请重新出单"}, "failed"),
    (42, {"ok": False, "state": "verified_success", "receipt": "✅ Q1 已执行"}, "done"),
    (42, {"ok": False, "state": "uncertain", "message": "Q1 已执行过（uncertain），不重放"}, "uncertain"),
    (43, {"ok": False, "message": "有另一条写操作在途"}, "pending"),
])
def test_commit_outcomes_become_plan_states(bot, exit_code, result, status):
    bot.plan_ready()
    bot.say(BOSS, "确认 Q1")
    bot.answer(bot.take(LIVE_FAST), exit_code, result)
    assert bot.live.store.get("Q1")["status"] == status
    assert bot.told(BOSS)[-1] and bot.told(JASON)[-1] == bot.told(BOSS)[-1]
    assert bot.take(LIVE_FAST) is None                                    # 机器人从不自己重试


def test_a_commit_whose_answer_was_lost_is_uncertain_never_resent(bot):
    bot.plan_ready()
    bot.say(BOSS, "确认 Q1")
    job = bot.take(LIVE_FAST)
    bot.clock.now += 200                                                  # 没有心跳：任务丢了
    bot.relay.tick()
    assert bot.relay.store.get(job["id"])["status"] == "lost"
    assert bot.live.store.get("Q1")["status"] == "uncertain" and "不要重发" in bot.told(BOSS)[-1]
    assert bot.say(BOSS, "确认 Q1", timestamp=int(bot.clock.now)) == "Q1 现在是「结果不确定」，不能执行"
    assert bot.take(LIVE_FAST) is None


def test_reject_and_expiry(bot):
    bot.plan_ready("Q1")
    bot.live.store.add_plan(plan_id="Q2", action="plan_roi", digest=DIGEST, requester=BOSS, approver=BOSS,
                            source="fast", card_text="卡", budget_delta=0, expires_at=NOW + 300, now=NOW)
    assert bot.say(JASON, "取消 Q2") == "Q2 只有审批人或提这张单的人能取消"
    assert bot.say(JASON, "取消 Q1") == "Q1 已取消，不会执行"                  # 自己提的单自己能撤
    assert bot.say(BOSS, "确认 Q1") == "Q1 现在是「已拒绝」，不能执行"
    assert bot.say(BOSS, "拒绝 Q1") == "Q1 现在是「已拒绝」，不用取消"
    status = bot.say(BOSS, "投 状态")
    assert "Q2｜待审批" in status and "Q1" not in status and "快轨在线" in status
    bot.clock.now += 301
    assert bot.say(BOSS, "确认 Q2", timestamp=int(bot.clock.now)) == "Q2 现在是「已过期」，不能执行"
    assert bot.take(LIVE_FAST) is None
    assert "没有待审批的单" in bot.say(BOSS, "投 待批", timestamp=int(bot.clock.now))


def test_a_requester_never_reaches_cc(bot):
    for text in ("cc 帮我改一下代码", "cc 项目", "cc 切到 webot", "帮我改一下代码"):
        assert bot.say(JASON, text) is None and bot.trace.notes["ended_by"] == "silence", text
    assert bot.relay.store.list_jobs() == []
    assert bot.say(BOSS, "cc 看一下日志") and bot.trace.notes["ended_by"] == "claude_relay"     # 老板的 cc 照旧
    assert [j["kind"] for j in bot.relay.store.list_jobs()] == ["admin"]


def test_relay_only_does_not_swallow_commands_or_codes(tmp_path):
    bot = Bot(tmp_path, claude_relay_only="on")
    bot.plan_ready(requester=BOSS)
    bot.say(BOSS, "投 查数")
    assert bot.trace.notes["ended_by"] == "live_ops"
    assert bot.say(BOSS, "确认 Q1") == "Q1 执行中" and bot.trace.notes["ended_by"] == "live_ops"
    assert {j["kind"] for j in bot.relay.store.list_jobs()} == {LIVE_FAST}
    bot.say(BOSS, "好的")                                                 # 「只做中转」时这是 cc 任务，从来不是批准
    assert bot.trace.notes["ended_by"] == "claude_relay" and bot.live.store.get("Q1")["status"] == "committing"


def test_with_the_switch_off_nothing_changes(tmp_path):
    bot = Bot(tmp_path, live=False)
    bot.say(JASON, "投 查数")
    assert bot.trace.notes["ended_by"] == "silence"
    bot.say(BOSS, "确认 Q1")
    assert bot.trace.notes["ended_by"] == "silence" and bot.relay.store.list_jobs() == []


def test_a_failing_service_ends_the_route_without_a_task(bot):
    bot.live.handle = lambda msg: 1 / 0
    assert "出错" in bot.say(JASON, "投 查数") and bot.trace.notes["ended_by"] == "live_ops"
    bot.say(JASON, "随便说说")
    assert bot.trace.notes["ended_by"] == "silence"


# ---- 慢轨参谋 --------------------------------------------------------------------------------------------------------

def test_the_adviser_never_blocks_the_fast_track(bot):
    bot.online()
    assert bot.say(JASON, "投 帮我看下刚才掉流速的原因并出调整单") == "收到，参谋在看"
    slow = bot.take(LIVE_AI)
    assert slow["kind"] == LIVE_AI and slow["text"] == "帮我看下刚才掉流速的原因并出调整单"
    assert bot.relay.store.get(slow["id"])["status"] == "running"
    bot.say(JASON, "投 查数")                                             # 参谋还在跑：快轨照样马上被领走
    fast = bot.take(LIVE_FAST)
    assert fast is not None and fast["meta"]["op"] == "snapshot"
    bot.answer(fast, 0, {"ok": True, "summary_text": "快报"})
    assert bot.told(JASON)[-1] == "快报" and bot.relay.store.get(slow["id"])["status"] == "running"


def test_the_advisers_answer_and_its_plans(bot):
    bot.online()
    bot.say(JASON, "投 帮我出个关停单")
    job = bot.take(LIVE_AI)
    answer = {"text": "放量 #1 花了 26 元没出单，建议关掉。已出单 Q5。",
              "plans": [{"plan_id": "Q5", "digest": DIGEST, "action": "heat_stop", "expires_ts": NOW + 300,
                         "budget_delta_yuan": 0, "card_text": "【待审批 Q5｜结束素材追投】"},
                        {"plan_id": "Q6", "digest": "sha256:short", "action": "heat_stop", "card_text": "坏的"}]}
    bot.relay.finish(job["id"], {"ok": True, "text": json.dumps(answer, ensure_ascii=False), "session_id": "sess-live-1"})
    bot.relay.tick()
    assert bot.told(JASON)[0] == answer["text"] and "已出单 Q5，等审批人确认" in bot.told(JASON)
    assert "出的单不完整，没有登记" in bot.told(JASON)
    assert bot.told(BOSS) == ["【待审批 Q5｜结束素材追投】"]
    assert bot.live.store.get("Q5")["source"] == "ai" and bot.live.store.get("Q6") is None
    assert bot.say(JASON, "确认 Q5") == "只有审批人能确认执行"                 # 参谋出的单一样要审批人批


def test_the_adviser_keeps_its_own_session(bot):
    bot.online()
    bot.say(BOSS, "投 看看流速")
    job = bot.take(LIVE_AI)
    assert job["session_id"] is None
    bot.relay.finish(job["id"], {"ok": True, "text": json.dumps({"text": "好", "plans": []}), "session_id": "sess-live-1"})
    bot.say(BOSS, "cc 看一下日志")
    assert bot.relay.next_job(0, ("admin",))["session_id"] is None        # cc 不接参谋的会话
    bot.say(BOSS, "投 再看看")
    assert bot.take(LIVE_AI)["session_id"] == "sess-live-1"
    assert session_key(LIVE_AI, BOSS) != BOSS and session_key("admin", BOSS) == BOSS
    assert "新的一场「晚场」" in bot.say(BOSS, "投 新场 晚场")
    for job in bot.relay.store.list_jobs():
        bot.relay.finish(job["id"], {"ok": True, "text": "{}"})
    bot.say(BOSS, "投 开播了")
    assert bot.take(LIVE_AI)["session_id"] is None


def test_an_adviser_that_failed_is_said(bot):
    bot.online()
    bot.say(JASON, "投 看看流速")
    bot.relay.finish(bot.take(LIVE_AI)["id"], {"ok": False, "text": "", "error": "timeout"})
    bot.relay.tick()
    assert bot.told(JASON) == ["参谋这次没答上来（超时或出错），请再发一次"]


# ---- 中转：新 kind、回传文件、/relay/live-push -----------------------------------------------------------------------

def test_only_running_live_and_prm_jobs_take_files_back(bot):
    bot.online()
    bot.say(BOSS, "cc 看一下日志")
    admin = bot.relay.next_job(0, ("admin",))
    assert bot.relay.outfile(admin["id"], "x.png", lambda n: b"data", 4) is None
    bot.say(JASON, "投 查数")
    queued = [j for j in bot.relay.store.list_jobs() if j["kind"] == LIVE_FAST][0]
    assert bot.relay.outfile(queued["id"], "x.png", lambda n: b"data", 4) is None            # 还没被领走
    job = bot.take(LIVE_FAST)
    assert bot.relay.outfile(job["id"], "x.png", lambda n: b"data", 4)["size"] == 4


def call(url, method="GET", body=None, token=TOKEN):
    request = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), method=method)
    request.add_header("Authorization", f"Bearer {token}")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=10) as response:
            text = response.read()
            return response.status, json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def serve(bot):
    bot.relay.start()
    host, port = bot.relay.address
    return f"http://{host}:{port}"


def test_health_names_the_live_kinds_only_while_on(tmp_path):
    on, off = Bot(tmp_path / "on"), Bot(tmp_path / "off", live=False)
    try:
        assert call(serve(on) + "/relay/health")[1]["kinds"] == ["admin", "prm", "live_fast", "live_ai"]
        assert call(serve(off) + "/relay/health")[1]["kinds"] == ["admin", "prm"]
        assert call(serve(off) + "/relay/live-push", "POST", {"kind": "alert", "text": "x"}) == (404, {"error": "not found"})
        status, job = call(serve(on) + "/relay/next?wait=0")
        assert status == 204                                              # 没写 kinds 的旧 worker 领不到投放任务
    finally:
        on.relay.stop()
        off.relay.stop()


def test_live_push_over_http(bot):
    url = serve(bot) + "/relay/live-push"
    try:
        picture = bot.workspace / "reports" / "snap-1.png"
        picture.write_bytes(b"PNG")
        assert call(url, "POST", {"kind": "report", "text": "16:15 战报", "image_path": str(picture)}) == (200, {"sent": True})
        assert bot.sent == [(BOSS, "16:15 战报")] and bot.files == [(BOSS, str(picture.resolve()))]
        assert call(url, "POST", {"kind": "alert", "text": "x"}, token="wrong")[0] == 401
        card = {"source": "sentinel", "kind": "approval_card", "text": "【待审批 Q7｜结束素材追投】",
                "plan": {"plan_id": "Q7", "digest": DIGEST, "action": "heat_stop", "expires_at": NOW + 300}}
        assert call(url, "POST", card) == (200, {"sent": True})
        assert bot.sent[-1] == (BOSS, "【待审批 Q7｜结束素材追投】")
        plan = bot.live.store.get("Q7")
        assert (plan["source"], plan["requester_chat_id"], plan["status"]) == ("sentinel", BOSS, "pending")
        assert bot.say(BOSS, "确认 Q7") is not None and bot.take(LIVE_FAST)["meta"]["plan_id"] == "Q7"
    finally:
        bot.relay.stop()


def test_live_push_decides_the_receiver_itself(bot):
    push = lambda body, address="127.0.0.1": bot.live.push(body, address)       # noqa: E731
    outside = bot.workspace.parent / "secret.png"
    outside.write_bytes(b"x")
    (bot.workspace / "reports" / "note.txt").write_text("x", encoding="utf-8")
    (bot.workspace / "limits.json").write_text("{}", encoding="utf-8")
    for body in ({"kind": "alert", "text": "x", "to": JASON}, {"kind": "alert", "text": "x", "chat_id": JASON},
                 {"kind": "shout", "text": "x"}, {"kind": "alert", "text": " "}, {"kind": "alert"}, "text", None,
                 {"kind": "alert", "text": "x", "source": "Bad Source"},
                 {"kind": "report", "text": "x", "image_path": str(outside)},
                 {"kind": "report", "text": "x", "image_path": str(bot.workspace / "reports" / ".." / ".." / "secret.png")},
                 {"kind": "report", "text": "x", "image_path": str(bot.workspace / "reports" / "note.txt")},
                 {"kind": "report", "text": "x", "image_path": str(bot.workspace / "limits.json")},
                 {"kind": "report", "text": "x", "image_path": str(bot.workspace / "reports" / "missing.png")}):
        assert push(body)[0] == 400, body
    assert push({"kind": "alert", "text": "x" * 4001})[0] == 413
    assert push({"kind": "alert", "text": "x"}, "192.168.1.8")[0] == 403         # 只收本机的
    assert push({"kind": "approval_card", "text": "卡", "plan": {"plan_id": "Q8", "digest": "nope"}})[0] == 409
    assert bot.sent == [] and bot.files == [] and bot.live.store.get("Q8") is None
    assert push({"kind": "alert", "text": "千川登录失效"}) == (200, {"sent": True})
    assert push({"kind": "report", "text": "战报"}) == (200, {"sent": True})
    assert bot.sent == [(BOSS, "千川登录失效"), (BOSS, "战报")]                    # 默认只发审批人
    bot.creators.add(BOSS)                                                       # 审批人的 wxid 是位达人：不发
    assert push({"kind": "alert", "text": "x"})[0] == 409 and len(bot.sent) == 2


def test_reports_can_be_copied_to_requesters_alerts_never(tmp_path):
    bot = Bot(tmp_path, live_ops_report_to_requesters="on")
    assert bot.live.push({"kind": "report", "text": "战报"}, "127.0.0.1")[0] == 200
    assert bot.live.push({"kind": "alert", "text": "告警"}, "127.0.0.1")[0] == 200
    assert bot.sent == [(BOSS, "战报"), (JASON, "战报"), (BOSS, "告警")]


def test_the_store_moves_a_plan_once():
    store = LiveOpsStore(":memory:")
    assert store.add_plan(plan_id="Q1", action="heat_stop", digest=DIGEST, requester=JASON, approver=BOSS,
                          source="fast", card_text="卡", budget_delta=0, expires_at=NOW + 300, now=NOW)
    assert not store.add_plan(plan_id="Q1", action="x", digest=DIGEST, requester=BOSS, approver=BOSS, source="ai",
                              card_text="别的", budget_delta=9, expires_at=NOW, now=NOW)
    results = []
    threads = [threading.Thread(target=lambda: results.append(store.move("Q1", "committing", only_from=("pending",))))
               for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(results) == [False] * 7 + [True] and store.get("Q1")["source"] == "fast"
    assert store.expire(NOW + 999) == 0 and store.get("Q1")["status"] == "committing"


# ---- 配置 ------------------------------------------------------------------------------------------------------------

def config_errors(**overrides):
    values = dict(live_ops_enabled="on", claude_relay="on", claude_relay_token=TOKEN, admin_wxid=BOSS,
                  claude_relay_prefix="cc", live_ops_prefix="投", live_ops_approver_wxid=BOSS,
                  live_ops_requester_wxids=[JASON], live_ops_workspace="/srv/live-ops-workspace")
    values.update(overrides)
    try:
        _validate_config(values)
    except RuntimeError as e:
        return str(e)
    return ""


def test_config_rules():
    assert "LIVE_OPS" not in config_errors()
    assert "LIVE_OPS" not in config_errors(live_ops_enabled="off", live_ops_approver_wxid="", live_ops_workspace="")
    assert "LIVE_OPS_ENABLED must be off or on" in config_errors(live_ops_enabled="yes")
    assert "needs CLAUDE_RELAY=on" in config_errors(claude_relay="off")
    assert "edge side" in config_errors(wechat_backend="edge")
    assert "LIVE_OPS_PREFIX must be 1-6" in config_errors(live_ops_prefix="投 放")
    assert "LIVE_OPS_PREFIX must be 1-6" in config_errors(live_ops_prefix="投放投放投放投")
    assert "differ from CLAUDE_RELAY_PREFIX" in config_errors(live_ops_prefix="cc")
    assert "LIVE_OPS_APPROVER_WXID" in config_errors(live_ops_approver_wxid="")
    assert "LIVE_OPS_APPROVER_WXID" in config_errors(live_ops_approver_wxid="123@chatroom")
    assert "never a group" in config_errors(live_ops_requester_wxids=["9@chatroom"])
    assert "LIVE_OPS_WORKSPACE" in config_errors(live_ops_workspace="relative/path")
    assert "LIVE_OPS_REPORT_TO_REQUESTERS" in config_errors(live_ops_report_to_requesters="maybe")
    example = (ROOT / ".env.example").read_text(encoding="utf-8")
    for key in ("LIVE_OPS_ENABLED=off", "LIVE_OPS_PREFIX=投", "LIVE_OPS_APPROVER_WXID=", "LIVE_OPS_REQUESTER_WXIDS=",
                "LIVE_OPS_REPORT_TO_REQUESTERS=off", "LIVE_OPS_DB=", "LIVE_OPS_WORKSPACE=", "LIVE_OPS_DY_DIR",
                "LIVE_OPS_JOB_DIR"):
        assert key in example, key


# ---- worker：快慢双轨 ------------------------------------------------------------------------------------------------

@pytest.fixture
def worker(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("claude_relay_worker_live", ROOT / "tools/claude_relay/worker.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "HOME_DIR", tmp_path / "home")
    return module


@pytest.fixture
def live_settings(tmp_path):
    workspace = tmp_path / "live-ops-workspace"
    (workspace / "plans").mkdir(parents=True)
    (workspace / "limits.json").write_text("{}", encoding="utf-8")
    return {"live_ops": {"workspace": str(workspace), "dy_dir": str(tmp_path / "dy"), "model": "claude-x"},
            "claude_bin": "claude", "prm_workspace": ""}


def test_worker_kinds_locks_and_defaults(worker, live_settings):
    assert worker.ALL_KINDS == ("admin", "prm") and worker.DEFAULTS["live_ops"] == {}
    assert worker.parse_kinds("live_fast") == ("live_fast",) and worker.parse_kinds("live_ai") == ("live_ai",)
    with pytest.raises(SystemExit):
        worker.parse_kinds("live")
    assert worker.LOCK_FILES["live_fast"] == "worker-live-fast.lock" and worker.LOCK_FILES["live_ai"] == "worker-live-ai.lock"
    assert worker.worker_kinds(live_settings) == ["admin"]                                # 默认 worker 不接投放
    assert worker.worker_kinds(live_settings, ("live_fast",)) == ["live_fast"]
    assert worker.worker_kinds({**live_settings, "live_ops": {}}, ("live_fast", "live_ai")) == []
    assert worker.live_workspace({"live_ops": {"workspace": "relative"}})[0] is None
    fast, slow = worker.single_instance(("live_fast",)), worker.single_instance(("live_ai",))
    try:
        assert fast and slow and worker.single_instance(("live_fast",)) is None           # 两条轨各一把锁，互不相干
    finally:
        [h.close() for h in fast + slow]
    refused = worker.do_job(live_settings, {"id": 1, "kind": "live_fast", "meta": {"op": "commit"}}, None, None,
                            kinds=("admin", "prm"))
    assert refused["ok"] is False and "不做 live_fast" in refused["error"]


def test_fast_job_arguments(worker):
    args = worker.live_fast_args
    assert args({"op": "doctor"}) == ["doctor"] and args({"op": "snapshot"})[:2] == ["snapshot", "--fresh"]
    prepare = args({"op": "prepare", "action": "heat_stop", "params": {"task": "#1"}, "requester": JASON})
    assert prepare == ["prepare", "--action", "heat_stop", "--params", '{"task": "#1"}', "--requester", JASON,
                       "--source", "fast"]
    commit = {"op": "commit", "plan_id": "Q1", "digest": DIGEST, "approved_by": BOSS}
    assert args(commit) == ["commit", "--plan-id", "Q1", "--digest", DIGEST, "--approved-by", BOSS]
    assert args({**commit, "force_close": True})[-1] == "--force-close"
    assert args({**commit, "force_close": "yes"})[-1] == BOSS                             # 只认真的 True
    for bad in ({}, {"op": "execute"}, {"op": "commit", "plan_id": "Q1"}, {"op": "prepare", "action": "heat_stop"},
                {"op": "prepare", "action": "x", "params": "{}"}):
        assert args(bad) is None, bad
    assert all("--execute" not in " ".join(args(m)) for m in (commit, {"op": "snapshot"}))     # 这个词只在引擎里


def test_fast_job_passes_the_engines_answer_on(worker, live_settings, monkeypatch, tmp_path):
    calls, uploads = [], []
    picture = tmp_path / "snap.png"
    picture.write_bytes(b"PNG")
    answers = {"snapshot": (0, {"ok": True, "summary_text": "快报", "png_path": str(picture)}),
               "prepare": (40, {"ok": False, "exit_code": 40, "message": "被硬风控拦截"}), "doctor": (1, None)}

    def engine(settings, workspace, args):
        calls.append((str(workspace), args))
        return answers[args[0]]
    monkeypatch.setattr(worker, "run_live_engine", engine)
    client = SimpleNamespace(upload=lambda job_id, path, name: uploads.append((job_id, name)))
    done = worker.do_job(live_settings, {"id": 7, "kind": "live_fast", "meta": {"op": "snapshot"}}, client, None,
                         kinds=("live_fast",))
    assert done["ok"] and json.loads(done["text"]) == {"op": "snapshot", "exit_code": 0, "result": answers["snapshot"][1]}
    assert uploads == [(7, "snap.png")] and calls[0][0] == live_settings["live_ops"]["workspace"]
    refused = worker.do_live_fast_job(live_settings, {"id": 8, "meta": {"op": "prepare", "action": "heat_start",
                                                                       "params": {"budget": 500}}}, client)
    assert refused["ok"] and json.loads(refused["text"])["exit_code"] == 40               # 被风控拦也是一个答案
    silent = worker.do_live_fast_job(live_settings, {"id": 9, "meta": {"op": "doctor"}}, client)
    assert silent["ok"] is False and "没有给出结果" in silent["error"]
    unknown = worker.do_live_fast_job(live_settings, {"id": 10, "meta": {"op": "execute"}}, client)
    assert unknown["ok"] is False and len(calls) == 3
    assert worker.live_env(live_settings, Path("/ws")) == {"LIVE_OPS_WORKSPACE": "/ws",
                                                           "LIVE_OPS_DY_DIR": live_settings["live_ops"]["dy_dir"]}


def test_the_advisers_claude_is_boxed_in(worker, live_settings, monkeypatch):
    monkeypatch.setattr(worker, "find_claude", lambda configured="": "claude")
    cmd = worker.live_ai_command({**live_settings, "extra_args": ["--dangerously-skip-permissions"],
                                  "permission_mode": "auto"}, "sess-1", (Path("/inbox/job-3"),))
    assert cmd[cmd.index("--permission-mode") + 1] == "default" and "auto" not in cmd
    assert "--dangerously-skip-permissions" not in cmd
    assert cmd[cmd.index("--tools") + 1] == "Read,Grep,Glob,Edit,Write,Bash"
    for tool in ("WebFetch", "WebSearch", "Agent", "Task"):
        assert tool in cmd[cmd.index("--disallowedTools") + 1]
    assert cmd[cmd.index("--resume") + 1] == "sess-1" and cmd[cmd.index("--model") + 1] == "claude-x"
    assert cmd[cmd.index("--add-dir") + 1] == str(Path("/inbox/job-3"))
    hooks = json.loads(cmd[cmd.index("--settings") + 1])["hooks"]
    command = hooks["PreToolUse"][0]["hooks"][0]["command"]
    assert hooks["PreToolUse"][0]["matcher"] == "*" and "qc_hook.py" in command and command.endswith("|| exit 2")
    note = cmd[cmd.index("--append-system-prompt") + 1]
    assert "qc_engine.py prepare" in note and "--source ai" in note and "qc_engine.py commit" not in note
    # 解释器名按系统取：macOS / Linux 没有 python 这个命令（真 claude 实测 exit 127），钩子两种都认
    assert f"\n{worker.LIVE_AI_PYTHON} -X utf8 " in note and "{python}" not in note and "{engine}" not in note
    assert worker.LIVE_AI_PYTHON == ("python" if worker.oscompat.IS_WINDOWS else "python3")
    assert worker.LIVE_AI_PYTHON in ("python", "python3")          # qc_hook.INTERPRETERS 里都有
    assert "--execute" not in " ".join(cmd)


def test_the_advisers_job_reports_only_the_plans_it_made(worker, live_settings, monkeypatch):
    workspace = Path(live_settings["live_ops"]["workspace"])
    seen = {}

    def claude(settings, job, cwd, client, stopper, session_id, add_dirs=(), *, cmd=None, env_extra=None, **more):
        seen.update(cwd=cwd, env=env_extra, timeout=settings["timeout_min"], text=job["text"])
        for plan_id, source in (("Q3", "ai"), ("Q4", "fast")):
            (workspace / "plans" / f"{plan_id}.json").write_text(json.dumps(
                {"plan_id": plan_id, "digest": DIGEST, "action": "heat_stop", "source": source, "expires_ts": NOW + 300,
                 "budget_delta_yuan": 0, "calls": [["heat-stop", ["--id", "1"]]]}), encoding="utf-8")
            (workspace / "plans" / f"{plan_id}.card.txt").write_text(f"【待审批 {plan_id}】", encoding="utf-8")
        result = {"type": "result", "result": "建议关掉 #1，已出单 Q3", "session_id": "sess-2", "is_error": False}
        return {"stdout": json.dumps(result, ensure_ascii=False), "stderr": "", "returncode": 0, "stopped": None,
                "duration_s": 3.0, "reasked": 0, "written": []}
    monkeypatch.setattr(worker, "run_claude", claude)
    monkeypatch.setattr(worker, "find_claude", lambda configured="": "claude")
    monkeypatch.setattr(worker, "fetch_files", lambda client, job: (None, ""))
    done = worker.do_job(live_settings, {"id": 5, "kind": "live_ai", "text": "帮我出个关停单", "meta": {}, "files": []},
                         None, None, kinds=("live_ai",))
    answer = json.loads(done["text"])
    assert done["ok"] and done["session_id"] == "sess-2" and answer["text"] == "建议关掉 #1，已出单 Q3"
    assert answer["plans"] == [{"plan_id": "Q3", "digest": DIGEST, "action": "heat_stop", "expires_ts": NOW + 300,
                                "budget_delta_yuan": 0, "card_text": "【待审批 Q3】"}]       # 快轨出的 Q4 不算它的
    assert seen["cwd"] == workspace and seen["timeout"] == 5 and seen["text"] == "帮我出个关停单"
    assert seen["env"]["LIVE_OPS_WORKSPACE"] == str(workspace) and "LIVE_OPS_JOB_DIR" not in seen["env"]


def test_start_scripts_ask_for_one_kind_each():
    for kind in ("live_fast", "live_ai"):
        script = (ROOT / "tools" / "claude_relay" / f"start-{kind.replace('_', '-')}-worker.cmd").read_bytes()
        assert f"worker.py --stay-awake --kinds {kind}\r\n".encode() in script and b"--execute" not in script
    example = json.loads((ROOT / "tools" / "claude_relay" / "config.example.json").read_text(encoding="utf-8"))
    assert set(example["live_ops"]) == {"workspace", "dy_dir", "model", "timeout_min", "config_dir"}


# ---- 微信图片 / 文件给参谋 ----------------------------------------------------------------------------------------------

def picture(tmp_path, name="shot.jpg"):
    path = tmp_path / name
    path.write_bytes(b"\xff\xd8\xff picture")
    return {"msg_type": 3, "edge_files": [str(path)]}


def test_a_requesters_picture_waits_for_the_next_adviser_task(bot, tmp_path):
    bot.online()
    reply = bot.say(JASON, "[图片]", **picture(tmp_path))                  # 只属于投放的人：这里暂存并回执
    assert reply == "收到图片，下一条「投 ...」会带上它（现在有 1 个附件，10 分钟内有效）"
    assert bot.trace.notes["ended_by"] == "live_ops" and bot.relay.store.list_jobs() == []
    document = tmp_path / "数据.xlsx"
    document.write_bytes(b"xlsx")
    reply = bot.say(JASON, "[文件]", msg_type=49, file_name="数据.xlsx", edge_files=[str(document)])
    assert reply.startswith("收到文件，下一条「投 ...」会带上它（现在有 2 个附件")
    bot.say(JASON, "投 查数")                                             # 固定口令不动暂存的附件
    fast = bot.take(LIVE_FAST)
    assert bot.relay.store.files(fast["id"]) == []
    assert bot.say(JASON, "投 看看这张图里的数对不对") == "收到，参谋在看（带 2 个附件）"
    job = bot.take(LIVE_AI)
    assert [f["name"] for f in bot.relay.store.files(job["id"])] == ["图片-1.jpg", "数据.xlsx"]
    assert job["text"] == "看看这张图里的数对不对" and job["meta"] == {"requester": JASON}
    bot.relay.finish(job["id"], {"ok": True, "text": json.dumps({"text": "看了", "plans": []})})
    bot.relay.tick()
    assert bot.say(JASON, "投 再看一眼") == "收到，参谋在看"                    # 附件只带一次
    assert bot.relay.store.files(bot.take(LIVE_AI)["id"]) == []


def test_a_held_picture_expires_and_old_or_foreign_ones_pass_on(bot, tmp_path):
    bot.online()
    bot.say(JASON, "[图片]", **picture(tmp_path))
    bot.clock.now += 601
    bot.online()
    assert bot.say(JASON, "投 看图", timestamp=bot.clock.now) == "收到，参谋在看"     # 过了 10 分钟：不带
    assert bot.relay.store.files(bot.take(LIVE_AI)["id"]) == []
    bot.say(JASON, "[图片]", timestamp=bot.clock.now - 3600, **picture(tmp_path))      # 启动时重放的旧图
    assert bot.trace.notes["ended_by"] != "live_ops"
    bot.say(STRANGER, "[图片]", **picture(tmp_path))
    assert bot.trace.notes["ended_by"] != "live_ops" and bot.relay.take_held(STRANGER) == []
    assert bot.relay.take_held(JASON) == []


def test_a_picture_that_is_gone_is_said_not_sent(bot, tmp_path):
    bot.online()
    bot.say(JASON, "[图片]", msg_type=3, edge_files=[str(tmp_path / "missing.jpg")])
    reply = bot.say(JASON, "投 看图")
    assert reply.startswith("收到，参谋在看（") and "没带上" in reply
    assert bot.relay.store.files(bot.take(LIVE_AI)["id"]) == []


def test_the_boss_shares_one_queue_with_cc_whoever_comes_first_takes_it(bot, tmp_path):
    bot.online()
    bot.say(BOSS, "[图片]", **picture(tmp_path))                          # 老板也能用 cc：中转自己收，这一步不接也不回执
    assert bot.trace.notes["ended_by"] != "live_ops"
    assert not any("会带上它" in text for text in bot.told(BOSS))
    assert "带 1 个附件" in bot.say(BOSS, "cc 看一下这张图")                   # 回归：发图后走 cc，图不丢
    assert bot.trace.notes["ended_by"] == "claude_relay"
    cc = [j for j in bot.relay.store.list_jobs() if j["kind"] == "admin"][0]
    assert [f["name"] for f in bot.relay.store.files(cc["id"])] == ["图片-1.jpg"]
    assert bot.say(BOSS, "投 看一下这张图") == "收到，参谋在看"                 # 已经被 cc 带走，不会两边都带
    assert bot.relay.store.files(bot.take(LIVE_AI)["id"]) == []
    bot.say(BOSS, "[图片]", **picture(tmp_path))
    bot.say(BOSS, "投 状态")                                              # 本地口令也不动它
    assert bot.say(BOSS, "投 这张呢") == "收到，参谋在看（带 1 个附件）"         # 这次「投」先来：归参谋
    assert len(bot.relay.store.files(bot.take(LIVE_AI)["id"])) == 1
    bot.say(BOSS, "cc 再看一下")
    assert bot.relay.store.files(max(j["id"] for j in bot.relay.store.list_jobs() if j["kind"] == "admin")) == []


def test_relay_only_keeps_its_own_picture_receipt(tmp_path):
    bot = Bot(tmp_path, claude_relay_only="on")
    reply = bot.say(BOSS, "[图片]", **picture(tmp_path))
    assert reply.startswith("收到图片，下一个任务会带上它") and bot.trace.notes["ended_by"] == "claude_relay"


# ---- 批量审批码 --------------------------------------------------------------------------------------------------------

def test_batch_codes_grammar():
    six = ("Q1", "Q2", "Q3", "Q4", "Q5", "Q6")
    for verb, kind in (("确认", "approve"), ("执行", "approve"), ("拒绝", "reject"), ("取消", "reject"), ("强关", "force")):
        for form in ("Q1-Q6", "Q1~Q6", "Q1到Q6", "Q1至Q6", "Q1 - Q6", "q1-6", "#Q1-#Q6"):
            cmd = parse_code(f"{verb} {form}")
            assert (cmd.kind, cmd.plan_ids, cmd.plan_id) == (kind, six, "Q1"), (verb, form)
        for form in ("Q1 Q2 Q3", "Q1, Q2, Q3", "Q1，Q2，Q3", "Q1、Q2、Q3", "Q1,Q2,Q3"):
            assert parse_code(f"{verb}{form}").plan_ids == ("Q1", "Q2", "Q3"), (verb, form)
    assert parse_code("确认 Q1 Q3").plan_ids == ("Q1", "Q3") and parse_code("确认 Q7").plan_ids == ("Q7",)
    assert parse_code("确认 Q3 Q1-Q4 Q3").plan_ids == ("Q3", "Q1", "Q2", "Q4")       # 按写的顺序，不重复
    assert parse_code("确认 Q1-Q20").plan_ids[-1] == "Q20" and len(parse_code("确认 Q1-Q20").plan_ids) == 20
    for wrong in ("确认 Q6-Q1", "确认 Q1-Q21", "拒绝 Q1-Q9999", "确认 Q1-Q15 Q16-Q30"):
        cmd = parse_code(wrong)
        assert cmd.kind == "usage" and cmd.plan_ids == () and "什么都没动" in cmd.text, wrong
    for vague in ("好的 Q1-Q6", "ok Q1 Q2", "确认 1-6", "确认 Q1-", "确认 Q1 吧", "确认 全部", "全部确认", "确认 Q1-Q6 可以",
                  "确认Q1Q2", "Q1-Q6"):
        assert parse_code(vague) is None, vague


def plans_ready(bot, numbers, requester=JASON):
    """参谋一次出的几张单，都已登记、审批卡已发。"""
    bot.online()
    bot.say(requester, "投 出几张关停单")
    job = bot.take(LIVE_AI)
    plans = [{"plan_id": f"Q{n}", "digest": DIGEST, "action": "heat_stop", "expires_ts": bot.clock.now + 300,
              "budget_delta_yuan": 0, "card_text": f"【待审批 Q{n}｜结束素材追投】"} for n in numbers]
    bot.relay.finish(job["id"], {"ok": True, "text": json.dumps({"text": "", "plans": plans}, ensure_ascii=False)})
    bot.relay.tick()


def commits(bot):
    out = []
    while True:
        job = bot.take(LIVE_FAST)
        if job is None:
            return out
        out.append(job)


def test_a_range_commits_each_plan_in_order_with_one_receipt(bot):
    plans_ready(bot, range(1, 7))
    assert bot.say(JASON, "确认 Q1-Q6").count("只有审批人能确认执行") == 6 and commits(bot) == []
    assert bot.say(BOSS, "[语音] 确认 Q1-Q6。", msg_type=34) == "语音不能审批：请打字发审批码"
    assert bot.say(BOSS, "[语音] 确认 Q6到Q1", msg_type=34) == "语音不能审批：请打字发审批码"
    assert commits(bot) == [] and bot.live.store.get("Q3")["status"] == "pending"
    reply = bot.say(BOSS, "确认 Q1-Q6")
    assert reply.splitlines() == ["批量确认 6 张：", *(f"· Q{n} 执行中" for n in range(1, 7))]
    jobs = commits(bot)                                                  # 一张一个任务，按顺序，各带各的摘要
    assert [j["meta"]["plan_id"] for j in jobs] == [f"Q{n}" for n in range(1, 7)]
    assert all(j["meta"]["op"] == "commit" and j["meta"]["approved_by"] == BOSS and not j["meta"]["force_close"] for j in jobs)
    assert [j["id"] for j in jobs] == sorted(j["id"] for j in jobs)
    assert bot.say(BOSS, "确认 Q1-Q6").count("现在是「执行中」，不能执行") == 6 and commits(bot) == []    # 再发一遍不重复提交


def test_a_list_skips_what_cannot_be_approved_and_says_why(bot):
    plans_ready(bot, (1, 2, 3))
    assert bot.say(BOSS, "拒绝 Q2") == "Q2 已取消，不会执行"
    reply = bot.say(BOSS, "确认 Q1 Q2 Q3 Q9")
    assert reply.splitlines() == ["批量确认 4 张：", "· Q1 执行中", "· Q2 现在是「已拒绝」，不能执行", "· Q3 执行中",
                                  "· 没有 Q9 这张单"]
    assert [j["meta"]["plan_id"] for j in commits(bot)] == ["Q1", "Q3"]
    assert bot.live.store.get("Q2")["status"] == "rejected"


def test_two_of_three_and_a_batch_rejection(bot):
    plans_ready(bot, (1, 2, 3, 4))
    assert bot.say(BOSS, "确认 Q1 Q3").splitlines() == ["批量确认 2 张：", "· Q1 执行中", "· Q3 执行中"]
    assert [j["meta"]["plan_id"] for j in commits(bot)] == ["Q1", "Q3"]
    assert [bot.live.store.get(f"Q{n}")["status"] for n in (2, 4)] == ["pending", "pending"]
    reply = bot.say(BOSS, "拒绝 Q1-Q3")
    assert reply.splitlines() == ["批量取消 3 张：", "· Q1 现在是「执行中」，不用取消", "· Q2 已取消，不会执行",
                                  "· Q3 现在是「执行中」，不用取消"]
    assert commits(bot) == [] and bot.live.store.get("Q4")["status"] == "pending"
    assert "Q2 已被取消" in bot.told(JASON)


def test_reversed_and_oversized_ranges_touch_nothing(bot):
    plans_ready(bot, (1, 2, 3))
    assert "从小到大" in bot.say(BOSS, "确认 Q3-Q1") and bot.trace.notes["ended_by"] == "live_ops"
    assert "一次最多 20 张" in bot.say(BOSS, "确认 Q1-Q9999")
    assert "一次最多 20 张" in bot.say(BOSS, "拒绝 Q1-Q21")
    for vague in ("好的 Q1-Q3", "ok", "全部确认"):
        bot.say(BOSS, vague)
        assert bot.trace.notes["ended_by"] != "live_ops", vague
    assert commits(bot) == [] and [bot.live.store.get(f"Q{n}")["status"] for n in (1, 2, 3)] == ["pending"] * 3


def test_a_batch_with_the_worker_away_says_so_once(bot):
    plans_ready(bot, (1, 2))
    bot.clock.now += 200                                                 # worker 两分多钟没来过
    lines = bot.say(BOSS, "确认 Q1 Q2", timestamp=bot.clock.now).splitlines()
    assert lines[:3] == ["批量确认 2 张：", "· Q1 执行中", "· Q2 执行中"] and len(lines) == 4 and "不在线" in lines[3]


def test_one_plan_failing_in_a_batch_does_not_stop_the_rest(bot, monkeypatch):
    plans_ready(bot, (1, 2, 3))
    real = bot.relay.submit

    def submit(chat, sender, text, **kwargs):
        if text == "commit Q2":
            raise RuntimeError("store is busy")
        return real(chat, sender, text, **kwargs)

    monkeypatch.setattr(bot.relay, "submit", submit)
    assert bot.say(BOSS, "确认 Q1-Q3").splitlines() == ["批量确认 3 张：", "· Q1 执行中", "· Q2 处理出错了，没有执行", "· Q3 执行中"]
    assert bot.live.store.get("Q2")["status"] == "pending"               # 没提交成的那张退回待审批
    assert [j["meta"]["plan_id"] for j in commits(bot)] == ["Q1", "Q3"]


def test_help_and_the_advisers_note_mention_the_new_rules(bot, worker, live_settings, monkeypatch):
    assert "确认 Q1-Q6" in bot.say(JASON, "投")
    monkeypatch.setattr(worker, "find_claude", lambda configured="": "claude")
    cmd = worker.live_ai_command(live_settings, None)
    note = cmd[cmd.index("--append-system-prompt") + 1]
    assert "不要用 Markdown 表格" in note and "① ② ③" in note


def test_a_picture_whose_file_lands_late_still_reaches_the_adviser(bot, tmp_path, monkeypatch):
    """同事的「按名再找」（src/relay/attachments.py NAMED_WAIT_SEC，2026-12-05）和投放传图是同一条 resolve：
    第一眼只有缩略图、原图晚一步落盘的图片，照样跟「投 …」走，不是聊天截图。"""
    from src.relay import attachments
    from src.wechat import media

    attachments._SHOWN_MISSED.clear()
    landed = tmp_path / "landed.jpg"
    slept, shots = [], []

    def sleep(seconds):
        slept.append(seconds)
        if len(slept) == 2:                                              # 第二次复查前原图到了
            landed.write_bytes(b"\xff\xd8\xff full picture")

    monkeypatch.setattr(attachments, "_sleep", sleep)
    monkeypatch.setattr(media, "find_recent_image_path", lambda config, records: "")
    monkeypatch.setattr(media, "find_named_image_path", lambda config, record: str(landed) if landed.is_file() else "")
    bot.online()
    reply = bot.say(JASON, "[图片]", msg_type=3, media_names=["a" * 32],
                    _capture_media_screenshot=lambda: shots.append(1) or "")
    assert reply.startswith("收到图片，下一条「投 ...」会带上它") and slept == []       # 暂存时不找图、不等
    assert bot.say(JASON, "投 看看这张图") == "收到，参谋在看（带 1 个附件）"
    assert slept == [attachments.NAMED_WAIT_EVERY] * 2 and shots == []   # 等到了原图，没有退回聊天截图
    files = bot.relay.store.files(bot.take(LIVE_AI)["id"])
    assert [f["name"] for f in files] == ["图片-1.jpg"] and Path(files[0]["path"]).read_bytes() == landed.read_bytes()
