"""只读查询的范围、并发、完整性和复盘隔离。全部使用假千川及临时工作区。"""
import threading
from collections import Counter
from concurrent.futures import Future, ThreadPoolExecutor

import pytest

from src.live_ops.recap_archive import Recorder, read_samples, session_dir
from test_live_ops_engine import CUSTOM, NOBID, PLAN, Clock, RealQc, make_engine, qc


def option(args, key):
    return args[args.index(key) + 1]


def test_targeted_read_keeps_identity_and_records_partial_sample(tmp_path):
    fake, clock = RealQc(), Clock()
    engine = make_engine(tmp_path, fake, clock)
    plan = engine.live_plan(scene="uni")
    session = {"key": "test", "plan_id": plan["id"], "account": engine.account_digest()}
    Recorder(engine, {"session": session})
    task = engine.read_target("heat_task", PLAN, NOBID, scene="uni")
    assert task["id"] == NOBID and task["orders"] == 0
    campaigns, targeted = fake.calls
    assert "--no-availability" in campaigns
    assert option(campaigns, "--scene") == option(campaigns, "--bid") == "all"
    assert option(targeted, "--id") == PLAN and option(targeted, "--task") == NOBID
    assert option(targeted, "--date") == clock().date().isoformat()
    for args in (campaigns, targeted):
        assert option(args, "--expect-shop-id") == engine.limits["account"]["expect_shop_id"]
        assert option(args, "--aavid") == option(args, "--expect-aavid") == engine.limits["account"]["expect_aavid"]
        assert "--no-open" in args and "--execute" not in args

    # 同一时刻的整表和定向回读均保留，后者不能冒充全场任务。
    engine.read("heat-tasks", ["--id", PLAN], complete=True)
    samples = list(read_samples(session_dir(engine.workspace, session)))
    assert len(samples) == 2
    assert {bool(s.get("partial")): {r["id"] for r in s["rows"]} for s in samples} == {
        True: {NOBID}, False: {NOBID, CUSTOM}}


@pytest.mark.parametrize("fault", [
    "plan_id", "parent_id", "scene", "day", "duplicate", "missing", "extra", "substitute",
    "incomplete", "read_to_end", "total",
])
def test_targeted_read_rejects_inconsistent_results(tmp_path, fault):
    fake = RealQc()

    def runner(args):
        reply = fake(args)
        rows = reply.data["rows"]
        patches = {
            "plan_id": {"planId": "999999"},
            "parent_id": {"plan": dict(fake.plan, id="999999")},
            "scene": {"plan": dict(fake.plan, scene="overall")},
            "day": {"day": "2001-01-01"},
            "duplicate": {"rows": rows + rows[:1]},
            "missing": {"rows": rows[:1]},
            "extra": {"rows": rows + [dict(rows[0], id="999999")]},
            "substitute": {"rows": [rows[0], dict(rows[1], id="999999")]},
            "incomplete": {"complete": False},
            "read_to_end": {"readToEnd": False},
            "total": {"returned": 2, "total": 3},
        }
        reply.data.update(patches[fault])
        return reply

    engine = make_engine(tmp_path, runner, Clock())
    with pytest.raises(qc.EngineError) as exc:
        engine._heat_targets(PLAN, [NOBID, CUSTOM], "uni")
    assert exc.value.extra["category"] in ("target", "parse")
    assert len(fake.calls) == 1 and option(fake.calls[0], "--task") == f"{NOBID},{CUSTOM}"
    assert not fake.executed()


@pytest.mark.parametrize("incomplete", [False, True])
def test_concurrent_cold_read_shares_five_parallel_queries(tmp_path, monkeypatch, incomplete):
    fake = RealQc()
    waiting = threading.Event()
    rendezvous = threading.Barrier(5, timeout=5)

    class ObservedFuture(Future):
        def result(self, timeout=None):
            waiting.set()
            return super().result(timeout=timeout)

    # 等待另一个请求真正加入同一次查询，避免线程调度恰好命中磁盘缓存而误判。
    monkeypatch.setattr(qc, "Future", ObservedFuture)

    def runner(args):
        if args[3] == "uni-live-campaigns":
            assert waiting.wait(5)
        else:
            rendezvous.wait()
        reply = fake(args)
        if incomplete and args[3] == "heat-tasks":
            reply.data.update(complete=False, rows=reply.data["rows"][:1], returned=1, total=2)
        return reply

    engine = make_engine(tmp_path, runner, Clock())
    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(engine.snapshot, plan_id=PLAN, scene="uni") for _ in range(2)]
        if incomplete:
            for job in jobs:
                with pytest.raises(qc.EngineError, match="追投任务列表不完整"):
                    job.result(timeout=12)
            assert not engine.cache_path.exists()
        else:
            first, second = [job.result(timeout=12) for job in jobs]
            assert first == second and first["complete"] and not first["from_cache"]
            first["heat_tasks"][0]["orders"] = -1
            assert second["heat_tasks"][0]["orders"] != -1
    assert Counter(c[3] for c in fake.calls) == Counter([
        "uni-live-campaigns", "heat-tasks", "plan-live-videos", "boost-tasks", "search-boost-tasks", "heating-list"])
    assert all("--task" not in c for c in fake.calls) and not fake.executed()
    if incomplete:
        engine.runner = fake
        assert engine.snapshot(plan_id=PLAN, scene="uni")["complete"]
        assert len(fake.calls) == 12


@pytest.mark.parametrize("command", ["plan-live-videos", "boost-tasks", "search-boost-tasks", "heating-list"])
def test_optional_missing_page_never_populates_or_overwrites_complete_cache(tmp_path, command):
    fake = RealQc()

    def missing_page(args):
        reply = fake(args)
        if args[3] == command:
            size = len(reply.data["rows"])
            reply.data.update(complete=False, readToEnd=False, returned=size, total=size + 1)
        return reply

    engine = make_engine(tmp_path, missing_page, Clock())
    partial = engine.snapshot()
    assert not partial["complete"] and command in partial["problems"][0]
    assert qc.LIST_TITLES[command] in partial["summary_text"]
    assert not engine.cache_path.exists()
    engine.runner = fake
    assert engine.snapshot()["complete"]
    previous = engine.cache_path.read_bytes()
    engine.runner = missing_page
    assert not engine.snapshot(fresh=True)["complete"]
    assert engine.cache_path.read_bytes() == previous and not fake.executed()
