"""P6 concurrency, pre-hydration, batch reads and per-platform locks.  Every name, ref and account is invented; all I/O is local/fake."""

import json
import threading
import time

import pytest

from agent_wechat_support import ADMIN, GROUP, HER
from test_agent_loop import ScriptClient, new_session, rep, tool_results
from test_agent_watch import Door, OK_TEXT

from src.agent import dossier, settings as agent_settings
from src.agent.base import LOCAL, READ, WRITE, Ctx, Tool, ToolError, ToolResult
from src.agent.dossier import Dossiers
from src.agent.tools import assist_tools, dossier_tools, local_tools
from src.prm import platforms


REFS = (GROUP, "a3" * 6, "b4" * 6)


def wait_until(test, timeout=10.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if test():
            return
        time.sleep(0.01)
    raise AssertionError("condition did not become true")


def async_door(tmp_path, monkeypatch, workers=3):
    d = Door(tmp_path, monkeypatch, begin=False)
    d.settings.config["agent"]["concurrency"] = {
        "chat_workers": workers, "tool_workers": 4, "enable_async_operator": True,
    }
    d.begin()
    return d


def finish(d):
    wait_until(lambda: not d.w._in_flight and not d.w._futures)


class ConcurrentClient:
    def __init__(self):
        self.barrier = threading.Barrier(len(REFS))
        self.lock = threading.Lock()
        self.active = set()
        self.max_active = 0
        self.calls = []

    def chat(self, system, messages, tools, tool_choice="auto"):
        text = messages[0]["content"][0]["text"]
        ref = next(ref for ref in REFS if f"ref {ref}" in text)
        with self.lock:
            self.calls.append(ref)
            self.active.add(ref)
            self.max_active = max(self.max_active, len(self.active))
        try:
            answered = any(block.get("type") == "tool_result" for message in messages for block in message.get("content") or [])
            if not answered:
                self.barrier.wait(timeout=10)
                return rep("", ("notify_operator", {"text": f"notice-{ref[:2]}"}),
                           ("chat_scope", {"chat": ref, "scope": "ours", "why": f"reason-{ref[:2]}"}))
            return rep("本轮完成")
        finally:
            with self.lock:
                self.active.discard(ref)


def test_three_chats_run_concurrently_without_crossing_notices_or_marks(tmp_path, monkeypatch):
    d = async_door(tmp_path, monkeypatch)
    client = ConcurrentClient()
    d.client = d.w.client = client
    try:
        for ref in REFS[1:]:
            d.relay.chats[ref] = {"ref": ref, "name": f"测试群{ref[:2]}", "kind": "group", "last_at": int(d.clock())}
            d.relay.lines[ref] = []
        d.relay.chats[GROUP]["name"] = "测试群d1"
        for ref in REFS:
            d.w.state["marks"].setdefault(ref, {}).update(scope="ours", scope_at=d.clock())
            d.relay.event(ref, "other", at=d.clock())
        d.step()
        started = time.monotonic()
        d.step(50)
        assert time.monotonic() - started < 2                       # the poller does not join the model barrier
        finish(d)
        assert client.max_active == 3
        for ref in REFS:
            assert d.w.state["marks"][ref]["why"] == f"reason-{ref[:2]}"
            matching = [text for text in d.told() if f"notice-{ref[:2]}" in text]
            assert len(matching) == 1 and d.relay.chats[ref]["name"] in matching[0]
            assert all(f"notice-{other[:2]}" not in matching[0] for other in REFS if other != ref)
    finally:
        d.w.shutdown()
        d.stop()


class BlockingClient:
    def __init__(self):
        self.entered = threading.Event()
        self.release = threading.Event()
        self.lock = threading.Lock()
        self.calls = 0
        self.active = 0
        self.max_active = 0

    def chat(self, system, messages, tools, tool_choice="auto"):
        with self.lock:
            self.calls += 1
            number = self.calls
            self.active += 1
            self.max_active = max(self.max_active, self.active)
        try:
            if number == 1:
                self.entered.set()
                assert self.release.wait(timeout=10)
            return rep("本轮完成")
        finally:
            with self.lock:
                self.active -= 1


def test_same_chat_is_requeued_but_never_reentered(tmp_path, monkeypatch):
    d = async_door(tmp_path, monkeypatch)
    client = BlockingClient()
    d.client = d.w.client = client
    try:
        d.relay.event(GROUP, "other", at=d.clock())
        d.step()
        d.step(50)
        assert client.entered.wait(timeout=2)
        d.relay.event(GROUP, "other", at=d.clock())
        d.step()
        assert d.w.state["pending"][GROUP]["again"] is True
        d.step(50)
        assert client.calls == 1 and d.w.state["marks"][GROUP].get("last_run") is not None
        client.release.set()
        wait_until(lambda: not d.w._in_flight)
        d.step(20)
        finish(d)
        assert client.calls == 2 and client.max_active == 1 and GROUP not in d.w.state["pending"]
    finally:
        client.release.set()
        d.w.shutdown()
        d.stop()


def test_operator_approval_fast_lane_runs_while_a_chat_model_is_blocked(tmp_path, monkeypatch):
    d = async_door(tmp_path, monkeypatch)
    client = BlockingClient()
    d.client = d.w.client = client
    try:
        d.propose(HER, text=OK_TEXT)
        d.relay.event(GROUP, "other", at=d.clock())
        d.step()
        d.step(50)
        assert client.entered.wait(timeout=2)
        started = time.monotonic()
        d.operator_says("执行 5001")
        wait_until(lambda: d.relay.sends_to(HER) == [OK_TEXT], timeout=2)
        assert time.monotonic() - started < 2 and client.calls == 1  # no operator model call, no wait for the group
        assert not client.release.is_set()
    finally:
        client.release.set()
        d.w.shutdown()
        d.stop()


def test_parallel_read_tools_overlap_and_results_keep_call_order(tmp_path):
    barrier = threading.Barrier(2)
    from src.agent.base import Registry
    registry = Registry()

    def answer(name):
        def run(ctx, args):
            barrier.wait(timeout=2)
            if name == "slow_a":
                time.sleep(0.05)                                  # force the second call to finish first
            return ToolResult(name)
        return run

    for name in ("slow_a", "slow_b"):
        registry.add(Tool(name, name, {"type": "object", "properties": {}}, READ, answer(name)))
    client = ScriptClient(rep("", ("slow_a", {}), ("slow_b", {})), rep("完成"))
    session = new_session(tmp_path, client, registry)
    assert session.turn("同时查") == "完成"
    blocks = tool_results(session.history[2])
    assert [block["text"] for block in blocks] == ["slow_a", "slow_b"]
    assert [block["id"] for block in blocks] == [block["id"] for block in session.history[1]["content"]
                                                if block["type"] == "tool_use"]


def test_tool_parallel_defaults_and_local_opt_in(tmp_path, monkeypatch):
    d = Door(tmp_path, monkeypatch)
    try:
        assert d.registry.get("chat_read").parallel_safe is True
        assert d.registry.get("compare_sheet").parallel_safe is False
        assert d.registry.get("propose_wechat_send").parallel_safe is False
        local_tools.register(d.registry, d.settings)
        assert d.registry.get("view_image").parallel_safe is True
        assert d.registry.get("list_files").parallel_safe is True
        assert d.registry.get("write_text_file").parallel_safe is False
    finally:
        d.w.shutdown()
        d.stop()


def test_prefetch_adds_chat_and_linked_dossier_without_another_model_round(tmp_path, monkeypatch):
    d = Door(tmp_path, monkeypatch)
    try:
        store = Dossiers(d.settings.agent_home / "dossiers.db")
        cid = store.create("预取测试达人")
        store.add_fact(cid, "dy_uid", "6000000000000001", source="虚构测试", who="我们", state="checked")
        store.link_chat(cid, HER, "预取测试聊天")
        store.close()
        dossier_tools.register(d.registry, d.settings)
        d.client.replies += [rep("不用做什么")]
        d.look()
        text = d.first_text()
        assert "已预取" in text and "最近 20 条聊天" in text and "预取测试达人" in text
        assert "6000000000000001" not in text and "…0001" in text      # dossier_read still masks the UID
        assert d.reads == [{"target": HER, "last": 20}]
        assert len(d.client.calls) == 1
        assert d.proposals._q("PRAGMA journal_mode")[0][0].lower() == "wal"
    finally:
        d.w.shutdown()
        d.stop()


def test_products_and_playbook_batches_keep_legacy_single_calls(tmp_path, monkeypatch):
    d = Door(tmp_path, monkeypatch)
    try:
        d.settings.read_cache_sec = 0     # (P8.5: every call counted here; the reads' short memory is test_agent_p85_speed.py's)
        spec = next(spec for spec in assist_tools.specs() if spec.name == "products")
        d.registry.add(spec.tool())
        calls = []

        def fake_run(settings, workspace, argv, timeout=0):
            calls.append(argv)
            return 0, json.dumps({"found": [{"item": {"title": argv[1]}}]}, ensure_ascii=False), ""

        monkeypatch.setattr("src.agent.assist.run", fake_run)
        ctx = Ctx(settings=d.settings, session="batch-test", workspace=d.settings.workspace)
        old = d.registry.call(ctx, "products", {"query": "A7TEST0001"})
        assert json.loads(old.text)["found"][0]["item"]["title"] == "A7TEST0001"
        batch = d.registry.call(ctx, "products", {"queries": ["A7TEST0001", "A7TEST0002"]})
        assert [row["query"] for row in json.loads(batch.text)["results"]] == ["A7TEST0001", "A7TEST0002"]
        assert [argv[1] for argv in calls] == ["A7TEST0001", "A7TEST0001", "A7TEST0002"]
        rejected = d.registry.call(ctx, "products", {"query": "A", "queries": ["B"]})
        assert rejected.error and calls[-1][1] == "A7TEST0002"

        private = d.settings.local_playbook
        private.mkdir(parents=True, exist_ok=True)
        (private / "并发甲.md").write_text("# 甲\n内容甲", encoding="utf-8")
        (private / "并发乙.md").write_text("# 乙\n内容乙", encoding="utf-8")
        single = local_tools._playbook_read(ctx, {"name": "并发甲"})
        assert single.text == "# 甲\n内容甲"
        both = local_tools._playbook_read(ctx, {"names": ["并发甲", "并发乙"]}).text
        assert both.index("内容甲") < both.index("内容乙") and "【并发甲】" in both and "【并发乙】" in both
    finally:
        d.w.shutdown()
        d.stop()


def test_platform_locks_are_independent_and_unknown_actions_keep_legacy_lock(tmp_path):
    assert platforms.cli_lock_path(tmp_path, "dy").name == "cli-dy.lock"
    assert platforms.cli_lock_path(tmp_path, "xhs").name == "cli-xhs.lock"
    assert platforms.cli_lock_path(tmp_path, "jst").name == "cli-jst.lock"
    assert platforms.cli_lock_path(tmp_path, "wx").name == "cli-wx.lock"
    assert platforms.cli_lock_path(tmp_path, "unknown").name == "cli.lock"
    assert platforms.action_cli_names({"action": "xhs.direct_plan", "items_from": "samples"}) == ("jst", "xhs")
    assert platforms.action_cli_names({"action": "unknown"}) == ("",)
    with platforms.CliLock(platforms.cli_lock_path(tmp_path, "dy"), wait=0.1):
        with platforms.CliLock(platforms.cli_lock_path(tmp_path, "xhs"), wait=0.1):
            pass
        with pytest.raises(TimeoutError):
            with platforms.CliLock(platforms.cli_lock_path(tmp_path, "dy"), wait=0.01):
                pass


def test_concurrency_config_defaults_and_validation(tmp_path):
    path = tmp_path / "config.json"
    path.write_text("{}", encoding="utf-8")
    loaded = agent_settings.load(path)
    assert agent_settings.concurrency_of(loaded) == {"chat_workers": 3, "tool_workers": 4, "enable_async_operator": True}
    path.write_text(json.dumps({"agent": {"concurrency": {"chat_workers": 1, "tool_workers": 2,
                                                            "enable_async_operator": False}}}), encoding="utf-8")
    assert agent_settings.concurrency_of(agent_settings.load(path))["chat_workers"] == 1
    path.write_text(json.dumps({"agent": {"concurrency": {"chat_workers": 0}}}), encoding="utf-8")
    with pytest.raises(agent_settings.SettingsError):
        agent_settings.load(path)
