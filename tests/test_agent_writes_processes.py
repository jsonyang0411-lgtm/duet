"""Two processes on one agent.db (review F4, F5): a terminal talk session and a WeChat watcher at once.

Two ``Proposals`` objects on one file are two processes as far as the database and ``execute.lock`` can tell (every one
opens its own connection and its own lock file descriptor); the last test starts a real second process."""

import subprocess
import sys
import threading

import pytest

from src.agent import proposals as P
from src.agent.filelock import TryLock

from agent_writes_support import Env
from test_agent_writes import FakeKind, fake_propose

ROOT = __import__("pathlib").Path(__file__).resolve().parents[1]


class Gated(FakeKind):
    """Waits at ``enter`` (the platform's CLI lock, held by the bot) until the gate opens; blocks inside ``execute`` on request."""

    def __init__(self, settings, ran=None):
        super().__init__(settings)
        self.gate, self.hold, self.inside, self.waiting = None, None, threading.Event(), threading.Event()
        if ran is not None:
            self.ran = ran

    def targets(self, payload, run):
        return ["platform|dy.designated_commission|ITEM|creator"] if payload.get("target") else []

    def enter(self, stack, wait, payload=None):
        if self.gate is not None:
            self.waiting.set()
            assert self.gate.wait(10)
        return None

    def execute(self, item, key, say, held):
        self.inside.set()
        if self.hold is not None:
            assert self.hold.wait(10)
        return super().execute(item, key, say, held)


def two(env, **kw):
    ran = []
    a, b = Gated(env.settings, ran), Gated(env.settings, ran)
    pa = P.Proposals(env.settings, clock=env.clock, kinds={"fake": a})
    pb = P.Proposals(env.settings, clock=env.clock, kinds={"fake": b})
    return a, b, pa, pb, ran


def test_the_same_action_approved_in_two_windows_is_done_once(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    a, b, pa, pb, ran = two(env)
    env.proposals = pa
    fake_propose(env, "开专属佣金", env.ctx(), target=1)             # bundle 1
    fake_propose(env, "开专属佣金", env.ctx(), target=1)             # bundle 2: the same action again
    a.gate = threading.Event()
    t = threading.Thread(target=lambda: pa.operator_line("s1", "执行 1"))
    t.start()
    assert a.waiting.wait(5)                                         # window A: approved, waits for the CLI lock
    out_b = pb.operator_line("s1", "执行 2")                          # window B (another terminal)
    a.gate.set()                                                     # the bot lets the CLI lock go: A gets it
    t.join(10)
    assert "另一个「执行」还在做，等它做完再回。" in out_b.text and "什么都没执行" in out_b.note
    assert len(ran) == 1 and [(r["bundle"], r["state"]) for r in env.rows()] == [(1, "done"), (2, "proposed")]


def test_a_second_execution_while_one_runs_is_refused_and_changes_nothing(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    a, b, pa, pb, ran = two(env)
    env.proposals = pa
    fake_propose(env, "甲", env.ctx())
    fake_propose(env, "乙", env.ctx())
    a.hold = threading.Event()
    t = threading.Thread(target=lambda: pa.operator_line("s1", "执行 1"))
    t.start()
    assert a.inside.wait(5)
    before = env.rows()
    out = pb.operator_line("s2", "执行 2")
    assert out.text == "另一个「执行」还在做，等它做完再回。" and b.ran == [] and env.rows()[1] == before[1]
    a.hold.set()
    t.join(10)
    assert [r["state"] for r in env.rows()] == ["done", "proposed"]
    assert "执行 #2" in pb.operator_line("s2", "执行 2").text and len(ran) == 2          # the lock is free again


def test_a_block_that_appears_while_waiting_for_the_platform_lock_stops_the_item(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    a, b, pa, pb, ran = two(env)
    env.proposals = pa
    fake_propose(env, "开专属佣金", env.ctx(), target=1)             # #1 第 1 项 (to be run)
    fake_propose(env, "开专属佣金", env.ctx(), target=1)             # #2 第 1 项 (the same target)
    first_check_passed = []

    def enter(stack, wait, payload=None):                          # while A waits for the CLI lock another run of the
        first_check_passed.append(1)                                 # same target ends 'unknown' (written by a process that
        pa._db.execute("UPDATE items SET state = 'unknown' WHERE bundle = 2")      # held neither lock: the old kind of race)
        return None

    a.enter = enter
    out = pa.operator_line("s1", "执行 1")
    assert first_check_passed and ran == []
    assert "没有执行" in out.text and "#2 第 1 项" in out.text and "结果不确定" in out.text
    assert env.state(1, 1) == "proposed" and env.state(1, 2) == "unknown"
    assert "已处理 2 的 1" in out.text


def test_starting_a_second_window_does_not_turn_a_live_item_into_unknown(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    a = Gated(env.settings)
    pa = P.Proposals(env.settings, clock=env.clock, kinds={"fake": a})
    env.proposals = pa
    fake_propose(env, "寄样 A", env.ctx(), target=1)
    a.hold = threading.Event()
    t = threading.Thread(target=lambda: pa.operator_line("s1", "执行 1"))
    t.start()
    assert a.inside.wait(5) and env.state() == "executing"
    pb = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})     # a second window opens
    assert env.state() == "executing"                                  # not touched: its process is alive
    assert "正在做" in pb.operator_line("s2", "看 1").text
    refused = pb.operator_line("s2", "已处理 1 的 1")
    assert "还在做" in refused.text and env.rows()[0]["released"] == 0 and env.state() == "executing"
    a.hold.set()
    t.join(10)
    assert env.state() == "done"


def test_an_item_a_dead_process_left_executing_becomes_unknown_when_the_next_one_starts(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    pa = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    env.proposals = pa
    fake_propose(env, "寄样 A")
    fake_propose(env, "寄样 B", env.ctx())
    pa._db.execute("UPDATE items SET state = 'executing', key = 'k1' WHERE bundle = 1")       # (died in the executor)
    pa._db.execute("UPDATE items SET state = 'approved' WHERE bundle = 2")                    # (died before it)
    P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})        # nobody holds the lock
    assert [r["state"] for r in env.rows()] == ["unknown", "proposed"]
    assert "不知道平台上做了没有" in env.rows()[0]["result"]


def test_a_start_up_that_cannot_take_the_lock_leaves_everything_alone(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    pa = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    env.proposals = pa
    fake_propose(env, "寄样 A")
    pa._db.execute("UPDATE items SET state = 'executing' WHERE bundle = 1")
    held = TryLock(env.settings.agent_home / "execute.lock")
    assert held.acquire()
    try:
        P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
        assert env.state() == "executing"
    finally:
        held.release()
    P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    assert env.state() == "unknown"


def test_a_real_second_process_holding_execute_lock_refuses_the_execution(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    kind = FakeKind(env.settings)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    fake_propose(env, "寄样 A")
    code = ("import sys\n"
            f"sys.path.insert(0, {str(ROOT)!r})\n"
            "from src.agent.filelock import TryLock\n"
            f"lock = TryLock({str(env.settings.agent_home / 'execute.lock')!r})\n"
            "assert lock.acquire()\n"
            "print('held', flush=True)\n"
            "sys.stdin.readline()\n")
    other = subprocess.Popen([sys.executable, "-c", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        assert other.stdout.readline().strip() == "held"
        out = env.proposals.operator_line("s1", "执行 1")
        assert "另一个「执行」还在做" in out.text and kind.ran == [] and env.state() == "proposed"
    finally:
        other.stdin.close()
        other.wait(10)
    assert "执行 #1" in env.proposals.operator_line("s1", "执行 1").text and env.state() == "done"
